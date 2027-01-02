import type { Profile } from '../shared/profile.js';
import { readable } from './access.js';
import type { User } from './auth.js';
import type { DbCtx } from './db.js';

/** How far back the activity goes: 53 weeks fill a year whatever weekday it is. */
const DAYS = 53 * 7;
const DAY = 86_400_000;

/** Turns a moment into the calendar day somebody in `zone` had then. */
function dayIn(zone: string | undefined): (at: string | number) => string {
  const parts = (timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  let f: Intl.DateTimeFormat;
  try {
    f = parts(zone || 'UTC');
  } catch {
    f = parts('UTC');
  }
  return (at) => f.format(new Date(at));
}

const before = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00Z`) - n * DAY).toISOString().slice(0, 10);

/** The days in a row with something done, up to today or yesterday, and the longest there ever were. */
function streaks(days: string[], today: string): { now: number; best: number } {
  let best = 0;
  let run = 0;
  let last = '';
  for (const d of [...days].sort()) {
    run = last && before(d, 1) === last ? run + 1 : 1;
    best = Math.max(best, run);
    last = d;
  }
  // Today is not over yet: a streak that reached yesterday still goes on.
  return { now: last && last >= before(today, 1) ? run : 0, best };
}

/**
 * The numbers on somebody's profile. Who finished a task is not stored, so they count what was finished in the projects
 * the person owns, archived tasks too.
 */
export function profileOf(ctx: DbCtx, user: User, zone?: string, now = Date.now()): Profile {
  const all = <T>(sql: string, ...args: unknown[]): T[] => ctx.sqlite.prepare(sql).all(...args) as T[];
  // Galleries and deleted projects have an owner as well.
  const own = all<{ id: string }>('SELECT p.id FROM project p JOIN resource_owner o ON o.id = p.id WHERE o.user_id = ?', user.id).map((r) => r.id);
  const mine = JSON.stringify(own);
  const IN = 'project_id IN (SELECT value FROM json_each(?))';

  const tasks = { open: 0, ready: 0, progress: 0, done: 0 };
  const open = new Map<string, number>();
  for (const r of all<{ id: string; status: keyof typeof tasks; n: number }>(
    `SELECT project_id AS id, status, count(*) AS n FROM task
      WHERE doc = 0 AND ${IN} AND (status = 'done' OR (archived_at IS NULL AND hidden_by IS NULL)) GROUP BY project_id, status`,
    mine,
  )) {
    tasks[r.status] += r.n;
    if (r.status !== 'done') open.set(r.id, (open.get(r.id) ?? 0) + r.n);
  }

  const dayOf = dayIn(zone);
  const today = dayOf(now);
  const counts = new Map<string, number>();
  const recent = new Map<string, number>();
  const month = before(today, 29);
  for (const r of all<{ id: string; at: string }>(`SELECT project_id AS id, done_at AS at FROM task WHERE doc = 0 AND status = 'done' AND done_at IS NOT NULL AND ${IN}`, mine)) {
    const day = dayOf(r.at);
    if (day > today) continue;
    counts.set(day, (counts.get(day) ?? 0) + 1);
    if (day >= month) recent.set(r.id, (recent.get(r.id) ?? 0) + 1);
  }
  const since = (n: number): number => [...counts].reduce((sum, [d, c]) => (d >= before(today, n - 1) ? sum + c : sum), 0);

  const milestones = { active: 0, done: 0 };
  for (const r of all<{ done: number; n: number }>(
    `SELECT status = 'done' AS done, count(*) AS n FROM milestone WHERE ${IN} AND (status = 'done' OR archived_at IS NULL) GROUP BY 1`,
    mine,
  )) milestones[r.done ? 'done' : 'active'] = r.n;
  const notes = new Map(all<{ type: string; n: number }>(`SELECT type, count(*) AS n FROM note WHERE ${IN} GROUP BY type`, mine).map((r) => [r.type, r.n]));

  return {
    since: (ctx.sqlite.prepare('SELECT created_at FROM user WHERE id = ?').pluck().get(user.id) as string | undefined) ?? new Date(now).toISOString(),
    today,
    projects: { own: own.length, shared: new Set(readable(ctx, user.id).filter((id) => !own.includes(id))).size },
    pages: notes.get('page') ?? 0,
    canvases: notes.get('canvas') ?? 0,
    tasks,
    milestones,
    week: since(7),
    month: since(30),
    streak: streaks([...counts.keys()], today),
    days: [...counts].filter(([d]) => d >= before(today, DAYS - 1)).sort(([a], [b]) => a.localeCompare(b)).map(([day, n]) => ({ day, n })),
    busiest: [...recent].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, done]) => ({ id, done, open: open.get(id) ?? 0 })),
  };
}
