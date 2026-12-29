import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Project, Task } from '../shared/model.js';
import { createDbCtx } from './db.js';
import { EventBus, type Audience } from './events.js';
import { create, loadTrash, remove } from './repo.js';
import { clearTrash, startTrash } from './trash.js';

const dir = mkdtempSync(join(tmpdir(), 'tasker-trash-'));
const ctx = createDbCtx(join(dir, 't.db'));
migrate(ctx.db, { migrationsFolder: 'db/migrations' });
after(() => {
  ctx.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const DAY = 864e5;
const titles = (): string[] => loadTrash(ctx, 'all').map((e) => e.title).sort();

it('deletes for good after 30 days, and what older versions left there gets 30 days too', () => {
  const heard: Audience[] = [];
  const bus = new EventBus();
  bus.subscribe((e, to) => e.event.type === 'reload' && heard.push(to));
  const project = create(ctx, 'project', { name: 'P' }) as Project;
  const away = (title: string, days: number): void => {
    const { trashId } = remove(ctx, 'task', (create(ctx, 'task', { projectId: project.id, title }) as Task).id);
    ctx.sqlite.prepare('UPDATE trash SET deleted_at = ? WHERE id = ?').run(new Date(Date.now() - days * DAY).toISOString(), trashId);
  };
  away('old', 90);
  away('new', 1);

  // The running server does it by itself.
  startTrash(ctx, bus)();
  assert.deepEqual(titles(), ['new', 'old']);
  assert.equal(clearTrash(ctx, bus, Date.now() + 28 * DAY), 0);
  assert.deepEqual(heard, []);

  assert.equal(clearTrash(ctx, bus, Date.now() + 28 * DAY + 3 * DAY), 2);
  assert.deepEqual(titles(), []);
  assert.deepEqual(heard, [{ projects: [project.id] }]);

  ctx.sqlite.prepare("UPDATE setting SET value = ? WHERE key = 'trash.since'").run(new Date(Date.now() - 40 * DAY).toISOString());
  away('over', 31);
  away('left', 29);
  startTrash(ctx, bus)();
  assert.deepEqual(titles(), ['left']);
});
