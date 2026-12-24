import { createHash, createHmac, randomInt } from 'node:crypto';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import { z } from 'zod';
import type { Github, GithubAdmin, GithubRepo, GithubRestore, githubLinkBody, githubRestoreBody } from '../shared/github.js';
import { importKey, openBytes, sealBytes, type Bytes, type Key } from '../shared/sealed.js';
import { tx } from '../shared/i18n/index.js';
import { isOwner } from './access.js';
import type { DbCtx } from './db.js';
import type { EventBus } from './events.js';
import { GithubError, gitHash, githubApi, type Change, type Entry, type GithubApi, type Repo } from './githubApi.js';
import { enabledProviders } from './oauth.js';
import { ArchiveError, exportProject, importProject, parseRows, rowsToJson, treeOf, type Archive } from './projectArchive.js';
import { readablePages } from './projectPages.js';
import { openSecret, sealSecret } from './secrets.js';
import { getSetting, setSetting } from './settings.js';

/**
 * Keeps projects in repositories of the people they belong to. Tasker only writes there; what others
 * change in its files is written over with the next change. Files it did not make are left alone.
 *
 * Readable: `.tasker/data.json` with everything, `files/` and pages to read. Encrypted: the same
 * data and files, sealed with a key that never leaves this server unless the person asks for it.
 */

/** The answer to a question, not a failure: the client asks and tries again. */
export class GithubAsk extends Error {
  constructor(message: string, readonly ask: 'replace' | 'key') {
    super(message);
  }
}
const known = (e: unknown): e is Error => e instanceof GithubError || e instanceof ArchiveError || e instanceof GithubAsk;

const MARKER = '.tasker/project.json';
const DATA = '.tasker/data.json';
const SEALED = '.tasker/data';
const README = 'README.md';
/** Tasker clears up in these places. Everything else in the repository belongs to its owner. */
const OURS = /^(?:\.tasker|files|pages|tasks|design)\//;
const marker = z.object({ app: z.literal('tasker'), format: z.literal(1), encrypted: z.boolean() });
const NOTE = 'Synced by Tasker';

/** GitHub allows about 80 new files a minute; each batch is a commit, so that a long first time does not start over. */
const BATCH = 40;
const MAX_FILE = 95 * 1024 * 1024;
const MAX_DATA = 300 * 1024 * 1024;

type Sync = { project_id: string; user_id: string; repo: string; private: number; sealed_key: string | null; hash: string | null; at: string | null; error: string | null };

/* --------------------------------------------------------------------- Key */

/** Without the letters and digits that look alike. 32 of them are 160 bits. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newSyncKey = (): string => Array.from({ length: 8 }, () => Array.from({ length: 4 }, () => LETTERS[randomInt(32)]).join('')).join('-');
const bare = (key: string): string => key.toUpperCase().replace(/[^A-Z0-9]/g, '');
const rawKey = (key: string): Buffer => createHash('sha256').update(`tasker.github.${bare(key)}`).digest();
const keyFor = (key: string): Promise<Key> => importKey(new Uint8Array(rawKey(key)));
/** What a file is called in an encrypted repository: says nothing, and is the same every time. */
const nameFor = (key: string, name: string): string => `files/${createHmac('sha256', rawKey(key)).update(name).digest('hex').slice(0, 32)}`;

const tokenOf = (user: string): string => `github.${user}`;
const keyOf = (project: string): string => `github.sync.${project}`;

export type GithubSyncs = ReturnType<typeof startGithub>;

export function startGithub(ctx: DbCtx, bus: EventBus, o: { fetch?: typeof fetch | undefined; every?: number; pause?: number; quiet?: number } = {}) {
  const get = o.fetch ?? fetch;
  /** How long nobody has to write until it is sent. */
  const quiet = o.quiet ?? 60_000;
  const all = <T>(sql: string, ...p: unknown[]): T[] => ctx.sqlite.prepare(sql).all(...p) as T[];
  const one = <T>(sql: string, ...p: unknown[]): T | undefined => ctx.sqlite.prepare(sql).get(...p) as T | undefined;

  const ready = (): boolean => enabledProviders(ctx).includes('github');
  const on = (): boolean => ready() && getSetting(ctx, 'github.sync') === '1';

  const accountOf = (user: string) => one<{ login: string; sealed: string }>('SELECT login, sealed FROM github_account WHERE user_id = ?', user);
  function apiOf(user: string): GithubApi {
    const a = accountOf(user);
    const token = a && openSecret(ctx, tokenOf(user), a.sealed);
    if (!token) throw new GithubError(tx('github.reconnect'), 401, true);
    return githubApi(token, get);
  }
  const syncOf = (project: string) => one<Sync>('SELECT * FROM github_sync WHERE project_id = ?', project);
  const openKey = (s: Sync): string | null => {
    if (!s.sealed_key) return null;
    const key = openSecret(ctx, keyOf(s.project_id), s.sealed_key);
    // Never go on readable where it was to be encrypted.
    if (!key) throw new GithubError(tx('github.keyLost'));
    return key;
  };

  /* ---------------------------------------------------------------- Sending */

  const isSealedTree = (project: string): boolean =>
    !!one('SELECT 1 FROM project WHERE sealed = 1 AND id IN (SELECT value FROM json_each(?))', JSON.stringify(treeOf(ctx, project)));

  /** What belongs into the repository: short texts, and pictures and files by their path. */
  async function contents(a: Archive, key: string | null): Promise<{ texts: Map<string, string>; blobs: Map<string, () => Promise<Buffer | null>>; hash: string }> {
    const data = rowsToJson(a.rows);
    const hash = createHash('sha256').update(`${key ? 'sealed' : 'readable'}\n${data}`).digest('base64url');
    const name = String(a.rows['project']![0]!['name']);
    const mark = `${JSON.stringify({ app: 'tasker', format: 1, encrypted: !!key }, null, 2)}\n`;
    if (key) {
      const k = await keyFor(key);
      const packed = brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
      const seal = async (about: string, b: Buffer): Promise<Buffer> => Buffer.from(await sealBytes(k, about, new Uint8Array(b)));
      return {
        hash,
        texts: new Map([[README, tx('github.readmeSealed')], [MARKER, mark]]),
        blobs: new Map([
          [SEALED, () => seal(SEALED, packed)],
          ...a.assets.map((x) => {
            const path = nameFor(key, x.name);
            return [path, async () => x.read().then((b) => b && seal(path, b))] as const;
          }),
        ]),
      };
    }
    return {
      hash,
      texts: new Map([[README, tx('github.readme', name)], [MARKER, mark], ...readablePages(a.rows)]),
      blobs: new Map([[DATA, async () => Buffer.from(data)], ...a.assets.map((x) => [`files/${x.name}`, x.read] as const)]),
    };
  }

  /** `again`: also if nothing has changed since. */
  async function push(s: Sync, again: boolean): Promise<void> {
    if (!isOwner(ctx, s.user_id, s.project_id)) throw new GithubError(tx('github.notYours'));
    const key = openKey(s);
    if (!key && isSealedTree(s.project_id)) throw new GithubError(tx('github.needsEncryption'));
    const archive = await exportProject(ctx, s.project_id);
    const { texts, blobs, hash } = await contents(archive, key);
    if (hash !== s.hash || again) {
      const api = apiOf(s.user_id);
      const repo = await api.repo(s.repo);
      if (!repo) throw new GithubError(tx('github.gone', s.repo));
      if (repo.permissions?.push === false) throw new GithubError(tx('github.mayNotWrite', s.repo));
      // Somebody opened it on GitHub. What is readable does not go there without being asked again.
      if (!key && s.private && !repo.private) throw new GithubError(tx('github.nowPublic', s.repo));
      let head = await api.head(repo);
      if (!head) {
        await api.first(repo, README, texts.get(README)!, tx('github.commit'));
        head = await api.head(repo);
        if (!head) throw new GithubError(tx('github.refused', 404));
      }
      const { tree, files } = await api.files(repo, head);
      let at = { commit: head, tree };

      const changes: Change[] = [...texts].flatMap(([path, text]) => (files.get(path)?.sha === gitHash(text) ? [] : [{ path, text }]));
      // Pictures and files never change under their name, so what is there is right. The data does.
      const missing = [...blobs].filter(([path]) => path === DATA || path === SEALED || !files.has(path));
      let batch: Change[] = [];
      for (const [path, read] of missing.reverse()) {
        const bytes = await read();
        if (!bytes || bytes.length > MAX_FILE) {
          if (path === DATA || path === SEALED) throw new GithubError(tx('github.tooLarge'));
          continue;
        }
        if (files.get(path)?.sha === gitHash(bytes)) continue;
        if (path === SEALED && hash === s.hash && files.has(path)) continue;
        batch.push({ path, sha: await api.store(repo, bytes) });
        if (missing.length > 1) await new Promise((r) => setTimeout(r, o.pause ?? 800));
        if (batch.length >= BATCH) {
          at = await api.commit(repo, at, batch, tx('github.commit'));
          batch = [];
        }
      }
      for (const path of files.keys()) if (OURS.test(path) && !texts.has(path) && !blobs.has(path)) changes.push({ path, sha: null });
      changes.push(...batch);
      if (changes.length) await api.commit(repo, at, changes, tx('github.commit'));
    }
    ctx.sqlite.prepare('UPDATE github_sync SET hash = ?, at = ?, error = NULL WHERE project_id = ? AND repo = ?').run(hash, new Date().toISOString(), s.project_id, s.repo);
  }

  /* ------------------------------------------------------------------ When */

  /** One at a time: a project is in memory as a whole while it is sent. */
  let line: Promise<unknown> = Promise.resolve();
  const running = new Set<string>();
  /** Since when a project waits, and when something last happened to it. */
  const waiting = new Map<string, { since: number; last: number }>();
  /** Not before then again, after something went wrong. */
  const later = new Map<string, { until: number; wait: number }>();

  /** Resolves when it is done; what went wrong stands in the row then. */
  function send(project: string, again = false): Promise<void> {
    if (running.has(project)) return line as Promise<void>;
    running.add(project);
    waiting.delete(project);
    const job = line.then(async () => {
      const s = syncOf(project);
      try {
        if (s && on()) {
          await push(s, again).catch((e: unknown) => {
            // Somebody else committed in between: once more, on top of that.
            if (e instanceof GithubError && (e.status === 409 || e.status === 422)) return push(s, again);
            throw e;
          });
          later.delete(project);
        }
      } catch (e) {
        if (!known(e)) console.error('github:', e);
        ctx.sqlite.prepare('UPDATE github_sync SET error = ? WHERE project_id = ?').run(known(e) ? e.message : tx('github.failed'), project);
        const wait = Math.min((later.get(project)?.wait ?? 150_000) * 2, 6 * 3600_000);
        later.set(project, { until: Date.now() + wait, wait });
      } finally {
        running.delete(project);
      }
    });
    line = job;
    return job;
  }

  const syncs = (): Sync[] => all<Sync>('SELECT * FROM github_sync');
  const wait = (project: string): void => {
    const now = Date.now();
    waiting.set(project, { since: waiting.get(project)?.since ?? now, last: now });
  };
  const stop = bus.subscribe((_, to) => {
    if ('user' in to || !to.projects.length) return;
    for (const { project_id: p } of all<Sync>('SELECT project_id FROM github_sync')) if (treeOf(ctx, p).some((id) => to.projects.includes(id))) wait(p);
  });
  // What happened while the server was off, and what no event tells. Unchanged, nothing is sent.
  for (const s of syncs()) wait(s.project_id);
  const hourly = setInterval(() => syncs().forEach((s) => wait(s.project_id)), 3600_000).unref();

  const tick = (): void => {
    if (!on()) return;
    const now = Date.now();
    for (const [p, w] of waiting) {
      if ((later.get(p)?.until ?? 0) > now) continue;
      if (now - w.last >= quiet || now - w.since >= 10 * quiet) void send(p);
    }
  };
  const timer = setInterval(tick, o.every ?? 15_000).unref();

  /* ---------------------------------------------------------------- Set-up */

  const restores = new Map<string, GithubRestore>();

  const state = (user: string): Github => {
    if (!on()) return { on: false, account: null, syncs: [], restore: null };
    const a = accountOf(user);
    return {
      on: true,
      account: a ? { login: a.login } : null,
      syncs: all<Sync>('SELECT * FROM github_sync WHERE user_id = ?', user).map((s) => ({
        projectId: s.project_id, repo: s.repo, private: !!s.private, encrypted: !!s.sealed_key, at: s.at, error: s.error, running: running.has(s.project_id),
      })),
      restore: restores.get(user) ?? null,
    };
  };

  /** After somebody has agreed at GitHub. */
  const connect = (user: string, a: { login: string; token: string }): void => {
    ctx.sqlite
      .prepare('INSERT INTO github_account (user_id, login, sealed) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET login = excluded.login, sealed = excluded.sealed')
      .run(user, a.login, sealSecret(ctx, tokenOf(user), a.token));
    for (const s of syncs()) if (s.user_id === user) (later.delete(s.project_id), wait(s.project_id));
  };
  const disconnect = (user: string): void => {
    ctx.sqlite.prepare('DELETE FROM github_sync WHERE user_id = ?').run(user);
    ctx.sqlite.prepare('DELETE FROM github_account WHERE user_id = ?').run(user);
  };

  const readMarker = async (api: GithubApi, repo: Repo): Promise<{ files: Map<string, Entry>; encrypted: boolean | null }> => {
    const head = await api.head(repo);
    if (!head) return { files: new Map(), encrypted: null };
    const { files } = await api.files(repo, head);
    const entry = files.get(MARKER);
    if (!entry) return { files, encrypted: null };
    try {
      return { files, encrypted: marker.parse(JSON.parse((await api.bytes(repo.full_name, entry.sha)).toString('utf8'))).encrypted };
    } catch (e) {
      if (e instanceof GithubError) throw e;
      throw new ArchiveError(tx('github.damaged', MARKER));
    }
  };

  const store = (project: string, user: string, repo: string, priv: boolean, key: string | null): void => {
    const other = one<Sync>('SELECT * FROM github_sync WHERE repo = ? COLLATE NOCASE AND project_id <> ?', repo, project);
    if (other) throw new GithubError(tx('github.repoInUse', repo));
    ctx.sqlite
      .prepare('INSERT OR REPLACE INTO github_sync (project_id, user_id, repo, private, sealed_key) VALUES (?, ?, ?, ?, ?)')
      .run(project, user, repo, priv ? 1 : 0, key && sealSecret(ctx, keyOf(project), key));
    later.delete(project);
  };

  /** Gives back the key, if it is encrypted. The first sending goes on by itself. */
  async function link(user: string, project: string, b: z.output<typeof githubLinkBody>): Promise<{ key: string | null }> {
    const account = accountOf(user);
    if (!account) throw new GithubError(tx('github.reconnect'), 401, true);
    if (!b.encrypted && isSealedTree(project)) throw new GithubError(tx('github.needsEncryption'));
    const api = apiOf(user);
    const name = `${account.login}/${b.name}`;
    const old = await api.repo(name);
    if (old) {
      if (old.private !== b.private) throw new GithubError(tx(old.private ? 'github.isPrivate' : 'github.isPublic', name));
      const { files, encrypted } = await readMarker(api, old);
      if (encrypted === null && [...files.keys()].some((f) => !/^(README\.md|LICENSE|\.gitignore)$/i.test(f))) throw new GithubError(tx('github.otherContent', name));
      // Its history would still show everything.
      if (b.encrypted && encrypted === false) throw new GithubError(tx('github.wasReadable', name));
      if (encrypted !== null && !b.replace) throw new GithubAsk(tx('github.replace', name), 'replace');
    }
    const repo = old ?? (await api.create(b.name, b.private, NOTE));
    const key = b.encrypted ? newSyncKey() : null;
    // The files there were encrypted with another key, under other names; they go with the first sending.
    store(project, user, repo.full_name, repo.private, key);
    void send(project, true);
    return { key };
  }

  /** The repository stays as it is. */
  const unlink = (project: string): void => void ctx.sqlite.prepare('DELETE FROM github_sync WHERE project_id = ?').run(project);

  const key = (project: string): string | null => {
    const s = syncOf(project);
    return s ? openKey(s) : null;
  };

  const repos = async (user: string): Promise<GithubRepo[]> =>
    (await apiOf(user).repos()).map((r) => ({ repo: r.full_name, private: r.private, tasker: r.description === NOTE })).sort((a, b) => Number(b.tasker) - Number(a.tasker));

  /* --------------------------------------------------------- Bringing back */

  /** Answers as soon as the data can be read; pictures and files go on by themselves. */
  async function restore(user: string, b: z.output<typeof githubRestoreBody>): Promise<{ done: Promise<void> }> {
    const now = restores.get(user);
    if (now && !now.projectId && !now.error) throw new GithubError(tx('github.restoring'));
    const mine: GithubRestore = { repo: b.repo, done: 0, total: 0, projectId: null, error: null };
    restores.set(user, mine);
    try {
      const api = apiOf(user);
      const repo = await api.repo(b.repo);
      if (!repo) throw new GithubError(tx('github.gone', b.repo));
      const { files, encrypted } = await readMarker(api, repo);
      const data = files.get(encrypted ? SEALED : DATA);
      if (encrypted === null || !data) throw new GithubError(tx('github.noProject', b.repo));
      if (encrypted && !b.key?.trim()) throw new GithubAsk(tx('github.keyNeeded'), 'key');
      if ((data.size ?? 0) > MAX_FILE) throw new GithubError(tx('github.tooLarge'));
      const secret = encrypted ? b.key! : null;
      const k = secret ? await keyFor(secret) : null;
      const bytes = await api.bytes(repo.full_name, data.sha);
      let json: string;
      if (k) {
        const plain = await openBytes(k, SEALED, new Uint8Array(bytes) as Bytes).catch(() => null);
        if (!plain) throw new GithubAsk(tx('github.wrongKey'), 'key');
        try {
          json = brotliDecompressSync(plain, { maxOutputLength: MAX_DATA }).toString('utf8');
        } catch {
          throw new ArchiveError(tx('github.damaged', SEALED));
        }
      } else json = bytes.toString('utf8');
      const rows = parseRows(json);
      const fetchOne = async (name: string): Promise<Buffer | null> => {
        const path = secret ? nameFor(secret, name) : `files/${name}`;
        const entry = files.get(path);
        if (!entry || (entry.size ?? 0) > MAX_FILE) return null;
        const b = await api.bytes(repo.full_name, entry.sha);
        if (!k) return b;
        const plain = await openBytes(k, path, new Uint8Array(b) as Bytes).catch(() => null);
        return plain && Buffer.from(plain);
      };
      const job = async (): Promise<void> => {
        try {
          const id = await importProject(ctx, user, rows, fetchOne, (done, total) => Object.assign(mine, { done, total }));
          if (b.keep && repo.permissions?.push !== false && !one('SELECT 1 FROM github_sync WHERE repo = ? COLLATE NOCASE', repo.full_name)) {
            store(id, user, repo.full_name, repo.private, secret && bare(secret).match(/.{1,4}/g)!.join('-'));
            wait(id);
          }
          mine.projectId = id;
          bus.publish({ type: 'access' }, null, { projects: [], people: [user] });
        } catch (e) {
          if (!known(e)) console.error('github:', e);
          mine.error = known(e) ? e.message : tx('github.restoreFailed');
        }
      };
      return { done: job() };
    } catch (e) {
      restores.delete(user);
      throw e;
    }
  }
  const forgetRestore = (user: string): void => {
    const r = restores.get(user);
    if (r && (r.projectId || r.error)) restores.delete(user);
  };

  /* -------------------------------------------------------- Administration */

  const admin = (): GithubAdmin => {
    const n = (sql: string): number => ctx.sqlite.prepare(sql).pluck().get() as number;
    return {
      on: getSetting(ctx, 'github.sync') === '1',
      ready: ready(),
      people: n('SELECT count(*) FROM github_account'),
      projects: n('SELECT count(*) FROM github_sync'),
      failing: n('SELECT count(*) FROM github_sync WHERE error IS NOT NULL'),
    };
  };
  const turn = (to: boolean): void => {
    setSetting(ctx, 'github.sync', to ? '1' : '0');
    if (to) for (const s of syncs()) wait(s.project_id);
  };

  return {
    on, state, connect, disconnect, link, unlink, key, repos, restore, forgetRestore, send, admin, turn, tick,
    owns: (user: string, project: string): boolean => !!syncOf(project) && syncOf(project)!.user_id === user,
    idle: (): Promise<unknown> => line,
    stop: (): void => {
      stop();
      clearInterval(timer);
      clearInterval(hourly);
    },
  };
}
