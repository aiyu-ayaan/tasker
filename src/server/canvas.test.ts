/** Canvas pages: what lies on them, who may draw, and that nothing of it gets lost on the way. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Hono } from 'hono';
import { canvasText, packPoints, paperId, readItem, unpackPoints, type CanvasItem } from '../shared/canvas.js';
import type { ChangeEvent } from '../shared/events.js';
import { importKey, newKey, sealText } from '../shared/sealed.js';
import { heard, type Viewer } from './access.js';
import type { User } from './auth.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus, type Audience } from './events.js';
import { exportProject, importProject, parseRows, rowsToJson } from './projectArchive.js';
import { dataRoutes } from './routes.js';
import { addUser, signedIn } from './testing.js';

const dir = mkdtempSync(join(tmpdir(), 'tasker-canvas-'));
const opened: DbCtx[] = [];
after(() => {
  for (const c of opened) c.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

type Any = Record<string, any>;
let ctx: DbCtx;
let bob: User;
let me: User;
let anna: Hono;
let asBob: Hono;
let guest: Hono;
let project: Any;
let canvas: Any;
let events: [ChangeEvent, Audience][];
let n = 0;

const send = async (app: Hono, method: string, path: string, body?: unknown): Promise<{ status: number; body: Any }> => {
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: (await res.json().catch(() => null)) as Any };
};
const mk = async (kind: string, input: unknown): Promise<Any> => {
  const res = await send(anna, 'POST', `/kind/${kind}`, input);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
};
const id = (c: string): string => `i${c.repeat(12)}`;
const ink: CanvasItem = { t: 'ink', z: 1, tool: 'pen', color: '', size: 3, ...packPoints([{ x: 1, y: 2, w: 0.5 }, { x: 4.5, y: -2, w: 1 }]) };
const words = (text: string, y = 0): CanvasItem => ({ t: 'text', z: 2, x: 0, y, w: 100, h: 20, text, color: '', size: 16 });
const row = (c: string, item: CanvasItem | null) => ({ id: id(c), data: item && JSON.stringify(item) });
const draw = (body: unknown, app = anna, note = canvas) => send(app, 'POST', `/canvas/${note['id']}`, body);
const items = async (note = canvas): Promise<Any[]> => (await send(anna, 'GET', `/canvas/${note['id']}`)).body['items'];

beforeEach(async () => {
  ctx = createDbCtx(join(dir, `c${n++}.db`));
  opened.push(ctx);
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  const bus = new EventBus();
  me = addUser(ctx, 'anna');
  bob = addUser(ctx, 'bob');
  const routes = dataRoutes(ctx, bus);
  [anna, asBob, guest] = [signedIn(me, routes), signedIn(bob, routes), routes];
  project = await mk('project', { name: 'Garden' });
  canvas = await mk('note', { projectId: project['id'], title: 'Sketch', type: 'canvas' });
  events = [];
  bus.subscribe((e, to) => events.push([e.event, to]));
});

describe('a canvas', () => {
  it('keeps items one by one, and its words as the text of the page', async () => {
    assert.equal(canvas['type'], 'canvas');
    assert.equal((await draw({ items: [row('a', ink), row('b', words('Beds'))], text: 'Beds' })).status, 200);
    assert.deepEqual((await items()).map((i) => i['id']).sort(), [id('a'), id('b')]);
    assert.deepEqual(events.map(([e]) => e.type), ['upsert', 'canvas']);
    const { notes } = (await send(anna, 'GET', '/bootstrap')).body;
    assert.deepEqual([notes[0].desc, notes[0].type, notes[0].version], ['Beds', 'canvas', 1]);

    await draw({ items: [row('a', null), row('b', words('Paths'))] });
    assert.deepEqual(await items(), [row('b', words('Paths'))]);
  });

  it('refuses what is no item, all of it, and items of another canvas', async () => {
    assert.equal((await draw({ items: [row('a', ink), { id: id('b'), data: '{"t":"script"}' }] })).status, 400);
    assert.equal((await draw({ items: [row('a', { ...words(''), src: 'x', t: 'image' } as never)] })).status, 400);
    assert.deepEqual(await items(), []);
    const other = await mk('note', { projectId: project['id'], type: 'canvas' });
    await draw({ items: [row('a', ink)] }, anna, other);
    assert.equal((await draw({ items: [row('a', words('mine'))] })).status, 400);
    await draw({ items: [row('a', null)] });
    assert.deepEqual(await items(other), [row('a', ink)]);
  });

  it('is only for canvases, whose text cannot be changed by itself', async () => {
    const page = await mk('note', { projectId: project['id'], desc: 'x' });
    assert.equal(page['type'], 'page');
    assert.equal((await draw({ items: [] }, anna, page)).status, 404);
    const patch = (changes: unknown) => send(anna, 'PATCH', `/kind/note/${canvas['id']}`, { version: 1, changes });
    assert.equal((await patch({ desc: 'y' })).status, 400);
    // Not a field that can be changed, so it is left out.
    assert.equal((await patch({ title: 'z', type: 'page' })).body['type'], 'canvas');
  });

  it('follows who may see and edit the page, also for guests', async () => {
    const share = (role: string) => send(anna, 'PUT', `/share/${canvas['id']}`, { level: 'everyone', role });
    for (const app of [asBob, guest]) assert.notEqual((await send(app, 'GET', `/canvas/${canvas['id']}`)).status, 200);
    await share('view');
    for (const app of [asBob, guest]) {
      assert.equal((await send(app, 'GET', `/canvas/${canvas['id']}`)).status, 200);
      assert.notEqual((await draw({ items: [row('a', ink)] }, app)).status, 200);
    }
    await share('edit');
    events = [];
    for (const app of [asBob, guest]) assert.equal((await draw({ items: [row('a', ink)] }, app)).status, 200);
    const hears = (who: Viewer, file: Any | null) => events.flatMap(([e, to]) => heard(ctx, who, file && file['id'], e, to) ?? []).filter((e) => e.type === 'canvas').length;
    const beside = await mk('note', { projectId: project['id'] });
    await send(anna, 'PUT', `/share/${beside['id']}`, { level: 'everyone', role: 'view' });
    assert.deepEqual([hears(me, null), hears(null, canvas), hears(null, beside)], [2, 2, 0]);
  });

  it('sends many items as news without them', async () => {
    const pts = packPoints(Array.from({ length: 9000 }, (_, i) => ({ x: i * 50, y: i % 2 ? 900 : 0, w: 1 })));
    await draw({ items: [row('a', { ...ink, ...pts } as CanvasItem)] });
    assert.deepEqual(events[0]?.[0], { type: 'canvas', noteId: canvas['id'] });
  });

  it('comes back from the trash with all that lay on it, alone, below a page and with its project', async () => {
    const parent = await mk('note', { projectId: project['id'], title: 'Above' });
    const below = await mk('note', { projectId: project['id'], parentId: parent['id'], type: 'canvas' });
    await draw({ items: [row('a', ink)] });
    await draw({ items: [row('b', ink)] }, anna, below);
    for (const [kind, x] of [['note', canvas], ['note', parent], ['project', project]] as const) {
      assert.equal((await send(anna, 'DELETE', `/kind/${kind}/${x['id']}`)).status, 200);
      const [entry] = ctx.sqlite.prepare('SELECT id FROM trash').all() as Any[];
      assert.equal((await send(anna, 'POST', `/trash/${entry!['id']}/restore`)).status, 200);
      assert.deepEqual([(await items()).length, (await items(below)).length], [1, 1], kind);
    }
  });

  it('takes only sealed items in an encrypted project', async () => {
    const key = await importKey(newKey());
    ctx.sqlite.prepare('UPDATE project SET sealed = 1 WHERE id = ?').run(project['id']);
    assert.notEqual((await draw({ items: [row('a', ink)] })).status, 200);
    const seal = (s: string) => sealText(key, project['id'], s);
    assert.equal((await draw({ items: [{ id: id('a'), data: await seal(JSON.stringify(ink)) }], text: await seal('ä'.repeat(190_000)) })).status, 200);
    assert.ok((await items())[0]!['data'].startsWith('tsk1.'));
  });

  it('goes through the archive: open, encrypted, and from before there were canvases', async () => {
    const task = await mk('task', { projectId: project['id'], title: 'Dig' });
    const card: CanvasItem = { t: 'card', z: 3, x: 0, y: 0, w: 200, h: 60, to: `$${task['ref']}` };
    const link: CanvasItem = { ...card, to: `/s/${canvas['id']}` };
    await draw({ items: [row('a', ink), row('b', card), row('c', link)] });
    const { rows } = await exportProject(ctx, project['id']);
    for (const sealed of [0, 1]) {
      const copy = parseRows(rowsToJson(rows));
      for (const p of copy['project']!) p['sealed'] = sealed;
      const made = await importProject(ctx, me.id, copy, async () => null);
      const again = (await exportProject(ctx, made)).rows;
      const got = again['canvas_item']!.map((r) => readItem(String(r['data']))!).sort((a, b) => a.t.localeCompare(b.t));
      const to = got.flatMap((i) => (i.t === 'card' ? [i.to] : [])).sort();
      assert.deepEqual(to, [`$${again['task']![0]!['ref']}`, `/s/${again['note']![0]!['id']}`].sort());
      assert.deepEqual(got.at(-1), ink);
      if (sealed) assert.ok(!(ctx.sqlite.prepare('SELECT data FROM canvas_item WHERE note_id = ?').pluck().all(again['note']![0]!['id']) as string[]).some((d) => d.includes('"t"')));
    }
    const old = JSON.parse(rowsToJson(rows)) as Any;
    const holder = 'rows' in old ? old['rows'] : old;
    delete holder['canvas_item'];
    for (const r of holder['note']) delete r['type'];
    const made = await importProject(ctx, me.id, parseRows(JSON.stringify(old)), async () => null);
    assert.equal(ctx.sqlite.prepare('SELECT type FROM note WHERE project_id = ?').pluck().get(made), 'page');
  });
});

describe('the burnup log', () => {
  it('is left alone by strokes and by reading, which cannot change it', async () => {
    const milestone = await mk('milestone', { projectId: project['id'], title: 'Spring' });
    await mk('task', { projectId: project['id'], milestoneId: milestone['id'], title: 'Dig' });
    ctx.sqlite.prepare('DELETE FROM milestone_log').run();
    const logged = (): unknown => ctx.sqlite.prepare('SELECT COUNT(*) FROM milestone_log').pluck().get();
    assert.equal((await draw({ items: [row('a', ink), row('b', words('Beds'))], text: 'Beds' })).status, 200);
    assert.equal((await items()).length, 2);
    assert.equal(logged(), 0);
    await mk('task', { projectId: project['id'], milestoneId: milestone['id'], title: 'Sow' });
    assert.notEqual(logged(), 0);
  });
});

describe('the items', () => {
  it('keeps the points of a stroke to a hundredth', () => {
    const points = [{ x: 10.004, y: -3, w: 0 }, { x: 10.31, y: 5.556, w: 0.333 }, { x: -1e6, y: 0, w: 2 }];
    assert.deepEqual(unpackPoints(packPoints(points)), [{ x: 10, y: -3, w: 0 }, { x: 10.31, y: 5.56, w: 0.33 }, { x: -1e6, y: 0, w: 1 }]);
  });

  it('reads the words from top to bottom, with references and pictures', () => {
    const at = { z: 0, x: 0, w: 1, h: 1 };
    assert.equal(
      canvasText([words('second', 50), { ...at, t: 'card', y: 90, to: '$142' }, { ...at, t: 'image', y: 70, src: '/api/bilder/b1' }, ink, words('first', 1)]),
      'first\n\nsecond\n\n![](/api/bilder/b1)\n\n$142',
    );
  });

  it('has a valid id for the paper of every page', () => assert.match(paperId(String(canvas['id'])), /^i[\w-]{12}$/));
});
