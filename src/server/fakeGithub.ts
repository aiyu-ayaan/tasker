/** A GitHub that is only in memory, for tests. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

type Any = any;
const sha = (kind: string, b: Buffer | string): string => createHash('sha1').update(`${kind} ${Buffer.byteLength(b)}\0`).update(b).digest('hex');
type Repo = { full_name: string; private: boolean; default_branch: string; description: string | null; permissions: { push: boolean }; size: number };

/** As much of GitHub as Tasker uses. */
export class FakeGithub {
  repos = new Map<string, Repo>();
  blobs = new Map<string, Buffer>();
  trees = new Map<string, Map<string, string>>();
  commits = new Map<string, { tree: string; parents: string[]; message: string }>();
  heads = new Map<string, string>();
  scope = 'repo';
  token = 'gho_secret';
  /** What the device flow answers instead of a token. */
  pending: string | null = null;
  calls: string[] = [];
  /** Answers in place of GitHub, when it gives something. */
  instead: ((method: string, path: string) => Response | null) | null = null;

  add(name: string, priv: boolean, files: Record<string, string> = {}): Repo {
    const r: Repo = { full_name: name, private: priv, default_branch: 'main', description: null, permissions: { push: true }, size: 0 };
    this.repos.set(name, r);
    if (Object.keys(files).length) this.write(name, files);
    return r;
  }
  blob(b: Buffer): string {
    const id = sha('blob', b);
    this.blobs.set(id, b);
    return id;
  }
  write(name: string, files: Record<string, string>): void {
    const tree = new Map(this.files(name));
    for (const [path, text] of Object.entries(files)) tree.set(path, this.blob(Buffer.from(text)));
    this.heads.set(name, this.commit(this.tree(tree), this.heads.has(name) ? [this.heads.get(name)!] : [], 'by hand'));
  }
  tree(t: Map<string, string>): string {
    const id = sha('tree', JSON.stringify([...t].sort()));
    this.trees.set(id, t);
    return id;
  }
  commit(tree: string, parents: string[], message: string): string {
    const id = sha('commit', `${tree}${parents.join()}${message}${this.commits.size}`);
    this.commits.set(id, { tree, parents, message });
    return id;
  }
  files(name: string): Map<string, string> {
    return this.trees.get(this.commits.get(this.heads.get(name) ?? '')?.tree ?? '') ?? new Map();
  }
  read(name: string, path: string): Buffer {
    return this.blobs.get(this.files(name).get(path)!)!;
  }
  /** Everything one still gets to from the branches of a repository. */
  reachable(name: string): string {
    const seen: string[] = [];
    const walk = (id: string): void => {
      const c = this.commits.get(id)!;
      for (const [path, s] of this.trees.get(c.tree)!) seen.push(path, this.blobs.get(s)!.toString('latin1'));
      c.parents.forEach(walk);
    };
    for (const [at, id] of this.heads) if (at.split('#')[0] === name) walk(id);
    return seen.join('\n');
  }
  /** Everything that ever got there, also what was replaced since. */
  everything(): string {
    return [...this.blobs.values()].map((b) => b.toString('latin1')).join('\n') + JSON.stringify([...this.trees.values()].map((t) => [...t])) + JSON.stringify([...this.commits.values(), ...this.repos.values()]);
  }

  fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (url.href === 'https://github.com/login/device/code') return json({ device_code: 'dev', user_code: 'ABCD-1234', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 });
    if (url.href === 'https://github.com/login/oauth/access_token' && this.pending) return json({ error: this.pending });
    if (url.href === 'https://github.com/login/oauth/access_token') return json({ access_token: this.token, scope: this.scope });
    assert.equal(url.host, 'api.github.com');
    this.calls.push(`${method} ${url.pathname}`);
    if (new Headers(init.headers).get('authorization') !== `Bearer ${this.token}`) return json({ message: 'Bad credentials' }, 401);
    const other = this.instead?.(method, url.pathname);
    if (other) return other;
    const body = init.body ? (JSON.parse(String(init.body)) as Any) : null;
    if (url.pathname === '/user') return json({ login: 'anna-hub' });
    if (url.pathname === '/user/repos' && method === 'GET') return json(url.searchParams.get('page') === '1' ? [...this.repos.values()] : []);
    if (url.pathname === '/user/repos') {
      const r = this.add(`anna-hub/${body.name}`, body.private, { 'README.md': `# ${body.name}` });
      r.description = body.description;
      return json(r, 201);
    }
    const m = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(url.pathname)!;
    const [name, rest = ''] = [m[1]!, m[2]];
    const repo = this.repos.get(name);
    if (!repo) return json({ message: 'Not Found' }, 404);
    if (!rest) return json(repo);
    // `main` stands under the name of the repository alone.
    const branch = /^\/git\/refs?\/heads\/(.+)$/.exec(rest)?.[1];
    const at = branch === 'main' ? name : `${name}#${branch}`;
    if (branch && method === 'GET') return this.heads.has(at) ? json({ object: { sha: this.heads.get(at) } }) : json({ message: 'Not Found' }, 404);
    if (branch && method === 'DELETE') return this.heads.delete(at), new Response(null, { status: 204 });
    if (rest === '/git/refs') return this.heads.set(`${name}#${body.ref.slice(11)}`, body.sha), json({}, 201);
    if (rest.startsWith('/git/matching-refs/')) {
      const all = [...this.heads.keys()].filter((k) => k.split('#')[0] === name).map((k) => ({ ref: `refs/heads/${k.split('#')[1] ?? 'main'}` }));
      return json(all.filter((x) => x.ref.startsWith(`refs/${rest.slice(19)}`)));
    }
    if (rest.startsWith('/contents/')) return this.write(name, { [rest.slice(10)]: Buffer.from(body.content, 'base64').toString() }), json({}, 201);
    if (rest.startsWith('/git/commits/')) return json({ tree: { sha: this.commits.get(rest.slice(13))!.tree } });
    if (rest.startsWith('/git/trees/')) return json({ truncated: false, tree: [...this.trees.get(rest.slice(11))!].map(([path, s]) => ({ path, sha: s, type: 'blob', size: this.blobs.get(s)!.length })) });
    if (rest.startsWith('/git/blobs/')) return new Response(new Uint8Array(this.blobs.get(rest.slice(11))!));
    if (rest === '/git/blobs') return json({ sha: this.blob(Buffer.from(body.content, 'base64')) }, 201);
    if (rest === '/git/trees') {
      const t = new Map(body.base_tree ? this.trees.get(body.base_tree)! : []);
      for (const e of body.tree as Any[]) {
        if (e.sha === null) assert.ok(t.delete(e.path), `${e.path} was not there`);
        else t.set(e.path, e.sha ?? this.blob(Buffer.from(e.content)));
      }
      return json({ sha: this.tree(t) }, 201);
    }
    if (rest === '/git/commits') return json({ sha: this.commit(body.tree, body.parents, body.message) }, 201);
    if (branch) {
      if (!body.force && !this.commits.get(body.sha)!.parents.includes(this.heads.get(at)!)) return json({ message: 'Update is not a fast forward' }, 422);
      this.heads.set(at, body.sha);
      return json({});
    }
    throw new Error(`${method} ${url.pathname}`);
  }) as typeof fetch;
}
