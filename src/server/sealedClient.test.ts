/** The client in encrypted projects: its own `api` against the real routes. The app sees plain text, the server none. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { Hono } from 'hono';
import type { Mark, Milestone, Project, Task } from '../shared/model.js';
import { newKey } from '../shared/sealed.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus } from './events.js';
import { listImages, syncImages } from './images.js';
import { folderStore, imageStore, useImageStore } from './imageStore.js';
import { dataRoutes } from './routes.js';
import { addUser, signedIn } from './testing.js';

const saved = new Map<string, string>();
let address = '';
const storage = (m: Map<string, string>) => ({
  getItem: (k: string) => m.get(k) ?? null,
  setItem: (k: string, v: string) => void m.set(k, v),
  removeItem: (k: string) => void m.delete(k),
  key: (i: number) => [...m.keys()][i] ?? null,
  get length() {
    return m.size;
  },
});
Object.assign(globalThis, {
  location: { pathname: '/', search: '', hash: '' },
  localStorage: storage(saved),
  sessionStorage: storage(new Map()),
  history: { state: null, replaceState: (_: unknown, __: string, to: string) => void (address = to) },
});
const { api } = await import('../client/api.js');
const { sealer, Sealer } = await import('../client/sealer.js');
const keyring = await import('../client/keyring.js');
const { openBytesOf } = await import('../client/sealedFiles.js');
const { encrypt, decrypt, readableCopy } = await import('../client/encryption.js');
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
  useImageStore(ctx, folderStore(join(dir, 'store')));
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
  sealer.learn({ id: project.id, sealed: true });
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

  /** A task with everything that holds text: a subtask in the archive, a drawing, a mark, labels and a history. */
  const full = async (projectId: string): Promise<{ task: Task; kid: Task }> => {
    const mark = await api.create<Mark>('mark', { projectId, emoji: '🦊', name: 'xFox' });
    const task = await api.create<Task>('task', { projectId, title: 'xRoot', desc: 'xBody\n\n![[zeichnung:xSketch]]', tags: ['xb', 'xa'], markId: mark.id });
    const kid = await api.create<Task>('task', { projectId, parentId: task.id, title: 'xKid', desc: 'xDeep' });
    const d = await api.addDrawing({ kind: 'task', id: task.id }, 'xSketch');
    await api.saveDrawing(d.id, d.version, { scene: { elements: [{ id: 'e', text: 'xShape' }] }, svg: '<svg>xShape</svg>' });
    ctx.sqlite.prepare('INSERT INTO section_log (task_id, at, kind, before, after) SELECT id, updated_at, \'desc\', "desc", "desc" FROM task WHERE id = ?').run(kid.id);
    await api.archive('task', kid.id);
    await api.bootstrap();
    return { task, kid };
  };
  const complete = async ({ task, kid }: { task: Task; kid: Task }, projectId: string): Promise<void> => {
    const boot = await api.bootstrap();
    const t = boot.tasks.find((x) => x.id === task.id) as Task;
    assert.deepEqual([t.projectId, t.title, t.desc, t.tags], [projectId, 'xRoot', task.desc, ['xa', 'xb']]);
    const mark = boot.marks.find((m) => m.id === t.markId);
    assert.deepEqual([mark?.projectId, mark?.name, mark?.emoji], [projectId, 'xFox', '🦊']);
    const [drawing] = (await api.drawings({ kind: 'task', id: task.id })).drawings;
    assert.deepEqual([drawing?.name, (drawing?.scene.elements[0] as { text: string }).text], ['xSketch', 'xShape']);
    const page = await api.archivePage({ projectId });
    const k = page.tasks.find((x) => x.id === kid.id);
    assert.deepEqual([k?.projectId, k?.title, k?.desc], [projectId, 'xKid', 'xDeep']);
    const { entries } = await api.sectionLog(kid.id, null);
    assert.deepEqual([entries[0]?.before, entries[0]?.after], ['xDeep', 'xDeep']);
  };

  it('moves a task with all its texts into an encrypted project, back, and on to another one', async () => {
    const all = await full(other.id);
    const { version } = await taskNow(all.task.id);
    wire = '';
    await api.move(all.task.id, version, { projectId: project.id, index: 0 });
    await complete(all, project.id);
    const stored = JSON.stringify(ctx.sqlite.prepare('SELECT * FROM task WHERE project_id = ?').all(project.id));
    assert.ok(!/xRoot|xBody|xKid|xDeep/.test(stored));
    const marksBefore = (await api.bootstrap()).marks.length;

    const second = await api.create<Project>('project', { name: 'Q' });
    await keyring.keepProjectKey(anna, second.id, newKey());
    ctx.sqlite.prepare("UPDATE project SET sealed = 1, name = '' WHERE id = ?").run(second.id);
    ctx.sqlite.prepare('DELETE FROM mark WHERE project_id = ?').run(second.id);
    await api.bootstrap();
    const { undo } = await api.bulk([{ id: all.task.id, version: (await taskNow(all.task.id)).version }], { type: 'move', target: { projectId: second.id } });
    await complete(all, second.id);
    await api.steps(undo);
    await complete(all, project.id);
    await api.move(all.task.id, (await taskNow(all.task.id)).version, { projectId: other.id });
    await complete(all, other.id);
    assert.equal((await api.bootstrap()).marks.length, marksBefore + 1, 'a mark of the same name is found, not made again');
    assert.ok(!JSON.stringify(ctx.sqlite.prepare('SELECT t.*, d.name FROM task t LEFT JOIN drawing d ON d.task_id = t.id WHERE t.project_id = ?').all(other.id)).includes('tsk1.'));
  });

  it('moves a milestone with its tasks', async () => {
    const ms = await api.create<Milestone>('milestone', { projectId: project.id, title: 'xMile', desc: 'xGoal' });
    const task = await api.create<Task>('task', { projectId: project.id, milestoneId: ms.id, title: 'xInside' });
    await api.patch('milestone', ms.id, ms.version, { projectId: other.id });
    const boot = await api.bootstrap();
    const m = boot.milestones.find((x) => x.id === ms.id);
    assert.deepEqual([m?.projectId, m?.title, m?.desc], [other.id, 'xMile', 'xGoal']);
    assert.deepEqual(boot.tasks.filter((t) => t.id === task.id).map((t) => [t.projectId, t.title]), [[other.id, 'xInside']]);
  });

  it('moves nothing if a text is missing, was changed, or is sealed with a wrong key', async () => {
    const all = await full(project.id);
    const { version } = await taskNow(all.task.id);
    const { texts } = await api.texts([all.task.id], [other.id]);
    const plain = texts.map(({ kind, id, was, texts: t }) => ({ kind, id, was, texts: t.map((_, i) => `readable ${i}`) }));
    const move = async (moving: unknown, to = other.id): Promise<number> => {
      const body = JSON.stringify({ id: all.task.id, version, projectId: to, ...(moving ? { moving } : {}) });
      return (await fetch('/api/move', { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status;
    };
    const bystander = await api.create<Task>('task', { projectId: other.id, title: 'left alone' });
    const before = dump();
    assert.equal(await move(null), 400);
    assert.equal(await move({ hold: null, marks: {}, texts: plain.slice(1) }), 400);
    assert.equal(await move({ hold: null, marks: {}, texts: plain.map((t, i) => (i ? t : { ...t, was: 'x' })) }), 400);
    assert.equal(await move({ hold: null, marks: {}, texts: texts.map((t) => ({ ...t, texts: t.texts.map((x) => x.value) })) }), 400);
    // Texts of something that does not move.
    const [more] = (await api.texts([bystander.id], [])).texts;
    assert.equal(await move({ hold: null, marks: {}, texts: [...plain, { ...more, texts: more!.texts.map(() => 'changed') }] }), 400);
    assert.equal(dump(), before);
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

  describe('turning it on and off', () => {
    const words = ['xProject', 'xTask', 'xText', 'xTag', 'xCover', 'xMile', 'xRelease', 'xShown', 'xStage', 'xHeading', 'xMark', 'xGroup', 'xPillar', 'xTerm', 'xCatalog', 'xColumn', 'xCell', 'xNote', 'xSketch', 'xShape', 'xOldLog', 'xArchived', 'xGone', 'xGoneTag', 'xGoneRelease', 'xGoneNote'];
    let task: Task;
    const entries = async (): Promise<string[]> => (await api.trash()).entries.filter((e) => e.projectId === other.id).map((e) => `${e.title} ${e.where}`).sort();

    beforeEach(async () => {
      const projectId = other.id;
      const make = <T extends { id: string }>(kind: Parameters<typeof api.create>[0], fields: object): Promise<T> => api.create<T>(kind, { projectId, ...fields });
      await api.patch('project', projectId, other.version, { name: 'xProject' });
      ctx.sqlite.prepare(`UPDATE project SET label_covers = '{"xCover":"b-1"}' WHERE id = ?`).run(projectId);
      const mark = await make<Mark>('mark', { emoji: '🐞', name: 'xMark' });
      await make('group', { title: 'xGroup' });
      const release = await make('release', { name: 'xRelease', title: 'xShown', desc: 'xText' });
      await make('stage', { releaseId: release.id, name: 'xStage' });
      await make('heading', { releaseId: release.id, title: 'xHeading' });
      const milestone = await make<Milestone>('milestone', { title: 'xMile', desc: 'xText', releaseId: release.id });
      task = await make<Task>('task', { title: 'xTask', desc: 'xText', tags: ['xTag', 'xCover'], milestoneId: milestone.id, markId: mark.id });
      await make('pillar', { name: 'xPillar', desc: 'xText' });
      await make('term', { term: 'xTerm', desc: 'xText' });
      await make('catalog', { name: 'xCatalog', columns: [{ id: 'c1', name: 'xColumn', type: 'text' }], rows: [{ id: 'r1', cells: { c1: 'xCell' } }] });
      await make('note', { title: 'xNote', desc: `xText $${task.ref}` });
      const drawing = await api.addDrawing({ kind: 'task', id: task.id }, 'xSketch');
      await api.saveDrawing(drawing.id, drawing.version, { scene: { elements: [{ id: 'e1', type: 'text', text: 'xShape' }] } as never, svg: '<svg>xShape</svg>' });
      ctx.sqlite.prepare("INSERT INTO section_log (task_id, kind, before, after, at) VALUES (?, 'text', 'xOldLog', 'xText', '2026-01-01T00:00:00.000Z')").run(task.id);
      const old = await make<Task>('task', { title: 'xArchived' });
      await api.archive('task', old.id);
      await api.remove('task', (await make<Task>('task', { title: 'xGone', tags: ['xGoneTag'] })).id);
      await api.remove('release', (await make('release', { name: 'xGoneRelease', title: 'xShown' })).id);
      await api.remove('note', (await make('note', { title: 'xGoneNote', desc: 'xText' })).id);
    });
    const all = async (): Promise<unknown> => {
      const boot = (await api.bootstrap()) as unknown as Record<string, unknown>;
      const mine = Object.entries(boot).flatMap(([k, v]) => (Array.isArray(v) ? [[k, v.filter((x: Record<string, unknown>) => x['projectId'] === other.id || x['id'] === other.id)]] : []));
      const drawings = await api.drawings({ kind: 'task', id: task.id });
      const plain = JSON.stringify([mine, drawings, await entries()], (k, v: unknown) => (['version', 'updatedAt', 'sealed'].includes(k) ? undefined : v));
      return JSON.parse(plain) as unknown;
    };

    it('changes nothing but who can read it, in the archive and the trash too', async () => {
      const before = await all();
      await encrypt(anna, other.id);
      ctx.sqlite.prepare('DELETE FROM project WHERE id <> ?').run(other.id);
      ctx.sqlite.prepare('DELETE FROM trash WHERE project_id <> ?').run(other.id);
      wire = '';
      assert.deepEqual(await all(), before);
      hidden(...words);
      await api.create('task', { projectId: other.id, title: 'xLater' });
      hidden('xLater');

      const gone = (await api.trash()).entries.find((e) => e.title.includes('xGoneRelease'))!;
      assert.equal(gone.title, 'xGoneRelease · xShown');
      await api.restoreTrash(gone.id);
      assert.ok((await api.bootstrap()).releases.some((r) => r.name === 'xGoneRelease'));

      const full = await all();
      await decrypt(anna, other.id);
      assert.deepEqual(await all(), full);
      assert.ok(!dump().includes('tsk1.'));
    });

    it('gives a readable copy of all of it, encrypted or not', async () => {
      const copy = async (): Promise<string> => (await readableCopy(other.id)).text();
      const inside = words.filter((w) => !['xCover', 'xOldLog'].includes(w) && !w.startsWith('xGone'));
      const before = await copy();
      for (const w of inside) assert.ok(before.includes(w), w);
      await encrypt(anna, other.id);
      const after = await copy();
      for (const w of [...inside, 'xCover']) assert.ok(after.includes(w), w);
      assert.ok(!after.includes('tsk1.'));
    });

    it('is refused if something changed meanwhile, or if the texts are readable', async () => {
      const { texts } = await api.texts([other.id], []);
      const swapped = texts.map(({ kind, id, was, texts: t }) => ({ kind, id, was, texts: t.map((x) => x.value) }));
      const { proof } = await api.keys();
      const put = (texts: typeof swapped, key: { proof: string; wrapped: string } | null): Promise<unknown> => api.putEncryption(other.id, { hold: null, key, texts });
      const key = { proof: proof!, wrapped: 'w'.repeat(40) };
      await assert.rejects(put(swapped, key), /encrypted/);
      await assert.rejects(put(swapped.slice(1), key), /just now/);
      await assert.rejects(put(swapped, null), /just now/);
      await api.patch('task', task.id, task.version, { title: 'xNewer' });
      await assert.rejects(put(swapped, key), /just now/);
      assert.equal(ctx.sqlite.prepare('SELECT sealed FROM project WHERE id = ?').pluck().get(other.id), 0);
      assert.ok(dump().includes('xNewer') && dump().includes('xOldLog'));
    });

    it('does not let "undo" bring readable texts back into the trash', async () => {
      const { undo } = await api.emptyTrash((await api.trash()).entries.filter((e) => e.projectId === other.id).map((e) => e.id));
      await encrypt(anna, other.id);
      await assert.rejects(api.steps(undo), /encrypted/);
      assert.equal(ctx.sqlite.prepare('SELECT count(*) FROM trash WHERE project_id = ?').pluck().get(other.id), 0);
    });
  });

  describe('pictures and files', () => {
    const upload = (projectId: string, text = 'PICTURE', name = 'xPicture') =>
      api.addImage({ projectId, name, width: 2, height: 1, blob: new Blob([text], { type: 'image/webp' }), thumb: new Blob([`small ${text}`], { type: 'image/webp' }) });
    /** All stored bytes of a project, and whether somebody could read them. */
    const disk = async (projectId: string): Promise<string> => {
      const store = imageStore(ctx);
      const all = await Promise.all((await store.list(`projekte/${projectId}/`)).map(async (o) => String(await store.get(o.key))));
      return all.join('|');
    };
    /** As the browser shows it: what the server sends, opened as for the service worker. */
    const shown = async (url: string): Promise<string | null> => {
      const bytes = await openBytesOf(new Uint8Array(await (await fetch(url)).arrayBuffer()));
      return bytes && Buffer.from(bytes).toString();
    };
    const strays = async () => (await api.bootstrap()).strays ?? [];
    const fixAll = async (): Promise<void> => {
      const left: number[] = [];
      const list = await strays();
      await api.fixFiles(list, (n) => left.push(n));
      if (list.length) assert.equal(left.at(-1), 0);
    };

    it('leave the device sealed, with their names, and the same one is still found again', async () => {
      const a = await upload(project.id);
      const f = await api.addFile(project.id, new File(['FILECONTENT'], 'xFile.mp4'));
      const folder = await api.addFolder({ projectId: project.id, parentId: null, name: 'xFolder' });
      assert.deepEqual([a.name, f.name, folder.name, f.url.endsWith('.mp4')], ['xPicture', 'xFile.mp4', 'xFolder', true]);
      assert.equal((await upload(project.id)).id, a.id);
      assert.deepEqual([await shown(`/api/bilder/${a.id}`), await shown(`/api/bilder/${a.id}?v=klein`), await shown(f.url)], ['PICTURE', 'small PICTURE', 'FILECONTENT']);
      hidden('xPicture', 'xFile', 'xFolder', 'PICTURE', 'FILECONTENT');
      assert.doesNotMatch(await disk(project.id), /PICTURE|FILECONTENT/);
      assert.deepEqual(await strays(), []);
      const res = await fetch(`/api/bilder/${a.id}`);
      assert.equal(res.headers.get('cache-control'), 'private, no-cache');
      assert.equal((await fetch(`/api/bilder/${a.id}`, { headers: { 'if-none-match': res.headers.get('etag')! } })).status, 304);
    });

    it('are refused readable, by upload and as a replacement', async () => {
      const a = await upload(project.id);
      const form = (o: Record<string, string | Blob>): RequestInit => {
        const body = new FormData();
        for (const [k, v] of Object.entries(o)) body.append(k, v);
        return { method: 'POST', body };
      };
      const plain = new Blob(['x'], { type: 'image/webp' });
      assert.equal((await fetch('/api/bilder', form({ bild: plain, breite: '1', hoehe: '1', projekt: project.id, name: 'x' }))).status, 400);
      assert.equal((await fetch('/api/files', form({ file: plain, projectId: project.id }))).status, 400);
      assert.equal((await fetch(`/api/encryption/files/image/${a.id}`, { ...form({ file: plain, small: plain, name: 'x' }), method: 'PUT' })).status, 400);
      assert.equal(await shown(`/api/bilder/${a.id}`), 'PICTURE');
    });

    it('get the key when encryption is turned on, and lose it when it is turned off', async () => {
      const a = await upload(other.id);
      const gone = await upload(other.id, 'GONE', 'xLost');
      await api.trashImage(gone.id);
      const f = await api.addFile(other.id, new File(['FILECONTENT'], 'xFile.pdf'));
      await api.addFolder({ projectId: other.id, parentId: null, name: 'xFolder' });
      await encrypt(anna, other.id);
      ctx.sqlite.prepare('DELETE FROM project WHERE id <> ?').run(other.id);
      wire = '';
      assert.equal((await strays()).length, 3);
      hidden('xPicture', 'xLost', 'xFile', 'xFolder');
      // In between everything can be seen.
      assert.equal(await shown(`/api/bilder/${a.id}`), 'PICTURE');
      await fixAll();
      assert.deepEqual(await strays(), []);
      assert.doesNotMatch(await disk(other.id), /PICTURE|GONE|FILECONTENT/);
      assert.deepEqual([await shown(`/api/bilder/${a.id}`), await shown(`/api/bilder/${gone.id}`), await shown(f.url)], ['PICTURE', 'GONE', 'FILECONTENT']);
      assert.equal((await upload(other.id)).id, a.id, 'found again');

      await decrypt(anna, other.id);
      assert.equal(await shown(`/api/bilder/${a.id}`), 'PICTURE');
      await assert.rejects(encrypt(anna, other.id), /still being changed/);
      // Another device, which has to get the key first.
      (sealer as unknown as { keys: Map<string, unknown> }).keys.delete(other.id);
      await keyring.loadKeys(anna);
      await fixAll();
      assert.equal(await disk(other.id).then((d) => d.split('|').sort().join()), ['FILECONTENT', 'GONE', 'PICTURE', 'small GONE', 'small PICTURE'].join());
      assert.deepEqual(listImages(ctx, [other.id]).map((i) => i.name).sort(), ['xLost', 'xPicture']);
      assert.equal((await upload(other.id)).id, a.id, 'found again');
      await encrypt(anna, other.id);
      await fixAll();
      assert.equal(await shown(`/api/bilder/${a.id}`), 'PICTURE');
    });

    it('follow a task into another project and get its key there', async () => {
      const a = await upload(project.id);
      const task = await api.create<Task>('task', { projectId: project.id, title: 'x', desc: `![x](/api/bilder/${a.id})` });
      await api.move(task.id, task.version, { projectId: other.id } as never);
      const copy = /bilder\/([\w-]+)/.exec((await api.bootstrap()).tasks.find((t) => t.id === task.id)!.desc)![1]!;
      assert.notEqual(copy, a.id);
      assert.equal(await shown(`/api/bilder/${copy}`), 'PICTURE');
      await fixAll();
      assert.deepEqual(await strays(), []);
      assert.match(await disk(other.id), /PICTURE/);
      assert.doesNotMatch(await disk(project.id), /PICTURE/);
      assert.deepEqual([await shown(`/api/bilder/${a.id}`), listImages(ctx, [other.id])[0]?.name], ['PICTURE', 'xPicture']);
      await syncImages(ctx);
    });
  });

  describe('with a link that carries the key', () => {
    /** Forgets the key, like a device that never had it. */
    const forget = async (hash: string): Promise<void> => {
      (sealer as unknown as { keys: Map<string, unknown> }).keys.delete(project.id);
      Object.assign(location, { hash });
      assert.equal(keyring.takeLinkKeys(), !!hash);
    };
    const title = async (user: string | null): Promise<string | undefined> => (await api.bootstrap(null, (body) => keyring.unlock(user, body))).tasks.find((t) => t.projectId === project.id)?.title;
    let link: string;

    beforeEach(async () => {
      await api.create('task', { projectId: project.id, title: 'xLinked' });
      link = await keyring.linkWith(anna, [project.id, other.id]);
      assert.match(link, new RegExp(`^#key=${project.id}\\.[\\w-]{43}$`));
    });

    it('opens it without an account, now and later, and leaves no key in the address or on the server', async () => {
      await forget(link);
      assert.equal(address, '/');
      assert.equal(await title(null), 'xLinked');
      await forget('');
      assert.equal(await title(null), 'xLinked');
      assert.equal(await keyring.linkWith(null, [project.id]), link);
      hidden(link.split('.')[1] as string);
    });

    it('a wrong key opens nothing and does not take the place of the right one', async () => {
      await forget(link);
      await title(null);
      await forget(`#key=${project.id}.${'A'.repeat(43)}`);
      assert.equal(await title(null), 'xLinked');
      saved.delete(`tasker.linkKey.${project.id}`);
      await forget(`#key=${project.id}.${'A'.repeat(43)}`);
      assert.equal(await title(null), 'Encrypted');
      assert.ok(![...saved.keys()].includes(`tasker.linkKey.${project.id}`));
    });

    it('is kept with the account, for the other devices', async () => {
      // The account has no key for it, and a damaged one for another project.
      ctx.sqlite.prepare('UPDATE project_key SET project_id = ? WHERE project_id = ?').run(other.id, project.id);
      await forget(link);
      assert.equal(await title(anna), 'xLinked');
      assert.ok((await api.keys()).keys[project.id]);
      assert.ok(![...saved.keys()].some((k) => k.startsWith('tasker.linkKey.')));
    });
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
