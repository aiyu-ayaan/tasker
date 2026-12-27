/** Keeping projects on GitHub and bringing them back, against a GitHub that is only in memory. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { buildApp } from './app.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus } from './events.js';
import { startGithub, type GithubSyncs } from './github.js';
import { fileKey, putFile } from './files.js';
import { imageStore } from './imageStore.js';
import { imageBytes, putImage } from './images.js';
import { exportProject, importProject, parseRows, rowsToJson, treeOf, type Rows } from './projectArchive.js';
import { loadBootstrap } from './repo.js';

type Any = any;
const dir = mkdtempSync(join(tmpdir(), 'tasker-github-'));
const cleanup: (() => void)[] = [];
after(() => {
  for (const c of cleanup) c();
  rmSync(dir, { recursive: true, force: true });
});

const sha = (kind: string, b: Buffer | string): string => createHash('sha1').update(`${kind} ${Buffer.byteLength(b)}\0`).update(b).digest('hex');
type Repo = { full_name: string; private: boolean; default_branch: string; description: string | null; permissions: { push: boolean }; size: number };

/** As much of GitHub as Tasker uses. */
class FakeGithub {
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

let ctx: DbCtx;
let bus: EventBus;
let hub: FakeGithub;
let sync: GithubSyncs;
let app: ReturnType<typeof buildApp>;
let anna: string;
let n = 0;
let clock = Date.now();
const later = (minutes: number): void => void (clock += minutes * 60_000);
/** What the server does by itself every minute. */
const minute = async (): Promise<void> => {
  sync.tick();
  await sync.idle();
};

const send = async (method: string, path: string, body?: unknown, cookie = anna): Promise<{ status: number; body: Any; headers: Headers }> => {
  const res = await app.request(path, { method, headers: { cookie, 'content-type': 'application/json', 'x-forwarded-for': `10.8.0.${n}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
};
const signUp = async (name: string): Promise<string> => (await send('POST', '/api/signup', { email: `${name}@example.com`, name, password: `${name}-password` }, '')).headers.get('set-cookie')!.split(';')[0]!;
const make = async (kind: string, body: Any): Promise<Any> => {
  const r = await send('POST', `/api/kind/${kind}`, body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
};
const connect = async (cookie = anna): Promise<string> => {
  const go = await app.request('/api/oauth/github?repo=1', { headers: { cookie } });
  const to = new URL(go.headers.get('location')!);
  assert.equal(to.searchParams.get('scope'), 'repo');
  const back = await app.request(`/api/oauth/github/callback?code=c&state=${to.searchParams.get('state')}`, { headers: { cookie: `${cookie}; ${go.headers.get('set-cookie')!.split(';')[0]}` } });
  return back.headers.get('location')!;
};
const state = async (): Promise<Any> => (await send('GET', '/api/github')).body;
/** Without what depends on the time. */
const bare = ({ at, when, changes, next, waitUntil, turning, changedThere, ...s }: Any): Any => s;
const only = async (): Promise<Any> => (await state()).syncs[0];
const link = async (id: string, body: Any): Promise<Any> => {
  const r = await send('PUT', `/api/github/projects/${id}`, body);
  await sync.idle();
  return r;
};
const restore = async (body: Any): Promise<Any> => {
  const r = await send('POST', '/api/github/restore', body);
  if (r.status !== 200) return r;
  for (;;) {
    const { restore: now } = await state();
    if (now.projectId || now.error) return now;
    await new Promise((done) => setTimeout(done, 5));
  }
};

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** A project with one of everything. */
async function garden(): Promise<Any> {
  const p = await make('project', { name: 'Garden', icon: '🌱' });
  const shed = await make('project', { name: 'Shed', parentId: p.id });
  const image = await putImage(ctx, { projectId: p.id, name: 'Rose', mime: 'image/png', width: 1, height: 1, bytes: PNG, thumb: PNG });
  await send('PATCH', `/api/kind/project/${p.id}`, { version: p.version, changes: { iconImageId: image.id } });
  const file = (await putFile(ctx, p.id, new File(['seeds and soil'], 'list.txt')))!;
  const r = await make('release', { projectId: p.id, name: '1.0', title: 'Spring' });
  const m = await make('milestone', { projectId: p.id, title: 'Beds', desc: 'Raised beds', releaseId: r.id });
  const a = await make('task', { projectId: p.id, title: 'Costs $1', milestoneId: m.id, tags: ['wood'], desc: 'secret-text about boards' });
  const b = await make('task', { projectId: p.id, title: 'Plant roses', parentId: a.id, desc: `After $${a.ref}, see ![Rose](/api/bilder/${image.id})` });
  await send('PATCH', `/api/kind/task/${b.id}`, { version: b.version, changes: { deps: [a.id] } });
  const page = await make('note', { projectId: p.id, title: 'Notes: a/b', desc: `The [list](${file.url})` });
  await make('note', { projectId: p.id, parentId: page.id, title: 'Below', desc: `Back to [it](/n/${page.id})` });
  const pillar = await make('pillar', { projectId: p.id, name: 'Calm' });
  await make('task', { projectId: p.id, title: 'What it is', doc: true, desc: 'A garden', pillars: [pillar.id] });
  await make('catalog', { projectId: p.id, name: 'Plants', columns: [{ id: 'c1', name: 'Name', type: 'text' }], rows: [{ id: 'r1', cells: { c1: 'Rose' } }] });
  await make('term', { projectId: p.id, term: 'Compost', desc: 'Old leaves' });
  await make('task', { projectId: shed.id, title: 'Paint it' });
  return { p, shed, image, file, a, b, page };
}
const counts = (id: string): Any => {
  const b = loadBootstrap(ctx, treeOf(ctx, id)) as Any;
  return Object.fromEntries(['projects', 'marks', 'groups', 'milestones', 'releases', 'stages', 'pillars', 'terms', 'catalogs', 'notes', 'tasks'].map((k) => [k, b[k].length]));
};

const setUpGithub = async (): Promise<void> => {
  await send('PATCH', '/api/server', { provider: { name: 'github', clientId: 'id', clientSecret: 'secret', origin: 'http://localhost' } });
  await send('PUT', '/api/admin/github', { on: true });
};

beforeEach(async () => {
  n++;
  clock = Date.now();
  ctx = createDbCtx(join(dir, `g${n}`, '..', `g${n}.db`));
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  hub = new FakeGithub();
  bus = new EventBus();
  sync = startGithub(ctx, bus, { fetch: hub.fetch, every: 3600_000, pause: 0, now: () => clock });
  const [c, s] = [ctx, sync];
  cleanup.push(() => (s.stop(), c.sqlite.close()));
  app = buildApp(ctx, bus, { fetch: hub.fetch, github: sync });
  anna = await signUp('anna');
  await setUpGithub();
});

describe('github sync', () => {
  it('connects with a code, without an app of one’s own', async () => {
    const own = startGithub(ctx, bus, { fetch: hub.fetch, every: 3600_000, now: () => clock, clientId: 'public-id', alone: true });
    cleanup.push(() => own.stop());
    ctx.sqlite.prepare("DELETE FROM setting WHERE key LIKE 'oauth.github.%' OR key = 'github.sync'").run();
    app = buildApp(ctx, bus, { fetch: hub.fetch, github: own });
    assert.equal((await state()).device, true);
    const start = await send('POST', '/api/github/device');
    assert.equal(start.body.code.userCode, 'ABCD-1234');
    hub.pending = 'authorization_pending';
    later(1);
    assert.equal((await send('POST', '/api/github/device/poll')).body.waiting, true);
    hub.pending = null;
    later(1);
    const done = (await send('POST', '/api/github/device/poll')).body;
    assert.deepEqual([done.waiting, done.account], [false, { login: 'anna-hub' }]);
    assert.equal((await send('POST', '/api/github/device/poll')).status, 400);
  });

  it('is there only when an administrator has turned it on', async () => {
    const bob = await signUp('bob');
    assert.equal((await send('PUT', '/api/admin/github', { on: false }, bob)).status, 403);
    assert.equal((await send('GET', '/api/github', undefined, bob)).body.on, true);
    await send('PUT', '/api/admin/github', { on: false });
    assert.deepEqual((await send('GET', '/api/github', undefined, bob)).body, { on: false, account: null, syncs: [], restore: null });
    assert.equal((await send('GET', '/api/github/repos', undefined, bob)).status, 404);
    assert.equal((await app.request('/api/oauth/github?repo=1', { headers: { cookie: bob } })).status, 404);
    await send('PUT', '/api/admin/github', { on: true });
    await send('PATCH', '/api/server', { provider: { name: 'github', clientId: '', origin: 'http://localhost' } });
    assert.equal((await state()).on, false);
    assert.equal((await send('GET', '/api/admin/github')).body.ready, false);
  });

  it('keeps the token to itself, and takes none without the right to write', async () => {
    hub.scope = 'read:user';
    assert.match(await connect(), /oauth-error/);
    assert.equal((await state()).account, null);
    hub.scope = 'repo,user';
    assert.equal(await connect(), '/#github-connected');
    const s = await send('GET', '/api/github');
    assert.deepEqual(s.body.account, { login: 'anna-hub' });
    assert.ok(!JSON.stringify(s.body).includes(hub.token));
    assert.ok(!JSON.stringify(ctx.sqlite.prepare('SELECT * FROM github_account').all()).includes(hub.token));
  });

  it('sends a project in readable form, with only what changed the next time', async () => {
    const { p, image, file, a, page } = await garden();
    await connect();
    assert.equal((await link(p.id, { name: 'garden', private: true, encrypted: false })).body.key, null);
    assert.deepEqual(bare(await only()), { projectId: p.id, repo: 'anna-hub/garden', private: true, encrypted: false, error: null, running: false });
    const files = hub.files('anna-hub/garden');
    assert.deepEqual([...files.keys()].sort(), [
      '.tasker/data.json', '.tasker/project.json', 'README.md', 'design/Garden/Garden.md', `files/${file.id}.txt`, `files/${image.id}-small.webp`, `files/${image.id}.png`,
      'pages/Garden/Notes a b.md', 'pages/Garden/Notes a b/Below.md', 'tasks/Garden/Garden.md', 'tasks/Shed/Shed.md',
    ].sort());
    assert.match(hub.read('anna-hub/garden', 'pages/Garden/Notes a b.md').toString(), new RegExp(`\\(\\.\\./\\.\\./files/${file.id}\\.txt\\)`));
    assert.deepEqual(hub.read('anna-hub/garden', `files/${image.id}.png`), PNG);
    assert.equal(hub.repos.get('anna-hub/garden')!.private, true);

    // Nothing has changed: GitHub is not even asked.
    hub.calls = [];
    await sync.send(p.id);
    assert.deepEqual(hub.calls, []);

    hub.write('anna-hub/garden', { LICENSE: 'mine' });
    await send('PATCH', `/api/kind/note/${page.id}`, { version: ctx.sqlite.prepare('SELECT version FROM note WHERE id = ?').pluck().get(page.id), changes: { title: 'Renamed' } });
    await send('PATCH', `/api/kind/task/${a.id}`, { version: ctx.sqlite.prepare('SELECT version FROM task WHERE id = ?').pluck().get(a.id), changes: { title: 'Buy boards' } });
    later(61);
    await minute();
    assert.equal((await only()).error, null);
    assert.equal((hub.calls as string[]).filter((c) => c.endsWith('/git/blobs')).length, 1);
    assert.match(hub.read('anna-hub/garden', 'tasks/Garden/Garden.md').toString(), /Buy boards/);
    assert.ok(hub.files('anna-hub/garden').has('LICENSE'));
    assert.ok(hub.files('anna-hub/garden').has('pages/Garden/Renamed.md'));
    assert.ok(!hub.files('anna-hub/garden').has('pages/Garden/Notes a b.md'));
  });

  it('brings everything back as a new project, with numbers and links of its own', async () => {
    const { p, image, page, a } = await garden();
    await connect();
    await link(p.id, { name: 'garden', private: false, encrypted: false });
    const done = await restore({ repo: 'anna-hub/garden' });
    assert.equal(done.error, null);
    assert.notEqual(done.projectId, p.id);
    assert.deepEqual(counts(done.projectId), counts(p.id));
    const b = loadBootstrap(ctx, treeOf(ctx, done.projectId)) as Any;
    assert.deepEqual(b.projects.map((x: Any) => [x.name, x.icon]).sort(), [['Garden', '🌱'], ['Shed', '']]);
    const task = (title: string): Any => b.tasks.find((t: Any) => t.title === title);
    const [boards, roses] = [task('Costs $1'), task('Plant roses')];
    assert.notEqual(boards.ref, a.ref);
    assert.equal(roses.parentId, boards.id);
    assert.deepEqual(roses.deps, [boards.id]);
    assert.deepEqual(boards.tags, ['wood']);
    assert.ok(roses.desc.startsWith(`After $${boards.ref}, see ![Rose](/api/bilder/`), roses.desc);
    const picture = /bilder\/([\w-]+)/.exec(roses.desc)![1]!;
    assert.notEqual(picture, image.id);
    assert.deepEqual((await imageBytes(ctx, picture, 'gross'))!.bytes, PNG);
    assert.deepEqual(b.projects.map((x: Any) => x.iconImageId).filter(Boolean), [picture]);
    const below = b.notes.find((x: Any) => x.title === 'Below');
    assert.equal(below.desc, `Back to [it](/n/${below.parentId})`);
    assert.notEqual(below.parentId, page.id);
    const url = /\((\/api\/files\/[^)]+)\)/.exec(b.notes.find((x: Any) => x.id === below.parentId).desc)![1]!;
    assert.equal(await (await app.request(url, { headers: { cookie: anna } })).text(), 'seeds and soil');
    // The original is as it was, and nobody else sees the new one.
    assert.equal(loadBootstrap(ctx, [p.id]).tasks.find((t) => t.id === a.id)!.ref, a.ref);
    assert.equal((await send('GET', '/api/bootstrap', undefined, await signUp('bob'))).body.projects.length, 0);
  });

  it('encrypted, nothing readable ever gets there, and only the key opens it', async () => {
    const { p, image } = await garden();
    await connect();
    const { key } = (await link(p.id, { name: 'vault', private: false, encrypted: true })).body;
    assert.match(key, /^([A-Z2-9]{4}-){7}[A-Z2-9]{4}$/);
    assert.equal((await only()).error, null);
    const seen = hub.everything();
    for (const word of ['Garden', 'secret-text', 'roses', 'Compost', 'seeds and soil', image.id, 'IHDR', 'list.txt', key]) assert.ok(!seen.includes(word), word);
    assert.equal((await send('GET', `/api/github/projects/${p.id}/key`)).body.key, key);
    assert.ok(!JSON.stringify(ctx.sqlite.prepare('SELECT * FROM github_sync').all()).includes(key));

    assert.equal((await restore({ repo: 'anna-hub/vault' })).body.ask, 'key');
    assert.equal((await restore({ repo: 'anna-hub/vault', key: 'ABCD-EFGH' })).body.ask, 'key');
    const done = await restore({ repo: 'anna-hub/vault', key: key.toLowerCase().replaceAll('-', ' ') });
    assert.equal(done.error, null);
    assert.deepEqual(counts(done.projectId), counts(p.id));
    assert.equal(ctx.sqlite.prepare('SELECT count(*) FROM image WHERE project_id = ?').pluck().get(done.projectId), 1);
  });

  it('does not send an encrypted project readable, and brings it back encrypted', async () => {
    const { p } = await garden();
    const plain = await exportProject(ctx, p.id);
    const rows = parseRows(rowsToJson(plain.rows));
    for (const r of rows['project']!) r['sealed'] = 1;
    const me = ctx.sqlite.prepare('SELECT id FROM user').pluck().get() as string;
    const bytes = new Map(plain.assets.map((x) => [x.name, x.read]));
    const sealed = await importProject(ctx, me, rows, async (name) => bytes.get(name)!());
    const stored = JSON.stringify(loadBootstrap(ctx, treeOf(ctx, sealed)));
    for (const word of ['Garden', 'secret-text', 'Compost', 'wood', 'Raised']) assert.ok(!stored.includes(word), word);

    // Opened again it is the same, but for ids and numbers.
    const again = await exportProject(ctx, sealed);
    assert.deepEqual(again.rows['task']!.map((t) => t['title']).sort(), plain.rows['task']!.map((t) => t['title']).sort());
    assert.deepEqual(again.rows['task_tag']!.map((t) => t['tag']), ['wood']);
    assert.deepEqual(await again.assets[0]!.read(), PNG);

    await connect();
    const no = await link(sealed, { name: 'open', private: true, encrypted: false });
    assert.equal(no.status, 400);
    assert.equal(hub.repos.size, 0);
    const { key } = (await link(sealed, { name: 'closed', private: true, encrypted: true })).body;
    const back = await restore({ repo: 'anna-hub/closed', key });
    assert.equal(back.error, null);
    assert.equal(ctx.sqlite.prepare('SELECT sealed FROM project WHERE id = ?').pluck().get(back.projectId), 1);
  });

  it('stops when a readable project gets encrypted, or its private repository public', async () => {
    const { p, shed } = await garden();
    await connect();
    await link(p.id, { name: 'garden', private: true, encrypted: false });
    const head = hub.heads.get('anna-hub/garden');
    hub.repos.get('anna-hub/garden')!.private = false;
    await sync.send(p.id, true);
    assert.match((await only()).error, /public now/);
    hub.repos.get('anna-hub/garden')!.private = true;
    ctx.sqlite.prepare('UPDATE project SET sealed = 1 WHERE id = ?').run(shed.id);
    await sync.send(p.id, true);
    assert.match((await only()).error, /encrypted/);
    assert.equal(hub.heads.get('anna-hub/garden'), head);
  });

  it('does not write over what is not its own', async () => {
    const { p, shed } = await garden();
    await connect();
    hub.add('anna-hub/code', true, { 'main.c': 'int main;' });
    assert.match((await link(p.id, { name: 'code', private: true, encrypted: false })).body.error, /other files/);
    assert.match((await link(p.id, { name: 'code', private: false, encrypted: false })).body.error, /is private/);
    await link(p.id, { name: 'garden', private: true, encrypted: false });
    assert.match((await link(shed.id, { name: 'garden', private: true, encrypted: false, replace: true })).body.error, /Another project/);
    await send('DELETE', `/api/github/projects/${p.id}`);
    assert.equal((await link(shed.id, { name: 'garden', private: true, encrypted: false })).body.ask, 'replace');
    // Replacing that for good could take away the only copy of the garden.
    assert.match((await link(shed.id, { name: 'garden', private: true, encrypted: true, replace: true })).body.error, /another project/);
    assert.equal((await link(shed.id, { name: 'garden', private: true, encrypted: false, replace: true })).status, 200);
    assert.ok(!hub.read('anna-hub/garden', '.tasker/data.json').toString().includes('roses'));
  });

  it('is the business of the owner alone', async () => {
    const { p } = await garden();
    await connect();
    await link(p.id, { name: 'garden', private: true, encrypted: true });
    const bob = await signUp('bob');
    const me = (await send('GET', '/api/me', undefined, bob)).body.account.id;
    ctx.sqlite.prepare("INSERT INTO share_member (id, user_id, role) VALUES (?, ?, 'edit')").run(p.id, me);
    for (const [method, path, body] of [
      ['PUT', '', { name: 'x', private: true, encrypted: true }], ['DELETE', ''], ['POST', '/sync'], ['GET', '/key'],
    ] as const) assert.equal((await send(method, `/api/github/projects/${p.id}${path}`, body, bob)).status, 404, `${method} ${path}`);
    assert.deepEqual((await send('GET', '/api/github', undefined, bob)).body.syncs, []);
    const { token } = (await send('POST', '/api/tokens', { name: 't' })).body;
    assert.equal((await app.request('/api/github', { headers: { authorization: `Bearer ${token}` } })).status, 401);
  });

  it('says what went wrong, waits, and goes on after connecting again', async () => {
    const { p } = await garden();
    await connect();
    await link(p.id, { name: 'garden', private: true, encrypted: false });
    hub.token = 'gho_new';
    await sync.send(p.id, true);
    assert.match((await only()).error, /connect again/);
    bus.publish({ type: 'reload', reason: '' }, null, { projects: [p.id] });
    hub.calls = [];
    later(60 * 24 * 30);
    await minute();
    assert.deepEqual(hub.calls, []);
    await connect();
    later(61);
    await minute();
    assert.equal((await only()).error, null);
  });

  it('takes a commit in between as it comes', async () => {
    const { p } = await garden();
    await connect();
    await link(p.id, { name: 'garden', private: true, encrypted: false });
    let once = true;
    hub.instead = (method) => {
      if (method === 'PATCH' && once) {
        once = false;
        hub.write('anna-hub/garden', { 'mine.txt': 'hello' });
      }
      return null;
    };
    await make('task', { projectId: p.id, title: 'One more' });
    await sync.send(p.id);
    assert.equal((await only()).error, null);
    assert.ok(hub.files('anna-hub/garden').has('mine.txt'));
    assert.match(hub.read('anna-hub/garden', '.tasker/data.json').toString(), /One more/);
  });

  it('goes on in the same repository after bringing back, if asked', async () => {
    const { p } = await garden();
    await connect();
    const { key } = (await link(p.id, { name: 'vault', private: true, encrypted: true })).body;
    await send('DELETE', `/api/github/projects/${p.id}`);
    const { projectId } = await restore({ repo: 'anna-hub/vault', key, keep: true });
    await minute();
    assert.deepEqual(bare(await only()), { projectId, repo: 'anna-hub/vault', private: true, encrypted: true, error: null, running: false });
    assert.equal((await send('GET', `/api/github/projects/${projectId}/key`)).body.key, key);
    assert.equal((await restore({ repo: 'anna-hub/vault', key })).error, null);
  });

  it('says so if it cannot go on there, instead of only bringing back', async () => {
    const { p } = await garden();
    await connect();
    await link(p.id, { name: 'garden', private: true, encrypted: false });
    const count = (): unknown => ctx.sqlite.prepare('SELECT count(*) FROM project').pluck().get();
    const before = count();
    const r = await send('POST', '/api/github/restore', { repo: 'anna-hub/garden', keep: true });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /already kept in anna-hub\/garden/);
    assert.equal(count(), before);
  });

  it('believes nothing that stands in a repository', async () => {
    const { p } = await garden();
    const me = ctx.sqlite.prepare('SELECT id FROM user').pluck().get() as string;
    const good = rowsToJson((await exportProject(ctx, p.id)).rows);
    const before = ctx.sqlite.prepare('SELECT (SELECT count(*) FROM project) + (SELECT count(*) FROM task) + (SELECT count(*) FROM image)').pluck().get();
    const tried = async (spoil: (r: Rows) => void): Promise<string> => {
      const rows = JSON.parse(good) as Rows;
      spoil(rows);
      return importProject(ctx, me, parseRows(JSON.stringify(rows)), async () => null);
    };
    const row = (r: Rows, part: string): Any => r[part]![0];
    for (const [what, spoil] of Object.entries<(r: Rows) => void>({
      status: (r) => (row(r, 'task').status = 'boom'),
      number: (r) => (row(r, 'task').sort_order = '1; DROP TABLE task'),
      json: (r) => (row(r, 'catalog').columns = '{'),
      covers: (r) => (row(r, 'project').label_covers = '[1'),
      colour: (r) => (row(r, 'project').color = 'url(https://example.com)'),
      date: (r) => (row(r, 'milestone').start_date = 'soon'),
      id: (r) => (row(r, 'task').id = '../../etc'),
      twice: (r) => r['task']!.push({ ...row(r, 'task') }),
      circle: (r) => (row(r, 'project').parent_id = r['project']![1]!['id']) && (r['project']![1]!['parent_id'] = row(r, 'project').id),
      nothing: (r) => (r['project'] = []),
    })) await assert.rejects(tried(spoil), { name: 'Error' }, what);
    assert.equal(ctx.sqlite.prepare('SELECT (SELECT count(*) FROM project) + (SELECT count(*) FROM task) + (SELECT count(*) FROM image)').pluck().get(), before);

    // Unknown columns and rows of others do not get in.
    const id = await tried((r) => {
      row(r, 'project')['version"); DROP TABLE task; --'] = 1;
      // With everything that hangs on it: labels, subtasks, what it waits for.
      r['task']!.find((t) => t['title'] === 'Costs $1')!['project_id'] = 'somebody-elses';
    });
    assert.equal(counts(id).tasks < counts(p.id).tasks, true);
    // A picture that is none is not taken.
    const html = await importProject(ctx, me, parseRows(good), async (name) => (name.endsWith('.txt') ? Buffer.from('x') : Buffer.from('<script>alert(1)</script> and some more to be long enough')));
    assert.equal(ctx.sqlite.prepare('SELECT count(*) FROM image WHERE project_id = ?').pluck().get(html), 0);
  });

  const kept = async (when?: Any): Promise<Any> => {
    const g = await garden();
    await connect();
    assert.equal((await link(g.p.id, { name: 'garden', private: true, encrypted: false, ...(when ? { when } : {}) })).status, 200);
    hub.calls = [];
    return g;
  };
  const task = (projectId: string, title = 'New'): Promise<Any> => make('task', { projectId, title });

  it('goes every hour, however much is written', async () => {
    const { p } = await kept();
    assert.deepEqual((await only()).when, { mode: 'time', hours: 1 });
    assert.equal((await only()).next, null);
    for (let i = 0; i < 50; i++) {
      await task(p.id, `Task ${i}`);
      later(1);
      await minute();
      if (i < 57) assert.deepEqual(hub.calls, []);
    }
    const s = await only();
    assert.ok(s.changes >= 50 && Date.parse(s.next) > clock, JSON.stringify(s));
    later(11);
    await minute();
    assert.equal(hub.calls.filter((c) => c.startsWith('PATCH')).length, 1);
    assert.deepEqual([(await only()).changes, (await only()).next], [0, null]);
  });

  it('goes after a number of changes, not closer than 15 minutes, and once a day with what is left', async () => {
    const { p } = await kept({ mode: 'changes', count: 10 });
    const one = await task(p.id);
    // Writing in one thing again and again is one change.
    for (let i = 0; i < 20; i++) bus.publish({ type: 'upsert', kind: 'task', object: { id: one.id } }, null, { projects: [p.id] });
    later(60);
    await minute();
    assert.deepEqual(hub.calls, []);
    later(24 * 60);
    await minute();
    const pushes = (): number => hub.calls.filter((c) => c.startsWith('PATCH')).length;
    assert.equal(pushes(), 1);
    for (let i = 0; i < 12; i++) await task(p.id, `T${i}`);
    later(5);
    await minute();
    assert.equal(pushes(), 1);
    later(11);
    await minute();
    assert.equal(pushes(), 2);
  });

  it('by hand only when somebody presses the button, and not twice in a row', async () => {
    const { p } = await kept({ mode: 'manual' });
    await task(p.id);
    later(60 * 24 * 3);
    await minute();
    assert.deepEqual(hub.calls, []);
    assert.equal((await only()).next, null);
    const press = async (): Promise<number> => {
      const r = await send('POST', `/api/github/projects/${p.id}/sync`);
      await sync.idle();
      return r.status;
    };
    assert.equal(await press(), 200);
    const used = hub.calls.length;
    for (let i = 0; i < 5; i++) assert.equal(await press(), 429);
    assert.equal(hub.calls.length, used);
    assert.ok((await only()).waitUntil);
    later(3);
    assert.equal((await only()).waitUntil, null);
    assert.equal(await press(), 200);
    assert.equal((await send('PATCH', `/api/github/projects/${p.id}`, { when: { mode: 'time', hours: 6 } })).body.syncs[0].when.hours, 6);
    assert.equal((await send('PATCH', `/api/github/projects/${p.id}`, { when: { mode: 'time', hours: 0 } })).status, 400);
  });

  it('leaves GitHub alone for as long as it asks, all projects and also after a restart', async () => {
    const { p, shed } = await kept();
    await link(shed.id, { name: 'shed', private: true, encrypted: false });
    await task(p.id);
    await task(shed.id);
    later(61);
    hub.instead = (method) => (method === 'POST' ? new Response(JSON.stringify({ message: 'You have exceeded a secondary rate limit' }), { status: 403, headers: { 'retry-after': '7200' } }) : null);
    await minute();
    const asked = hub.calls.length;
    hub.instead = null;
    const again = startGithub(ctx, new EventBus(), { fetch: hub.fetch, every: 3600_000, pause: 0, now: () => clock });
    for (const s of [sync, again]) {
      later(40);
      s.tick();
      await s.idle();
    }
    assert.equal((await send('POST', `/api/github/projects/${shed.id}/sync`)).status, 429);
    assert.equal(hub.calls.length, asked);
    again.stop();
    later(60);
    await minute();
    assert.ok(hub.calls.length > asked);
  });

  it('waits longer each time something goes wrong, and stops when only the person can help', async () => {
    const { p } = await kept();
    await task(p.id);
    hub.instead = () => new Response('{}', { status: 500 });
    let tries = 0;
    for (let i = 0; i < 24 * 60; i += 5) {
      later(5);
      const before = hub.calls.length;
      await minute();
      if (hub.calls.length > before) tries++;
    }
    assert.ok(tries >= 4 && tries <= 8, String(tries));
    hub.instead = null;
    hub.repos.delete('anna-hub/garden');
    later(60 * 24);
    await minute();
    assert.match((await only()).error, /no repository/);
    hub.calls = [];
    later(60 * 24 * 10);
    await minute();
    assert.deepEqual(hub.calls, []);
  });

  it('never makes more than 300 things an hour, and goes on where it stopped', async () => {
    const { p } = await kept();
    for (let i = 0; i < 350; i++) await putFile(ctx, p.id, new File([`file ${i}`], `${i}.txt`));
    const made = (): number => hub.calls.filter((c) => !c.startsWith('GET')).length;
    await sync.send(p.id, true);
    assert.ok(made() <= 300, String(made()));
    const there = hub.files('anna-hub/garden').size;
    assert.ok(there > 200, String(there));
    later(30);
    await minute();
    assert.ok(made() <= 300);
    later(60);
    await minute();
    assert.equal((await only()).error, null);
    assert.ok(hub.files('anna-hub/garden').size > 350);
  });

  it('does not make one repository after the other', async () => {
    const { p } = await garden();
    await connect();
    const got: number[] = [];
    for (let i = 0; i < 7; i++) {
      got.push((await link(p.id, { name: `r${i}`, private: true, encrypted: false })).status);
      await send('DELETE', `/api/github/projects/${p.id}`);
    }
    assert.deepEqual(got, [200, 200, 200, 200, 200, 429, 429]);
  });

  describe('a readable copy becomes an encrypted one', () => {
    const REPO = 'anna-hub/garden';
    const WORDS = ['Garden', 'secret-text', 'roses', 'Compost', 'seeds and soil', 'IHDR'];
    const nothingReadable = (): void => {
      const seen = hub.reachable(REPO);
      for (const word of WORDS) assert.ok(!seen.includes(word), word);
    };
    const body = { name: 'garden', private: true, encrypted: true };
    const turn = async (): Promise<Any> => {
      const g = await kept();
      hub.write(REPO, { LICENSE: 'mine' });
      await sync.send(g.p.id, true);
      const asked = await link(g.p.id, body);
      assert.deepEqual([asked.status, asked.body.ask], [409, 'replace']);
      assert.match(asked.body.error, /history/);
      const { key } = (await link(g.p.id, { ...body, replace: true })).body;
      return { ...g, key };
    };
    const saved = async (id: string): Promise<void> => {
      assert.equal((await send('POST', `/api/github/projects/${id}/key-saved`)).status, 200);
      await sync.idle();
    };
    const fileCount = (id: string): Any => ctx.sqlite.prepare('SELECT count(*) FROM file WHERE project_id = ?').pluck().get(id);

    it('only after the key is saved, with nothing readable left in it', async () => {
      const { p, key } = await turn();
      const before = hub.heads.get(REPO);
      assert.equal((await only()).turning, 'key');
      await task(p.id);
      later(60 * 24 * 7);
      await minute();
      assert.match((await send('POST', `/api/github/projects/${p.id}/sync`)).body.error, /key first/);
      assert.equal(hub.heads.get(REPO), before);

      await saved(p.id);
      const s = await only();
      assert.deepEqual([s.error, s.turning, s.encrypted], [null, null, true]);
      nothingReadable();
      assert.equal(hub.read(REPO, 'LICENSE').toString(), 'mine');
      assert.deepEqual([...hub.heads.keys()], [REPO]);
      const back = await restore({ repo: REPO, key });
      assert.equal(back.error, null);
      assert.deepEqual(counts(back.projectId), counts(p.id));
      assert.equal(fileCount(back.projectId), 1);

      // From here on it is an ordinary encrypted one.
      await task(p.id, 'After');
      later(61);
      await minute();
      assert.equal((await only()).error, null);
      assert.equal(hub.commits.get(hub.heads.get(REPO)!)!.parents.length, 1);
    });

    it('leaves the old copy as it is whenever something goes wrong, and finishes later', async () => {
      const { p, key } = await turn();
      const before = hub.heads.get(REPO);
      const steps: [(method: string, path: string) => boolean, () => Response][] = [
        [(m, path) => m === 'POST' && path.endsWith('/git/blobs'), () => new Response('{}', { status: 500 })],
        [(m, path) => m === 'POST' && path.endsWith('/git/blobs'), () => new Response(JSON.stringify({ sha: 'something else arrived' }))],
        [(m, path) => m === 'POST' && path.endsWith('/git/refs'), () => new Response('{}', { status: 500 })],
        [(m, path) => m === 'PATCH' && path.endsWith('/heads/main'), () => new Response('{}', { status: 500 })],
      ];
      for (const [i, [fails, answer]] of steps.entries()) {
        hub.instead = (m, path) => (fails(m, path) ? answer() : null);
        if (i === 0) await saved(p.id);
        else {
          later(60 * 24);
          await minute();
        }
        assert.ok((await only()).error, `step ${i}`);
        assert.equal((await only()).turning, 'go');
        assert.equal(hub.heads.get(REPO), before, `step ${i}`);
      }
      // What was stored cannot be opened again.
      const data = hub.trees.get(hub.commits.get(hub.heads.get(`${REPO}#tasker-encrypting`)!)!.tree)!;
      assert.ok(data.has('.tasker/data'));
      hub.instead = (m, path) => (m === 'GET' && path.includes('/git/blobs/') && !path.endsWith(hub.files(REPO).get('.tasker/data.json')!) ? new Response('garbage') : null);
      later(60 * 24);
      await minute();
      assert.ok((await only()).error);
      assert.equal(hub.heads.get(REPO), before);

      hub.instead = null;
      later(60 * 24);
      await minute();
      assert.equal((await only()).error, null);
      nothingReadable();
      assert.equal((await restore({ repo: REPO, key })).error, null);
    });

    it('takes from the old copy what the server does not have any more', async () => {
      const { p, key, file } = await turn();
      const { assets } = await exportProject(ctx, p.id);
      const name = assets.find((a) => hub.files(REPO).has(`files/${a.name}`) && hub.read(REPO, `files/${a.name}`).toString() === 'seeds and soil')!.name;
      await imageStore(ctx).delete(fileKey(p.id, file.id));
      assert.equal(await (await exportProject(ctx, p.id)).assets.find((a) => a.name === name)!.read(), null);
      await saved(p.id);
      assert.equal((await only()).error, null);
      nothingReadable();
      const back = await restore({ repo: REPO, key });
      assert.equal(back.error, null);
      const again = (await exportProject(ctx, back.projectId)).assets;
      assert.ok((await Promise.all(again.map((a) => a.read()))).some((b) => b?.toString() === 'seeds and soil'));
    });

    it('keeps what somebody commits meanwhile, and stops if it is turned off', async () => {
      const { p } = await turn();
      let once = true;
      hub.instead = (m, path) => {
        if (once && m === 'POST' && path.endsWith('/git/commits')) (once = false), hub.write(REPO, { 'mine.txt': 'just now' });
        return null;
      };
      await saved(p.id);
      assert.equal((await only()).error, null);
      assert.equal(hub.read(REPO, 'mine.txt').toString(), 'just now');
      nothingReadable();
    });

    it('asks again if a page was changed after the yes', async () => {
      const { p } = await turn();
      hub.write(REPO, { 'pages/theirs.md': 'later' });
      const theirs = hub.heads.get(REPO);
      await saved(p.id);
      assert.deepEqual([(await only()).changedThere, (await only()).turning], [true, 'go']);
      assert.equal(hub.heads.get(REPO), theirs);
      // Also the answer is only for what was there when it was asked.
      hub.write(REPO, { 'pages/theirs.md': 'later still' });
      const newer = hub.heads.get(REPO);
      await send('POST', `/api/github/projects/${p.id}/sync`, { replace: true });
      await sync.idle();
      assert.deepEqual([(await only()).changedThere, hub.heads.get(REPO)], [true, newer]);
      await send('POST', `/api/github/projects/${p.id}/sync`, { replace: true });
      await sync.idle();
      assert.deepEqual([(await only()).error, (await only()).turning], [null, null]);
      nothingReadable();
    });

    it('stops if the sync is turned off meanwhile', async () => {
      const { p } = await turn();
      const before = hub.heads.get(REPO);
      hub.instead = (m, path) => {
        if (m === 'POST' && path.endsWith('/git/commits')) sync.unlink(p.id);
        return null;
      };
      await saved(p.id);
      assert.equal(hub.heads.get(REPO), before);
    });

    it('not while other branches would still show it', async () => {
      const { p } = await kept();
      hub.heads.set(`${REPO}#old`, hub.heads.get(REPO)!);
      assert.match((await link(p.id, { ...body, replace: true })).body.error, /\(old\)/);
      assert.equal((await only()).encrypted, false);
      hub.heads.delete(`${REPO}#old`);
      assert.equal((await link(p.id, { ...body, replace: true })).status, 200);
      hub.heads.set(`${REPO}#new`, hub.heads.get(REPO)!);
      const before = hub.heads.get(REPO);
      await saved(p.id);
      assert.match((await only()).error, /\(new\)/);
      assert.equal(hub.heads.get(REPO), before);
    });

    it('takes several hours if there are many files, and keeps the old copy until then', async () => {
      const { p } = await turn();
      for (let i = 0; i < 350; i++) await putFile(ctx, p.id, new File([`file ${i}`], `${i}.txt`));
      const before = hub.heads.get(REPO);
      await saved(p.id);
      assert.equal(hub.heads.get(REPO), before);
      for (let i = 0; i < 3; i++) {
        later(61);
        await minute();
      }
      assert.equal((await only()).error, null);
      assert.ok(hub.files(REPO).size > 350);
      nothingReadable();
    });
  });

  describe('several devices and servers', () => {
    const REPO = 'anna-hub/garden';
    const press = (id: string, body?: Any): Promise<Any> => send('POST', `/api/github/projects/${id}/sync`, body);
    const pushes = (): number => hub.calls.filter((c) => c.startsWith('PATCH')).length;

    it('makes one commit, whichever and however many devices ask', async () => {
      const { p } = await kept();
      await task(p.id);
      later(3);
      const all = await Promise.all([press(p.id), press(p.id), send('POST', '/api/github/due'), press(p.id)]);
      await sync.idle();
      assert.ok(all.every((r) => r.status === 200));
      assert.equal(pushes(), 1);
      assert.equal((await press(p.id)).status, 429);
      // Every device sees the same: sent, nothing waiting.
      const s = await only();
      assert.deepEqual([s.changes, s.error, s.next], [0, null, null]);
      // And pressing without a change makes none.
      later(3);
      assert.equal((await press(p.id)).status, 200);
      await sync.idle();
      assert.equal(pushes(), 1);
    });

    it('sends what is saved while it sends with the next one', async () => {
      const { p } = await kept();
      await task(p.id, 'First');
      later(61);
      let once = true;
      let saving: Promise<Any> | null = null;
      hub.instead = (m, path) => {
        if (once && m === 'POST' && path.endsWith('/git/trees')) (once = false), (saving = task(p.id, 'From the phone'));
        return null;
      };
      await minute();
      await saving;
      const read = (): string => hub.read(REPO, '.tasker/data.json').toString();
      assert.ok(read().includes('First') && !read().includes('From the phone'));
      assert.ok((await only()).changes >= 1);
      later(61);
      await minute();
      assert.ok(read().includes('From the phone'));
    });

    for (const encrypted of [false, true]) {
      it(`does not write over what another Tasker sent, ${encrypted ? 'encrypted' : 'readable'}`, async () => {
        const { p } = await garden();
        await connect();
        const { key } = (await link(p.id, { name: 'garden', private: true, encrypted })).body;
        // The second one: brought back from the same repository, and kept there.
        const other = createDbCtx(join(dir, `other${n}.db`));
        migrate(other.db, { migrationsFolder: 'db/migrations' });
        const bus2 = new EventBus();
        const second = startGithub(other, bus2, { fetch: hub.fetch, every: 3600_000, pause: 0, now: () => clock });
        cleanup.push(() => (second.stop(), other.sqlite.close()));
        const app2 = buildApp(other, bus2, { fetch: hub.fetch, github: second });
        const [app1, ctx1, sync1, anna1] = [app, ctx, sync, anna];
        const on = (two: boolean, cookie: string): void => void ([app, ctx, sync, anna] = two ? [app2, other, second, cookie] : [app1, ctx1, sync1, anna1]);
        on(true, '');
        const cookie = await signUp('anna');
        on(true, cookie);
        await setUpGithub();
        await connect();
        const back = await restore({ repo: REPO, keep: true, ...(encrypted ? { key } : {}) });
        assert.equal(back.error, null);
        await make('task', { projectId: back.projectId, title: 'Only on the second' });
        await sync.send(back.projectId, true);
        assert.equal((await only()).error, null);
        const theirs = hub.heads.get(REPO);

        on(false, '');
        await task(p.id, 'Only on the first');
        later(61);
        await minute();
        const s = await only();
        assert.match(s.error, /somebody else/);
        assert.deepEqual([s.changedThere, s.next, s.encrypted], [true, null, encrypted]);
        assert.equal(hub.heads.get(REPO), theirs);
        // It does not go on asking GitHub, nor does an ordinary press write over it.
        later(60 * 24);
        await press(p.id);
        await sync.idle();
        assert.equal(hub.heads.get(REPO), theirs);

        assert.equal((await press(p.id, { replace: true })).status, 200);
        await sync.idle();
        assert.deepEqual([(await only()).error, (await only()).changedThere], [null, false]);
        assert.notEqual(hub.heads.get(REPO), theirs);

        // Now it is the second that has to ask.
        on(true, cookie);
        await make('task', { projectId: back.projectId, title: 'Again' });
        later(61);
        await minute();
        assert.equal((await only()).changedThere, true);
      });
    }

    it('goes on after a commit that only touches other files, and knows its own if the answer got lost', async () => {
      const { p } = await kept();
      hub.write(REPO, { LICENSE: 'mine' });
      await task(p.id);
      later(61);
      await minute();
      assert.equal((await only()).error, null);
      assert.equal(hub.read(REPO, 'LICENSE').toString(), 'mine');

      hub.instead = (m, path) => {
        if (m !== 'PATCH') return null;
        // It arrives, but nobody hears of it.
        hub.instead = null;
        hub.heads.set(REPO, [...hub.commits.keys()].at(-1)!);
        return new Response('{}', { status: 502 });
      };
      await task(p.id);
      later(61);
      await minute();
      assert.ok((await only()).error);
      later(61);
      await minute();
      assert.deepEqual([(await only()).error, (await only()).changedThere], [null, false]);
    });

    it('asks before it writes over a page that was changed on GitHub', async () => {
      const { p } = await kept();
      const page = [...hub.files(REPO).keys()].find((f) => f.startsWith('pages/'))!;
      hub.write(REPO, { [page]: 'by hand' });
      await task(p.id);
      later(61);
      await minute();
      assert.equal((await only()).changedThere, true);
      assert.equal(hub.read(REPO, page).toString(), 'by hand');
    });
  });
});
