/** Two people on one server: neither sees nor changes anything of the other. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Hono } from 'hono';
import type { Envelope } from '../shared/events.js';
import { claim, heard as hearing, ROUTES } from './access.js';
import type { User } from './auth.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus, type Audience } from './events.js';
import { handleMcp } from './mcp.js';
import { apiFor } from './mcp.js';
import { create, loadBootstrap } from './repo.js';
import { dataRoutes } from './routes.js';
import { addUser, signedIn } from './testing.js';

const dir = mkdtempSync(join(tmpdir(), 'tasker-access-'));
const opened: DbCtx[] = [];
after(() => {
  for (const c of opened) c.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

let ctx: DbCtx;
let bus: EventBus;
let anna: User;
let bob: User;
let asAnna: Hono;
let asBob: Hono;
let heard: { envelope: Envelope; to: Audience }[];
let n = 0;

beforeEach(() => {
  ctx = createDbCtx(join(dir, `a${n++}.db`));
  opened.push(ctx);
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  bus = new EventBus();
  heard = [];
  bus.subscribe((envelope, to) => heard.push({ envelope, to }));
  anna = addUser(ctx, 'anna');
  bob = addUser(ctx, 'bob');
  const routes = dataRoutes(ctx, bus);
  asAnna = signedIn(anna, routes);
  asBob = signedIn(bob, routes);
});

type Any = Record<string, any>;
const send = async (app: Hono, method: string, path: string, body?: unknown) => {
  const form = body instanceof FormData;
  const res = await app.request(path, {
    method,
    ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
    ...(form ? {} : { headers: { 'content-type': 'application/json' } }),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as Any };
};
const mk = async (app: Hono, kind: string, input: unknown): Promise<Any> => {
  const res = await send(app, 'POST', `/kind/${kind}`, input);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
};

/** One of everything, all Anna's. */
async function fill() {
  const p = await mk(asAnna, 'project', { name: 'Secret project' });
  const in_ = { projectId: p['id'] };
  const task = await mk(asAnna, 'task', { ...in_, title: 'Secret task', desc: 'secret' });
  const old = await mk(asAnna, 'task', { ...in_, title: 'Secret archived' });
  await send(asAnna, 'POST', `/kind/task/${old['id']}/archive`);
  const milestone = await mk(asAnna, 'milestone', { ...in_, title: 'Secret milestone' });
  const release = await mk(asAnna, 'release', { ...in_, name: '1.0' });
  const made: Record<string, Any> = {
    project: p,
    task,
    milestone,
    release,
    stage: await mk(asAnna, 'stage', { releaseId: release['id'], name: 'Secret stage' }),
    heading: await mk(asAnna, 'heading', { releaseId: release['id'], title: 'Secret heading' }),
    group: await mk(asAnna, 'group', { ...in_, title: 'Secret group' }),
    mark: await mk(asAnna, 'mark', { ...in_, emoji: '🐞', name: 'Secret mark' }),
    pillar: await mk(asAnna, 'pillar', { ...in_, name: 'Secret pillar' }),
    term: await mk(asAnna, 'term', { ...in_, term: 'Secret term' }),
    catalog: await mk(asAnna, 'catalog', { ...in_, name: 'Secret catalog' }),
    note: await mk(asAnna, 'note', { ...in_, title: 'Secret note' }),
  };
  const drawing = (await send(asAnna, 'POST', '/drawings', { taskId: task['id'], name: 'Secret drawing' })).body;
  const folder = (await send(asAnna, 'POST', '/bildordner', { projectId: p['id'], name: 'Secret folder' })).body;
  const loose = (await send(asAnna, 'POST', '/bildordner', { name: 'Secret loose folder' })).body;
  ctx.sqlite
    .prepare(
      `INSERT INTO image (id, project_id, hash, name, mime, width, height, size) VALUES ('bSecret', ?, 'h', 'Secret image', 'image/webp', 1, 1, 1)`,
    )
    .run(p['id']);
  const gone = await mk(asAnna, 'project', { name: 'Secret deleted' });
  await send(asAnna, 'DELETE', `/kind/project/${gone['id']}`);
  const trash = ((await send(asAnna, 'GET', '/trash')).body['entries'] as Any[])[0] as Any;
  assert.equal(trash['title'], 'Secret deleted');
  return { p, made, task, milestone, release, drawing, folder, loose, trash, gone };
}

/** Everything in the tables that a request could have changed. */
const snapshot = (): string =>
  JSON.stringify(
    (ctx.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
      .filter((t) => t.name !== 'sqlite_sequence')
      .map((t) => [t.name, ctx.sqlite.prepare(`SELECT * FROM "${t.name}"`).all()]),
  );

describe('access', () => {
  it('knows every route, and answers nothing it does not know', async () => {
    const routes = dataRoutes(ctx, bus);
    const registered = new Set(routes.routes.filter((r) => r.method !== 'ALL').map((r) => `${r.method} ${r.path}`));
    assert.deepEqual([...registered].sort(), Object.keys(ROUTES).sort());

    routes.get('/new-route', (c) => c.json({ secret: true }));
    assert.equal((await send(signedIn(anna, routes), 'GET', '/new-route')).status, 404);
    assert.equal((await dataRoutes(ctx, bus).request('/bootstrap')).status, 401, 'nobody signed in');
  });

  it('refuses every request that names something of somebody else, and changes nothing', async () => {
    const x = await fill();
    const id = x.task['id'] as string;
    const v = { version: 1 };
    const form = new FormData();
    form.set('projekt', x.p['id'] as string);
    form.set('bild', new File(['x'], 'x.webp', { type: 'image/webp' }));
    form.set('vorschau', new File(['x'], 'x.webp', { type: 'image/webp' }));
    form.set('breite', '1');
    form.set('hoehe', '1');
    const upload = new FormData();
    upload.set('projectId', x.p['id'] as string);
    upload.set('file', new File(['x'], 'x.txt'));
    ctx.sqlite.prepare("INSERT INTO file (id, project_id, name, ext, size) VALUES ('fSecret', ?, 'Secret file', 'txt', 1)").run(x.p['id']);

    const tries: Record<string, [string, unknown?][]> = {
      'GET /changelog/:releaseId': [[`/changelog/${x.release['id']}`]],
      'GET /graph/:id': [[`/graph/${id}`]],
      'POST /ai': [['/ai', { id, action: 'improve', text: 'x' }]],
      'PUT /encryption/:projectId': [[`/encryption/${x.p['id']}`, { hold: null, key: null, texts: [] }]],
      'PUT /encryption/files/:kind/:id': [[`/encryption/files/image/bSecret`, {}]],
      'PUT /graph/:id': [[`/graph/${id}`, { nodes: {} }]],
      'GET /drawings': [[`/drawings?taskId=${id}`], [`/drawings?milestoneId=${x.milestone['id']}`]],
      'POST /drawings': [['/drawings', { taskId: id }]],
      'PATCH /drawings/:id': [[`/drawings/${x.drawing['id']}`, { ...v, changes: { name: 'x' } }]],
      'DELETE /drawings/:id': [[`/drawings/${x.drawing['id']}`]],
      'GET /zeichnungsbild': [[`/zeichnungsbild?taskId=${id}&name=Secret%20drawing`]],
      'POST /godot/refine': [['/godot/refine', { taskId: id, mode: 'rewrite' }]],
      'GET /bilder/:id': [['/bilder/bSecret'], ['/bilder/bSecret?v=klein'], ['/bilder/%62Secret']],
      'POST /bilder': [['/bilder', form]],
      'POST /bilder/:id/loeschen': [['/bilder/bSecret/loeschen']],
      'POST /bilder/:id/zurueck': [['/bilder/bSecret/zurueck']],
      'GET /files/:id': [['/files/fSecret'], ['/files/fSecret.txt'], ['/files/%66Secret.txt']],
      'POST /files': [['/files', upload]],
      'POST /bildordner': [['/bildordner', { projectId: x.p['id'], name: 'x' }], ['/bildordner', { parentId: x.loose['id'], name: 'x' }]],
      'PATCH /bildordner/:id': [[`/bildordner/${x.folder['id']}`, { name: 'x' }], [`/bildordner/${x.loose['id']}`, { name: 'x' }]],
      'DELETE /bildordner/:id': [[`/bildordner/${x.folder['id']}?inhalt=weg`], [`/bildordner/${x.loose['id']}`]],
      'POST /bildordner/einsortieren': [['/bildordner/einsortieren', { ids: ['bSecret'], folderId: null }]],
      'POST /trash/:id/restore': [[`/trash/${x.trash['id']}/restore`]],
      'DELETE /trash/:id': [[`/trash/${x.trash['id']}`]],
      'POST /trash/purge': [['/trash/purge', { ids: [x.trash['id']] }]],
      'POST /texts': [['/texts', { ids: [id], to: [] }]],
      'POST /move': [['/move', { id, ...v, parentId: null }]],
      'POST /duplicate': [['/duplicate', { id }]],
      'POST /design/gliederung': [['/design/gliederung', { projectId: x.p['id'], rows: [] }]],
      'GET /design/verlauf/:id': [[`/design/verlauf/${id}`]],
      'GET /design/stand/:projectId': [[`/design/stand/${x.p['id']}`]],
      'POST /convert': [['/convert', { id, ...v }]],
      'POST /convert-milestone': [['/convert-milestone', { id: x.milestone['id'], ...v }]],
      'POST /checklist': [['/checklist', { id, ...v }]],
      'POST /bulk': [['/bulk', { items: [{ id, ...v }], action: { type: 'trash' } }]],
      'POST /steps': [
        ['/steps', { steps: [{ op: 'patch', kind: 'task', id, ...v, changes: { title: 'x' } }] }],
        ['/steps', { steps: [{ op: 'trash', kind: 'note', id: x.made['note']?.['id'] }] }],
        ['/steps', { steps: [{ op: 'untrash', trashId: x.trash['id'] }] }],
      ],
      'POST /intake/task': [['/intake/task', { projectId: x.p['id'], title: 'x' }]],
      'DELETE /intake/task/:id': [[`/intake/task/${id}?version=1`]],
      'POST /kind/:kind': [
        ['/kind/task', { projectId: x.p['id'], title: 'x' }],
        ['/kind/stage', { releaseId: x.release['id'], name: 'x' }],
      ],
      'PATCH /kind/:kind/:id': Object.entries(x.made).map(([kind, o]) => [`/kind/${kind}/${o['id']}`, { version: o['version'], changes: {} }]),
      'DELETE /kind/:kind/:id': Object.entries(x.made).map(([kind, o]) => [`/kind/${kind}/${o['id']}`]),
      'POST /kind/:kind/:id/archive': [[`/kind/task/${id}/archive`]],
      'POST /kind/:kind/:id/restore': [[`/kind/task/${id}/restore`]],
      'GET /people/:projectId': [[`/people/${x.p['id']}`]],
      'GET /canvas/:id': [[`/canvas/${x.made['note']?.['id']}`]],
      'POST /canvas/:id': [[`/canvas/${x.made['note']?.['id']}`, { items: [] }]],
      'GET /share/:id': [[`/share/${x.p['id']}`], [`/share/${x.made['note']?.['id']}`]],
      'PUT /share/:id': [[`/share/${x.p['id']}`, { level: 'everyone', role: 'edit' }]],
      'DELETE /share/:id': [[`/share/${x.p['id']}`], [`/share/${x.made['note']?.['id']}`]],
      'POST /share/:id/people': [[`/share/${x.p['id']}/people`, { email: 'bob@example.com', role: 'edit' }]],
      'DELETE /share/:id/people/:userId': [[`/share/${x.p['id']}/people/${bob.id}`]],
    };
    const covered = Object.entries(ROUTES).filter(([, rule]) => rule !== 'self').map(([key]) => key);
    assert.deepEqual(covered.filter((key) => !tries[key]), [], 'every route with ids is tried');

    const before = snapshot();
    const events = heard.length;
    for (const [key, list] of Object.entries(tries)) {
      for (const [path, body] of list) {
        const method = key.split(' ')[0] as string;
        const res = await send(asBob, method, path, body);
        assert.equal(res.status, 404, `${method} ${path} ${JSON.stringify(res.body)}`);
      }
    }
    assert.equal(snapshot(), before);
    assert.equal(heard.length, events, 'and nobody is told of a change');

    // The same requests work for the owner, so it is not the request that is wrong.
    assert.equal((await send(asAnna, 'GET', `/changelog/${x.release['id']}`)).status, 200);
    assert.equal((await send(asAnna, 'PATCH', `/kind/task/${id}`, { ...v, changes: { title: 'New' } })).status, 200);
  });

  it('refuses a foreign id inside a request about something of one’s own', async () => {
    const x = await fill();
    const mine = await mk(asBob, 'project', { name: 'Mine' });
    const t = await mk(asBob, 'task', { projectId: mine['id'], title: 'Mine' });
    const at = { id: t['id'], version: t['version'] };
    const foreign = x.task['id'];
    const patch = (kind: string, id: unknown, changes: Any) => send(asBob, 'PATCH', `/kind/${kind}/${id}`, { version: 1, changes });

    for (const res of [
      await patch('task', t['id'], { deps: [foreign] }),
      await patch('task', t['id'], { markId: x.made['mark']?.['id'] }),
      await patch('task', t['id'], { coverImageId: 'bSecret' }),
      await patch('project', mine['id'], { labelCovers: { any: 'bSecret' } }),
      await patch('project', mine['id'], { iconImageId: 'bSecret' }),
      await send(asBob, 'POST', '/move', { ...at, parentId: foreign }),
      await send(asBob, 'POST', '/move', { ...at, projectId: x.p['id'] }),
      await send(asBob, 'POST', '/bulk', { items: [at], action: { type: 'move', target: { milestoneId: x.milestone['id'] } } }),
      await send(asBob, 'POST', '/kind/task', { projectId: mine['id'], parentId: foreign }),
    ]) {
      assert.equal(res.status, 404);
    }
  });

  it('lists only what belongs to the person asking', async () => {
    const x = await fill();
    await send(asAnna, 'PATCH', `/kind/note/${x.made['note']?.['id']}`, { version: 1, changes: { desc: '![x](/api/bilder/bSecret)' } });
    const mine = await mk(asBob, 'project', { name: 'Mine' });
    // Guessed references and pictures of somebody else in one's own text show nothing of them.
    await mk(asBob, 'note', { projectId: mine['id'], title: 'Mine', desc: `See $${x.task['ref']} ![x](/api/bilder/bSecret)` });

    for (const path of ['/bootstrap', '/archive', '/archive?q=secret', '/trash', '/bilder']) {
      const res = await send(asBob, 'GET', path);
      assert.equal(res.status, 200);
      assert.doesNotMatch(JSON.stringify(res.body).replace('/api/bilder/bSecret', ''), /secret/i, path);
    }
    const boot = (await send(asBob, 'GET', '/bootstrap')).body;
    assert.deepEqual((boot['projects'] as Any[]).map((p) => p['name']), ['Mine']);
    assert.deepEqual((boot['refStubs'] as Any[]), []);
    assert.equal((ctx.sqlite.prepare('SELECT count(*) AS n FROM image').get() as Any)['n'], 1, 'the picture is not copied over');

    const hers = (await send(asAnna, 'GET', '/bootstrap')).body;
    assert.deepEqual((hers['projects'] as Any[]).map((p) => p['name']), ['Secret project']);
    assert.equal((hers['stages'] as Any[]).length, 1);
    assert.equal((hers['drawings'] as Any[]).length, 1);
    assert.equal((await send(asAnna, 'GET', '/archive')).body['total'], 1);
    assert.equal(((await send(asAnna, 'GET', '/bilder')).body['folders'] as Any[]).length, 2);
  });

  it('tells only the owner of a change', async () => {
    const x = await fill();
    await send(asAnna, 'PATCH', '/settings', { theme: 'dark' });
    await send(asAnna, 'POST', `/trash/${x.trash['id']}/restore`);
    assert.ok(heard.length > 10);
    for (const { envelope, to } of heard) {
      assert.ok(hearing(ctx, anna, null, envelope.event, to), JSON.stringify(envelope.event));
      assert.equal(hearing(ctx, bob, null, envelope.event, to), null, JSON.stringify(envelope.event));
    }

    // And over the stream itself.
    const short = signedIn(bob, dataRoutes(ctx, bus, { streamMs: 300 }));
    const stream = Promise.resolve(short.request('/events')).then((r) => r.text());
    await new Promise((r) => setTimeout(r, 50));
    await mk(asAnna, 'task', { projectId: x.p['id'], title: 'Secret again' });
    await mk(asBob, 'project', { name: 'Hello' });
    const text = await stream;
    assert.doesNotMatch(text, /Secret/);
    assert.match(text, /Hello/);
  });

  it('keeps settings apart, and leaves those of the server to the administrator', async () => {
    await send(asAnna, 'PATCH', '/settings', { theme: 'dark', velocity: 20 });
    assert.equal((await send(asBob, 'GET', '/settings')).body['theme'], 'system');
    assert.equal((await send(asBob, 'PATCH', '/settings', { theme: 'light' })).body['velocity'], 8);
    assert.equal((await send(asBob, 'PATCH', '/settings', { imageMaxKb: 5000 })).status, 403);
    assert.equal((await send(asAnna, 'PATCH', '/settings', { imageMaxKb: 900 })).status, 200);
    assert.equal((await send(asBob, 'GET', '/settings')).body['imageMaxKb'], 900);
  });

  it('undoes a permanent deletion, but only with the rows it gave out', async () => {
    const x = await fill();
    const mine = await mk(asBob, 'project', { name: 'Mine' });
    const t = await mk(asBob, 'task', { projectId: mine['id'], title: 'Mine' });
    const trashId = (await send(asBob, 'DELETE', `/kind/task/${t['id']}`)).body['trashId'] as string;
    const step = ((await send(asBob, 'DELETE', `/trash/${trashId}`)).body['undo'] as Any[])[0] as Any;
    const row = (step['rows'] as Any[])[0] as Any;

    const forged = String(row['payload']).replaceAll(String(mine['id']), String(x.p['id']));
    assert.notEqual(forged, row['payload']);
    for (const bad of [{ ...row, payload: forged }, { ...row, sig: '' }, { ...row, title: 'x' }]) {
      const res = await send(asBob, 'POST', '/steps', { steps: [{ op: 'unpurge', rows: [bad] }] });
      assert.notEqual(res.status, 200);
    }
    assert.equal(((await send(asBob, 'GET', '/trash')).body['entries'] as Any[]).length, 0);
    assert.equal((await send(asBob, 'POST', '/steps', { steps: [step] })).status, 200);
    assert.equal((await send(asBob, 'POST', `/trash/${trashId}/restore`)).status, 200);
  });

  it('gives MCP only the projects of the token’s owner', async () => {
    const x = await fill();
    const mine = (create(ctx, 'project', { name: 'Mine' }) as { id: string }).id;
    claim(ctx, mine, bob.id);
    const call = async (name: string, args: Any = {}): Promise<{ error: boolean; text: string }> => {
      const res = await handleMcp(
        ctx,
        bob,
        apiFor(dataRoutes(ctx, bus), bob),
        new Request('http://localhost/mcp', {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
        }),
      );
      const { result } = (await res.json()) as Any;
      return { error: !!result.isError, text: result.content[0].text };
    };
    assert.doesNotMatch((await call('list_projects')).text, /Secret/);
    assert.doesNotMatch((await call('list_tasks')).text, /Secret/);
    for (const [name, args] of [
      ['get_task', { task: x.task['id'] }],
      ['get_task', { task: `$${x.task['ref']}` }],
      ['update_task', { task: x.task['id'], title: 'x' }],
      ['create_task', { projectId: x.p['id'], title: 'x' }],
      ['create_task', { projectId: mine, title: 'x', markId: x.made['mark']?.['id'] }],
      ['create_task', { projectId: mine, title: 'x', deps: [x.task['id']] }],
    ] as [string, Any][]) {
      assert.equal((await call(name, args)).error, true, name + JSON.stringify(args));
    }
    assert.equal((await call('create_task', { projectId: mine, title: 'Works' })).error, false);
    assert.equal(loadBootstrap(ctx, [mine]).tasks.length, 1);
  });
});
