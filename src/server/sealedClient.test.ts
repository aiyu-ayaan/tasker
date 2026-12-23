/** The client in encrypted projects: its own `api` against the real routes. The app sees plain text, the server none. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { Hono } from 'hono';
import type { Milestone, Project, Task } from '../shared/model.js';
import { newKey } from '../shared/sealed.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus } from './events.js';
import { dataRoutes } from './routes.js';
import { addUser, signedIn } from './testing.js';

const saved = new Map<string, string>();
Object.assign(globalThis, {
  location: { pathname: '/' },
  localStorage: {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, v),
  },
});
const { api } = await import('../client/api.js');
const { sealer, Sealer } = await import('../client/sealer.js');
const keyring = await import('../client/keyring.js');
const { checklistToSubtasks, deleteDrawing } = await import('../client/sealedWork.js');

const dir = mkdtempSync(join(tmpdir(), 'tasker-sealed-client-'));
const realFetch = globalThis.fetch;
let ctx: DbCtx;
let anna: string;
let project: Project;
let other: Project;
/** Everything that went over the wire, both ways. */
let wire = '';

const dump = (): string =>
  (ctx.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[])
    .map((t) => JSON.stringify(ctx.sqlite.prepare(`SELECT * FROM "${t}"`).all()))
    .join();
const hidden = (...words: string[]): void => {
  for (const w of words) assert.ok(!wire.includes(w) && !dump().includes(w), `${w} is readable`);
};

before(async () => {
  ctx = createDbCtx(join(dir, 'c.db'));
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  const user = addUser(ctx, 'anna');
  anna = user.id;
  const app = new Hono();
  app.route('/api', signedIn(user, dataRoutes(ctx, new EventBus())));
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    const res = await app.request(path, init);
    wire += `${String(init?.body ?? '')}\n${await res.clone().text()}\n`;
    return res;
  }) as typeof fetch;
  await keyring.createAccountKey(anna);
});
after(() => {
  globalThis.fetch = realFetch;
  ctx.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  project = await api.create<Project>('project', { name: 'P' });
  other = await api.create<Project>('project', { name: 'Open' });
  await keyring.keepProjectKey(anna, project.id, newKey());
  ctx.sqlite.prepare('UPDATE project SET sealed = 1 WHERE id = ?').run(project.id);
  ctx.sqlite.prepare('DELETE FROM mark WHERE project_id = ?').run(project.id);
  ctx.sqlite.prepare("UPDATE project SET name = '' WHERE id = ?").run(project.id);
  ctx.sqlite.prepare(`UPDATE "group" SET title = '' WHERE project_id = ?`).run(project.id);
  await api.bootstrap();
  wire = '';
});

describe('the client in an encrypted project', () => {
  it('writes and reads every kind of thing, and none of it is readable on the way or stored', async () => {
    const projectId = project.id;
    const task = await api.create<Task>('task', { projectId, title: 'xTitle', desc: 'xDesc **bold**', tags: ['xzebra', 'xape'] });
    assert.deepEqual([task.title, task.desc, task.tags], ['xTitle', 'xDesc **bold**', ['xape', 'xzebra']]);
    const ms = await api.create<Milestone>('milestone', { projectId, title: 'xMile' });
    const release = await api.create<{ id: string; name: string }>('release', { projectId, name: 'x1.0' });
    await api.create('stage', { releaseId: release.id, name: 'xStage' });
    await api.create('heading', { releaseId: release.id, title: 'xHeading' });
    await api.create('note', { projectId, title: 'xNote', desc: 'xPage', icon: '👩‍🚀' });
    await api.create('term', { projectId, term: 'xZulu', desc: 'xLast' });
    await api.create('term', { projectId, term: 'xAlpha', desc: 'xFirst' });
    const columns = [{ id: 'c', name: 'xColumn', type: 'number' }];
    await api.create('catalog', { projectId, name: 'xCatalog', columns, rows: [{ id: 'r', cells: { c: 987654.25 } }] });
    const drawing = await api.addDrawing({ kind: 'task', id: task.id }, 'xDrawing');
    const scene = { elements: [{ id: 'e', text: 'xShape' }], files: {} };
    await api.saveDrawing(drawing.id, drawing.version, { scene, svg: '<svg>xShape</svg>' } as never);

    const boot = await api.bootstrap();
    assert.equal(boot.milestones.find((m) => m.id === ms.id)?.title, 'xMile');
    assert.deepEqual(boot.terms.map((t) => t.term), ['xAlpha', 'xZulu']);
    assert.equal(boot.catalogs[0]?.columns[0]?.name, 'xColumn');
    assert.equal(boot.catalogs[0]?.rows[0]?.cells['c'], 987654.25);
    assert.equal(boot.notes[0]?.icon, '👩‍🚀');
    assert.equal(boot.stages.find((s) => s.name === 'xStage')?.releaseId, release.id);
    assert.deepEqual((await api.drawings({ kind: 'task', id: task.id })).drawings[0]?.scene, scene);
    hidden('xTitle', 'xDesc', 'xape', 'xzebra', 'xMile', 'x1.0', 'xStage', 'xHeading', 'xNote', 'xPage', 'xZulu', 'xLast', 'xColumn', 'xCatalog', '987654', 'xDrawing', 'xShape');
  });

  it('changes, and brings back what was changed, deleted or removed for good', async () => {
    const task = await api.create<Task>('task', { projectId: project.id, title: 'xBefore', tags: ['xa'] });
    const now = await api.patch<Task>('task', task.id, task.version, { title: 'xAfter' });
    assert.equal(now.title, 'xAfter');
    await assert.rejects(api.patch('task', task.id, task.version, { title: 'xLate' }), (e: { current: Task }) => e.current.title === 'xAfter');
    const { undo } = await api.bulk([{ id: task.id, version: now.version }], { type: 'tag', tag: 'xb', add: true });
    const read = async (): Promise<Task | undefined> => (await api.bootstrap()).tasks.find((t) => t.id === task.id);
    assert.deepEqual((await read())?.tags, ['xa', 'xb']);
    await api.steps(undo);
    assert.deepEqual((await read())?.tags, ['xa']);
    const { trashId } = await api.remove('task', task.id);
    assert.equal((await api.trash()).entries.find((e) => e.id === trashId)?.title, 'xAfter');
    const purged = await api.purgeTrash(trashId);
    await api.steps(purged.undo);
    await api.restoreTrash(trashId);
    assert.equal((await read())?.title, 'xAfter');
    hidden('xBefore', 'xAfter', 'xLate', 'xa"', 'xb"');
  });

  const taskNow = async (id: string): Promise<Task> => (await api.bootstrap()).tasks.find((t) => t.id === id) as Task;

  it('makes subtasks of a checklist, and one undo brings the text back', async () => {
    const desc = '- [ ] xOne\n  - xDetail\n- [x] xDone\n- [ ] xTwo';
    const task = await api.create<Task>('task', { projectId: project.id, title: 'xParent', desc });
    const { count, undo } = await checklistToSubtasks(task);
    assert.equal(count, 2);
    const { tasks } = await api.bootstrap();
    const kids = tasks.filter((t) => t.parentId === task.id);
    assert.deepEqual(kids.map((k) => k.title).sort(), ['xOne', 'xTwo']);
    assert.match(kids.find((k) => k.title === 'xOne')?.desc ?? '', /xDetail/);
    const after = (await taskNow(task.id)).desc;
    assert.ok(kids.every((k) => after.includes(`$${k.ref}`)) && after.includes('xDone') && !after.includes('xDetail'), after);
    await api.steps(undo);
    const back = await api.bootstrap();
    assert.equal(back.tasks.find((t) => t.id === task.id)?.desc, desc);
    assert.ok(!back.tasks.some((t) => t.parentId === task.id));
    // Somebody else changed the text meanwhile: nothing half done stays behind.
    await assert.rejects(checklistToSubtasks(task));
    assert.ok(!(await api.bootstrap()).tasks.some((t) => t.parentId === task.id));
    hidden('xOne', 'xTwo', 'xDetail', 'xDone', 'xParent');
  });

  it('copies a task with everything below it', async () => {
    const task = await api.create<Task>('task', { projectId: project.id, title: 'xOriginal', tags: ['xtag'] });
    await api.create('task', { projectId: project.id, parentId: task.id, title: 'xKid' });
    const { id } = await api.duplicate(task.id, 'xOriginal (copy)');
    const { tasks } = await api.bootstrap();
    const copy = tasks.find((t) => t.id === id);
    assert.deepEqual([copy?.title, copy?.tags], ['xOriginal (copy)', ['xtag']]);
    assert.equal(tasks.find((t) => t.parentId === id)?.title, 'xKid');
    hidden('xOriginal', 'xKid', 'xtag', '(copy)');
  });

  it('turns a task into a milestone and back', async () => {
    const task = await api.create<Task>('task', { projectId: project.id, title: 'xBig', desc: 'xText', tags: ['xtag'] });
    await api.create('task', { projectId: project.id, parentId: task.id, title: 'xPart' });
    const { id, undo } = await api.convert(task.id, (await taskNow(task.id)).version);
    const ms = (await api.bootstrap()).milestones.find((m) => m.id === id) as Milestone;
    assert.deepEqual([ms.title, ms.desc], ['xBig', 'xText']);
    await api.steps(undo);
    assert.equal((await taskNow(task.id)).title, 'xBig');
    const again = await api.convert(task.id, (await taskNow(task.id)).version);
    const m = (await api.bootstrap()).milestones.find((x) => x.id === again.id) as Milestone;
    const t = await api.convertMilestone(m.id, m.version);
    assert.deepEqual([(await taskNow(t.id)).title, (await taskNow(t.id)).desc], ['xBig', 'xText']);
    hidden('xBig', 'xText', 'xPart', 'xtag');
  });

  it('deletes a drawing together with its place in the text', async () => {
    const task = await api.create<Task>('task', { projectId: project.id, title: 'x', desc: 'xAbove\n\n![[zeichnung:xSketch]]\n\nxBelow' });
    const d = await api.addDrawing({ kind: 'task', id: task.id }, 'xSketch');
    // Somebody else changed the text meanwhile: the drawing stays.
    await assert.rejects(deleteDrawing(d.id, d.name, 'task', { ...task, version: task.version + 5 }));
    assert.ok((await api.bootstrap()).drawings.some((x) => x.id === d.id));
    const { undo } = await deleteDrawing(d.id, d.name, 'task', task);
    assert.equal((await taskNow(task.id)).desc, 'xAbove\n\nxBelow');
    await api.steps(undo);
    const boot = await api.bootstrap();
    assert.equal(boot.tasks.find((t) => t.id === task.id)?.desc, task.desc);
    assert.equal(boot.drawings.find((x) => x.id === d.id)?.name, 'xSketch');
  });

  it('searches in the archive, page by page', async () => {
    for (let i = 0; i < 53; i++) {
      const t = await api.create<Task>('task', { projectId: project.id, title: i % 26 ? `xNeedle ${i}` : 'xHay' });
      await api.archive('task', t.id);
    }
    const first = await api.archivePage({ q: 'xneedle', projectId: project.id });
    assert.deepEqual([first.total, first.entries.length], [50, 50]);
    const rest = await api.archivePage({ q: 'xneedle', projectId: project.id, offset: 45 });
    assert.equal(rest.entries.length, 5);
    assert.ok(rest.entries.every((e) => rest.tasks.some((t) => t.id === e.id)));
    hidden('xNeedle', 'xneedle', 'xHay');
  });

  it('labels tasks of several projects at once, each with its own key', async () => {
    const a = await api.create<Task>('task', { projectId: project.id, title: 'a' });
    const b = await api.create<Task>('task', { projectId: other.id, title: 'b' });
    const r = await api.bulk([a, b].map(({ id, version }) => ({ id, version })), { type: 'tag', tag: 'both', add: true });
    assert.equal(r.count, 2);
    const { tasks } = await api.bootstrap();
    assert.ok([a, b].every(({ id }) => tasks.find((t) => t.id === id)?.tags.includes('both')));
  });

  it('without the key shows that it is locked, changes nothing, and opens with the recovery key', async () => {
    const task = await api.create<Task>('task', { projectId: project.id, title: 'xSecret' });
    const raw = await (await app(`/api/bootstrap`)).json();
    const stranger = new Sealer();
    stranger.learn(raw);
    assert.ok(stranger.locked.includes(project.id));
    const seen = (await stranger.open(raw)) as { tasks: Task[] };
    assert.equal(seen.tasks.find((t) => t.id === task.id)?.title, 'Encrypted');
    await assert.rejects(stranger.seal(`/api/kind/task/${task.id}`, JSON.stringify({ version: 1, changes: { title: 'Encrypted' } })), /encrypted/);

    const shown = (await keyring.recoveryKey(anna)) as string;
    saved.clear();
    assert.equal(await keyring.loadKeys(anna), 'locked');
    await assert.rejects(keyring.keepProjectKey(anna, project.id, newKey()), /recovery key/);
    assert.equal(await keyring.enterAccountKey(anna, shown.replace(/.$/, (c) => (c === '0' ? '1' : '0'))), false);
    assert.equal(await keyring.enterAccountKey(anna, shown.toLowerCase()), true);
    assert.equal(await keyring.loadKeys(anna), 'ready');
    assert.ok(sealer.keyOf(project.id));
  });
});

const app = (path: string): Promise<Response> => globalThis.fetch(path);
