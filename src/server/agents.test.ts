/** What the holder of a token may do: nothing until the person allows it, and never more than that. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, mkdirSync, cpSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { PRESETS, presetOf, tidy, type AgentRequest, type AgentSettings, type Cap } from '../shared/agents.js';
import type { Envelope } from '../shared/events.js';
import { buildApp } from './app.js';
import { createSession, SESSION_COOKIE, type User } from './auth.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus, type Audience } from './events.js';
import { folderStore, useImageStore } from './imageStore.js';
import { addUser } from './testing.js';
import { createToken } from './tokens.js';

const dir = mkdtempSync(join(tmpdir(), 'tasker-agents-'));
const opened: DbCtx[] = [];
after(() => {
  for (const c of opened) c.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

type Any = Record<string, any>;
let ctx: DbCtx;
let app: ReturnType<typeof buildApp>;
let anna: User;
let cookie: string;
let agent: { id: string; token: string };
let heard: { envelope: Envelope; to: Audience }[];

const cookieOf = (u: User): string => `${SESSION_COOKIE}=${createSession(ctx, u.id, false).token}`;

beforeEach(() => {
  ctx = createDbCtx(join(dir, `a${opened.length}.db`));
  opened.push(ctx);
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  useImageStore(ctx, folderStore(join(dir, `store${opened.length}`)));
  const bus = new EventBus();
  heard = [];
  bus.subscribe((envelope, to) => heard.push({ envelope, to }));
  app = buildApp(ctx, bus, {});
  anna = addUser(ctx, 'anna');
  cookie = cookieOf(anna);
  agent = createToken(ctx, anna.id, 'Claude');
});

const request = async (method: string, path: string, body: unknown, headers: Record<string, string>) => {
  const res = await app.request(`https://tasker.example${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as Any };
};
/** As the person, in the browser. */
const me = (method: string, path: string, body?: unknown, as = cookie) => request(method, `/api${path}`, body, { cookie: as });
const bearer = () => ({ authorization: `Bearer ${agent.token}` });
/** As the bridge for encrypted projects. */
const bridge = (method: string, path: string, body?: unknown) => request(method, `/mcp/api${path}`, body, bearer());
const rpc = async (method: string, params: unknown) => (await request('POST', '/mcp', { jsonrpc: '2.0', id: 1, method, params }, bearer())).body['result'] as Any;
const tool = async (name: string, args: Any = {}) => {
  const r = await rpc('tools/call', { name, arguments: args });
  return { error: !!r['isError'], text: r['content'][0].text as string };
};
const ok = async (name: string, args: Any = {}): Promise<Any> => {
  const r = await tool(name, args);
  assert.ok(!r.error, `${name}: ${r.text}`);
  return JSON.parse(r.text);
};
const mk = async (kind: string, fields: Any): Promise<Any> => {
  const r = await me('POST', `/kind/${kind}`, fields);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
};
const settings = async () => (await me('GET', '/agents')).body as unknown as AgentSettings;
const allow = async (grants: Record<string, readonly Cap[] | null>, more: Any = {}) => {
  const r = await me('PATCH', `/agents/${agent.id}`, { grants, ...more });
  assert.equal(r.status, 200, JSON.stringify(r.body));
};
const snapshot = (): string =>
  JSON.stringify(
    (ctx.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[])
      .filter((t) => !['sqlite_sequence', 'api_token', 'agent_request', 'agent_grant', 'scope_log', 'session'].includes(t))
      .map((t) => [t, ctx.sqlite.prepare(`SELECT * FROM "${t}"`).all()]),
  );

/** A project with one of everything the tools can name. */
async function secret() {
  const p = await mk('project', { name: 'Secret' });
  const at = { projectId: p['id'] };
  const task = await mk('task', { ...at, title: 'Secret task', desc: 'Secret text' });
  const milestone = await mk('milestone', { ...at, title: 'Secret milestone' });
  const release = await mk('release', { ...at, name: 'Secret 1.0' });
  const section = await mk('task', { ...at, title: 'Secret section', doc: true });
  const note = await mk('note', { ...at, title: 'Secret page' });
  const gone = await mk('task', { ...at, title: 'Secret gone' });
  assert.equal((await me('DELETE', `/kind/task/${gone['id']}`)).status, 200);
  const trash = (await me('GET', '/trash')).body['entries'][0].id as string;
  return { p, task, milestone, release, section, note, trash };
}

describe('capabilities', () => {
  it('nothing stays nothing, and anything includes reading', () => {
    assert.deepEqual(tidy([]), []);
    assert.deepEqual(tidy(['']), []);
    assert.deepEqual(tidy(['delete', 'nonsense']), ['read', 'delete']);
    assert.equal(presetOf(['read', 'create', 'edit']), 'write');
    assert.equal(presetOf(['read', 'edit']), null);
  });
});

describe('a new connection', () => {
  it('sees nothing and changes nothing, with any tool', async () => {
    const x = await secret();
    const open = await mk('project', { name: 'Open' });
    await allow({ [open['id']]: PRESETS.all });
    const [task, milestone] = [x.task['id'], x.milestone['id']];
    const p = x.p['id'];
    const calls: Record<string, Any[]> = {
      guide: [{}],
      my_access: [{}],
      list_projects: [{}],
      list_tasks: [{}, { projectId: p }, { query: 'Secret' }],
      list_items: [{ kind: 'note' }, { kind: 'project' }, { kind: 'task', projectId: 'Secret' }],
      list_archive: [{}, { projectId: p }],
      list_trash: [{}],
      project_state: [{ projectId: 'Secret' }],
      get_task: [{ task }, { task: `$${x.task['ref']}` }],
      get_item: [{ kind: 'note', id: x.note['id'] }, { kind: 'project', id: p }],
      create_task: [{ title: 'x', projectId: p }],
      update_task: [{ task, title: 'x' }],
      create_item: [{ kind: 'note', fields: { projectId: p, title: 'x' } }, { kind: 'task', fields: { projectId: open['id'], title: 'x', parentId: task } }, { kind: 'stage', fields: { releaseId: x.release['id'], name: 'x' } }],
      create_many: [{ items: [{ kind: 'note', fields: { projectId: p, title: 'x' } }] }],
      update_item: [{ kind: 'note', id: x.note['id'], append: 'x' }],
      delete_item: [{ kind: 'project', id: p }, { kind: 'task', id: task }],
      archive: [{ kind: 'milestone', id: milestone }, { kind: 'task', id: task, restore: true }],
      move_task: [{ task, projectId: open['id'] }],
      bulk_tasks: [{ tasks: [task], action: { type: 'trash' } }],
      convert: [{ id: task, to: 'duplicate' }, { id: task, to: 'milestone' }, { id: milestone, to: 'task' }],
      get_changelog: [{ releaseId: x.release['id'] }],
      restore_trash: [{ id: x.trash }],
      set_outline: [{ projectId: p, rows: [{ section: x.section['id'], level: 1 }] }],
      section_history: [{ section: x.section['id'] }],
      people: [{ projectId: p }],
      list_images: [{ projectId: p }],
      get_drawings: [{ of: task }],
      upload: [{ projectId: p, name: 'x.txt', base64: 'eA==' }],
      request_access: [{ project: 'Secret', reason: 'test' }],
    };
    const names = ((await rpc('tools/list', {}))['tools'] as Any[]).map((t) => t['name'] as string).sort();
    assert.deepEqual(Object.keys(calls).sort(), names, 'a new tool needs a line here');

    const before = snapshot();
    for (const [name, all] of Object.entries(calls)) {
      for (const args of all) {
        const { text } = await tool(name, args);
        // What the caller wrote may come back, and the names of its own requests.
        if (name !== 'my_access') assert.ok(!text.replace(/Project Secret does not exist/, '').includes('Secret'), `${name} ${JSON.stringify(args)}: ${text}`);
      }
    }
    assert.equal(snapshot(), before);
  });

  it('gets the same answer for a hidden project and for none', async () => {
    const x = await secret();
    const [hidden, none] = [await tool('list_tasks', { projectId: 'Secret' }), await tool('list_tasks', { projectId: 'Nobody' })];
    assert.equal(hidden.text.replace('Secret', 'Nobody'), none.text);
    const ask = async (project: string) => {
      const { id: _id, ...rest } = await ok('request_access', { project, reason: 'to test' });
      return rest;
    };
    assert.deepEqual(await ask('Secret'), await ask('Nobody'));
    assert.deepEqual(await ask(x.p['id']), await ask('pAAAAAAAAAAAA'));
    assert.deepEqual(await bridge('GET', `/people/${x.p['id']}`), await bridge('GET', '/people/pAAAAAAAAAAAA'));
  });

  it('cannot get past the tools: bridge, add-on routes and permissions themselves', async () => {
    const x = await secret();
    const before = snapshot();
    assert.deepEqual((await bridge('GET', '/bootstrap')).body['projects'], []);
    assert.ok(!JSON.stringify((await bridge('GET', '/bootstrap')).body).includes('Secret'));
    assert.deepEqual((await bridge('GET', '/bootstrap')).body['keys'], {});
    assert.ok(!JSON.stringify((await request('GET', '/api/bootstrap', undefined, bearer())).body).includes('Secret'));
    assert.equal((await request('PATCH', `/api/kind/task/${x.task['id']}`, { version: 1, changes: { title: 'x' } }, bearer())).status, 404);
    assert.equal((await request('POST', '/api/intake/task', { projectId: x.p['id'], title: 'x' }, bearer())).status, 404);
    for (const [method, path, body] of [
      ['GET', '/api/agents', undefined],
      ['PATCH', '/api/agents', { default: ['read'] }],
      ['PATCH', `/api/agents/${agent.id}`, { access: ['read'] }],
      ['GET', '/api/tokens', undefined],
      ['POST', '/api/tokens', { name: 'more', access: ['read'] }],
    ] as const) {
      assert.equal((await request(method, path, body, bearer())).status, 401, `${method} ${path}`);
      assert.equal((await bridge(method, path.replace('/api', ''), body)).status, 404, `bridge ${method} ${path}`);
    }
    assert.equal(snapshot(), before);
  });
});

describe('what was allowed', () => {
  it('reads only, adds only, writes, or deletes too', async () => {
    const p = await mk('project', { name: 'Shop' });
    const t = await mk('task', { projectId: p['id'], title: 'One' });
    const tries = async () => {
      const may: string[] = [];
      if (!(await tool('get_task', { task: t['id'] })).error) may.push('read');
      if (!(await tool('create_task', { projectId: 'Shop', title: 'x' })).error) may.push('create');
      if (!(await tool('update_task', { task: t['id'], prio: 1 })).error) may.push('edit');
      const other = await mk('task', { projectId: p['id'], title: 'Two' });
      const ways = [
        await tool('delete_item', { kind: 'task', id: other['id'] }),
        await tool('bulk_tasks', { tasks: [other['id']], action: { type: 'archive' } }),
        await tool('archive', { kind: 'task', id: (await mk('task', { projectId: p['id'], title: 'Three' }))['id'] }),
      ].map((r) => r.error);
      if (ways.some((e) => !e)) may.push('delete');
      return may;
    };
    for (const caps of [...Object.values(PRESETS), ['read', 'edit'] as const]) {
      await allow({ [p['id']]: caps });
      const may = await tries();
      // What is trashed cannot be archived after it, so one way is enough to count.
      assert.deepEqual(may, [...caps]);
    }
  });

  it('says what is missing and where the person gives it', async () => {
    const p = await mk('project', { name: 'Shop' });
    await allow({ [p['id']]: PRESETS.read });
    const r = await tool('create_task', { projectId: 'Shop', title: 'x' });
    assert.ok(r.error);
    assert.match(r.text, /^permission_required: create\./);
    assert.ok(r.text.includes('https://tasker.example/#agents'));
  });

  it('goes down to sub-projects, and a nearer entry wins', async () => {
    const top = await mk('project', { name: 'Top' });
    const mid = await mk('project', { name: 'Mid', parentId: top['id'] });
    await mk('project', { name: 'Low', parentId: mid['id'] });
    const names = async () => ((await ok('list_projects'))['projects'] as Any[]).map((x) => x['name']).sort();
    await allow({ [top['id']]: PRESETS.all });
    assert.deepEqual(await names(), ['Low', 'Mid', 'Top']);
    await allow({ [mid['id']]: PRESETS.none });
    assert.deepEqual(await names(), ['Top']);
    // The closed ones would go to the trash with it.
    const before = snapshot();
    assert.ok((await tool('delete_item', { kind: 'project', id: top['id'] })).error);
    assert.equal(snapshot(), before);
    // Nor does a closed one show once it is in the trash itself.
    assert.equal((await me('DELETE', `/kind/project/${mid['id']}`)).status, 200);
    assert.deepEqual((await ok('list_trash'))['entries'], []);
  });

  it('follows the default of the person, and that of the connection before it', async () => {
    await mk('project', { name: 'Shop' });
    const count = async () => (await ok('list_projects'))['projects'].length;
    assert.equal(await count(), 0);
    assert.equal((await me('PATCH', '/agents', { default: ['read'] })).status, 200);
    assert.equal(await count(), 1);
    await allow({}, { access: [] });
    assert.equal(await count(), 0);
    await allow({}, { access: null });
    assert.equal(await count(), 1);
  });

  it('never gives more than the person has', async () => {
    const bob = addUser(ctx, 'bob');
    const bobs = cookieOf(bob);
    const p = (await me('POST', '/kind/project', { name: 'Bobs' }, bobs)).body;
    // Somebody else's project cannot be allowed at all.
    assert.equal((await me('PATCH', `/agents/${agent.id}`, { grants: { [p['id']]: ['read'] } })).status, 404);
    assert.equal((await me('POST', `/share/${p['id']}/people`, { email: anna.email, role: 'view' }, bobs)).status, 200);
    await allow({ [p['id']]: PRESETS.all });
    assert.equal((await ok('list_projects'))['projects'].length, 1);
    assert.ok((await tool('create_task', { projectId: 'Bobs', title: 'x' })).error);
    // Nor another person's connection.
    assert.equal((await me('PATCH', `/agents/${agent.id}`, { access: ['read'] }, bobs)).status, 404);
  });

  it('makes projects only when it may, and may then work in them', async () => {
    const r = await tool('create_item', { kind: 'project', fields: { name: 'New' } });
    assert.match(r.text, /^permission_required: create projects/);
    await allow({}, { mayCreateProjects: true });
    heard = [];
    await ok('create_item', { kind: 'project', fields: { name: 'New' } });
    assert.ok(heard.some((h) => h.envelope.event.type === 'agents'), 'the open settings show its new right');
    const t = await ok('create_task', { projectId: 'New', title: 'x' });
    await ok('delete_item', { kind: 'task', id: t['id'] });
  });
});

describe('requests', () => {
  const only = async (): Promise<AgentRequest> => {
    const { requests } = await settings();
    assert.equal(requests.length, 1);
    return requests[0] as AgentRequest;
  };

  it('reach the person once, and a yes opens the project they choose', async () => {
    const p = await mk('project', { name: 'Shop' });
    heard = [];
    const asked = await ok('request_access', { project: 'shop', access: 'write', reason: 'log the work' });
    assert.equal(asked['state'], 'pending');
    assert.ok(asked['tellThePerson'].includes('https://tasker.example/#agents'));
    assert.equal((await ok('request_access', { project: 'Shop', access: 'write', reason: 'again' }))['id'], asked['id']);
    assert.deepEqual(heard.map((h) => [h.envelope.event.type, h.to]), [['agents', { user: anna.id }]]);

    const r = await only();
    assert.deepEqual([r.project, r.caps, r.reason, r.state], ['shop', PRESETS.write, 'log the work', 'pending']);
    assert.equal((await me('POST', `/agents/requests/${r.id}`, { approve: true })).status, 404, 'which project?');
    assert.equal((await me('POST', `/agents/requests/${r.id}`, { approve: true, projectId: p['id'], caps: ['read'] })).status, 200);
    const mine = await ok('my_access');
    assert.deepEqual(mine['projects'], [{ id: p['id'], name: 'Shop', access: 'read', may: ['read'] }]);
    assert.equal(mine['requests'][0].state, 'approved');
    assert.equal((await me('POST', `/agents/requests/${r.id}`, { approve: false })).status, 404, 'answered already');
  });

  it('a no holds for a day, open ones are few and run out', async () => {
    await ok('request_access', { project: 'Shop', reason: 'x' });
    const r = await only();
    assert.equal((await me('POST', `/agents/requests/${r.id}`, { approve: false })).status, 200);
    assert.equal((await ok('request_access', { project: 'Shop', reason: 'please' }))['state'], 'denied');
    assert.equal((await settings()).requests.length, 1);
    for (let i = 0; i < 5; i++) await ok('request_access', { project: `P${i}`, reason: 'x' });
    assert.ok((await tool('request_access', { project: 'P5', reason: 'x' })).error);
    ctx.sqlite.prepare('UPDATE agent_request SET created_at = ?').run(new Date(Date.now() - 8 * 86_400_000).toISOString());
    assert.equal((await settings()).requests.filter((x) => x.state === 'expired').length, 5);
    await ok('request_access', { project: 'P5', reason: 'x' });
  });

  it('for creating projects need no project', async () => {
    await ok('request_access', { createProjects: true, reason: 'one per repository' });
    assert.equal((await me('POST', `/agents/requests/${(await only()).id}`, { approve: true })).status, 200);
    assert.equal((await ok('my_access'))['mayCreateProjects'], true);
  });

  it('only their own person answers them, and they go with the connection', async () => {
    await ok('request_access', { project: 'Shop', reason: 'x' });
    const bobs = cookieOf(addUser(ctx, 'bob'));
    assert.equal((await me('POST', `/agents/requests/${(await only()).id}`, { approve: false }, bobs)).status, 404);
    assert.equal((await me('DELETE', `/tokens/${agent.id}`)).status, 200);
    assert.equal(ctx.sqlite.prepare('SELECT count(*) FROM agent_request').pluck().get(), 0);
  });
});

describe('project_state', () => {
  it('shows milestones under way, and what is open, asked and blocked', async () => {
    const p = await mk('project', { name: 'Shop' });
    await allow({ [p['id']]: PRESETS.read });
    const at = { projectId: p['id'] };
    const m = await mk('milestone', { ...at, title: 'Launch' });
    assert.equal((await me('PATCH', `/kind/milestone/${m['id']}`, { version: m['version'], changes: { status: 'progress' } })).status, 200);
    const parent = await mk('task', { ...at, title: 'Pay', milestoneId: m['id'], status: 'progress' });
    await mk('task', { ...at, title: 'Card', parentId: parent['id'], status: 'done' });
    await mk('task', { ...at, title: 'Which?', desc: '- ? Which bank' });
    await mk('task', { ...at, title: 'Stuck', desc: '!> no key' });
    const s = await ok('project_state', { projectId: 'Shop' });
    assert.deepEqual([s['milestones'][0].done, s['milestones'][0].total], [1, 2]);
    assert.deepEqual([s['inProgress'], s['questions'], s['blocked']].map((l) => l.map((t: Any) => t['title'])), [['Pay'], ['Which?'], ['Stuck']]);
  });
});

describe('the upgrade', () => {
  it('keeps connections from before, but they have to ask like new ones', () => {
    const old = join(dir, 'migrations');
    mkdirSync(join(old, 'meta'), { recursive: true });
    for (const f of readdirSync('db/migrations')) if (/^00([0-4]\d|5[0-3])_/.test(f)) cpSync(join('db/migrations', f), join(old, f));
    const journal = JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as { entries: { idx: number }[] };
    writeFileSync(join(old, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.idx < 54) }));
    const c = createDbCtx(join(dir, 'old.db'));
    opened.push(c);
    migrate(c.db, { migrationsFolder: old });
    c.sqlite.exec("INSERT INTO api_token (id, hash, name, hint) VALUES ('a', 'h', 'Laptop', 'tsk_')");
    migrate(c.db, { migrationsFolder: 'db/migrations' });
    assert.deepEqual(c.sqlite.prepare('SELECT access, create_projects FROM api_token').get(), { access: null, create_projects: 0 });
  });
});
