import { createHash } from 'node:crypto';
import { tx } from '../shared/i18n/index.js';

/** What Tasker needs of GitHub: https://docs.github.com/rest. Always the one address, whatever is asked for. */

/** Its message is for the person whose repository it is. `reconnect`: GitHub does not take the token any more. */
export class GithubError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    readonly reconnect = false,
    /** GitHub wants to be left alone until then. */
    readonly until: number | null = null,
    /** Trying again changes nothing before somebody has done something about it. */
    readonly stuck = reconnect,
  ) {
    super(message);
  }
}

export type Repo = { full_name: string; private: boolean; default_branch: string; description: string | null; permissions?: { push?: boolean }; size: number };
export type Entry = { path: string; sha: string; size?: number };
/** `text` for what is short, `sha` for what is there already, `null` to take it away. */
export type Change = { path: string; text: string } | { path: string; sha: string | null };

/** The name git gives to these bytes. */
export const gitHash = (b: Buffer | string): string => createHash('sha1').update(`blob ${Buffer.byteLength(b)}\0`).update(b).digest('hex');

/** When GitHub says to stop. Whoever goes on asking then can lose the account, so rather too long than too short. */
function breakUntil(h: Headers, now: number): number {
  const after = Number(h.get('retry-after')) * 1000;
  const reset = h.get('x-ratelimit-remaining') === '0' ? Number(h.get('x-ratelimit-reset')) * 1000 - now : 0;
  const wait = Math.max(after || 0, reset || 0, 15 * 60_000);
  return now + Math.min(wait, 24 * 3600_000);
}

/** `write`: called before everything that makes something at GitHub; it may wait, or refuse. */
export function githubApi(token: string, get: typeof fetch, write: () => Promise<void>, now: () => number = Date.now) {
  const call = async (method: string, path: string, body?: unknown, raw = false): Promise<any> => {
    if (method !== 'GET') await write();
    let res: Response;
    try {
      res = await get(`https://api.github.com${path}`, {
        method,
        headers: {
          accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'user-agent': 'Tasker',
          'x-github-api-version': '2022-11-28',
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(120_000),
      });
    } catch {
      throw new GithubError(tx('github.unreachable'));
    }
    if (res.ok) return raw ? Buffer.from(await res.arrayBuffer()) : res.status === 204 ? null : res.json();
    const said = ((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? '';
    if (res.status === 401) throw new GithubError(tx('github.reconnect'), 401, true);
    if (res.status === 429 || (res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after') || /rate limit|abuse/i.test(said)))) {
      throw new GithubError(tx('github.busy'), 429, false, breakUntil(res.headers, now()));
    }
    if (res.status !== 404 && res.status !== 409) console.error(`github: ${method} ${path.split('/').slice(4).join('/')} answered ${res.status}`, said);
    throw new GithubError(tx('github.refused', said || res.status), res.status);
  };
  const orNull = async <T>(p: Promise<T>, ...not: number[]): Promise<T | null> =>
    p.catch((e: unknown) => {
      if (e instanceof GithubError && not.includes(e.status)) return null;
      throw e;
    });
  const branch = (r: Repo, name = r.default_branch): string => encodeURIComponent(name).replace(/%2F/g, '/');
  /** A commit that no branch has yet. */
  const make = async (r: Repo, base: string | null, parents: string[], changes: Change[], message: string): Promise<{ commit: string; tree: string }> => {
    const at = `/repos/${r.full_name}/git`;
    const tree = (
      await call('POST', `${at}/trees`, {
        ...(base ? { base_tree: base } : {}),
        tree: changes.map((c) => ({ path: c.path, mode: '100644', type: 'blob', ...('text' in c ? { content: c.text } : { sha: c.sha }) })),
      })
    ).sha as string;
    return { tree, commit: (await call('POST', `${at}/commits`, { message, tree, parents })).sha as string };
  };

  return {
    repo: (name: string): Promise<Repo | null> => orNull(call('GET', `/repos/${name}`), 404),
    create: (name: string, priv: boolean, description: string): Promise<Repo> => call('POST', '/user/repos', { name, private: priv, description, auto_init: true }),
    /** shortcut: the 300 last changed ones; anybody with more types the name. */
    async repos(): Promise<Repo[]> {
      const out: Repo[] = [];
      for (let page = 1; page <= 3; page++) {
        const some = (await call('GET', `/user/repos?per_page=100&sort=pushed&page=${page}`)) as Repo[];
        out.push(...some);
        if (some.length < 100) break;
      }
      return out;
    },
    /** `null`: nothing was ever put into it. */
    head: async (r: Repo, name?: string): Promise<string | null> => ((await orNull(call('GET', `/repos/${r.full_name}/git/ref/heads/${branch(r, name)}`), 404, 409)) as any)?.object.sha ?? null,
    /** The first commit of an empty repository; only this way of the API can make one. */
    first: (r: Repo, path: string, text: string, message: string): Promise<unknown> => call('PUT', `/repos/${r.full_name}/contents/${path}`, { message, content: Buffer.from(text).toString('base64') }),
    async files(r: Pick<Repo, 'full_name'>, commit: string): Promise<{ tree: string; files: Map<string, Entry> }> {
      const tree = (await call('GET', `/repos/${r.full_name}/git/commits/${commit}`)).tree.sha as string;
      const all = (await call('GET', `/repos/${r.full_name}/git/trees/${tree}?recursive=1`)) as { truncated: boolean; tree: (Entry & { type: string })[] };
      if (all.truncated) throw new GithubError(tx('github.tooLarge'));
      return { tree, files: new Map(all.tree.filter((e) => e.type === 'blob').map((e) => [e.path, e])) };
    },
    bytes: (repo: string, sha: string): Promise<Buffer> => call('GET', `/repos/${repo}/git/blobs/${sha}`, undefined, true),
    async store(r: Repo, b: Buffer): Promise<string> {
      const { sha } = await call('POST', `/repos/${r.full_name}/git/blobs`, { content: b.toString('base64'), encoding: 'base64' });
      // Git names bytes by what they are, so this tells that they arrived whole.
      if (sha !== gitHash(b)) throw new GithubError(tx('github.failed'));
      return sha;
    },
    /** Puts changes on top of a branch. Fails if somebody else was faster. */
    async commit(r: Repo, on: { commit: string; tree: string }, changes: Change[], message: string, name?: string, before?: (commit: string) => void): Promise<{ commit: string; tree: string }> {
      const made = await make(r, on.tree, [on.commit], changes, message);
      before?.(made.commit);
      await call('PATCH', `/repos/${r.full_name}/git/refs/heads/${branch(r, name)}`, { sha: made.commit, force: false });
      return made;
    },
    /** A commit without a past: `base` with the changes. */
    alone: (r: Repo, base: string | null, changes: Change[], message: string) => make(r, base, [], changes, message),
    addBranch: (r: Repo, name: string, commit: string): Promise<unknown> => call('POST', `/repos/${r.full_name}/git/refs`, { ref: `refs/heads/${name}`, sha: commit }),
    dropBranch: (r: Repo, name: string): Promise<unknown> => orNull(call('DELETE', `/repos/${r.full_name}/git/refs/heads/${branch(r, name)}`), 404, 422),
    /** Puts the main branch on this commit, whatever was there. */
    replace: (r: Repo, commit: string): Promise<unknown> => call('PATCH', `/repos/${r.full_name}/git/refs/heads/${branch(r)}`, { sha: commit, force: true }),
    /** Everything that keeps commits: branches, tags and pull requests. */
    async refs(r: Repo): Promise<string[]> {
      const out: string[] = [];
      for (const kind of ['heads', 'tags', 'pull']) out.push(...((await call('GET', `/repos/${r.full_name}/git/matching-refs/${kind}/`)) as { ref: string }[]).map((x) => x.ref));
      return out;
    },
    me: async (): Promise<string> => (await call('GET', '/user')).login,
  };
}
export type GithubApi = ReturnType<typeof githubApi>;
