import { backfillLog, type LogEntry, msPoints, nextEntry } from '../shared/burnup.js';
import type { Milestone, Task } from '../shared/model.js';
import { Workspace } from '../shared/workspace.js';
import { inScope, scopeParams, type Scope } from './access.js';
import type { DbCtx } from './db.js';

/**
 * Schreibt das Burnup-Protokoll aller aktiven Milestones fort, wie `logScopes`
 * im Prototyp nach jeder Änderung. Milestones ohne Protokoll bekommen es erst
 * aus den Abschlusszeitpunkten nachgetragen.
 *
 * Der Server rechnet nur mit Zeitpunkten in UTC; Kalendertage bildet der Client.
 */
export function logScopes(ctx: DbCtx, at: string = new Date().toISOString()): void {
  ctx.sqlite.transaction(() => {
    const ws = countable(ctx);
    const last = lastLogged(ctx);
    const put = ctx.sqlite.prepare(
      'INSERT OR REPLACE INTO milestone_log (milestone_id, at, scope, done) VALUES (?, ?, ?, ?)',
    );

    for (const m of ws.milestones) {
      const before = last.get(m.id);
      const log = before ? [before] : backfillLog(ws, m);
      if (!before) for (const e of log) put.run(m.id, e.at, e.s, e.dn);
      const { s, dn } = msPoints(ws, m);
      const e = nextEntry(log, s, dn, at);
      if (e) put.run(m.id, e.at, e.s, e.dn);
    }
  })();
}

/**
 * The active milestones with everything below them, archived tasks too, and of each only what counting needs.
 * This runs after every change, so it must not read the texts.
 */
function countable(ctx: DbCtx): Workspace {
  const milestones = ctx.sqlite.prepare('SELECT id FROM milestone WHERE archived_at IS NULL').all() as { id: string }[];
  const tasks = ctx.sqlite
    .prepare(
      `WITH RECURSIVE sub(id, parentId, milestoneId, status, doneAt, archivedAt) AS (
         SELECT t.id, t.parent_id, t.milestone_id, t.status, t.done_at, t.archived_at
           FROM milestone m JOIN task t ON t.milestone_id = m.id WHERE m.archived_at IS NULL AND t.parent_id IS NULL
         UNION ALL
         SELECT t.id, t.parent_id, t.milestone_id, t.status, t.done_at, t.archived_at FROM sub JOIN task t ON t.parent_id = sub.id
       ) SELECT * FROM sub`,
    )
    .all() as Pick<Task, 'id' | 'parentId' | 'milestoneId' | 'status' | 'doneAt' | 'archivedAt'>[];
  return new Workspace({
    projects: [], marks: [], groups: [], releases: [], stages: [], headings: [], pillars: [], terms: [], catalogs: [], notes: [],
    milestones: milestones.map((m) => ({ ...m, releaseId: null, deps: [] as string[] }) as unknown as Milestone),
    tasks: tasks.map((t) => ({ ...t, deps: [] as string[], order: 0 }) as unknown as Task),
  });
}

/** The latest entry of each milestone. SQLite takes the other columns from the row `max` found. */
const lastLogged = (ctx: DbCtx): Map<string, LogEntry> =>
  new Map(
    (ctx.sqlite.prepare('SELECT milestone_id AS id, max(at) AS at, scope AS s, done AS dn FROM milestone_log GROUP BY milestone_id').all() as ({ id: string } & LogEntry)[])
      .map(({ id, ...e }) => [id, e]),
  );

/** Die Protokolle der aktiven Milestones, je Milestone zeitlich sortiert. */
export function loadLogs(ctx: DbCtx, scope: Scope): Record<string, LogEntry[]> {
  const rows = ctx.sqlite
    .prepare(
      `SELECT l.milestone_id AS id, l.at AS at, l.scope AS s, l.done AS dn
       FROM milestone_log l JOIN milestone m ON m.id = l.milestone_id
       WHERE m.archived_at IS NULL AND ${inScope('m.project_id')} ORDER BY l.milestone_id, l.at`,
    )
    .all(scopeParams(scope)) as ({ id: string } & LogEntry)[];
  const out: Record<string, LogEntry[]> = {};
  for (const { id, ...e } of rows) (out[id] ??= []).push(e);
  return out;
}
