import { createHash, createHmac, randomInt } from 'node:crypto';
import { promisify } from 'node:util';
import { brotliCompress, brotliDecompressSync, constants } from 'node:zlib';
import { z } from 'zod';
import type { Github, GithubAdmin, GithubCode, GithubFile, GithubRepo, GithubRestore, GithubSync, GithubWhen, githubLinkBody, githubRestoreBody } from '../shared/github.js';
import { importKey, openBytes, sealBytes, type Bytes, type Key } from '../shared/sealed.js';
import { tx } from '../shared/i18n/index.js';
import { isOwner } from './access.js';
import { applyMerged, freeNumbers, stampOf } from './applyMerged.js';
import type { DbCtx } from './db.js';
import type { EventBus } from './events.js';
import { GithubError, gitHash, githubApi, type Change, type Entry, type GithubApi, type Repo } from './githubApi.js';
import { clashKey, diffRows, mergeRows, type Side } from './mergeRows.js';
import { enabledProviders, grantOf, OAuthError } from './oauth.js';
import { ArchiveError, exportProject, importProject, parseRows, rowsToJson, treeOf, type Archive, type Rows } from './projectArchive.js';
import { readablePages } from './projectPages.js';
import { openSecret, sealSecret } from './secrets.js';
import { getSetting, setSetting } from './settings.js';

/**
 * Keeps projects in repositories of the people they belong to. A server only writes there, and asks before it writes over
 * what others have changed. The app for one person (`alone`) also fetches what their other devices have sent, and merges it.
 * Files it did not make are left alone.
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
/** Trying again by itself would only bother GitHub. */
const stuck = (message: string): GithubError => new GithubError(message, 0, false, null, true);
const known = (e: unknown): e is Error => e instanceof GithubError || e instanceof ArchiveError || e instanceof GithubAsk;

const MARKER = '.tasker/project.json';
const DATA = '.tasker/data.json';
const SEALED = '.tasker/data';
const README = 'README.md';
/** Tasker clears up in these places. Everything else in the repository belongs to its owner. */
const OURS = /^(?:\.tasker|files|pages|tasks|design)\//;
const marker = z.object({ app: z.literal('tasker'), format: z.literal(1), encrypted: z.boolean() });
const NOTE = 'Synced by Tasker';
/** The branch in which an encrypted copy is collected before it takes the place of a readable one. */
const BESIDE = 'tasker-encrypting';

/** Each batch of new files is a commit, so that a long first time does not start over. */
const BATCH = 40;

/**
 * GitHub takes somebody who writes too much for a spammer and can lock the account. It allows 80 new things a
 * minute and 500 an hour (https://docs.github.com/rest/using-the-rest-api/rate-limits-for-the-rest-api).
 * Tasker stays well below, for each person and all their projects together, whatever anybody presses.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const WRITES_AN_HOUR = 300;
const NEW_REPOS_AN_HOUR = 5;
/** Between two times that a project is sent: by itself, and with the button. */
const APART = 15 * MINUTE;
const APART_BY_HAND = 2 * MINUTE;
const LONGEST = 24 * HOUR;
/** Between two looks whether another device has sent something: by itself, and when somebody comes back to the app. */
const LOOK = 2 * MINUTE;
const LOOK_BY_HAND = 15_000;

const compress = promisify(brotliCompress);
const MAX_FILE = 95 * 1024 * 1024;
const MAX_DATA = 300 * 1024 * 1024;

type Sync = { project_id: string; user_id: string; repo: string; private: number; sealed_key: string | null; hash: string | null; at: string | null; error: string | null;
  mode: GithubWhen['mode']; every: number; changes: number; tried_at: string | null; failures: number; turning: 'key' | 'go' | null; tip: string | null };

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

export function startGithub(ctx: DbCtx, bus: EventBus, o: { fetch?: typeof fetch | undefined; every?: number; pause?: number; now?: () => number; /** Of the OAuth app of the project, for signing in with a code. */ clientId?: string | undefined; /** One person on their own computer: on without being turned on. */ alone?: boolean } = {}) {
  const get = o.fetch ?? fetch;
  /** Between two things made at GitHub. It asks for one second at least. */
  const pause = o.pause ?? 1500;
  const now = o.now ?? Date.now;
  const all = <T>(sql: string, ...p: unknown[]): T[] => ctx.sqlite.prepare(sql).all(...p) as T[];
  const one = <T>(sql: string, ...p: unknown[]): T | undefined => ctx.sqlite.prepare(sql).get(...p) as T | undefined;

  const ownApp = (): boolean => enabledProviders(ctx).includes('github');
  /** Signing in with a code. An app set up here goes first. */
  const byCode = (): boolean => !!o.clientId && !ownApp();
  const ready = (): boolean => ownApp() || !!o.clientId;
  const on = (): boolean => ready() && (getSetting(ctx, 'github.sync') ?? (o.alone ? '1' : '0')) === '1';

  const accountOf = (user: string) => one<{ login: string; sealed: string; not_before: string | null }>('SELECT login, sealed, not_before FROM github_account WHERE user_id = ?', user);

  /** When this person's projects made something at GitHub in the last hour. */
  const writes = new Map<string, number[]>();
  const newRepos = new Map<string, number[]>();
  const lastHour = (of: Map<string, number[]>, user: string): number[] => {
    const list = (of.get(user) ?? []).filter((t) => t > now() - HOUR);
    of.set(user, list);
    return list;
  };
  /** Until when this person is to be left alone. It outlives a restart. */
  const breakOf = (user: string): number => Date.parse(accountOf(user)?.not_before ?? '') || 0;
  const takeBreak = (user: string, until: number): void => void ctx.sqlite.prepare('UPDATE github_account SET not_before = ? WHERE user_id = ?').run(new Date(until).toISOString(), user);
  const write = (user: string) => async (): Promise<void> => {
    const list = lastHour(writes, user);
    if (list.length >= WRITES_AN_HOUR) throw new GithubError(tx('github.busy'), 0, false, list.at(-1)! + HOUR);
    const wait = (list.at(-1) ?? 0) + pause - now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    list.push(now());
  };

  function apiOf(user: string): GithubApi {
    if (breakOf(user) > now()) throw new GithubError(tx('github.busy'), 429, false, breakOf(user));
    const a = accountOf(user);
    const token = a && openSecret(ctx, tokenOf(user), a.sealed);
    if (!token) throw new GithubError(tx('github.reconnect'), 401, true);
    return githubApi(token, get, write(user), now);
  }
  const syncOf = (project: string) => one<Sync>('SELECT * FROM github_sync WHERE project_id = ?', project);
  const openKey = (s: Sync): string | null => {
    if (!s.sealed_key) return null;
    const key = openSecret(ctx, keyOf(s.project_id), s.sealed_key);
    // Never go on readable where it was to be encrypted.
    if (!key) throw stuck(tx('github.keyLost'));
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
      const packed = await compress(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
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

  /** The foreign commit somebody was asked about. Their yes is for this one, not for what comes after it. */
  const asked = new Map<string, string>();

  /* ---------------------------------------------------------------- Fetching: only in the app for one person */

  /** The project as it is in these files. */
  async function readData(api: GithubApi, repo: string, files: Map<string, Entry>, secret: string | null): Promise<Rows> {
    const entry = files.get(secret ? SEALED : DATA)!;
    if ((entry.size ?? 0) > MAX_FILE) throw new GithubError(tx('github.tooLarge'));
    const bytes = await api.bytes(repo, entry.sha);
    if (!secret) return parseRows(bytes.toString('utf8'));
    const plain = await openBytes(await keyFor(secret), SEALED, new Uint8Array(bytes) as Bytes).catch(() => null);
    if (!plain) throw new GithubAsk(tx('github.wrongKey'), 'key');
    let json: string;
    try {
      json = brotliDecompressSync(plain, { maxOutputLength: MAX_DATA }).toString('utf8');
    } catch {
      throw new ArchiveError(tx('github.damaged', SEALED));
    }
    return parseRows(json);
  }
  /** Gives the bytes of a picture or file by its name in the archive. */
  const reader = (api: GithubApi, repo: string, files: Map<string, Entry>, secret: string | null) => async (name: string): Promise<Buffer | null> => {
    const path = secret ? nameFor(secret, name) : `files/${name}`;
    const entry = files.get(path);
    if (!entry || (entry.size ?? 0) > MAX_FILE) return null;
    const b = await api.bytes(repo, entry.sha);
    if (!secret) return b;
    const plain = await openBytes(await keyFor(secret), path, new Uint8Array(b) as Bytes).catch(() => null);
    return plain && Buffer.from(plain);
  };

  type Both = NonNullable<GithubSync['both']>;
  const both = new Map<string, Both>();
  const progress = (project: string, to: Partial<Both>): void => {
    if (o.alone) both.set(project, { step: null, done: 0, total: 0, files: [], clashes: [], ...both.get(project), ...to });
  };
  const answers = new Map<string, Map<string, Side>>();
  /** While what came from GitHub is told to the clients: that is no change to send. */
  let telling = false;

  /** Merges what another device has sent into the project here. `true`: now both are the same. */
  async function take(s: Sync, key: string | null, mine: Archive, stamp: string, v: { api: GithubApi; repo: Repo; head: string; files: Map<string, Entry>; base: Map<string, Entry> | null }): Promise<boolean> {
    const { api, repo, head, files } = v;
    const [id, path] = [s.project_id, key ? SEALED : DATA];
    if (!files.has(path)) {
      asked.set(id, head);
      throw stuck(tx('github.changedThere', s.repo));
    }
    progress(id, { step: 'fetch', done: 0, total: 0 });
    const theirs = await readData(api, repo.full_name, files, key).catch((e: unknown) => {
      throw e instanceof GithubAsk || e instanceof ArchiveError ? stuck(e.message) : e;
    });
    // Without what both had before, everything that differs is a question, and nothing counts as deleted.
    const base: Rows = v.base?.has(path) ? await readData(api, repo.full_name, v.base, key).catch((e: unknown) => {
      if (e instanceof GithubAsk || e instanceof ArchiveError) return {};
      throw e;
    }) : {};
    const root = mine.rows['project']![0]!;
    if (!theirs['project']!.some((p) => p['id'] === id && p['parent_id'] === null)) throw stuck(tx('github.anotherProject', s.repo));
    // Where it stands among the projects is the business of each device.
    for (const rows of [base, theirs]) for (const p of rows['project'] ?? []) if (p['id'] === id) p['sort_order'] = root['sort_order']!;
    const sent = structuredClone(theirs);
    const ours = freeNumbers(ctx, base, mine.rows, theirs);
    progress(id, { step: 'merge' });
    const merged = mergeRows(base, ours, theirs, answers.get(id));
    const namesIn = (...of: Rows[]): Map<string, string> => new Map(of.flatMap((rows) => Object.entries(rows).flatMap(([part, list]) => list.map((r) => [`${part} ${r['id']}`, String(r['title'] || r['name'] || r['term'] || '')] as const))));
    const names = namesIn(theirs, mine.rows);
    if (merged.clashes.length) {
      const text = (x: string | number | null): string | null => (x === null ? null : String(x));
      progress(id, { clashes: merged.clashes.map((c) => ({ key: clashKey(c), part: c.part, name: names.get(`${c.part} ${c.id}`) ?? '', column: c.column, mine: text(c.mine), theirs: text(c.theirs) })) });
      throw stuck(merged.clashes.length === 1 ? tx('github.clash') : tx('github.clashes', merged.clashes.length));
    }
    const changes = await applyMerged(ctx, {
      user: s.user_id, id, stamp, mine, merged: merged.rows, fetch: reader(api, repo.full_name, files, key),
      also: () => void ctx.sqlite.prepare('UPDATE github_sync SET tip = ? WHERE project_id = ?').run(head, id),
      step: (done, total) => progress(id, { step: 'fetch', done, total }),
    });
    answers.delete(id);
    const after = namesIn(mine.rows, merged.rows);
    // Labels, dependencies and the like belong to something that has a name.
    progress(id, { clashes: [], files: changes.flatMap((c) => (after.has(`${c.part} ${c.id}`) ? [{ name: after.get(`${c.part} ${c.id}`)!, what: c.what, way: 'in' as const }] : [])) });
    if (changes.length) {
      telling = true;
      try {
        const projects = [...new Set([...treeOf(ctx, id), ...mine.rows['project']!.map((p) => String(p['id']))])];
        bus.publish({ type: 'reload', reason: tx('github.fetched') }, null, { projects });
        if (changes.some((c) => c.part === 'project')) bus.publish({ type: 'access' }, null, { projects: [], people: [s.user_id] });
      } finally {
        telling = false;
      }
    }
    return !diffRows(sent, (await exportProject(ctx, id)).rows).length;
  }

  /** The repository, and what is in its main branch. `base`, if another device has sent there: what both had before. */
  async function visit(s: Sync, key: string | null, merge = false) {
    const api = apiOf(s.user_id);
    const repo = await api.repo(s.repo);
    if (!repo) throw stuck(tx('github.gone', s.repo));
    if (repo.permissions?.push === false) throw stuck(tx('github.mayNotWrite', s.repo));
    // Somebody opened it on GitHub. What is readable does not go there without being asked again.
    if (!key && s.private && !repo.private) throw stuck(tx('github.nowPublic', s.repo));
    let head = await api.head(repo);
    if (!head) {
      await api.first(repo, README, tx('github.readmeSealed'), tx('github.commit'));
      head = await api.head(repo);
      if (!head) throw new GithubError(tx('github.refused', 404));
    }
    const there = await api.files(repo, head);
    const known = s.tip?.split(' ') ?? [];
    if (known.length && !known.includes(head)) {
      // Another Tasker that keeps the same project there, or somebody by hand. Their own files are no reason to stop.
      const mine = (files: Map<string, Entry>): string => [...files.values()].filter((f) => f.path === README || OURS.test(f.path)).map((f) => `${f.path} ${f.sha}`).sort().join('\n');
      const now = mine(there.files);
      let same = false;
      let base: Map<string, Entry> | null = null;
      for (const commit of known) {
        const was = await api.files(repo, commit).catch((e: unknown) => {
          // It is not there any more, so nobody can tell.
          if (e instanceof GithubError && [404, 409, 422].includes(e.status)) return null;
          throw e;
        });
        if (was && mine(was.files) === now) same = true;
        base ??= was?.files ?? null;
      }
      if (!same) {
        if (merge) return { api, repo, head, ...there, base };
        asked.set(s.project_id, head);
        throw stuck(tx('github.changedThere', s.repo));
      }
    }
    return { api, repo, head, ...there };
  }
  /** Kept before the branch moves: if the answer gets lost, Tasker still knows its own commit. */
  const moving = (project: string, from: string) => (to: string): void => void ctx.sqlite.prepare('UPDATE github_sync SET tip = ? WHERE project_id = ?').run(`${from} ${to}`, project);

  /**
   * Whether a readable copy can be replaced for good. Not if it is of another project, which may exist nowhere else,
   * and not if something besides the main branch would go on showing it.
   */
  async function mayReplace(api: GithubApi, repo: Repo, files: Map<string, Entry>, project: string): Promise<void> {
    const data = files.get(DATA);
    if (data) {
      const there = parseRows((await api.bytes(repo.full_name, data.sha)).toString('utf8'))['project']!;
      // The copy of a project has its sub-projects in it, and one of them is not all of it.
      const top = there.find((p) => !there.some((x) => x['id'] === p['parent_id']));
      if (top?.['id'] !== project) throw stuck(tx('github.otherProject', repo.full_name));
    }
    const others = (await api.refs(repo)).filter((x) => x !== `refs/heads/${repo.default_branch}` && x !== `refs/heads/${BESIDE}`);
    if (others.length) throw stuck(tx('github.otherBranches', repo.full_name, others.slice(0, 3).map((x) => x.replace(/^refs\/(heads|tags)\//, '')).join(', ')));
  }

  /**
   * Puts an encrypted copy in the place of a readable one and its history away. Everything is collected in a branch
   * beside it, over several times if need be, and checked. Until the one last step the old copy is as it was.
   */
  async function encryptCopy(s: Sync, key: string, archive: Archive): Promise<string> {
    const { api, repo, head, tree, files } = await visit(s, key);
    await mayReplace(api, repo, files, s.project_id);
    // The old copy may be the last place where a picture or file still is.
    const assets = archive.assets.map((x) => {
      const old = files.get(`files/${x.name}`);
      return old ? { ...x, read: async () => (await x.read()) ?? (await api.bytes(repo.full_name, old.sha)) } : x;
    });
    const { texts, blobs, hash } = await contents({ ...archive, assets }, key);

    const started = await api.head(repo, BESIDE);
    const beside = started ? await api.files(repo, started) : null;
    let at = started && beside ? { commit: started, tree: beside.tree } : null;
    const there = new Map([...(beside?.files ?? [])].map(([path, f]) => [path, f.sha]));
    let batch: Change[] = [];
    const keep = async (): Promise<void> => {
      if (!batch.length) return;
      if (at) at = await api.commit(repo, at, batch, tx('github.commit'), BESIDE);
      else await api.addBranch(repo, BESIDE, (at = await api.alone(repo, null, batch, tx('github.commit'))).commit);
      batch = [];
    };
    for (const [path, read] of blobs) {
      // Files never change under their name, and the name depends on the key. The data does change.
      if (path !== SEALED && there.has(path)) continue;
      const bytes = await read();
      if (!bytes || bytes.length > MAX_FILE) {
        if (path === SEALED) throw new GithubError(tx('github.tooLarge'));
        continue;
      }
      const sha = await api.store(repo, bytes);
      there.set(path, sha);
      batch.push({ path, sha });
      if (batch.length >= BATCH) await keep();
    }
    await keep();

    // What arrived has to open with the key before what can be read without it goes.
    await openBytes(await keyFor(key), SEALED, new Uint8Array(await api.bytes(repo.full_name, there.get(SEALED)!)) as Bytes);
    const next = await api.alone(repo, tree, [
      ...[...texts].map(([path, text]) => ({ path, text })),
      ...[...blobs.keys()].flatMap((path) => (there.has(path) ? [{ path, sha: there.get(path)! }] : [])),
      ...[...files.keys()].filter((path) => OURS.test(path) && !texts.has(path) && !blobs.has(path)).map((path) => ({ path, sha: null })),
    ], tx('github.commit'));
    // Somebody may have committed, or turned the sync off, while this went on.
    if ((await api.head(repo)) !== head) throw new GithubError(tx('github.failed'), 409);
    if (syncOf(s.project_id)?.turning !== 'go') return hash;
    moving(s.project_id, head)(next.commit);
    await api.replace(repo, next.commit);
    // Only encrypted files are in it, so it does no harm if this fails.
    await api.dropBranch(repo, BESIDE).catch(() => undefined);
    return hash;
  }

  /** `again`: also if nothing has changed since. `only`: fetches, and leaves the sending to the person. */
  async function push(s: Sync, again: boolean, only = false): Promise<void> {
    if (!isOwner(ctx, s.user_id, s.project_id)) throw stuck(tx('github.notYours'));
    const key = openKey(s);
    if (!key && isSealedTree(s.project_id)) throw stuck(tx('github.needsEncryption'));
    const stamp = o.alone ? stampOf(ctx, s.project_id) : '';
    let archive = await exportProject(ctx, s.project_id);
    if (s.turning && key) {
      const hash = await encryptCopy(s, key, archive);
      ctx.sqlite.prepare('UPDATE github_sync SET hash = ?, at = ?, error = NULL, failures = 0, turning = NULL WHERE project_id = ? AND repo = ?').run(hash, new Date(now()).toISOString(), s.project_id, s.repo);
      return;
    }
    let { texts, blobs, hash } = await contents(archive, key);
    const done = (): void => void ctx.sqlite.prepare('UPDATE github_sync SET hash = ?, at = ?, error = NULL, failures = 0 WHERE project_id = ? AND repo = ?').run(hash, new Date(now()).toISOString(), s.project_id, s.repo);
    if (hash !== s.hash || again) {
      progress(s.project_id, { step: 'look', done: 0, total: 0, files: [] });
      const v = await visit(s, key, o.alone);
      const { api, repo, head, tree, files } = v;
      if ('base' in v) {
        const same = await take(s, key, archive, stamp, v);
        archive = await exportProject(ctx, s.project_id);
        ({ texts, blobs, hash } = await contents(archive, key));
        // Sending only how often something was saved would go to and fro between two devices for ever.
        if (same) return done();
        if (only) return void ctx.sqlite.prepare('UPDATE github_sync SET error = NULL, failures = 0 WHERE project_id = ?').run(s.project_id);
      }
      progress(s.project_id, { step: 'send' });
      let at = { commit: head, tree };

      const changes: Change[] = [...texts].flatMap(([path, text]) => (files.get(path)?.sha === gitHash(text) ? [] : [{ path, text }]));
      // Pictures and files never change under their name, so what is there is right. The data does.
      const missing = [...blobs].filter(([path]) => path === DATA || path === SEALED || !files.has(path));
      let batch: Change[] = [];
      const note = (list: Change[]): void => progress(s.project_id, { files: [...(both.get(s.project_id)?.files ?? []), ...list.map((c) => ({ name: c.path, what: 'sha' in c && c.sha === null ? ('removed' as const) : files.has(c.path) ? ('changed' as const) : ('added' as const), way: 'out' as const }))] });
      for (const [i, [path, read]] of missing.reverse().entries()) {
        progress(s.project_id, { done: i, total: missing.length });
        const bytes = await read();
        if (!bytes || bytes.length > MAX_FILE) {
          if (path === DATA || path === SEALED) throw new GithubError(tx('github.tooLarge'));
          continue;
        }
        if (files.get(path)?.sha === gitHash(bytes)) continue;
        if (path === SEALED && hash === s.hash && files.has(path)) continue;
        batch.push({ path, sha: await api.store(repo, bytes) });
        if (batch.length >= BATCH) {
          at = await api.commit(repo, at, batch, tx('github.commit'), undefined, moving(s.project_id, at.commit));
          note(batch);
          batch = [];
        }
      }
      for (const path of files.keys()) if (OURS.test(path) && !texts.has(path) && !blobs.has(path)) changes.push({ path, sha: null });
      changes.push(...batch);
      if (changes.length) at = await api.commit(repo, at, changes, tx('github.commit'), undefined, moving(s.project_id, at.commit));
      // It arrived, so this is what both sides have now.
      ctx.sqlite.prepare('UPDATE github_sync SET tip = ? WHERE project_id = ?').run(at.commit, s.project_id);
      note(changes);
    }
    done();
  }

  /* ------------------------------------------------------------------ When */

  /** One at a time: a project is in memory as a whole while it is sent. */
  let line: Promise<unknown> = Promise.resolve();
  const running = new Set<string>();
  /** What has changed since: writing in one page for an hour is one change. */
  const touched = new Map<string, Set<string>>();

  const whenOf = (s: Sync): GithubWhen => (s.mode === 'time' ? { mode: 'time', hours: s.every as 1 } : s.mode === 'changes' ? { mode: 'changes', count: s.every as 10 } : { mode: 'manual' });
  const timeOf = (iso: string | null): number => (iso ? Date.parse(iso) : 0);
  /** Something is wrong that only the person can put right. */
  const isStuck = (s: Sync): boolean => s.failures < 0;

  const isOffline = (e: unknown): boolean => e instanceof GithubError && e.message === tx('github.unreachable');
  const changedThere = (s: Sync): boolean => s.error === tx('github.changedThere', s.repo);

  /** Until when not even the button sends anything. */
  const waitUntil = (s: Sync): number | null => {
    const until = Math.max(breakOf(s.user_id), s.tried_at ? timeOf(s.tried_at) + APART_BY_HAND : 0);
    return until > now() ? until : null;
  };
  /** When it goes by itself, `null`: not at all, or there is nothing to send. */
  function nextOf(s: Sync): number | null {
    if (s.turning === 'key' || isStuck(s)) return null;
    // Once the person has said yes to replacing a readable copy, it goes on until it is done.
    const turning = s.turning === 'go';
    if (!turning && (s.mode === 'manual' || (!s.changes && !s.error))) return null;
    const last = timeOf(s.at);
    const due = turning ? 0 : s.mode === 'time' ? last + s.every * HOUR : s.changes >= s.every ? 0 : last + LONGEST;
    // After it went wrong, each time twice as long: 15 minutes, 30, an hour, and at last a day.
    const apart = Math.min(APART * 2 ** Math.max(0, s.failures - 1), LONGEST);
    return Math.max(due, timeOf(s.tried_at) + apart, breakOf(s.user_id));
  }

  /** Resolves when it is done; what went wrong stands in the row then. */
  function send(project: string, again = false, only = false): Promise<void> {
    if (running.has(project)) return line as Promise<void>;
    running.add(project);
    const job = line.then(async () => {
      const s = syncOf(project);
      try {
        if (!s || !on()) return;
        ctx.sqlite.prepare('UPDATE github_sync SET tried_at = ? WHERE project_id = ?').run(new Date(now()).toISOString(), project);
        // What changes from here on is for the next time.
        const had = touched.get(project);
        touched.delete(project);
        try {
          await push(s, again, only).catch((e: unknown) => {
            // Somebody else committed in between: once more, on top of that.
            if (e instanceof GithubError && (e.status === 409 || e.status === 422)) return push(s, again, only);
            throw e;
          });
          ctx.sqlite.prepare('UPDATE github_sync SET changes = max(0, changes - ?) WHERE project_id = ?').run(s.changes, project);
        } catch (e) {
          touched.set(project, new Set([...(had ?? []), ...(touched.get(project) ?? [])]));
          throw e;
        }
      } catch (e) {
        if (!known(e)) console.error('github:', e);
        const g = e instanceof GithubError ? e : null;
        if (g?.until) takeBreak(s!.user_id, g.until);
        ctx.sqlite
          .prepare('UPDATE github_sync SET error = ?, failures = CASE WHEN ? THEN -1 ELSE max(failures, 0) + ? END WHERE project_id = ?')
          .run(known(e) ? (e as Error).message : tx('github.failed'), g?.stuck ? 1 : 0,
            // Tasker's own limit is no failure: much was sent, and more goes in an hour. Nor is being offline in the app for one person, which looks again anyway.
            (g?.until && !g.status) || (o.alone && isOffline(e)) ? 0 : 1, project);
      } finally {
        running.delete(project);
        if (both.has(project)) progress(project, { step: null });
      }
    });
    line = job;
    return job;
  }

  /** The button. Also this way not more often than GitHub likes. */
  function sendNow(project: string, replace = false): void {
    const s = syncOf(project);
    // The answer to a question, so it need not wait like a second press. A break that GitHub asks for still counts.
    const answer = !!s && replace && changedThere(s) && !running.has(project);
    const until = !s || running.has(project) ? null : answer ? (breakOf(s.user_id) > now() ? breakOf(s.user_id) : null) : waitUntil(s);
    if (until) throw new GithubError(tx('github.waitAMoment', Math.ceil((until - now()) / MINUTE)), 429);
    if (s?.turning === 'key') throw new GithubError(tx('github.saveKeyFirst'));
    if (answer) ctx.sqlite.prepare('UPDATE github_sync SET tip = ? WHERE project_id = ?').run(asked.get(project) ?? null, project);
    void send(project, true);
  }
  /** The person has the key. Now what can be read without it may go. */
  function keySaved(project: string): void {
    if (ctx.sqlite.prepare("UPDATE github_sync SET turning = 'go' WHERE project_id = ? AND turning = 'key'").run(project).changes) void send(project, true);
  }

  const syncs = (): Sync[] => all<Sync>('SELECT * FROM github_sync');
  const changed = (project: string, what: string): void => {
    const seen = touched.get(project) ?? new Set();
    if (seen.has(what)) return;
    touched.set(project, seen.add(what));
    ctx.sqlite.prepare('UPDATE github_sync SET changes = changes + 1 WHERE project_id = ?').run(project);
  };
  const stop = bus.subscribe(({ event: e }, to) => {
    if (telling || 'user' in to || !to.projects.length || e.type === 'addons' || e.type === 'godot' || e.type === 'settings') return;
    const what = e.type === 'upsert' ? String((e.object as { id?: unknown }).id) : e.type === 'delete' ? e.id : e.type === 'drawings' ? `drawings ${e.ownerId}` : e.type === 'canvas' ? `canvas ${e.noteId}` : e.type;
    for (const { project_id: p } of all<Sync>('SELECT project_id FROM github_sync')) if (treeOf(ctx, p).some((id) => to.projects.includes(id))) changed(p, what);
  });
  // What no event has told, for example from while the server was off. Nothing new costs GitHub no request.
  const lookAgain = (): void => syncs().forEach((s) => s.changes || changed(s.project_id, 'perhaps'));
  lookAgain();
  const daily = setInterval(lookAgain, LONGEST).unref();

  /** Sends what is due, of everybody or of one person. One project a round and person, so that many do not go at once. */
  const tick = (user?: string): void => {
    if (!on()) return;
    const busy = new Set(syncs().filter((s) => running.has(s.project_id)).map((s) => s.user_id));
    for (const s of syncs()) {
      if ((user && s.user_id !== user) || busy.has(s.user_id)) continue;
      const next = nextOf(s);
      if (next === null || next > now()) continue;
      busy.add(s.user_id);
      void send(s.project_id);
    }
  };
  /** Whether another device has sent something, and then fetches it. Asking costs GitHub one small request. */
  const looked = new Map<string, number>();
  const repoOf = new Map<string, Repo>();
  async function look(user?: string): Promise<void> {
    if (!o.alone || !on()) return;
    for (const s of syncs()) {
      const waits = s.failures > 0 && timeOf(s.tried_at) + Math.min(APART * 2 ** (s.failures - 1), LONGEST) > now();
      if ((user && s.user_id !== user) || running.has(s.project_id) || s.turning || isStuck(s) || waits || breakOf(s.user_id) > now()) continue;
      if ((looked.get(s.project_id) ?? 0) + (user ? LOOK_BY_HAND : LOOK) > now()) continue;
      looked.set(s.project_id, now());
      try {
        const api = apiOf(s.user_id);
        const repo = repoOf.get(s.repo) ?? (await api.repo(s.repo));
        if (repo) repoOf.set(s.repo, repo);
        const head = repo && (await api.head(repo));
        if (head && !s.error && s.tip?.split(' ').includes(head)) continue;
      } catch (e) {
        if (e instanceof GithubError && e.until) takeBreak(s.user_id, e.until);
        // Offline is nothing to tell. What only the person can put right is told by the sending.
        if (!(e instanceof GithubError && e.stuck)) continue;
      }
      await send(s.project_id, true, s.mode === 'manual');
    }
  }
  /** What stays of the things that were changed on two devices. */
  function answer(project: string, given: Record<string, Side>): void {
    answers.set(project, new Map([...(answers.get(project) ?? []), ...Object.entries(given)]));
    ctx.sqlite.prepare('UPDATE github_sync SET failures = 0, error = NULL WHERE project_id = ?').run(project);
    void send(project, true);
  }
  // The questions are only in memory; they come up again with the first look.
  const isClash = (s: Sync): boolean => s.error === tx('github.clash') || !!s.error?.endsWith(tx('github.clashes', '\0').split('\0')[1]!);
  if (o.alone) for (const s of syncs()) if (isStuck(s) && isClash(s)) ctx.sqlite.prepare('UPDATE github_sync SET failures = 0, error = NULL WHERE project_id = ?').run(s.project_id);
  const looking = o.alone ? setInterval(() => void look(), o.every ?? MINUTE).unref() : null;
  if (o.alone) void look();

  // Starts with the server and goes on for as long as it runs, whether anybody has Tasker open or not.
  const timer = setInterval(tick, o.every ?? MINUTE).unref();

  /* ---------------------------------------------------------------- Set-up */

  const restores = new Map<string, GithubRestore>();
  const isoOf = (t: number | null): string | null => (t === null ? null : new Date(Math.max(t, now())).toISOString());

  const state = (user: string): Github => {
    if (!on()) return { on: false, account: null, syncs: [], restore: null };
    const a = accountOf(user);
    return {
      on: true,
      ...(byCode() ? { device: true } : {}),
      account: a ? { login: a.login } : null,
      syncs: all<Sync>('SELECT * FROM github_sync WHERE user_id = ?', user).map((s) => ({
        projectId: s.project_id, repo: s.repo, private: !!s.private, encrypted: !!s.sealed_key, at: s.at, error: s.error, running: running.has(s.project_id), turning: s.turning, changedThere: changedThere(s),
        when: whenOf(s), changes: s.changes, next: isoOf(nextOf(s)), waitUntil: isoOf(waitUntil(s)),
        ...(o.alone ? { both: both.get(s.project_id) ?? { step: null, done: 0, total: 0, files: [], clashes: [] } } : {}),
      })),
      restore: restores.get(user) ?? null,
    };
  };

  /** After somebody has agreed at GitHub. */
  const connect = (user: string, a: { login: string; token: string }): void => {
    ctx.sqlite
      .prepare('INSERT INTO github_account (user_id, login, sealed) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET login = excluded.login, sealed = excluded.sealed')
      .run(user, a.login, sealSecret(ctx, tokenOf(user), a.token));
    // What only failed because of that goes on by itself.
    const stuck = syncs().filter((s) => s.user_id === user && isStuck(s));
    ctx.sqlite.prepare('UPDATE github_sync SET failures = 1 WHERE user_id = ? AND failures < 0').run(user);
    if (o.alone) for (const s of stuck) if (s.turning !== 'key') void send(s.project_id, true, s.mode === 'manual');
  };
  /* The device flow of GitHub: no secret and no address to come back to. */
  const codes = new Map<string, { device: string; interval: number; next: number; until: number }>();
  const atGithub = async (path: string, body: Record<string, string>): Promise<Record<string, unknown>> => {
    try {
      const res = await get(`https://github.com/login/${path}`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString(), signal: AbortSignal.timeout(30_000) });
      return (await res.json()) as Record<string, unknown>;
    } catch {
      throw new GithubError(tx('github.unreachable'));
    }
  };

  const startCode = async (user: string): Promise<GithubCode> => {
    if (!byCode()) throw new GithubError(tx('github.unreachable'));
    const a = await atGithub('device/code', { client_id: o.clientId!, scope: 'repo' });
    if (typeof a['device_code'] !== 'string' || typeof a['user_code'] !== 'string') throw new GithubError(tx('github.unreachable'));
    const interval = Number(a['interval']) || 5;
    const until = now() + (Number(a['expires_in']) || 900) * 1000;
    codes.set(user, { device: a['device_code'], interval, next: now() + interval * 1000, until });
    return { userCode: a['user_code'], url: String(a['verification_uri']), interval };
  };

  /** `true`: the person has not agreed yet. Asking GitHub too often is held back here. */
  const pollCode = async (user: string): Promise<boolean> => {
    const c = codes.get(user);
    if (!c || c.until < now()) throw new GithubError(tx('github.codeExpired'));
    if (now() < c.next) return true;
    c.next = now() + c.interval * 1000;
    const a = await atGithub('oauth/access_token', { client_id: o.clientId!, device_code: c.device, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' });
    if (a['error'] === 'authorization_pending') return true;
    if (a['error'] === 'slow_down') {
      c.interval += 5;
      c.next += 5000;
      return true;
    }
    codes.delete(user);
    if (typeof a['access_token'] !== 'string') throw new GithubError(tx(a['error'] === 'access_denied' ? 'github.notAllowed' : 'github.codeExpired'));
    try {
      connect(user, await grantOf(a['access_token'], a['scope'], get));
    } catch (e) {
      throw e instanceof OAuthError ? new GithubError(e.message) : e;
    }
    return false;
  };

  const disconnect = (user: string): void => {
    ctx.sqlite.prepare('DELETE FROM github_sync WHERE user_id = ?').run(user);
    ctx.sqlite.prepare('DELETE FROM github_account WHERE user_id = ?').run(user);
  };

  const setWhen = (project: string, w: GithubWhen): void =>
    void ctx.sqlite.prepare('UPDATE github_sync SET mode = ?, every = ? WHERE project_id = ?').run(w.mode, w.mode === 'time' ? w.hours : w.mode === 'changes' ? w.count : 0, project);

  const readMarker = async (api: GithubApi, repo: Repo): Promise<{ head: string | null; files: Map<string, Entry>; encrypted: boolean | null }> => {
    const head = await api.head(repo);
    if (!head) return { head, files: new Map(), encrypted: null };
    const { files } = await api.files(repo, head);
    const entry = files.get(MARKER);
    if (!entry) return { head, files, encrypted: null };
    try {
      return { head, files, encrypted: marker.parse(JSON.parse((await api.bytes(repo.full_name, entry.sha)).toString('utf8'))).encrypted };
    } catch (e) {
      if (e instanceof GithubError) throw e;
      throw new ArchiveError(tx('github.damaged', MARKER));
    }
  };

  const store = (project: string, user: string, repo: string, priv: boolean, key: string | null, when: GithubWhen): void => {
    const other = one<Sync>('SELECT * FROM github_sync WHERE repo = ? COLLATE NOCASE AND project_id <> ?', repo, project);
    if (other) throw new GithubError(tx('github.repoInUse', repo));
    ctx.sqlite
      .prepare('INSERT OR REPLACE INTO github_sync (project_id, user_id, repo, private, sealed_key, changes) VALUES (?, ?, ?, ?, ?, 1)')
      .run(project, user, repo, priv ? 1 : 0, key && sealSecret(ctx, keyOf(project), key));
    setWhen(project, when);
  };

  /** Gives back the key, if it is encrypted. The first sending goes on by itself. */
  async function link(user: string, project: string, b: z.output<typeof githubLinkBody>): Promise<{ key: string | null }> {
    const account = accountOf(user);
    if (!account) throw new GithubError(tx('github.reconnect'), 401, true);
    if (!b.encrypted && isSealedTree(project)) throw new GithubError(tx('github.needsEncryption'));
    const api = apiOf(user);
    const name = `${account.login}/${b.name}`;
    const old = await api.repo(name);
    let turning = false;
    let seen: string | null = null;
    if (old) {
      if (old.private !== b.private) throw new GithubError(tx(old.private ? 'github.isPrivate' : 'github.isPublic', name));
      const { head, files, encrypted } = await readMarker(api, old);
      seen = head;
      if (encrypted === null && [...files.keys()].some((f) => !/^(README\.md|LICENSE|\.gitignore)$/i.test(f))) throw new GithubError(tx('github.otherContent', name));
      // Its history would still show everything, so that has to go too.
      turning = b.encrypted && encrypted === false;
      if (turning) await mayReplace(api, old, files, project);
      if (encrypted !== null && !b.replace) throw new GithubAsk(tx(turning ? 'github.replaceReadable' : 'github.replace', name), 'replace');
    }
    if (!old) {
      const made = lastHour(newRepos, user);
      if (made.length >= NEW_REPOS_AN_HOUR) throw new GithubError(tx('github.tooManyNew'), 429);
      made.push(now());
    }
    const repo = old ?? (await api.create(b.name, b.private, NOTE));
    const key = b.encrypted ? newSyncKey() : null;
    // The files there were encrypted with another key, under other names; they go with the first sending.
    // It would go on with the key from before, which nobody would have any more.
    if (running.has(project)) throw new GithubError(tx('github.sendingNow'));
    store(project, user, repo.full_name, repo.private, key, b.when);
    // Replacing was agreed to for what is there now.
    ctx.sqlite.prepare('UPDATE github_sync SET tip = ? WHERE project_id = ?').run(seen, project);
    if (turning) ctx.sqlite.prepare("UPDATE github_sync SET turning = 'key' WHERE project_id = ?").run(project);
    else void send(project, true);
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
      const used = (): boolean => !!one('SELECT 1 FROM github_sync WHERE repo = ? COLLATE NOCASE', repo.full_name);
      // Said before anything is made: afterwards it would only look as if it went on.
      if (b.keep && repo.permissions?.push === false) throw new GithubError(tx('github.keepReadOnly', repo.full_name));
      if (b.keep && used()) throw new GithubError(tx('github.keepInUse', repo.full_name));
      const { head, files, encrypted } = await readMarker(api, repo);
      const data = files.get(encrypted ? SEALED : DATA);
      if (encrypted === null || !data) throw new GithubError(tx('github.noProject', b.repo));
      if (encrypted && !b.key?.trim()) throw new GithubAsk(tx('github.keyNeeded'), 'key');
      if ((data.size ?? 0) > MAX_FILE) throw new GithubError(tx('github.tooLarge'));
      const secret = encrypted ? b.key! : null;
      const rows = await readData(api, repo.full_name, files, secret);
      const fetchOne = reader(api, repo.full_name, files, secret);
      const job = async (): Promise<void> => {
        try {
          const id = await importProject(ctx, user, rows, fetchOne, (done, total) => Object.assign(mine, { done, total }), !!o.alone && b.keep);
          if (b.keep && !used()) {
            store(id, user, repo.full_name, repo.private, secret && bare(secret).match(/.{1,4}/g)!.join('-'), { mode: 'time', hours: 1 });
            // Whoever else still sends there shows with the first sending.
            ctx.sqlite.prepare('UPDATE github_sync SET tip = ? WHERE project_id = ?').run(head, id);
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
    if (to) lookAgain();
  };

  return {
    on, state, connect, startCode, pollCode, disconnect, link, unlink, key, repos, restore, forgetRestore, send, sendNow, keySaved, setWhen, admin, turn, tick, look, answer,
    owns: (user: string, project: string): boolean => !!syncOf(project) && syncOf(project)!.user_id === user,
    idle: (): Promise<unknown> => line,
    stop: (): void => {
      stop();
      clearInterval(timer);
      if (looking) clearInterval(looking);
      clearInterval(daily);
    },
  };
}
