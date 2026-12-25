import { statSync } from 'node:fs';
import { readFile, realpath, statfs } from 'node:fs/promises';
import { dirname, sep } from 'node:path';
import { runFailed } from '../shared/backup.js';
import type { Drive, ServerHealth, ServerNumbers } from '../shared/health.js';
import { version, type Backups } from './backup.js';
import type { DbCtx } from './db.js';
import { imageStore } from './imageStore.js';
import type { Live } from './live.js';

/** How the server is and how much it holds, for the overview in the admin panel. */

/** Longest wait for another part. They are asked at the same time. */
const TIMEOUT_MS = 2000;
const WEEKS = 8;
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
  const today = new Date();
  const monday = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - ((today.getUTCDay() + 6) % 7));
  const from = Array.from({ length: WEEKS }, (_, i) => new Date(monday - (WEEKS - 1 - i) * 7 * DAY_MS).toISOString().slice(0, 10));
  const done = new Map(
    ctx.sqlite
      // On to the Sunday, then back to the Monday before it.
      .prepare(`SELECT date(done_at, 'weekday 0', '-6 days') AS week, count(*) FROM task WHERE doc = 0 AND status = 'done' AND done_at >= ? GROUP BY week`)
      .raw()
      .all(from[0]) as [string, number][],
  );
  return {
    people: count('*) FROM user'),
    active7: active(7),
    active30: active(30),
    projects: count('*) FROM project'),
    tasks: count('*) FROM task WHERE doc = 0'),
    done: count("*) FROM task WHERE doc = 0 AND status = 'done'"),
    pages: count('*) FROM note'),
    weeks: from.map((w) => ({ from: w, done: done.get(w) ?? 0 })),
  };
}

function backupOf(backups: Backups | undefined): ServerHealth['backup'] {
  const b = backups?.overview();
  if (!b?.targets.some((t) => t.on)) return null;
  const last = b.runs.find((r) => r.what !== 'restore');
  return { key: b.key, next: b.next, last: last ? { at: last.at, ok: !runFailed(last) } : null };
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
