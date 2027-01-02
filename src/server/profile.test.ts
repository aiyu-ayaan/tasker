/** The numbers on the profile: what one finished oneself, and days where the person is. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { claim } from './access.js';
import { createDbCtx, type DbCtx } from './db.js';
import { profileOf } from './profile.js';
import { create } from './repo.js';
import { dataRoutes } from './routes.js';
import { addUser, signedIn } from './testing.js';

const dir = mkdtempSync(join(tmpdir(), 'tasker-profile-'));
const opened: DbCtx[] = [];
const fresh = (): DbCtx => {
  const ctx = createDbCtx(join(dir, `p${opened.length}.db`));
  opened.push(ctx);
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  return ctx;
};
const project = (ctx: DbCtx, who: string, name: string, more = {}): string => {
  const { id } = create(ctx, 'project', { name, ...more }) as { id: string };
  claim(ctx, id, who);
  return id;
};
after(() => {
  for (const c of opened) c.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

it('counts by the days of the person', () => {
  const ctx = fresh();
  const anna = addUser(ctx, 'anna');
  const bob = addUser(ctx, 'bob');
  const a = project(ctx, anna.id, 'A');
  const b = project(ctx, bob.id, 'B');
  const task = (projectId: string, status: string, doneAt: string | null = null, more = ''): void => {
    const { id } = create(ctx, 'task', { projectId, title: 't' }) as { id: string };
    ctx.sqlite.prepare(`UPDATE task SET status = ?, done_at = ?, done_by = ? ${more} WHERE id = ?`).run(status, doneAt, doneAt && (projectId === a ? anna.id : bob.id), id);
  };
  task(a, 'open');
  task(a, 'progress');
  task(a, 'open', null, ", archived_at = '2026-06-01'");
  task(a, 'done', null, ', doc = 1');
  // 20:00 UTC is the next day in Kolkata.
  task(a, 'done', '2026-06-08T20:00:00.000Z', ", archived_at = '2026-06-09'");
  task(a, 'done', '2026-06-08T10:00:00.000Z');
  task(a, 'done', '2026-06-01T10:00:00.000Z');
  for (const d of ['02', '03']) task(a, 'done', `2026-05-${d}T10:00:00.000Z`);
  task(a, 'done', '2024-01-01T10:00:00.000Z');
  task(b, 'done', '2026-06-10T10:00:00.000Z');

  const now = Date.parse('2026-06-10T08:00:00.000Z');
  const p = profileOf(ctx, anna, 'Asia/Kolkata', false, now);
  assert.deepEqual(p.tasks, { open: 1, ready: 0, progress: 1, done: 6 });
  assert.equal(p.today, '2026-06-10');
  assert.deepEqual(p.projects, { own: 1, shared: 0 });
  assert.deepEqual(p.streak, { now: 2, best: 2 }, 'the 8th and 9th; today may still come');
  assert.deepEqual([p.week, p.month], [2, 3]);
  assert.deepEqual(p.days.map((d) => d.day), ['2026-05-02', '2026-05-03', '2026-06-01', '2026-06-08', '2026-06-09']);
  assert.deepEqual(p.busiest, [{ id: a, done: 3, open: 2 }]);

  const utc = profileOf(ctx, anna, 'No/Where', false, now);
  assert.deepEqual(utc.days.at(-1), { day: '2026-06-08', n: 2 }, 'an unknown zone counts as UTC');
  assert.equal(profileOf(ctx, anna, 'UTC', false, now + 86_400_000).streak.now, 0, 'over after a day without');
  assert.equal(profileOf(ctx, addUser(ctx, 'new'), 'UTC', false, now).streak.best, 0, 'an empty account');
});

it('counts for whoever finished the task', async () => {
  const ctx = fresh();
  const anna = addUser(ctx, 'anna');
  const bob = addUser(ctx, 'bob');
  const a = project(ctx, anna.id, 'A');
  ctx.sqlite.prepare("INSERT INTO share_member (id, user_id, role) VALUES (?, ?, 'edit')").run(a, bob.id);
  const routes = dataRoutes(ctx);
  const [asAnna, asBob] = [signedIn(anna, routes), signedIn(bob, routes)];
  const mk = (input = {}): string => (create(ctx, 'task', { projectId: a, title: 't', ...input }) as { id: string }).id;
  const set = async (app: typeof asAnna, id: string, patch: object): Promise<void> => {
    const version = ctx.sqlite.prepare('SELECT version FROM task WHERE id = ?').pluck().get(id);
    const res = await app.request(`/kind/task/${id}`, { method: 'PATCH', body: JSON.stringify({ changes: patch, version }), headers: { 'content-type': 'application/json' } });
    assert.equal(res.status, 200, await res.text());
  };
  const by = (id: string) => ctx.sqlite.prepare('SELECT done_by FROM task WHERE id = ?').pluck().get(id);
  const finished = () => [anna, bob].map((u) => profileOf(ctx, u, 'UTC').finished);

  const one = mk();
  const parent = mk();
  const child = mk({ parentId: parent });
  await Promise.all([set(asAnna, one, { status: 'done' }), set(asBob, child, { status: 'done' })]);
  assert.equal(by(one), anna.id);
  assert.equal(by(child), bob.id);
  assert.deepEqual(finished(), [1, 1]);
  const p = profileOf(ctx, bob, 'UTC');
  assert.deepEqual([p.tasks.done, p.projects, p.busiest], [0, { own: 0, shared: 1 }, [{ id: a, done: 1, open: 1 }]], 'the project is not his, what he did there is');
  assert.equal(profileOf(ctx, anna, 'UTC').tasks.done, 2);
  assert.equal(profileOf(ctx, anna, 'UTC', true).finished, 2, 'alone everything is hers');

  await set(asBob, one, { title: 'new', status: 'done' });
  assert.equal(by(one), anna.id, 'a later change does not take it over');
  await set(asBob, one, { status: 'open' });
  assert.equal(by(one), null);
  await set(asBob, one, { status: 'done' });
  assert.equal(by(one), bob.id);
  const res = await asAnna.request('/kind/task', { method: 'POST', body: JSON.stringify({ projectId: a, title: 'x', status: 'done' }), headers: { 'content-type': 'application/json' } });
  assert.equal(by(((await res.json()) as { id: string }).id), anna.id, 'made as done');

  const post = (app: typeof asAnna, kind: string, body: object) => app.request(`/kind/${kind}`, { method: 'POST', body: JSON.stringify({ projectId: a, title: 'x', ...body }), headers: { 'content-type': 'application/json' } });
  assert.equal((await post(asBob, 'note', { type: 'page' })).status, 201);
  assert.equal((await post(asAnna, 'note', { type: 'canvas' })).status, 201);
  const { id: ms } = create(ctx, 'milestone', { projectId: a, title: 'm' }) as { id: string };
  assert.equal((await asBob.request(`/kind/milestone/${ms}`, { method: 'PATCH', body: JSON.stringify({ changes: { status: 'done' }, version: 1 }), headers: { 'content-type': 'application/json' } })).status, 200);
  assert.deepEqual(profileOf(ctx, anna, 'UTC').mix, { tasks: 1, milestones: 0, pages: 0, canvases: 1 });
  assert.deepEqual(profileOf(ctx, bob, 'UTC').mix, { tasks: 2, milestones: 1, pages: 1, canvases: 0 });

  await set(asAnna, parent, { status: 'done' });
  await set(asBob, child, { status: 'open' });
  assert.deepEqual([by(parent), by(child)], [null, null], 'a subtask opened again opens the task above');
});

it('gives the past to the owner where nobody else could change tasks', () => {
  const ctx = fresh();
  const anna = addUser(ctx, 'anna');
  const bob = addUser(ctx, 'bob');
  const ids = { alone: project(ctx, anna.id, 'alone'), viewed: project(ctx, anna.id, 'viewed'), shared: project(ctx, anna.id, 'shared'), below: '' };
  ids.below = project(ctx, anna.id, 'below', { parentId: ids.shared });
  const share = ctx.sqlite.prepare('INSERT INTO share_member (id, user_id, role) VALUES (?, ?, ?)');
  share.run(ids.viewed, bob.id, 'view');
  share.run(ids.shared, bob.id, 'edit');
  for (const projectId of Object.values(ids)) {
    create(ctx, 'task', { projectId, title: 't', status: 'done' });
    create(ctx, 'note', { projectId, title: 'n' });
  }
  for (const part of readFileSync('db/migrations/0059_who_did_it.sql', 'utf8').split('--> statement-breakpoint')) if (!part.includes('ALTER TABLE')) ctx.sqlite.exec(part);
  const by = (id: string) => ctx.sqlite.prepare('SELECT done_by FROM task WHERE project_id = ?').pluck().get(id);
  const wrote = (id: string) => ctx.sqlite.prepare('SELECT created_by FROM note WHERE project_id = ?').pluck().get(id);
  assert.deepEqual([wrote(ids.alone), wrote(ids.shared)], [anna.id, null]);
  assert.deepEqual([by(ids.alone), by(ids.viewed), by(ids.shared), by(ids.below)], [anna.id, anna.id, null, null]);
});
