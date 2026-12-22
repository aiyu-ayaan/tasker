import { backfillLog, type LogEntry, msPoints, nextEntry } from '../shared/burnup.js';
import { Workspace } from '../shared/workspace.js';
import { inScope, scopeParams, type Scope } from './access.js';
import type { DbCtx } from './db.js';
import { loadBootstrap } from './repo.js';

/**
 * Schreibt das Burnup-Protokoll aller aktiven Milestones fort, wie `logScopes`
 * im Prototyp nach jeder Änderung. Milestones ohne Protokoll bekommen es erst
 * aus den Abschlusszeitpunkten nachgetragen.
 *
 * Der Server rechnet nur mit Zeitpunkten in UTC; Kalendertage bildet der Client.
 */
export function logScopes(ctx: DbCtx, at: string = new Date().toISOString()): void {
  ctx.sqlite.transaction(() => {
    const ws = new Workspace(loadBootstrap(ctx, 'all'));
    const logs = loadLogs(ctx, 'all');
    const put = ctx.sqlite.prepare(
      'INSERT OR REPLACE INTO milestone_log (milestone_id, at, scope, done) VALUES (?, ?, ?, ?)',
    );

    for (const m of ws.milestones) {
      let log = logs[m.id];
      if (!log) {
        log = backfillLog(ws, m);
        for (const e of log) put.run(m.id, e.at, e.s, e.dn);
      }
      const { s, dn } = msPoints(ws, m);
      const e = nextEntry(log, s, dn, at);
      if (e) put.run(m.id, e.at, e.s, e.dn);
    }
  })();
}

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
