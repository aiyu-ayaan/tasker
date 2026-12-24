import Database from 'better-sqlite3';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { tx } from '../shared/i18n/index.js';
import { BackupError, DB, FILES, KEYS, readArchive, type Manifest } from './backupZip.js';

/**
 * Bringing a backup back has two steps. `stageRestore` unpacks and checks everything beside the
 * database and changes nothing. Only the next start of the server puts it in place, before anything
 * has the database open (`applyRestore`). So this file must not import `db.ts`.
 */
const staged = (db: string): string => `${db}.restore`;
/** What there was before the last restore. */
export const asideOf = (db: string): string => `${db}.before-restore`;
/** Pictures and files that still have to be sent to a bucket. */
export const toUpload = (db: string): string => `${db}.restore-files`;

/** The newest migration this version knows. */
const newestMigration = (): number =>
  Math.max(...(JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as { entries: { when: number }[] }).entries.map((e) => e.when));

function checkDatabase(path: string): void {
  const db = new Database(path);
  try {
    if (db.pragma('quick_check', { simple: true }) !== 'ok' || !db.prepare('SELECT 1 FROM user WHERE owner = 1').get()) throw new BackupError(tx('backup.damaged'));
    const at = db.prepare('SELECT max(created_at) FROM __drizzle_migrations').pluck().get() as number;
    if (at > newestMigration()) throw new BackupError(tx('backup.newer'));
    // So that `-wal` and `-shm` do not stay beside it.
    db.pragma('journal_mode = DELETE');
  } finally {
    db.close();
  }
}

export async function stageRestore(database: string, archive: string, key: string): Promise<Manifest> {
  const [to, tmp] = [staged(database), `${staged(database)}.tmp`];
  await rm(tmp, { recursive: true, force: true });
  try {
    mkdirSync(tmp, { recursive: true, mode: 0o700 });
    const m = await readArchive(archive, key, tmp);
    checkDatabase(join(tmp, DB));
    mkdirSync(join(tmp, FILES), { recursive: true });
    await rm(to, { recursive: true, force: true });
    // From here on the next start takes it.
    await rename(tmp, to);
    return m;
  } catch (e) {
    await rm(tmp, { recursive: true, force: true });
    throw e;
  }
}

/** Settings of the present server that the one brought back takes over. */
export function keepInRestored(database: string, settings: Record<string, string | null>): void {
  const db = new Database(join(staged(database), DB));
  try {
    const put = db.prepare('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value');
    for (const [key, value] of Object.entries(settings)) if (value !== null) put.run(key, value);
  } finally {
    db.close();
  }
}

/**
 * Puts a checked backup in place, if one waits, and moves what was there aside. Each part is done
 * when it is gone from the waiting folder, so a start that was cut off goes on where it stopped.
 */
export function applyRestore(database: string, bucket: boolean): boolean {
  const from = staged(database);
  if (!existsSync(from)) return false;
  const [data, aside, begun] = [dirname(database), asideOf(database), join(from, 'begun')];
  if (!existsSync(begun)) {
    rmSync(aside, { recursive: true, force: true });
    mkdirSync(begun);
  }
  mkdirSync(aside, { recursive: true, mode: 0o700 });
  const swap = (part: string, to: string, old: string, also: string[] = []): void => {
    if (!existsSync(join(from, part))) return;
    for (const end of [...also, '']) {
      if (existsSync(to + end) && !existsSync(join(aside, old + end))) renameSync(to + end, join(aside, old + end));
    }
    renameSync(join(from, part), to);
  };
  swap(KEYS, join(data, KEYS), KEYS);
  if (bucket) {
    rmSync(toUpload(database), { recursive: true, force: true });
    if (existsSync(join(from, FILES))) renameSync(join(from, FILES), toUpload(database));
  } else swap(FILES, join(data, 'bilder'), 'bilder');
  // Last, because without it nothing of the rest counts.
  swap(DB, database, DB, ['-wal', '-shm']);
  rmSync(from, { recursive: true, force: true });
  return true;
}

/** For a server that no longer starts: `node dist/server/restore.js <file.zip>`, then start it. */
if (/[\\/]restore\.[jt]s$/.test(process.argv[1] ?? '')) {
  const [file, key] = [process.argv[2], process.env['BACKUP_KEY']];
  if (!file || !key) {
    console.error(tx('backup.usage'));
    process.exit(1);
  }
  try {
    const m = await stageRestore(resolve(process.env['DATABASE_PATH'] ?? './data/tasker.db'), resolve(file), key);
    console.log(tx('backup.staged', m.at));
  } catch (e) {
    console.error(e instanceof BackupError ? e.message : e);
    process.exit(1);
  }
}
