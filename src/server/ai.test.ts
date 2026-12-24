/** The AI from outside: administrators set it up, people ask, providers fail. The providers are played by `fetch`. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { AiAdmin } from '../shared/ai.js';
import { buildApp } from './app.js';
import { createSession, SESSION_COOKIE } from './auth.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus } from './events.js';
import { addUser } from './testing.js';

type Any = Record<string, any>;
const dir = mkdtempSync(join(tmpdir(), 'tasker-ai-'));
const opened: DbCtx[] = [];
after(() => {
  for (const c of opened) c.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const sse = (...lines: unknown[]): Response =>
  new Response([...lines.map((l) => `data: ${JSON.stringify(l)}\n\n`), 'data: [DONE]\n\n'].join(''), { headers: { 'content-type': 'text/event-stream' } });
const chunk = (content: string, finish: string | null = null) => ({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { content }, finish_reason: finish }] });
const words = (...w: string[]) => (): Response => sse(...w.map((x) => chunk(x)), chunk('', 'stop'));
const status = (code: number) => (): Response => Response.json({ error: { message: `no ${code}` } }, { status: code });

let ctx: DbCtx;
let app: ReturnType<typeof buildApp>;
let n = 0;
let who: Record<'anna' | 'bob', { id: string; cookie: string }>;
let page: Any;
let project: Any;
/** By host: what a provider does. */
let hosts: Record<string, () => Response | Promise<Response>>;
let asked: { host: string; auth: string | null; body: string }[];
let events: string[][];

const send = async (as: 'anna' | 'bob' | null, method: string, path: string, body?: unknown) => {
  const res = await app.request(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(as ? { cookie: who[as].cookie } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const raw = await res.text();
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, left: res.headers.get('x-ai-left'), raw, body: (type.includes('ndjson') ? raw.trim().split('\n').map((l) => JSON.parse(l)) : raw ? JSON.parse(raw) : null) as any };
};
const ask = (as: 'anna' | 'bob' | null, more: Any = {}) => send(as, 'POST', '/ai', { id: page['id'], action: 'improve', text: 'Teh text', ...more });
const admin = async (method: string, path: string, body?: unknown): Promise<AiAdmin> => {
  const r = await send('anna', method, `/admin/ai${path}`, body);
  assert.equal(r.status, 200, r.raw);
  return r.body as AiAdmin;
};
const provider = (host: string, more: Any = {}) => admin('POST', '/providers', { kind: 'openai', name: host, baseUrl: `https://${host}/v1`, model: 'm', key: `key-of-${host}`, on: true, ...more });
const textOf = (lines: { text?: string }[]): string => lines.map((l) => l.text ?? '').join('');

beforeEach(async () => {
  ctx = createDbCtx(join(dir, `a${n++}.db`));
  opened.push(ctx);
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  [hosts, asked, events] = [{}, [], []];
  const bus = new EventBus();
  bus.subscribe((e, to) => void (e.event.type === 'reload' && 'people' in to && events.push(to.people ?? [])));
  app = buildApp(ctx, bus, {
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      const host = new URL(url instanceof Request ? url.url : url).host;
      asked.push({ host, auth: new Headers(init?.headers).get('authorization'), body: String(init?.body ?? '') });
      const does = hosts[host];
      if (!does) throw new TypeError('fetch failed');
      return does();
    }) as typeof fetch,
  });
  const person = (name: string) => {
    const { id } = addUser(ctx, name);
    return { id, cookie: `${SESSION_COOKIE}=${createSession(ctx, id, false).token}` };
  };
  who = { anna: person('anna'), bob: person('bob') };
  project = (await send('anna', 'POST', '/kind/project', { name: 'P' })).body;
  page = (await send('anna', 'POST', '/kind/note', { projectId: project['id'], title: 'Page', desc: 'Teh text' })).body;
});

describe('AI', () => {
  it('is not there for anybody until it is switched on and has a provider', async () => {
    const seen = async (): Promise<unknown> => (await send('bob', 'GET', '/bootstrap')).body.ai;
    assert.equal(await seen(), null);
    assert.equal((await ask('anna')).status, 404);
    await admin('PATCH', '', { on: true });
    assert.equal(await seen(), null);
    assert.equal(events.length, 0);
    const [p] = (await provider('one')).providers;
    assert.deepEqual(await seen(), { left: 30 });
    assert.deepEqual(events.map((e) => [...e].sort()), [[who.anna.id, who.bob.id].sort()], 'open clients hear of it');
    await admin('PATCH', `/providers/${p!.id}`, { on: false });
    assert.equal(await seen(), null);
    assert.equal(events.length, 2);
  });

  it('tells the open pages of those alone whose prompts left are different after a change of limits', async () => {
    await admin('PATCH', '', { on: true });
    await provider('one');
    events.length = 0;
    await admin('PATCH', `/people/${who.bob.id}`, { perDay: 5 });
    assert.deepEqual(events, [[who.bob.id]]);
    const standard = (await admin('GET', '')).groups.find((g) => g.isDefault)!;
    await admin('PATCH', `/groups/${standard.id}`, { name: standard.name, perDay: 10 });
    assert.deepEqual(events.slice(1), [[who.anna.id]], 'bob has a number of his own');
    await admin('PATCH', `/groups/${standard.id}`, { name: 'Renamed', perDay: 10 });
    assert.equal(events.length, 2, 'nothing left is different');
  });

  it('is set up by administrators alone, and a key does not come back', async () => {
    for (const [method, path] of [['GET', ''], ['PATCH', ''], ['POST', '/providers'], ['POST', '/groups'], ['PATCH', `/people/${who.bob.id}`]] as const) {
      assert.equal((await send('bob', method, `/admin/ai${path}`, method === 'GET' ? undefined : { unlimited: true })).status, 403, path);
      assert.equal((await send(null, method, `/admin/ai${path}`, method === 'GET' ? undefined : {})).status, 401, path);
    }
    const { providers } = await provider('one');
    assert.equal(providers[0]!.hasKey, true);
    assert.doesNotMatch(JSON.stringify(providers), /key-of-one/);
    assert.doesNotMatch(JSON.stringify(ctx.sqlite.prepare('SELECT * FROM ai_provider').all()), /key-of-one/);
    // It was given for that address.
    assert.equal((await admin('PATCH', `/providers/${providers[0]!.id}`, { name: 'New name' })).providers[0]!.hasKey, true);
    assert.equal((await admin('PATCH', `/providers/${providers[0]!.id}`, { baseUrl: 'https://elsewhere/v1' })).providers[0]!.hasKey, false);
    assert.equal((await send('anna', 'POST', '/admin/ai/providers', { kind: 'openai', name: 'x', baseUrl: '', model: 'm', on: true })).status, 400);
  });

  it('asks a service for its models, with the stored key only at its own address', async () => {
    const { providers } = await provider('one');
    const id = providers[0]!.id;
    const models = (body: Any) => send('anna', 'POST', '/admin/ai/models', body);
    const answers = (data: unknown) => () => Response.json(data);
    hosts = {
      one: answers({ data: [{ id: 'a', pricing: { prompt: '0.000001', completion: '0.000002' } }, { id: 'b:free', pricing: { prompt: '0', completion: '0' } }, { id: 'auto', pricing: { prompt: '-1', completion: '-1' } }, { id: 'text-embed-1' }, { odd: true }, 7] }),
      two: answers([{ id: 'x', pricing: { input: 0, output: 0 } }]),
      'generativelanguage.googleapis.com': answers({ models: [{ name: 'models/gemini-x', supportedGenerationMethods: ['generateContent'] }, { name: 'models/other', supportedGenerationMethods: ['embedContent'] }] }),
    };
    asked = [];
    const there = await models({ kind: 'openai', baseUrl: 'https://one/v1', id });
    assert.deepEqual(there.body.models, [{ id: 'a', price: [1, 2] }, { id: 'b:free', price: [0, 0] }, { id: 'auto', price: null }]);
    assert.equal(asked[0]!.auth, 'Bearer key-of-one');
    assert.deepEqual((await models({ kind: 'openai', baseUrl: 'https://two/v1', id })).body.models, [{ id: 'x', price: null }], 'an unknown unit is no price');
    assert.equal(asked[1]!.auth, null, 'the key stays with its address');
    assert.deepEqual((await models({ kind: 'google', baseUrl: '', key: 'k' })).body.models, [{ id: 'gemini-x', price: null }]);
    hosts['one'] = status(401);
    const refused = await models({ kind: 'openai', baseUrl: 'https://one/v1', id });
    assert.equal(refused.status, 502);
    assert.match(refused.body.error, /key/);
    assert.equal((await send('bob', 'POST', '/admin/ai/models', { kind: 'openai', baseUrl: 'https://one/v1' })).status, 403);
  });

  describe('switched on', () => {
    beforeEach(async () => {
      await admin('PATCH', '', { on: true });
      await provider('one');
      await provider('two');
      hosts = { one: words('The ', 'text'), two: words('Second') };
    });

    it('answers in pieces and says what is left', async () => {
      const r = await ask('anna');
      assert.equal(r.status, 200);
      assert.equal(textOf(r.body), 'The text');
      assert.deepEqual(r.body.at(-1), { done: true, cut: false });
      assert.equal(r.left, '29');
      assert.deepEqual([asked.length, asked[0]!.host, asked[0]!.auth], [1, 'one', 'Bearer key-of-one']);
      assert.match(asked[0]!.body, /Teh text/);
      hosts['one'] = () => sse(chunk('Long', null), chunk('', 'length'));
      assert.deepEqual((await ask('anna')).body.at(-1), { done: true, cut: true });
    });

    for (const [name, fails] of Object.entries({ 'no connection': undefined, 400: status(400), 401: status(401), 429: status(429), 500: status(500), 'an empty answer': words() })) {
      it(`goes to the next provider: ${name}`, async () => {
        if (fails) hosts['one'] = fails;
        else delete hosts['one'];
        assert.equal(textOf((await ask('anna')).body), 'Second');
        assert.deepEqual(asked.map((a) => a.host), ['one', 'two']);
        const [one, two] = (await admin('GET', '')).providers;
        assert.ok(one!.error);
        assert.equal(two!.error, null);
        hosts['one'] = words('Back');
        assert.equal(textOf((await ask('anna')).body), 'Back');
        assert.equal((await admin('GET', '')).providers[0]!.error, null);
      });
    }

    it('says so when all refuse, and counts nothing that failed', async () => {
      hosts = { one: status(400), two: status(413) };
      assert.equal((await ask('anna')).status, 422);
      hosts['two'] = status(500);
      assert.equal((await ask('anna')).status, 502);
      hosts = {};
      const r = await ask('anna');
      assert.equal(r.status, 502);
      assert.doesNotMatch(r.raw, /fetch|one|two/, 'nothing about the providers');
      assert.equal((await send('anna', 'GET', '/bootstrap')).body.ai.left, 30);
    });

    it('says how much to write and where, and leaves out what a model thinks', async () => {
      hosts['one'] = () => sse(chunk('<think>Hm, '), chunk('let me see.</think>'), chunk('Fine — '), chunk('now.'), chunk('', 'stop'));
      const r = await ask('anna', { action: 'shorter', text: 'word '.repeat(40) });
      assert.equal(textOf(r.body).trim(), 'Fine, now.');
      assert.match(asked[0]!.body, /has 40 words. Write about 20/);
      assert.match(asked[0]!.body, /<where>a page of notes/);
    });

    it('does not begin anew when it breaks off in the middle', async () => {
      hosts['one'] = () => {
        const all = new TextEncoder().encode(`data: ${JSON.stringify(chunk('Half of the whole answer'))}\n\n`);
        let sent = false;
        const body = new ReadableStream({
          async pull(c) {
            // Later, because an error throws away what has not been read yet.
            if (sent) await new Promise((r) => setTimeout(r, 50));
            if (sent) return c.error(new Error('gone'));
            sent = true;
            c.enqueue(all);
          },
        });
        return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
      };
      const r = await ask('anna');
      assert.equal(r.body[0].text, 'Half of the whole');
      assert.ok(r.body.at(-1).error);
      assert.deepEqual(asked.map((a) => a.host), ['one']);
    });

    it('asks in the order the administrators chose, and tests one alone', async () => {
      const { providers } = await admin('GET', '');
      await admin('PUT', '/providers/order', { ids: providers.map((p) => p.id).reverse() });
      assert.equal(textOf((await ask('anna')).body), 'Second');
      asked = [];
      hosts['one'] = status(403);
      const test = await send('anna', 'POST', `/admin/ai/providers/${providers[0]!.id}/test`);
      assert.equal(test.body.ok, false);
      assert.match(test.body.text, /403/);
      assert.deepEqual(asked.map((a) => a.host), ['one']);
    });

    it('holds the limit when many ask at once', async () => {
      const [group] = (await admin('GET', '')).groups;
      await admin('PATCH', `/groups/${group!.id}`, { name: 'Everybody', perDay: 3 });
      const all = await Promise.all(Array.from({ length: 10 }, () => ask('anna')));
      assert.deepEqual(all.map((r) => r.status).sort(), [200, 200, 200, ...Array(7).fill(429)]);
      assert.equal(asked.length, 3);
    });

    it('unlimited wins over a number, and one\'s own number over that of the group', async () => {
      const limit = async (): Promise<number | null> => (await admin('GET', '')).people.find((p) => p.id === who.bob.id)!.limit;
      const person = (patch: Any) => admin('PATCH', `/people/${who.bob.id}`, patch);
      await person({ perDay: 5 });
      assert.equal(await limit(), 5);
      const group = (await admin('POST', '/groups', { name: 'Team', perDay: null })).groups.find((g) => g.name === 'Team')!;
      await person({ groupId: group.id });
      assert.equal(await limit(), null);
      await admin('PATCH', `/groups/${group.id}`, { name: 'Team', perDay: 7 });
      assert.equal(await limit(), 5);
      await person({ unlimited: true });
      assert.equal(await limit(), null);
      await person({ unlimited: false, perDay: null });
      assert.equal(await limit(), 7);
      const { groups } = await admin('DELETE', `/groups/${group.id}`);
      assert.equal(await limit(), 30, 'back in the default group');
      assert.equal((await send('anna', 'DELETE', `/admin/ai/groups/${groups[0]!.id}`)).status, 404, 'which stays');
    });

    it('leaves out characters nobody sees, but not those emoji are made of', async () => {
      hosts['one'] = () => sse(chunk('\u200BHel\u2060lo '), chunk('\uFEFF'), chunk('👩\u200D💻'), chunk('', 'stop'));
      const { raw } = await ask('anna');
      assert.equal(textOf(raw.trim().split('\n').map((l) => JSON.parse(l))), 'Hello 👩\u200D💻');
    });

    it('adds up the tokens of everybody by model', async () => {
      const withUsage = (prompt_tokens: number, completion_tokens: number) => () =>
        sse(chunk('Hi'), chunk('', 'stop'), { ...chunk(''), choices: [], usage: { prompt_tokens, completion_tokens, total_tokens: prompt_tokens + completion_tokens } });
      hosts['one'] = withUsage(100, 20);
      await ask('anna');
      await ask('anna');
      hosts['one'] = status(500);
      await ask('anna');
      const { body } = await send('anna', 'GET', '/admin/ai/usage?days=7');
      assert.deepEqual(
        body.people.map((p: Any) => [p.name, p.models]),
        [
          [
            'anna',
            [
              { provider: 'one', model: 'm', answers: 2, input: 200, output: 40, unknown: 0 },
              { provider: 'two', model: 'm', answers: 1, input: 0, output: 0, unknown: 1 },
            ],
          ],
          ['bob', []],
        ],
      );
      ctx.sqlite.prepare("UPDATE ai_tokens SET day = '2020-01-01'").run();
      assert.deepEqual((await send('anna', 'GET', '/admin/ai/usage?days=1')).body.people.flatMap((p: Any) => p.models), []);
      assert.equal((await send('anna', 'GET', '/admin/ai/usage?days=5')).status, 400);
      assert.equal((await send('bob', 'GET', '/admin/ai/usage?days=7')).status, 403);
    });

    it('is only for those who may write in the text', async () => {
      assert.equal((await ask('bob')).status, 404);
      assert.equal((await ask(null)).status, 401);
      assert.equal((await ask('anna', { id: 'nUnknown' })).status, 404);
      await send('anna', 'POST', `/share/${page['id']}/people`, { email: 'bob@example.com', role: 'view' });
      assert.equal((await ask('bob')).status, 403);
      await send('anna', 'POST', `/share/${page['id']}/people`, { email: 'bob@example.com', role: 'edit' });
      assert.equal((await ask('bob')).status, 200);
      ctx.sqlite.prepare('UPDATE project SET sealed = 1 WHERE id = ?').run(project['id']);
      asked = [];
      assert.equal((await ask('anna')).status, 409);
      assert.equal(asked.length, 0, 'an encrypted text goes nowhere');
    });
  });
});
