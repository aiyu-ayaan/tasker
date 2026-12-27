import { statSync } from 'node:fs';
import { readFile, realpath, statfs } from 'node:fs/promises';
import { dirname, sep } from 'node:path';
import { runFailed } from '../shared/backup.js';
import { DAYS, type Drive, type ServerHealth, type ServerNumbers } from '../shared/health.js';
import { version, type Backups } from './backup.js';
import type { DbCtx } from './db.js';
import { imageStore } from './imageStore.js';
import type { Live } from './live.js';

/** How the server is and how much it holds, for the overview in the admin panel. */

/** Longest wait for another part. They are asked at the same time. */
const TIMEOUT_MS = 2000;
const DAY_MS = 86_400_000;

/** What `ask` gives, or `null` if it fails or takes too long. A folder on a lost network drive heeds no signal, so there is a timer too. */
async function within<T>(ask: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
  const stop = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((done) => {
    timer = setTimeout(() => {
      stop.abort();
      done(null);
    }, TIMEOUT_MS);
  });
  try {
    return await Promise.race([ask(stop.signal).catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}

const orNull = <T>(read: () => T): T | null => {
  try {
    return read();
  } catch (e) {
    console.error('health:', e);
    return null;
  }
};

/** The mount a folder lies in, from `/proc/self/mountinfo`: the longest one above it, the last of equal ones. */
export function mountOf(mounts: string, folder: string): Pick<Drive, 'device' | 'mount' | 'type'> | null {
  let best: Pick<Drive, 'device' | 'mount' | 'type'> | null = null;
  // Spaces and the like are written as \040.
  const plain = (s: string): string => s.replace(/\\([0-7]{3})/g, (_, o: string) => String.fromCharCode(parseInt(o, 8)));
  for (const line of mounts.split('\n')) {
    const [left, right] = line.split(' - ');
    const mount = plain(left?.split(' ')[4] ?? '');
    const [type, device] = right?.split(' ') ?? [];
    if (!mount || !type || !device) continue;
    if (folder !== mount && !folder.startsWith(mount.endsWith('/') ? mount : `${mount}/`)) continue;
    if (!best || mount.length >= best.mount.length) best = { device: plain(device), mount, type };
  }
  return best;
}

async function driveOf(folder: string): Promise<Omit<Drive, 'holds'>> {
  // The folder of the images is made with the first one.
  const real = await realpath(folder).catch(() => realpath(dirname(folder)));
  const [fs, mounts] = await Promise.all([statfs(real), readFile('/proc/self/mountinfo', 'utf8').catch(() => '')]);
  return { ...(mountOf(mounts, real) ?? { device: '', mount: real, type: '' }), free: fs.bavail * fs.bsize, size: fs.blocks * fs.bsize };
}

/** The drives with data of Tasker, each once. One that does not answer is left out. */
async function drivesOf(database: string, images: string | undefined): Promise<Drive[]> {
  const [first, second] = await Promise.all([within(() => driveOf(database)), images === undefined ? null : within(() => driveOf(images))]);
  if (first && second && (first.mount === second.mount || (!first.type && images!.startsWith(`${database}${sep}`)))) return [{ ...first, holds: ['database', 'images'] }];
  return [...(first ? [{ ...first, holds: ['database' as const] }] : []), ...(second ? [{ ...second, holds: ['images' as const] }] : [])];
}

function numbersOf(ctx: DbCtx): ServerNumbers {
  const count = (sql: string, ...args: string[]): number => ctx.sqlite.prepare(`SELECT count(${sql}`).pluck().get(...args) as number;
  const active = (days: number): number => count('DISTINCT user_id) FROM session WHERE last_seen_at >= ?', new Date(Date.now() - days * DAY_MS).toISOString());
  const rows = (sql: string, ...args: string[]): [string, number][] => ctx.sqlite.prepare(sql).raw().all(...args) as [string, number][];
  const days = Array.from({ length: DAYS }, (_, i) => new Date(Date.now() - (DAYS - 1 - i) * DAY_MS).toISOString().slice(0, 10));
  const perDay = (at: string, from: string) => new Map(rows(`SELECT date(${at}) AS day, count(*) FROM ${from} AND ${at} >= ? GROUP BY day`, days[0]!));
  const done = perDay('done_at', "task WHERE doc = 0 AND status = 'done'");
  const tasks = perDay('created_at', 'task WHERE doc = 0');
  const pages = perDay('created_at', 'note WHERE 1');
  return {
    people: count('*) FROM user'),
    active7: active(7),
    projects: count('*) FROM project'),
    tasks: count('*) FROM task WHERE doc = 0'),
    status: { open: 0, ready: 0, progress: 0, done: 0, ...Object.fromEntries(rows('SELECT status, count(*) FROM task WHERE doc = 0 GROUP BY status')) },
    pages: count('*) FROM note'),
    days: days.map((day) => ({ day, done: done.get(day) ?? 0, tasks: tasks.get(day) ?? 0, pages: pages.get(day) ?? 0 })),
  };
}

function backupOf(backups: Backups | undefined): ServerHealth['backup'] {
  const b = backups?.overview();
  if (!b?.targets.some((t) => t.on)) return null;
  const last = b.runs.find((r) => r.what !== 'restore');
  return { key: b.key, next: b.next, last: last ? { at: last.at, ok: !runFailed(last), why: last.error ?? last.targets.flatMap((t) => (t.error ? [`${t.name}: ${t.error}`] : []))[0] ?? null } : null };
}

export async function healthOf(ctx: DbCtx, o: { live?: Live | undefined; backups?: Backups | undefined }): Promise<ServerHealth> {
  const path = ctx.sqlite.name;
  const store = imageStore(ctx);
  const sum = (table: 'image' | 'file') => orNull(() => ctx.sqlite.prepare(`SELECT coalesce(sum(size), 0) FROM ${table}`).pluck().get() as number);
  const [live, stored, drives] = await Promise.all([
    o.live ? within(o.live.check) : null,
    within((signal) => store.check(signal).then(() => true)),
    drivesOf(dirname(path), store.folder),
  ]);
  const numbers = orNull(() => numbersOf(ctx));
  return {
    version: version(),
    uptime: Math.floor(process.uptime()),
    database: numbers !== null,
    live: o.live ? !!live : null,
    imageStore: { kind: store.kind === 'bucket' ? 's3' : 'folder', ok: !!stored },
    backup: orNull(() => backupOf(o.backups)),
    storage: {
      // What was written last stands beside it until SQLite moves it over.
      database: orNull(() => statSync(path).size + (statSync(`${path}-wal`, { throwIfNoEntry: false })?.size ?? 0)),
      images: sum('image'),
      files: sum('file'),
      drives,
    },
    numbers,
  };
}
