/** Usage data and feedback: nothing until an administrator set it up, and nothing about a person without their yes. */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { buildApp } from './app.js';
import { createSession, SESSION_COOKIE } from './auth.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus } from './events.js';
import { createToken } from './tokens.js';

type Any = Record<string, any>;
const opened: DbCtx[] = [];
after(() => opened.forEach((c) => c.sqlite.close()));
let ctx: DbCtx;
let app: ReturnType<typeof buildApp>;
let bus: EventBus;
let anna: string;
let bob: string;

const send = async (method: string, path: string, body?: unknown, auth = anna) => {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json', ...(auth.startsWith('tsk') ? { authorization: `Bearer ${auth}` } : { cookie: auth }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json().catch(() => null)) as Any, csp: res.headers.get('content-security-policy') ?? '' };
};
const signUp = async (name: string): Promise<string> => {
  const r = await app.request('/api/signup', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.0.${opened.length}` }, body: JSON.stringify({ email: `${name}@example.com`, name, password: `${name}-password` }) });
  assert.equal(r.status, 201);
  const id = ((await r.json()) as Any)['account'].id as string;
  return `${SESSION_COOKIE}=${createSession(ctx, id, false).token}`;
};
const state = async (auth = anna) => (await send('GET', '/api/bootstrap', undefined, auth)).body['dwell'] as Any | null;
const setUp = { url: 'https://dwell.example.com/some/page', appKey: 'app_test' };

beforeEach(async () => {
  ctx = createDbCtx(':memory:');
  opened.push(ctx);
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  bus = new EventBus();
  app = buildApp(ctx, bus, {});
  anna = await signUp('anna');
  bob = await signUp('bob');
});

describe('dwell', () => {
  it('is nowhere until it is set up, and only an administrator does that', async () => {
    assert.equal(await state(), null);
    assert.ok(!(await send('GET', '/api/health')).csp.includes('dwell'));
    assert.equal((await send('PATCH', '/api/admin/dwell', setUp, bob)).status, 403);
    for (const url of ['http://dwell.example.com', 'javascript:alert(1)', 'dwell', "https://x.example;script-src *"]) {
      const r = await send('PATCH', '/api/admin/dwell', { url });
      assert.ok(r.status === 400 || !r.body['url'].includes(';'), url);
    }
    assert.equal((await send('PATCH', '/api/admin/dwell', setUp)).body['url'], 'https://dwell.example.com');
    assert.deepEqual(await state(bob), { url: 'https://dwell.example.com', appKey: 'app_test', analytics: true, feedback: true, linked: false, agreed: null, askFeedback: false });
    assert.match((await send('GET', '/api/health')).csp, /connect-src [^;]*https:\/\/dwell\.example\.com/);
    await send('PATCH', '/api/admin/dwell', { analytics: false, feedback: false });
    assert.equal(await state(), null);
    assert.ok(!(await send('GET', '/api/health')).csp.includes('dwell'));
  });

  it('keeps the answer of each person, and asks for feedback once, after some days', async () => {
    await send('PATCH', '/api/admin/dwell', setUp);
    const heard: unknown[] = [];
    bus.subscribe((e, to) => heard.push([e.event, to]));
    assert.equal((await send('PATCH', '/api/dwell', { agreed: false }, bob)).body['agreed'], false);
    const id = ctx.sqlite.prepare("SELECT id FROM user WHERE name = 'bob'").pluck().get();
    assert.deepEqual(heard, [[{ type: 'dwell' }, { user: id }]], 'the other devices of this person hear of it, nobody else');
    assert.equal((await state(bob))?.['agreed'], false);
    assert.equal((await state())?.['agreed'], null);
    ctx.sqlite.prepare('UPDATE user SET created_at = ?').run(new Date(Date.now() - 4 * 86_400_000).toISOString());
    assert.equal((await state(bob))?.['askFeedback'], true);
    assert.equal((await send('PATCH', '/api/dwell', { feedbackAsked: true }, bob)).body['askFeedback'], false);
    assert.equal((await state(bob))?.['askFeedback'], false);
    assert.equal((await state())?.['askFeedback'], true);
  });

  it('says who somebody is only after a yes, by the id alone; the key stays here', async () => {
    const set = await send('PATCH', '/api/admin/dwell', { ...setUp, signKey: 'a-secret-key' });
    assert.ok(!JSON.stringify([set.body, (await send('GET', '/api/admin/dwell')).body, await state()]).includes('a-secret-key'));
    assert.ok(!JSON.stringify(ctx.sqlite.prepare('SELECT * FROM setting').all()).includes('a-secret-key'));
    const token = async () => (await send('GET', '/api/dwell/token')).body['token'] as string | null;
    assert.equal(await token(), null);
    await send('PATCH', '/api/dwell', { agreed: true });
    const [head, body, sign] = (await token())!.split('.') as [string, string, string];
    assert.equal(sign, createHmac('sha256', 'a-secret-key').update(`${head}.${body}`).digest('base64url'));
    assert.deepEqual(Object.keys(JSON.parse(Buffer.from(body, 'base64url').toString())), ['sub', 'iat', 'exp']);
    await send('PATCH', '/api/admin/dwell', { signKey: null });
    assert.equal(await token(), null);
  });

  it('can be set up in the environment too, and /admin wins', async () => {
    Object.assign(process.env, { DWELL_URL: 'https://env.example.com', DWELL_APP_KEY: 'app_env', DWELL_SIGN_KEY: 'env-key' });
    try {
      assert.deepEqual([(await state())?.['url'], (await state())?.['appKey'], (await state())?.['linked']], ['https://env.example.com', 'app_env', true]);
      assert.ok(!JSON.stringify([(await send('GET', '/api/admin/dwell')).body, await state()]).includes('env-key'));
      await send('PATCH', '/api/admin/dwell', setUp);
      assert.equal((await state())?.['appKey'], 'app_test');
    } finally {
      for (const k of ['DWELL_URL', 'DWELL_APP_KEY', 'DWELL_SIGN_KEY']) delete process.env[k];
    }
  });

  it('tells open devices at once when the administrator switches it off', async () => {
    await send('PATCH', '/api/admin/dwell', setUp);
    const heard: [string, unknown][] = [];
    bus.subscribe((e, to) => heard.push([e.event.type, to]));
    await send('PATCH', '/api/admin/dwell', { analytics: false });
    assert.equal(heard.length, 1);
    assert.equal(heard[0]![0], 'reload');
    await send('PATCH', '/api/admin/dwell', { analytics: false });
    assert.equal(heard.length, 1);
  });

  it('is no business of agents', async () => {
    await send('PATCH', '/api/admin/dwell', setUp);
    const id = ctx.sqlite.prepare("SELECT id FROM user WHERE name = 'anna'").pluck().get() as string;
    const { token } = createToken(ctx, id, 'agent', ['read']);
    assert.ok(!(await send('GET', '/api/bootstrap', undefined, token)).body['dwell']);
    assert.equal((await send('PATCH', '/api/dwell', { agreed: true }, token)).status, 401);
    assert.equal((await send('GET', '/api/dwell/token', undefined, token)).status, 401);
  });
});

describe('Dwell in development', () => {
  it('takes the app of the environment over the one stored in the database', async () => {
    await send('PATCH', '/api/admin/dwell', { url: 'https://live.example.com', appKey: 'app_live' });
    Object.assign(process.env, { DWELL_ENV_WINS: '1', DWELL_URL: 'https://dev.example.com', DWELL_APP_KEY: 'app_dev' });
    try {
      assert.equal((await state())!['appKey'], 'app_dev');
    } finally {
      delete process.env['DWELL_ENV_WINS'];
      delete process.env['DWELL_URL'];
      delete process.env['DWELL_APP_KEY'];
    }
    assert.equal((await state())!['appKey'], 'app_live');
  });
});
