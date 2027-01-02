/** The numbers on the profile: only one's own projects, and days where the person is. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { claim } from './access.js';
import { createDbCtx } from './db.js';
import { profileOf } from './profile.js';
import { create } from './repo.js';
import { addUser } from './testing.js';

const dir = mkdtempSync(join(tmpdir(), 'tasker-profile-'));
const ctx = createDbCtx(join(dir, 'p.db'));
after(() => {
  ctx.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

it('counts what is in the own projects, by the days of the person', () => {
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  const anna = addUser(ctx, 'anna');
  const bob = addUser(ctx, 'bob');
  const project = (who: string, name: string): string => {
    const { id } = create(ctx, 'project', { name }) as { id: string };
    claim(ctx, id, who);
    return id;
  };
  const a = project(anna.id, 'A');
  const b = project(bob.id, 'B');
  const task = (projectId: string, status: string, doneAt: string | null = null, more = ''): void => {
    const { id } = create(ctx, 'task', { projectId, title: 't' }) as { id: string };
    ctx.sqlite.prepare(`UPDATE task SET status = ?, done_at = ? ${more} WHERE id = ?`).run(status, doneAt, id);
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
  const p = profileOf(ctx, anna, 'Asia/Kolkata', now);
  assert.deepEqual(p.tasks, { open: 1, ready: 0, progress: 1, done: 6 });
  assert.equal(p.today, '2026-06-10');
  assert.deepEqual(p.projects, { own: 1, shared: 0 });
  assert.deepEqual(p.streak, { now: 2, best: 2 }, 'the 8th and 9th; today may still come');
  assert.deepEqual([p.week, p.month], [2, 3]);
  assert.deepEqual(p.days.map((d) => d.day), ['2026-05-02', '2026-05-03', '2026-06-01', '2026-06-08', '2026-06-09']);
  assert.deepEqual(p.busiest, [{ id: a, done: 3, open: 2 }]);

  const utc = profileOf(ctx, anna, 'No/Where', now);
  assert.deepEqual(utc.days.at(-1), { day: '2026-06-08', n: 2 }, 'an unknown zone counts as UTC');
  assert.equal(profileOf(ctx, anna, 'UTC', now + 86_400_000).streak.now, 0, 'over after a day without');
  assert.equal(profileOf(ctx, addUser(ctx, 'new'), 'UTC', now).streak.best, 0, 'an empty account');
});
