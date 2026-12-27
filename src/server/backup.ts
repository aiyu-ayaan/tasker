import Database from 'better-sqlite3';
import { Cron } from 'croner';
import { createWriteStream, readFileSync, rmSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import {
  backupName,
  backupTime,
  fieldsOf,
  isBackupName,
  isRegular,
  runFailed,
  sizeText,
  type BackupAdmin,
  type BackupChannel,
  type BackupFiles,
  type BackupRun,
  type BackupTarget,
  type ChannelKind,
  type Schedule,
  type TargetKind,
} from '../shared/backup.js';
import { tx } from '../shared/i18n/index.js';
import { BackupError, DB, FILES, KEYS, backupKey, fromFile, fromText, keyTooShort, needKey, readArchive, sizeOfFile, writeArchive, type Part } from './backupZip.js';
import { placeOf, type Place } from './backupTargets.js';
import type { DbCtx } from './db.js';
import { newId } from './ids.js';
import { imageStore } from './imageStore.js';
import { notify, type Notice } from './notify.js';
import { driveToken, enabledProviders } from './oauth.js';
import { keepInRestored, stageRestore } from './restore.js';
import { keyLines, openSecret, sealSecret } from './secrets.js';
import { getSetting, setSetting } from './settings.js';

type Kept<T> = Omit<T, 'secrets'> & { sealed: string | null };
type Lists = { targets: Kept<BackupTarget>; channels: Kept<BackupChannel> };
type Given = { kind: TargetKind | ChannelKind; fields: Record<string, string> };

const RUNS = 30;
/** `target` of an archive that somebody handed in to be restored. */
export const UPLOAD = 'upload';

const about = (id: string): string => `backup.${id}`;
const text = (e: unknown): string => {
  // `fetch` says only that it failed; why stands in the cause.
  if (e instanceof TypeError && e.message === 'fetch failed') {
    const why = e.cause as NodeJS.ErrnoException | undefined;
    return tx('backup.unreachable', why?.code ?? why?.message ?? '?');
  }
  return (e instanceof Error ? e.message : String(e)).slice(0, 300) || tx('backup.unknownError');
};
/** What helps to find the cause: codes and the status, never an address or an answer, which may hold a secret. */
const cause = (e: unknown): string => {
  if (!(e instanceof Error) || e instanceof BackupError) return '';
  const { code, cause: from, $metadata } = e as Error & { code?: unknown; $metadata?: { httpStatusCode?: number } };
  const inner = (from as NodeJS.ErrnoException | undefined)?.code;
  const known = [e.name, code, inner, $metadata?.httpStatusCode].filter((x) => typeof x === 'string' || typeof x === 'number');
  return ` [${[...new Set(known)].join(', ')}]`;
};
/** Keeps the steps of a run, and writes them to the log of the server as they happen. */
const logOf = (run: BackupRun, what: 'backup' | 'restore') => {
  const lines: string[] = (run.log = []);
  const line = (said: string): void => {
    lines.push(`${new Date().toISOString()} ${said}`);
    console.log(`${what}: ${said}`);
  };
  const failed = (said: string, e: unknown): void => {
    lines.push(`${new Date().toISOString()} ${said}${cause(e)}`);
    console.error(`${what}: ${said}${cause(e)}`);
  };
  return { line, failed };
};
type Log = ReturnType<typeof logOf>;
export const version = (): string => {
  try {
    return (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;
  } catch {
    return '';
  }
};

/** The next time after `from`, or `null` if the expression is not one. */
export function nextRun(s: Schedule, from: Date): Date | null {
  try {
    return new Cron(s.cron, { timezone: s.zone, paused: true, mode: '5-part' }).nextRun(from);
  } catch {
    return null;
  }
}

/**
 * Backups of this server: what is set up, making them, and bringing one back. One thing at a time.
 * The set-up is in the settings, its secrets sealed with the key of the server.
 */
export function startBackups(ctx: DbCtx, o: { fetch?: typeof fetch | undefined; restart?: (() => void) | undefined; every?: number } = {}) {
  const database = ctx.sqlite.name;
  const get = o.fetch ?? fetch;
  const work = `${database}.backup`;
  const uploaded = `${database}.upload.zip`;
  const folder = join(dirname(database), 'backups');
  // A run that was cut off leaves a readable copy of the database behind.
  for (const left of [work, `${database}.fetched.zip`, `${database}.restore.tmp`]) rmSync(left, { recursive: true, force: true });
  let running: BackupAdmin['running'] = null;
  let job: Promise<unknown> = Promise.resolve();

  /* ---------------------------------------------------------- Set-up */

  const read = <T>(key: string, otherwise: T): T => {
    try {
      return (JSON.parse(getSetting(ctx, key) ?? 'null') as T) ?? otherwise;
    } catch {
      return otherwise;
    }
  };
  const write = (key: string, value: unknown): void => setSetting(ctx, key, JSON.stringify(value));
  const listOf = <L extends keyof Lists>(l: L): Lists[L][] => read<Lists[L][]>(`backup.${l}`, []);
  const schedule = (): Schedule => read('backup.schedule', { on: false, cron: '0 3 * * *', zone: 'UTC' });

  const secretsOf = (x: { id: string; sealed: string | null }): Record<string, string> => {
    if (!x.sealed) return {};
    const open = openSecret(ctx, about(x.id), x.sealed);
    if (open === null) throw new BackupError(tx('backup.secretLost'));
    return JSON.parse(open) as Record<string, string>;
  };
  const names = (x: { id: string; sealed: string | null }): string[] => {
    try {
      return Object.entries(secretsOf(x)).flatMap(([k, v]) => (v ? [k] : []));
    } catch {
      return [];
    }
  };

  const overview = (): BackupAdmin => {
    const s = schedule();
    const show = <T extends { id: string; sealed: string | null }>({ sealed, ...x }: T) => ({ ...x, secrets: names({ id: x.id, sealed }) });
    return {
      key: !!backupKey(),
      keyShort: keyTooShort(),
      folder,
      google: enabledProviders(ctx).includes('google'),
      schedule: s,
      next: s.on ? (nextRun(s, new Date())?.toISOString() ?? null) : null,
      running,
      targets: listOf('targets').map(show) as BackupTarget[],
      channels: listOf('channels').map(show) as BackupChannel[],
      runs: read<BackupRun[]>('backup.runs', []),
    };
  };

  const setSchedule = (s: Schedule): void => {
    if (!nextRun(s, new Date())) throw new BackupError(tx('backup.badCron'));
    write('backup.schedule', s);
    // What lies before is not made up for.
    setSetting(ctx, 'backup.last', new Date().toISOString());
  };

  /** Takes what the form sent apart into what may be shown and what may not. */
  const sorted = (id: string, given: Given, now?: { kind: string; fields: Record<string, string>; sealed: string | null }): { fields: Record<string, string>; sealed: string | null } => {
    const all = fieldsOf(given.kind);
    const fields = Object.fromEntries(all.filter((f) => !f.secret).map((f) => [f.key, given.fields[f.key] ?? '']));
    for (const f of all) {
      if (f.url && !/^https?:\/\/[^/]/.test(fields[f.key] ?? '')) throw new BackupError(tx('backup.badAddress'));
    }
    const moved = !now || now.kind !== given.kind || all.some((f) => f.url && fields[f.key] !== now.fields[f.key]);
    const before = now?.sealed && !(moved && all.some((f) => f.secret)) ? secretsOf({ id, sealed: now.sealed }) : {};
    const secrets: Record<string, string> = { ...before };
    for (const f of all) if (f.secret && given.fields[f.key]) secrets[f.key] = given.fields[f.key]!;
    if (secrets['webhookUrl'] && !/^https?:\/\/[^/]/.test(secrets['webhookUrl'])) throw new BackupError(tx('backup.badAddress'));
    const lost = now && moved && names({ id, sealed: now.sealed }).some((k) => !secrets[k]);
    // A secret was given for the address there was; it is not sent to another one.
    if (lost) throw new BackupError(tx('backup.secretAgain'));
    for (const f of all) if (!f.optional && !(f.secret ? secrets : fields)[f.key]) throw new BackupError(tx('backup.fieldMissing', tx(`backup.field.${f.key}`)));
    return { fields, sealed: Object.keys(secrets).length ? sealSecret(ctx, about(id), JSON.stringify(secrets)) : null };
  };

  /** Adds one, or changes the one with this `id`. `false`: there is none. */
  const save = <L extends keyof Lists>(l: L, id: string | null, body: Omit<Lists[L], 'id' | 'sealed' | 'error'> & Given): boolean => {
    const list = listOf(l);
    const now = list.find((x) => x.id === id);
    if (id && !now) return false;
    const at = id ?? newId('y');
    const next = { ...body, id: at, ...sorted(at, body, now), error: null } as unknown as Lists[L];
    write(`backup.${l}`, now ? list.map((x) => (x.id === id ? next : x)) : [...list, next]);
    return true;
  };
  const remove = (l: keyof Lists, id: string): boolean => {
    const list = listOf(l);
    write(`backup.${l}`, list.filter((x) => x.id !== id));
    return list.some((x) => x.id === id);
  };
  const setError = (l: keyof Lists, id: string, error: string | null): void =>
    write(`backup.${l}`, listOf(l).map((x) => (x.id === id ? { ...x, error } : x)));

  /** After somebody has agreed at Google. */
  const connectDrive = (id: string, refresh: string): boolean => {
    const list = listOf('targets');
    if (!list.some((x) => x.id === id && x.kind === 'drive')) return false;
    write('backup.targets', list.map((x) => (x.id === id ? { ...x, sealed: sealSecret(ctx, about(id), JSON.stringify({ refresh })), error: null } : x)));
    return true;
  };

  const place = (t: Kept<BackupTarget>): Place =>
    placeOf(t.kind, { ...t.fields, ...secretsOf(t) }, { fetch: get, folder, drive: (refresh) => driveToken(ctx, refresh, get) });
  const placeAt = (id: string): Place | null => {
    const t = listOf('targets').find((x) => x.id === id);
    return t ? place(t) : null;
  };

  /* ------------------------------------------------------- Messages */

  const tell = async (n: Notice): Promise<void> => {
    await Promise.all(
      listOf('channels').filter((c) => c.on && (c.when === 'always' || !n.ok)).map(async (c) => {
        const error = await Promise.resolve().then(() => notify(c.kind, { ...c.fields, ...secretsOf(c) }, n, get)).then(() => null, text);
        if (error) console.error(`backup: ${c.name}: ${error}`);
        setError('channels', c.id, error);
      }),
    );
  };

  /** Tries one out for real. What went wrong, or `null`. */
  const test = async (l: keyof Lists, id: string): Promise<string | null> => {
    const error = await (async () => {
      if (l === 'channels') {
        const c = listOf(l).find((x) => x.id === id);
        if (!c) throw new BackupError(tx('index.notFound'));
        await notify(c.kind, { ...c.fields, ...secretsOf(c) }, { event: 'test', ok: true, title: tx('backup.testTitle'), text: tx('backup.testText') }, get);
        return;
      }
      const p = placeAt(id);
      if (!p) throw new BackupError(tx('index.notFound'));
      const [name, path] = ['tasker-test.txt', `${work}.${id}.test`];
      await writeFile(path, 'Tasker');
      try {
        await p.put(name, path);
        if (!(await p.list()).some((x) => x.name === name && x.size === 6)) throw new BackupError(tx('backup.notArrived'));
        await p.delete(name);
      } finally {
        await rm(path, { force: true });
      }
    })().then(() => null, text);
    setError(l, id, error);
    return error;
  };

  /* --------------------------------------------------------- Making */

  async function* parts(copy: string): AsyncGenerator<Part> {
    yield { name: DB, read: fromFile(copy) };
    const keys = keyLines(ctx);
    if (keys.length) yield { name: KEYS, read: fromText(`${keys.join('\n')}\n`) };
    const store = imageStore(ctx);
    // After the database, so that everything it names is there.
    for (const { key } of await store.list('projekte/')) {
      yield { name: FILES + key, packed: true, read: () => store.stream(key) as Promise<ReadableStream<Uint8Array> | null> };
    }
  }

  /** Writes an archive of everything as it is now, and reads it back once. */
  const make = async (at: Date, log: Log, suffix = ''): Promise<{ name: string; path: string; size: number }> => {
    const key = needKey();
    await rm(work, { recursive: true, force: true });
    await mkdir(work, { recursive: true, mode: 0o700 });
    const [copy, name] = [join(work, DB), backupName(at, suffix)];
    const path = join(work, name);
    log.line(tx('backup.log.copy'));
    await ctx.sqlite.backup(copy);
    const db = new Database(copy);
    // A device that was signed out must not come back with an old backup.
    db.exec('DELETE FROM session; DELETE FROM password_reset;');
    db.pragma('journal_mode = DELETE');
    db.close();
    log.line(tx('backup.log.pack', name));
    await writeArchive(path, key, { version: version(), at: at.toISOString() }, parts(copy));
    const size = await sizeOfFile(path);
    log.line(tx('backup.log.check', sizeText(size)));
    await readArchive(path, key);
    return { name, path, size };
  };

  const record = (r: BackupRun): void => write('backup.runs', [r, ...read<BackupRun[]>('backup.runs', [])].slice(0, RUNS));

  /** Puts the archive in one place, and only when it has arrived, removes the oldest there. */
  const deliver = async (t: Kept<BackupTarget>, a: { name: string; path: string; size: number }, log: Log): Promise<void> => {
    log.line(tx('backup.log.send', t.name));
    const p = place(t);
    await p.put(a.name, a.path);
    const there = await p.list();
    if (!there.some((x) => x.name === a.name && x.size === a.size)) throw new BackupError(tx('backup.notArrived'));
    log.line(tx('backup.log.arrived', t.name));
    const old = there.map((x) => x.name).filter(isRegular).sort().reverse().slice(t.keep);
    for (const name of old) {
      log.line(tx('backup.log.old', t.name, name));
      await p.delete(name);
    }
  };

  const backUp = async (what: 'manual' | 'schedule'): Promise<BackupRun> => {
    const at = new Date();
    const run: BackupRun = { at: at.toISOString(), what, ms: 0, name: '', size: 0, error: null, targets: [] };
    const log = logOf(run, 'backup');
    try {
      const targets = listOf('targets').filter((t) => t.on);
      if (!targets.length) throw new BackupError(tx('backup.noTarget'));
      const a = await make(at, log);
      Object.assign(run, { name: a.name, size: a.size });
      for (const t of targets) {
        const error = await Promise.resolve().then(() => deliver(t, a, log)).then(
          () => null,
          (e: unknown) => {
            const said = text(e);
            log.failed(`${t.name}: ${said}`, e);
            return said;
          },
        );
        setError('targets', t.id, error);
        run.targets.push({ name: t.name, error });
      }
    } catch (e) {
      run.error = text(e);
      log.failed(run.error, e);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
    run.ms = Date.now() - at.getTime();
    log.line(tx(runFailed(run) ? 'backup.log.failed' : 'backup.log.done'));
    record(run);
    const bad = [run.error, ...run.targets.map((t) => t.error && `${t.name}: ${t.error}`)].filter(Boolean).join('\n');
    const ok = !runFailed(run);
    await tell({
      event: 'backup',
      ok,
      title: ok ? tx('backup.doneTitle') : tx('backup.failedTitle'),
      text: ok ? tx('backup.doneText', run.name, sizeText(run.size), run.targets.map((t) => t.name).join(', ')) : bad,
    });
    return run;
  };

  /** `null`: something is going on already. */
  const start = <T>(what: 'backup' | 'restore', does: () => Promise<T>): Promise<T> | null => {
    if (running) return null;
    running = what;
    const p = does().finally(() => (running = null));
    job = p.catch((e: unknown) => console.error('backup:', e));
    return p;
  };

  /* ------------------------------------------------------ Bringing back */

  const restore = async (target: string, name: string): Promise<void> => {
    const at = new Date();
    const fetched = `${database}.fetched.zip`;
    const run: BackupRun = { at: at.toISOString(), what: 'restore', ms: 0, name, size: 0, error: null, targets: [] };
    const log = logOf(run, 'restore');
    try {
      const key = needKey();
      let archive = uploaded;
      if (target !== UPLOAD) {
        const p = placeAt(target);
        if (!p || !isBackupName(name)) throw new BackupError(tx('index.notFound'));
        archive = fetched;
        log.line(tx('backup.log.fetch', name));
        await (await p.get(name)).pipeTo(Writable.toWeb(createWriteStream(fetched, { mode: 0o600 })) as WritableStream<Uint8Array>);
      }
      run.size = await sizeOfFile(archive);
      log.line(tx('backup.log.check', sizeText(run.size)));
      // Is it any good? Only then the present state is worth the time it takes to keep it.
      await readArchive(archive, key);
      const safety = await make(at, log, '-before-restore');
      await placeOf('folder', {}, { fetch: get, folder, drive: async () => '' }).put(safety.name, safety.path);
      log.line(tx('backup.log.stage'));
      await stageRestore(database, archive, key);
    } catch (e) {
      run.error = text(e);
      log.failed(run.error, e);
    } finally {
      await rm(work, { recursive: true, force: true });
      await rm(fetched, { force: true });
      if (!run.error) await rm(uploaded, { force: true });
    }
    run.ms = Date.now() - at.getTime();
    log.line(tx(run.error ? 'backup.log.failed' : 'backup.log.done'));
    record(run);
    // What this server did stays known, and it does not make up for a schedule from back then.
    if (!run.error) keepInRestored(database, { 'backup.runs': getSetting(ctx, 'backup.runs'), 'backup.last': at.toISOString() });
    await tell({ event: 'restore', ok: !run.error, title: run.error ? tx('backup.restoreFailedTitle') : tx('backup.restoredTitle'), text: run.error ?? tx('backup.restoredText', name) });
    if (!run.error) o.restart?.();
  };

  /** Keeps an archive that somebody sends, to be restored. */
  const receive = async (body: ReadableStream<Uint8Array>): Promise<number> => {
    await body.pipeTo(Writable.toWeb(createWriteStream(uploaded, { mode: 0o600 })) as WritableStream<Uint8Array>);
    return sizeOfFile(uploaded);
  };

  const files = (): Promise<BackupFiles> =>
    Promise.all(
      listOf('targets').map(async (t) => {
        try {
          const found = (await place(t).list()).filter((f) => isBackupName(f.name));
          return { target: t.id, name: t.name, error: null, files: found.sort((a, b) => backupTime(b.name)!.getTime() - backupTime(a.name)!.getTime()) };
        } catch (e) {
          return { target: t.id, name: t.name, error: text(e), files: [] };
        }
      }),
    );

  /* -------------------------------------------------------- Schedule */

  /** One that was due while the server was off is made up for once. */
  const tick = (): Promise<unknown> | null => {
    const s = schedule();
    const due = s.on && !running ? nextRun(s, new Date(getSetting(ctx, 'backup.last') ?? Date.now())) : null;
    if (!due || due > new Date()) return null;
    setSetting(ctx, 'backup.last', new Date().toISOString());
    return start('backup', () => backUp('schedule'));
  };
  const timer = setInterval(() => void tick(), o.every ?? 30_000).unref();

  return {
    overview, setSchedule, save, remove, test, connectDrive, placeAt, files, receive, tick,
    backUp: () => start('backup', () => backUp('manual')),
    restore: (target: string, name: string) => start('restore', () => restore(target, name)),
    /** Until nothing is going on. */
    idle: () => job,
    stop: () => clearInterval(timer),
  };
}
export type Backups = ReturnType<typeof startBackups>;
