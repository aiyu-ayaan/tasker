/** Sharing: what a stranger, a guest, a viewer, an editor and the owner may each do. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Hono } from 'hono';
import type { ChangeEvent } from '../shared/events.js';
import { heard, type Viewer } from './access.js';
import { buildApp } from './app.js';
import type { User } from './auth.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus, type Audience } from './events.js';
import { dataRoutes } from './routes.js';
import { addUser, signedIn } from './testing.js';

const dir = mkdtempSync(join(tmpdir(), 'tasker-shares-'));
const opened: DbCtx[] = [];
after(() => {
  for (const c of opened) c.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

type Any = Record<string, any>;
type Who = 'anna' | 'bob' | 'carl' | 'guest';
let ctx: DbCtx;
let bus: EventBus;
let users: Record<'anna' | 'bob' | 'carl', User>;
let apps: Record<Who, Hono>;
let heardEvents: [ChangeEvent, Audience][];
let n = 0;
let project: Any;
let other: Any;
let page: Any;
let sub: Any;
let beside: Any;
let task: Any;

const send = async (who: Who, method: string, path: string, body?: unknown) => {
  const res = await apps[who].request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as Any };
};
const status = async (...args: Parameters<typeof send>): Promise<number> => (await send(...args)).status;
const mk = async (kind: string, input: unknown): Promise<Any> => {
  const res = await send('anna', 'POST', `/kind/${kind}`, input);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
};
const link = (file: Any, level: string, role = 'view') => send('anna', 'PUT', `/share/${file['id']}`, { level, role });
const invite = (file: Any, who: string, role: string) =>
  send('anna', 'POST', `/share/${file['id']}/people`, { email: `${who}@example.com`, role });
const rename = async (who: Who, note: Any, title = 'x'): Promise<number> => {
  const version = ctx.sqlite.prepare('SELECT version FROM note WHERE id = ?').pluck().get(note['id']);
  return status(who, 'PATCH', `/kind/note/${note['id']}`, { version, changes: { title } });
};
const open = (who: Who, file: Any) => send(who, 'GET', `/bootstrap?file=${file['id']}`);
const as = (who: Who): Viewer => (who === 'guest' ? null : users[who]);
/** Who gets the events since the last call, by what they have open. */
const audience = (who: Who, file: Any | null = null): ChangeEvent[] =>
  heardEvents.flatMap(([e, to]) => heard(ctx, as(who), file && (file['id'] as string), e, to) ?? []);

beforeEach(async () => {
  ctx = createDbCtx(join(dir, `s${n++}.db`));
  opened.push(ctx);
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  bus = new EventBus();
  users = { anna: addUser(ctx, 'anna'), bob: addUser(ctx, 'bob'), carl: addUser(ctx, 'carl') };
  const routes = dataRoutes(ctx, bus);
  apps = {
    anna: signedIn(users.anna, routes),
    bob: signedIn(users.bob, routes),
    carl: signedIn(users.carl, routes),
    guest: routes,
  };
  project = await mk('project', { name: 'Harbour' });
  other = await mk('project', { name: 'Secret other' });
  const in_ = { projectId: project['id'] };
  task = await mk('task', { ...in_, title: 'Secret task' });
  page = await mk('note', { ...in_, title: 'Brief', desc: `See $${task['ref']} ![x](/api/bilder/bShown)` });
  sub = await mk('note', { ...in_, title: 'Below', parentId: page['id'] });
  beside = await mk('note', { ...in_, title: 'Secret beside' });
  for (const id of ['bShown', 'bHidden']) {
    ctx.sqlite
      .prepare(`INSERT INTO image (id, project_id, hash, name, mime, width, height, size) VALUES (?, ?, ?, 'Secret image', 'image/webp', 1, 1, 1)`)
      .run(id, project['id'], id);
  }
  heardEvents = [];
  bus.subscribe((e, to) => heardEvents.push([e.event, to]));
});

describe('sharing', () => {
  it('opens a page by link for exactly those the level names', async () => {
    for (const who of ['bob', 'guest'] as const) assert.equal((await open(who, page)).status, who === 'guest' ? 401 : 404);
    await link(page, 'account');
    assert.equal((await open('bob', page)).status, 200);
    assert.equal((await open('guest', page)).status, 401);
    await link(page, 'everyone');
    assert.equal((await open('guest', page)).status, 200);
    assert.equal((await open('guest', sub)).status, 200, 'the pages below follow');
    assert.equal((await open('guest', beside)).status, 401);
    assert.equal((await open('guest', project)).status, 401);
    await link(page, 'restricted');
    assert.equal((await open('guest', page)).status, 401);
  });

  it('shows a shared page without anything around it', async () => {
    await link(page, 'everyone');
    for (const who of ['guest', 'bob'] as const) {
      const { body } = await open(who, page);
      assert.deepEqual((body['notes'] as Any[]).map((x) => x['title']).sort(), ['Below', 'Brief']);
      assert.doesNotMatch(JSON.stringify(body), /Secret|Harbour|example\.com|bHidden/);
      assert.equal(body['access'][project['id']].role, 'view');
      assert.equal(body['access'][project['id']].owner.name, 'anna');
    }
    const below = (await open('guest', sub)).body;
    assert.deepEqual((below['notes'] as Any[]).map((x) => [x['title'], x['parentId']]), [['Below', null]]);
  });

  it('serves a picture only with a page that shows it', async () => {
    await link(page, 'everyone');
    assert.notEqual(await status('guest', 'GET', '/bilder/bShown'), 401);
    assert.equal(await status('guest', 'GET', '/bilder/bHidden'), 401);
    await link(page, 'restricted');
    assert.equal(await status('guest', 'GET', '/bilder/bShown'), 401);
  });

  it('lets viewers read and editors change the text of a page, nothing more', async () => {
    await link(page, 'everyone', 'view');
    assert.equal(await rename('guest', page), 403);
    assert.equal(await rename('bob', page), 403);
    await link(page, 'everyone', 'edit');
    assert.equal(await rename('guest', page), 200);
    assert.equal(await rename('bob', sub), 200);
    assert.equal(await rename('bob', beside), 404);

    const at = { version: ctx.sqlite.prepare('SELECT version FROM note WHERE id = ?').pluck().get(sub['id']) };
    for (const who of ['bob', 'guest'] as const) {
      // What one may not see at all is "not found"; what one sees but may not do is "view only".
      const no = async (...args: Parameters<typeof send>): Promise<void> =>
        assert.ok([401, 403, 404].includes(await status(...args)), args.slice(1).join(' '));
      await no(who, 'PATCH', `/kind/note/${sub['id']}`, { ...at, changes: { parentId: null } });
      await no(who, 'PATCH', `/kind/note/${sub['id']}`, { ...at, changes: { title: 'x', parentId: beside['id'] } });
      await no(who, 'DELETE', `/kind/note/${sub['id']}`);
      await no(who, 'POST', '/steps', { steps: [{ op: 'trash', kind: 'note', id: sub['id'] }] });
      await no(who, 'GET', `/share/${page['id']}`);
      await no(who, 'PUT', `/share/${page['id']}`, { level: 'everyone', role: 'edit' });
      await no(who, 'PATCH', `/kind/task/${task['id']}`, { version: 1, changes: { title: 'x' } });
    }
    // Undo of a text change goes through steps.
    const step = { op: 'patch', kind: 'note', id: sub['id'], ...at, changes: { title: 'Back' } };
    assert.equal(await status('bob', 'POST', '/steps', { steps: [step] }), 200);
    // New pages only below the shared one, and only with an account.
    const below = { projectId: project['id'], parentId: page['id'], title: 'New' };
    assert.equal(await status('bob', 'POST', '/kind/note', below), 201);
    assert.equal(await status('guest', 'POST', '/kind/note', below), 401);
    assert.equal(await status('bob', 'POST', '/kind/note', { projectId: project['id'], title: 'New' }), 404);
    assert.equal(await status('bob', 'POST', '/kind/note', { ...below, parentId: beside['id'] }), 404);
    assert.equal(await status('bob', 'POST', '/kind/note', { ...below, projectId: other['id'] }), 404);
  });

  it('shares a project with people by email, in their lists', async () => {
    assert.equal((await invite(project, 'nobody', 'view')).status, 400);
    assert.equal((await invite(project, 'anna', 'view')).status, 400);
    assert.equal((await invite(project, 'BOB', 'view')).status, 200);
    const boot = (await send('bob', 'GET', '/bootstrap')).body;
    assert.deepEqual((boot['projects'] as Any[]).map((p) => p['name']), ['Harbour']);
    assert.deepEqual(boot['access'][project['id']], { role: 'view', owner: { name: 'anna', avatar: '🙂' } });
    assert.deepEqual((await send('anna', 'GET', '/bootstrap')).body['shared'], [project['id']]);
    assert.deepEqual((await send('carl', 'GET', '/bootstrap')).body['projects'], []);

    const patch = (who: Who, kind: string, id: unknown, changes: Any) => status(who, 'PATCH', `/kind/${kind}/${id}`, { version: 1, changes });
    assert.equal(await patch('bob', 'task', task['id'], { title: 'x' }), 403);
    assert.equal(await status('bob', 'POST', '/kind/task', { projectId: project['id'], title: 'x' }), 403);
    assert.equal(await status('bob', 'POST', '/duplicate', { id: task['id'] }), 403);

    await invite(project, 'bob', 'edit');
    assert.equal(await patch('bob', 'task', task['id'], { title: 'x' }), 200);
    const mine = await send('bob', 'POST', '/kind/task', { projectId: project['id'], title: 'Mine' });
    assert.equal(mine.status, 201);
    const gone = await send('bob', 'DELETE', `/kind/task/${mine.body['id']}`);
    assert.equal(gone.status, 200, 'editors may delete what is inside');
    assert.equal(await status('bob', 'DELETE', `/trash/${gone.body['trashId']}`), 403, 'but not for good');
    assert.equal(await status('bob', 'POST', `/trash/${gone.body['trashId']}/restore`), 200);
    for (const res of [
      await status('bob', 'DELETE', `/kind/project/${project['id']}`),
      await status('bob', 'POST', '/steps', { steps: [{ op: 'trash', kind: 'project', id: project['id'] }] }),
      await status('bob', 'GET', `/share/${project['id']}`),
      await status('bob', 'POST', `/share/${project['id']}/people`, { email: 'carl@example.com', role: 'view' }),
      await status('bob', 'POST', '/godot/refine', { taskId: task['id'], mode: 'rewrite' }),
    ]) {
      assert.equal(res, 403);
    }
    assert.deepEqual((await send('bob', 'GET', '/trash')).body['entries'], []);
  });

  it('never mixes projects of different owners', async () => {
    await invite(project, 'bob', 'edit');
    const own = (await send('bob', 'POST', '/kind/project', { name: 'Bobs' })).body;
    const version = ctx.sqlite.prepare('SELECT version FROM task WHERE id = ?').pluck().get(task['id']);
    assert.equal(await status('bob', 'POST', '/move', { id: task['id'], version, projectId: own['id'] }), 403);
    const t = (await send('bob', 'POST', '/kind/task', { projectId: own['id'], title: 'Mine' })).body;
    assert.equal(await status('bob', 'PATCH', `/kind/task/${t['id']}`, { version: t['version'], changes: { deps: [task['id']] } }), 403);
  });

  it('gives a guest a project to look at, with editable notes at most', async () => {
    await link(project, 'everyone', 'edit');
    const { body } = await open('guest', project);
    assert.equal((body['tasks'] as Any[]).length, 1);
    assert.doesNotMatch(JSON.stringify(body), /Secret other|example\.com/);
    assert.equal(await rename('guest', beside), 200);
    assert.equal(await status('guest', 'PATCH', `/kind/task/${task['id']}`, { version: 1, changes: { title: 'x' } }), 401);
    for (const path of ['/bootstrap', '/archive', '/trash', '/settings', '/bilder', '/events', `/graph/${task['id']}`]) {
      assert.equal(await status('guest', 'GET', path), 401, path);
    }
    assert.equal(await status('bob', 'PATCH', `/kind/task/${task['id']}`, { version: 1, changes: { title: 'x' } }), 200, 'with an account');
    assert.deepEqual((await send('bob', 'GET', '/bootstrap')).body['projects'], [], 'the link alone puts nothing in the lists');
  });

  it('lists single shared pages, and lets people leave', async () => {
    await invite(page, 'bob', 'edit');
    await invite(page, 'carl', 'view');
    const boot = (await send('bob', 'GET', '/bootstrap')).body;
    assert.deepEqual(boot['projects'], []);
    assert.deepEqual(boot['sharedNotes'], [{ id: page['id'], title: 'Brief', icon: '', role: 'edit', owner: 'anna' }]);
    assert.equal(await status('bob', 'DELETE', `/share/${page['id']}/people/${users.carl.id}`), 404);
    assert.equal(await status('bob', 'DELETE', `/share/${page['id']}/people/${users.bob.id}`), 200);
    assert.equal((await open('bob', page)).status, 404);
    const info = (await send('anna', 'DELETE', `/share/${page['id']}/people/${users.carl.id}`)).body;
    assert.deepEqual(info['people'], []);
    assert.equal((await open('carl', page)).status, 404);
  });

  it('names the people of a project to those in it, without email', async () => {
    const child = await mk('project', { name: 'Child', parentId: project['id'] });
    const people = (who: Who, file: Any) => send(who, 'GET', `/people/${file['id']}`);
    await invite(project, 'bob', 'view');
    await invite(child, 'carl', 'edit');
    const person = (name: string) => ({ id: `u_${name}`, name, avatar: '🙂' });
    assert.deepEqual((await people('bob', project)).body, { people: [person('anna'), person('bob')] });
    assert.deepEqual((await people('carl', child)).body, { people: [person('anna'), person('bob'), person('carl')] });
    assert.equal((await people('carl', project)).status, 404);
    await link(page, 'everyone');
    for (const file of [page, project]) {
      assert.equal((await people('carl', file)).status, 404, 'a shared page does not name them');
      assert.equal((await people('guest', file)).status, 401);
    }
  });

  it('says where else something is open', async () => {
    await link(project, 'account');
    await invite(page, 'bob', 'view');
    const info = (await send('anna', 'GET', `/share/${sub['id']}`)).body;
    assert.deepEqual([info['level'], info['people']], ['restricted', []]);
    assert.deepEqual((info['inherited'] as Any[]).map((x) => x['title']), ['Brief', 'Harbour']);
    assert.equal(await status('anna', 'GET', `/share/${task['id']}`), 404, 'only projects and pages');
  });

  it('sends each listener only what it may see', async () => {
    await link(page, 'everyone', 'edit');
    await invite(project, 'carl', 'view');
    heardEvents = [];

    await rename('anna', beside);
    assert.deepEqual(audience('guest', page), []);
    assert.equal(audience('carl').length, 1);
    assert.deepEqual(audience('bob'), []);
    heardEvents = [];

    await rename('anna', sub, 'Fresh');
    assert.deepEqual(audience('guest', page).map((e) => (e.type === 'upsert' ? (e.object as Any)['title'] : e.type)), ['Fresh']);
    heardEvents = [];

    // A private task that waits for one in the shared project mentions both.
    const priv = await mk('task', { projectId: other['id'], title: 'Private' });
    heardEvents = [];
    await send('anna', 'PATCH', `/kind/task/${priv['id']}`, { version: priv['version'], changes: { deps: [task['id']] } });
    assert.equal(heardEvents.length, 1);
    assert.deepEqual(audience('carl'), []);
    assert.equal(audience('anna').length, 1);
    heardEvents = [];

    // Taking access away reaches those who lose it, and nothing after that does.
    await link(page, 'restricted');
    await send('anna', 'DELETE', `/share/${project['id']}/people/${users.carl.id}`);
    assert.ok(audience('guest', page).every((x) => x.type === 'access') && audience('guest', page).length > 0);
    assert.deepEqual(audience('carl').map((x) => x.type), ['access']);
    heardEvents = [];
    await rename('anna', page);
    assert.deepEqual([...audience('guest', page), ...audience('carl')], []);
  });

  it('keeps sharing through the trash, and shows nothing while in it', async () => {
    await link(project, 'everyone');
    await invite(project, 'bob', 'edit');
    const { trashId } = (await send('anna', 'DELETE', `/kind/project/${project['id']}`)).body;
    assert.equal((await open('guest', project)).status, 401);
    assert.deepEqual((await send('bob', 'GET', '/bootstrap')).body['projects'], []);
    assert.equal(await status('bob', 'POST', `/trash/${trashId}/restore`), 404);
    assert.equal(await status('anna', 'POST', `/trash/${trashId}/restore`), 200);
    assert.equal((await open('guest', project)).status, 200);
  });
});

describe('guests over HTTP', () => {
  it('reach only shared things, not too often, and nothing is indexed', async () => {
    const app = buildApp(ctx, bus);
    const at = { 'x-forwarded-for': '10.9.9.9', 'content-type': 'application/json' };
    const get = async (path: string) => app.request(path, { headers: at });
    assert.equal((await get(`/api/bootstrap?file=${page['id']}`)).status, 401);
    await link(page, 'everyone', 'edit');
    const res = await get(`/api/bootstrap?file=${page['id']}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('x-robots-tag') ?? '', /noindex/);
    for (const path of ['/api/bootstrap', '/api/me', '/api/tokens', '/api/users', '/api/status', '/api/settings']) {
      assert.equal((await get(path)).status, 401, path);
    }
    const write = () => app.request(`/api/kind/note/${page['id']}`, { method: 'PATCH', headers: at, body: '{"version":999,"changes":{"title":"x"}}' });
    assert.equal((await write()).status, 409);
    let last = 0;
    for (let i = 0; i < 120; i++) last = (await write()).status;
    assert.equal(last, 429);
  });
});

describe('sub-projects', () => {
  const role = async (who: Who, id: string): Promise<number> => status(who, 'GET', `/design/stand/${id}`);
  const row = (id: string) => ctx.sqlite.prepare('SELECT version, parent_id AS parentId FROM project WHERE id = ?').get(id) as Any;
  const put = (who: Who, id: string, parentId: string | null) =>
    status(who, 'PATCH', `/kind/project/${id}`, { version: row(id)['version'], changes: { parentId } });

  it('follow the access of the projects above them, and are listed', async () => {
    const child = await mk('project', { name: 'Child', parentId: project['id'] });
    const grandchild = await mk('project', { name: 'Grandchild', parentId: child['id'] });
    const inside = await mk('note', { projectId: grandchild['id'], title: 'Deep page' });
    assert.equal(await role('bob', grandchild['id']), 404);
    await invite(project, 'bob', 'view');
    assert.equal(await role('bob', grandchild['id']), 200);
    assert.equal(await rename('bob', inside), 403);
    const boot = (await send('bob', 'GET', '/bootstrap')).body;
    assert.deepEqual(new Set(boot['projects'].map((p: Any) => p['name'])).has('Grandchild'), true);
    assert.deepEqual((await send('anna', 'GET', `/share/${grandchild['id']}`)).body['inherited'].map((x: Any) => x['id']), [project['id']]);
    // Sharing the lower one says nothing about the upper one.
    await invite(child, 'carl', 'edit');
    assert.equal(await role('carl', grandchild['id']), 200);
    assert.equal(await role('carl', project['id']), 404);
  });

  it('are placed by the owner only, and never under themselves', async () => {
    const child = await mk('project', { name: 'Child', parentId: project['id'] });
    await invite(project, 'bob', 'edit');
    assert.equal(await put('bob', child['id'], null), 403);
    assert.equal(await status('bob', 'POST', '/kind/project', { name: 'Mine', parentId: project['id'] }), 403);
    assert.equal(await status('carl', 'POST', '/kind/project', { name: 'Mine', parentId: project['id'] }), 404);
    const steps = [{ op: 'patch', kind: 'project', id: child['id'], version: row(child['id'])['version'], changes: { parentId: null } }];
    assert.equal(await status('bob', 'POST', '/steps', { steps }), 403);
    assert.equal(await put('anna', project['id'], project['id']), 400);
    assert.equal(await put('anna', project['id'], child['id']), 400);
    assert.equal(row(project['id'])['parentId'], null);
  });

  it('lose the access they had from above when moved out, and people hear of it', async () => {
    const child = await mk('project', { name: 'Child', parentId: project['id'] });
    await invite(project, 'bob', 'view');
    heardEvents.length = 0;
    assert.equal(await put('anna', child['id'], null), 200);
    assert.equal(await role('bob', child['id']), 404);
    const told = heardEvents.filter(([e]) => e.type === 'access');
    assert.ok(told.some(([e, to]) => heard(ctx, users.bob, null, e, to)));
    assert.ok(told.some(([e, to]) => heard(ctx, users.bob, child['id'], e, to)));
  });

  it('move to the top when the project above is trashed, and come back with it', async () => {
    const child = await mk('project', { name: 'Child', parentId: project['id'] });
    await invite(project, 'bob', 'view');
    const { trashId } = (await send('anna', 'DELETE', `/kind/project/${project['id']}`)).body;
    assert.equal(row(child['id'])['parentId'], null);
    assert.equal(await role('bob', child['id']), 404);
    assert.equal(await status('anna', 'POST', `/trash/${trashId}/restore`), 200);
    assert.equal(row(child['id'])['parentId'], project['id']);
  });
});

describe('a link to a project with sub-projects', () => {
  let child: Any;
  let grandchild: Any;
  let inner: Any;
  const names = async (who: Who) => (await open(who, project)).body['projects'].map((p: Any) => [p['name'], p['parentId']]).sort();
  const pick = (...ids: Any[]) => send('anna', 'PUT', `/share/${project['id']}`, { level: 'everyone', role: 'view', subs: ids.map((x) => x['id']) });

  beforeEach(async () => {
    child = await mk('project', { name: 'Dock', parentId: project['id'] });
    grandchild = await mk('project', { name: 'Crane', parentId: child['id'] });
    inner = await mk('note', { projectId: child['id'], title: 'Inside' });
    await link(project, 'everyone');
  });

  it('opens all there are when made, and none made later', async () => {
    assert.deepEqual(await names('guest'), [['Crane', child['id']], ['Dock', project['id']], ['Harbour', null]]);
    const late = await mk('project', { name: 'Late', parentId: project['id'] });
    assert.equal((await names('guest')).length, 3);
    assert.equal(await status('guest', 'GET', `/design/stand/${late['id']}`), 401);
  });

  it('opens only what is ticked, all the way down', async () => {
    await pick(grandchild);
    assert.deepEqual(await names('guest'), [['Harbour', null]]);
    assert.equal((await open('guest', child)).status, 401);
    assert.equal((await open('guest', inner)).status, 401);
    await pick(child);
    assert.deepEqual(await names('guest'), [['Dock', project['id']], ['Harbour', null]]);
    assert.equal((await open('guest', inner)).status, 200);
    // Level and role alone leave the choice as it is.
    await link(project, 'everyone');
    assert.equal((await names('guest')).length, 2);
  });

  it('gives people added by name the picked ones, also while restricted', async () => {
    await link(project, 'restricted');
    await send('anna', 'PUT', `/share/${project['id']}`, { level: 'restricted', role: 'view', subs: [child['id']] });
    await invite(project, 'bob', 'view');
    assert.equal(await status('bob', 'GET', `/design/stand/${child['id']}`), 200);
    assert.equal(await status('bob', 'GET', `/design/stand/${grandchild['id']}`), 404);
    const listed = (await send('bob', 'GET', '/bootstrap')).body['projects'].map((p: Any) => p['name']).sort();
    assert.deepEqual(listed, ['Dock', 'Harbour']);
  });

  it('shows all as picked before anything was, and gives all to the first person', async () => {
    await link(project, 'restricted');
    assert.equal((await send('anna', 'GET', `/share/${project['id']}`)).body['subs'].length, 2);
    await invite(project, 'bob', 'view');
    assert.equal(await status('bob', 'GET', `/design/stand/${grandchild['id']}`), 200);
  });

  it('is private again after one call, and only the owner makes it', async () => {
    await invite(project, 'bob', 'edit');
    assert.equal(await status('bob', 'DELETE', `/share/${project['id']}`), 403);
    const res = await send('anna', 'DELETE', `/share/${project['id']}`);
    // The pick is gone with it: all show as ticked again.
    assert.deepEqual([res.body['level'], res.body['people'], res.body['subs'].length], ['restricted', [], 2]);
    assert.equal((await open('guest', project)).status, 401);
    assert.equal((await open('bob', project)).status, 404);
  });

  it('gives lists of the link only, never the visitor’s own', async () => {
    await pick();
    assert.equal(await status('guest', 'GET', `/bilder?file=${project['id']}`), 200);
    assert.equal(await status('guest', 'GET', `/archive?file=${project['id']}`), 200);
    assert.equal(await status('guest', 'GET', '/archive'), 401);
    assert.equal(await status('guest', 'GET', `/archive?projectId=${project['id']}`), 401);
    const mine = await send('bob', 'GET', `/bilder?file=${project['id']}`);
    assert.deepEqual(mine.body['images'].map((i: Any) => i['id']).sort(), ['bHidden', 'bShown']);
    await link(page, 'everyone');
    assert.equal(await status('guest', 'GET', `/bilder?file=${page['id']}`), 404);
  });

  it('tells a listener of the ticked ones only', async () => {
    await pick(child);
    heardEvents = [];
    await mk('task', { projectId: child['id'], title: 'seen' });
    await mk('task', { projectId: grandchild['id'], title: 'unseen' });
    const got = JSON.stringify(audience('guest', project));
    assert.ok(got.includes('"seen"') && !got.includes('unseen'));
  });
});
