import assert from 'node:assert/strict';
import { after, beforeEach, describe, it } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { ServerHealth } from '../shared/health.js';
import { buildApp } from './app.js';
import type { Backups } from './backup.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus } from './events.js';
import { healthOf, mountOf } from './health.js';
import { folderStore, useImageStore } from './imageStore.js';
import { startLive, type Live } from './live.js';
import { createToken } from './tokens.js';

const root = mkdtempSync(join(tmpdir(), 'tasker-health-'));
const cleanup: (() => void)[] = [];
after(() => {
  for (const c of cleanup) c();
  rmSync(root, { recursive: true, force: true });
});

let ctx: DbCtx;
let app: ReturnType<typeof buildApp>;
let anna: string;
let bob: string;
let n = 0;

const signUp = async (name: string): Promise<string> => {
  const res = await app.request('/api/signup', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.8.0.${n}` },
    body: JSON.stringify({ email: `${name}@example.com`, name, password: `${name}-password` }),
  });
  assert.equal(res.status, 201);
  return res.headers.get('set-cookie')!.split(';')[0]!;
};
const ask = (headers: Record<string, string>) => app.request('/api/admin/health', { headers });
const run = (sql: string, ...args: unknown[]) => ctx.sqlite.prepare(sql).run(...args);
const daysAgo = (d: number): string => new Date(Date.now() - d * 86_400_000).toISOString();

beforeEach(async () => {
  ctx = createDbCtx(join(root, `t${++n}.db`));
  const { sqlite } = ctx;
  cleanup.push(() => sqlite.close());
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  useImageStore(ctx, folderStore(join(root, `store${n}`)));
  app = buildApp(ctx, new EventBus());
  [anna, bob] = [await signUp('anna'), await signUp('bob')];
});

describe('the overview of the server', () => {
  it('is for administrators with a session only, and the public check says no more than before', async () => {
    const admin = ctx.sqlite.prepare("SELECT id FROM user WHERE email = 'anna@example.com'").pluck().get() as string;
    assert.equal((await ask({ cookie: anna })).status, 200);
    assert.equal((await ask({ cookie: bob })).status, 403);
    assert.equal((await ask({})).status, 401);
    assert.equal((await ask({ authorization: `Bearer ${createToken(ctx, admin, 'agent').token}` })).status, 401);
    assert.deepEqual(Object.keys((await (await app.request('/api/health')).json()) as object), ['ok', 'now']);
  });

  it('counts what is there, without names or titles', async () => {
    run("INSERT INTO project (id, name) VALUES ('p1', 'Secret plan')");
    const task = (id: string, doc: number, status: string, doneAt: string | null) =>
      run('INSERT INTO task (id, project_id, title, doc, status, done_at) VALUES (?, ?, ?, ?, ?, ?)', id, 'p1', 'Secret task', doc, status, doneAt);
    task('t1', 0, 'open', null);
    task('t2', 0, 'done', daysAgo(0));
    task('t3', 0, 'done', daysAgo(7));
    task('t4', 0, 'done', daysAgo(7));
    task('t5', 0, 'done', daysAgo(100));
    task('d1', 1, 'done', daysAgo(0));
    run("INSERT INTO note (id, project_id, title) VALUES ('n1', 'p1', 'Secret page')");
    run("INSERT INTO image (id, project_id, hash, name, mime, width, height, size) VALUES ('i1', 'p1', 'h', 'x', 'image/png', 1, 1, 3000)");
    run("INSERT INTO file (id, project_id, name, ext, size) VALUES ('f1', 'p1', 'x', 'bin', 500), ('f2', 'p1', 'y', 'bin', 700)");
    run("UPDATE session SET last_seen_at = ? WHERE user_id = (SELECT id FROM user WHERE email = 'bob@example.com')", daysAgo(10));

    const text = await (await ask({ cookie: anna })).text();
    assert.doesNotMatch(text, /Secret|anna|bob/);
    const h = JSON.parse(text) as ServerHealth;
    const { days, ...numbers } = h.numbers!;
    assert.deepEqual(numbers, { people: 2, active7: 1, projects: 1, tasks: 5, status: { open: 1, ready: 0, progress: 0, done: 4 }, pages: 1 });
    assert.deepEqual([days.length, days.at(-1)!.day], [84, daysAgo(0).slice(0, 10)]);
    assert.deepEqual(days.filter((d) => d.done).map((d) => [d.day, d.done]), [[daysAgo(7).slice(0, 10), 2], [daysAgo(0).slice(0, 10), 1]]);
    assert.deepEqual([days.at(-1)!.tasks, days.at(-1)!.pages], [5, 1]);
    assert.deepEqual([h.storage.images, h.storage.files], [3000, 1200]);
    assert.ok(h.storage.database! > 0);
    const [drive, ...others] = h.storage.drives;
    assert.deepEqual([others, drive!.holds, drive!.free <= drive!.size, root.startsWith(drive!.mount)], [[], ['database', 'images'], true, true]);
    assert.deepEqual([h.database, h.live, h.imageStore, h.backup], [true, null, { kind: 'folder', ok: true }, null]);
    assert.match(h.version, /^\d/);
  });

  it('finds the drive a folder is on', () => {
    const mounts = [
      '36 1 259:2 / / rw,relatime shared:1 - ext4 /dev/nvme0n1p2 rw',
      '40 36 8:1 / /data rw - ext4 /dev/sda1 rw',
      '41 40 8:17 / /data/my\\040images rw master:3 - xfs /dev/sdb1 rw',
      'nonsense',
    ].join('\n');
    const at = (folder: string) => mountOf(mounts, folder)?.device;
    assert.deepEqual(['/srv', '/data', '/data/x', '/database', '/data/my images/a'].map(at), ['/dev/nvme0n1p2', '/dev/sda1', '/dev/sda1', '/dev/nvme0n1p2', '/dev/sdb1']);
    assert.deepEqual(mountOf(mounts, '/data/my images'), { device: '/dev/sdb1', mount: '/data/my images', type: 'xfs' });
    assert.equal(mountOf('', '/data'), null);
  });

  it('names the part that is down and shows the rest, without waiting long', async () => {
    const hangs = (): Promise<never> => new Promise(() => {});
    useImageStore(ctx, { ...folderStore(root), check: hangs });
    const live: Live = { filter: null, hold: hangs, check: () => Promise.reject(new Error('gone')) };
    const from = Date.now();
    const h = await healthOf(ctx, { live });
    assert.ok(Date.now() - from < 4000);
    assert.deepEqual([h.live, h.imageStore.ok, h.database, h.numbers?.people], [false, false, true, 2]);

    ctx.sqlite.close();
    const closed = await healthOf(ctx, {});
    assert.deepEqual([closed.database, closed.numbers, closed.storage.images], [false, null, null]);
  });

  it('a live server that answers but not to our secret counts as down', async () => {
    const server = createServer((_, res) => res.end('ok'));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const live = startLive(ctx, new EventBus(), { url: new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`), secret: 'x' });
    try {
      assert.equal((await healthOf(ctx, { live: live.live })).live, false);
    } finally {
      live.stop();
      server.close();
    }
  });

  it('tells of the last backup, not of a restore', async () => {
    const at = daysAgo(1);
    const one = (what: string, error: string | null) => ({ at, what, error, targets: [{ name: 'Disk', error: null }] });
    const as = (on: boolean, runs: unknown[]) => ({ overview: () => ({ key: true, next: null, targets: [{ on }], runs }) }) as unknown as Backups;
    const of = async (b: Backups) => (await healthOf(ctx, { backups: b })).backup;
    assert.equal(await of(as(false, [])), null);
    assert.deepEqual(await of(as(true, [])), { key: true, next: null, last: null });
    assert.deepEqual((await of(as(true, [one('restore', null), one('schedule', 'full')])))?.last, { at, ok: false, why: 'full' });
  });
});
