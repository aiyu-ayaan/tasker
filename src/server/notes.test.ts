import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Note, Project } from '../shared/model.js';
import { shownParts } from '../shared/projectMode.js';
import { createDbCtx, type DbCtx } from './db.js';
import { stripRefs, usage } from './images.js';
import { Conflict, create, loadBootstrap, loadTrash, patch, remove, restoreTrash } from './repo.js';

const dir = mkdtempSync(join(tmpdir(), 'tasker-notes-'));
const opened: DbCtx[] = [];
after(() => {
  for (const c of opened) c.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

let ctx: DbCtx;
let p: string;
let n = 0;
beforeEach(() => {
  ctx = createDbCtx(join(dir, `n${n++}.db`));
  opened.push(ctx);
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  p = (create(ctx, 'project', { name: 'Home' }) as { id: string }).id;
});

const page = (title: string, parentId: string | null = null, o: Record<string, unknown> = {}): Note =>
  create(ctx, 'note', { projectId: p, title, parentId, ...o }) as Note;
const titles = (): string[] => loadBootstrap(ctx, 'all').notes.map((x) => x.title).sort();

describe('what a project is for', () => {
  const parts = (id: string) => {
    const boot = loadBootstrap(ctx, 'all');
    return shownParts(boot, boot.projects.filter((x) => x.id === id));
  };
  const project = (mode?: string): Project => create(ctx, 'project', { name: 'X', ...(mode ? { mode } : {}) }) as Project;

  it('is both unless chosen, and can be changed', () => {
    const both = project();
    assert.equal(both.mode, 'both');
    assert.deepEqual(parts(both.id), { tasks: true, notes: true });
    patch(ctx, 'project', both.id, both.version, { mode: 'tasks' });
    assert.deepEqual(parts(both.id), { tasks: true, notes: false });
    assert.deepEqual(parts(project('notes').id), { tasks: false, notes: true });
  });

  it('never hides what is there', () => {
    const notes = project('notes').id;
    create(ctx, 'task', { projectId: notes, title: 'sent in' });
    assert.deepEqual(parts(notes), { tasks: true, notes: true });
    const tasks = project('tasks').id;
    create(ctx, 'note', { projectId: tasks });
    assert.deepEqual(parts(tasks), { tasks: true, notes: true });
  });
});

describe('notes on the server', () => {
  it('creates nested pages and rejects a stale version', () => {
    const a = page('A');
    const b = page('B', a.id, { desc: 'text' });
    assert.equal(b.parentId, a.id);
    assert.equal((patch(ctx, 'note', b.id, 1, { desc: 'new' }) as Note).version, 2);
    assert.throws(() => patch(ctx, 'note', b.id, 1, { desc: 'late' }), Conflict);
  });

  it('refuses a parent below itself or from another project', () => {
    const a = page('A');
    const b = page('B', a.id);
    const other = (create(ctx, 'project', { name: 'Work' }) as { id: string }).id;
    const x = create(ctx, 'note', { projectId: other, title: 'X' }) as Note;
    assert.throws(() => patch(ctx, 'note', a.id, 1, { parentId: b.id }));
    assert.throws(() => patch(ctx, 'note', a.id, 1, { parentId: a.id }));
    assert.throws(() => patch(ctx, 'note', a.id, 1, { parentId: x.id }));
    assert.throws(() => page('C', 'missing'));
  });

  it('trashes a page with its subpages and brings all of them back', () => {
    const a = page('A');
    const b = page('B', a.id);
    page('C', b.id);
    page('D');
    const { trashId } = remove(ctx, 'note', a.id);
    assert.deepEqual(titles(), ['D']);
    assert.equal(loadTrash(ctx, 'all')[0]?.noteCount, 2);
    restoreTrash(ctx, trashId);
    assert.deepEqual(titles(), ['A', 'B', 'C', 'D']);
  });

  it('restores a page to the top when its parent is gone', () => {
    const a = page('A');
    const b = page('B', a.id);
    const { trashId } = remove(ctx, 'note', b.id);
    remove(ctx, 'note', a.id);
    restoreTrash(ctx, trashId);
    assert.equal(loadBootstrap(ctx, 'all').notes[0]?.parentId, null);
  });

  it('goes to the trash with its project and returns with it', () => {
    page('B', page('A').id);
    const { trashId } = remove(ctx, 'project', p);
    assert.deepEqual(titles(), []);
    restoreTrash(ctx, trashId);
    assert.deepEqual(titles(), ['A', 'B']);
  });

  it('counts as a use of its images, also in the trash', () => {
    const a = page('A');
    const b = page('B', a.id, { desc: '![x](/api/bilder/bPic)' });
    assert.equal(usage(ctx, 'all').get('bPic')?.live[0]?.id, b.id);
    const { trashId } = remove(ctx, 'note', a.id);
    assert.equal(usage(ctx, 'all').get('bPic')?.trashed[0]?.id, b.id);
    stripRefs(ctx, 'bPic');
    restoreTrash(ctx, trashId);
    assert.ok(!loadBootstrap(ctx, 'all').notes.find((x) => x.id === b.id)?.desc.includes('bPic'));
  });
});
