/** Uploaded files: who may read and add them, how they are delivered, and that they go with their project. */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Hono } from 'hono';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus } from './events.js';
import { rangeOf, type FileMeta } from './files.js';
import { sweepStore, syncImages } from './images.js';
import { folderStore, useImageStore } from './imageStore.js';
import { dataRoutes } from './routes.js';
import { addUser, signedIn } from './testing.js';

const dir = mkdtempSync(join(tmpdir(), 'tasker-files-'));
const opened: DbCtx[] = [];
after(() => {
  for (const c of opened) c.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

type Any = Record<string, any>;
let ctx: DbCtx;
let root: string;
let anna: Hono;
let bob: Hono;
let guest: Hono;
let project: Any;
let n = 0;

const send = async (app: Hono, method: string, path: string, body?: unknown) => {
  const res = await app.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as Any };
};
const upload = (app: Hono, name: string, content = '0123456789', projectId = project['id'] as string) => {
  const form = new FormData();
  form.set('projectId', projectId);
  form.set('file', new File([content], name, { type: 'text/html' }));
  return app.request('/files', { method: 'POST', body: form });
};
const put = async (name: string, content?: string): Promise<FileMeta> => {
  const res = await upload(anna, name, content);
  assert.equal(res.status, 201);
  return (await res.json()) as FileMeta;
};
/** The address as the routes know it, without `/api`. */
const get = (app: Hono, f: FileMeta, headers: Record<string, string> = {}, method = 'GET') =>
  app.request(f.url.replace('/api', ''), { method, headers });
const stored = (f: FileMeta): boolean => existsSync(join(root, 'projekte', project['id'], 'dateien', f.id));

beforeEach(async () => {
  ctx = createDbCtx(join(dir, `f${n}.db`));
  root = join(dir, `store${n++}`);
  useImageStore(ctx, folderStore(root));
  opened.push(ctx);
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  const routes = dataRoutes(ctx, new EventBus());
  anna = signedIn(addUser(ctx, 'anna'), routes);
  bob = signedIn(addUser(ctx, 'bob'), routes);
  guest = routes;
  project = (await send(anna, 'POST', '/kind/project', { name: 'Harbour' })).body;
});

describe('files', () => {
  it('can be read by viewers and added by editors, and nobody else sees them', async () => {
    const f = await put('Plan.PDF');
    assert.deepEqual(f, { id: f.id, name: 'Plan.PDF', mime: 'application/octet-stream', size: 10, url: `/api/files/${f.id}.pdf` });
    assert.equal((await get(bob, f)).status, 404);
    assert.equal((await get(guest, f)).status, 401);
    assert.equal((await upload(bob, 'x.txt')).status, 404);
    assert.equal((await upload(guest, 'x.txt')).status, 401);

    const share = (role: string) => send(anna, 'POST', `/share/${project['id']}/people`, { email: 'bob@example.com', role });
    await share('view');
    assert.equal(await (await get(bob, f)).text(), '0123456789');
    assert.equal((await bob.request(`/files/${f.id}`)).status, 200, 'also without extension');
    assert.equal((await upload(bob, 'x.txt')).status, 403);
    await share('edit');
    assert.equal((await upload(bob, 'x.txt')).status, 201);
  });

  it('come with a shared page that contains them, and only those', async () => {
    const shown = await put('shown.mp4');
    const hidden = await put('hidden.mp4');
    const page = (await send(anna, 'POST', '/kind/note', { projectId: project['id'], title: 'P', desc: `[shown.mp4](${shown.url})` })).body;
    await send(anna, 'PUT', `/share/${page['id']}`, { level: 'everyone', role: 'edit' });
    assert.equal((await get(guest, shown)).status, 200);
    assert.equal((await get(guest, hidden)).status, 401);
    assert.equal((await get(bob, hidden)).status, 404);
    assert.equal((await upload(bob, 'x.txt')).status, 404, 'a page alone gives no right to upload');
    // A file one may see does not open the way to another one in the same request.
    for (const path of [`/files/%66${hidden.id.slice(1)}.%ZZ?a=${shown.id}`, `/files/${hidden.id}.a.b?a=${shown.id}`, `/files/..%2F${hidden.id}?a=${shown.id}`]) {
      assert.equal((await bob.request(path)).status, 404, path);
    }
  });

  it('never run as a page: everything but video and sound is a download', async () => {
    for (const name of ['evil.html', 'evil.svg', 'evil.xml', 'evil', 'mp4']) {
      const res = await get(anna, await put(name, '<script>alert(1)</script>'));
      assert.equal(res.headers.get('content-type'), 'application/octet-stream', name);
      assert.match(res.headers.get('content-disposition') ?? '', /^attachment;/, name);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    }
    const video = await put('evil.html.MP4');
    assert.equal(video.mime, 'video/mp4');
    const res = await anna.request(`/files/${video.id}.html`);
    assert.equal(res.headers.get('content-type'), 'video/mp4', 'the address does not decide the type');
    assert.match(res.headers.get('content-disposition') ?? '', /^inline;/);
  });

  it('take any name without letting it out of the header or the folder', async () => {
    const f = await put(`../../a"b';\r\nX-Evil: 1 (ü😀).t-t`);
    assert.match(f.url, /^\/api\/files\/f[\w-]{12}\.bin$/);
    assert.ok(stored(f));
    const res = await get(anna, f);
    assert.equal(res.headers.get('x-evil'), null);
    const [, encoded] = /^attachment; filename="[\w.-]+"; filename\*=UTF-8''([\w.%!~-]+)$/.exec(res.headers.get('content-disposition') ?? '') ?? [];
    assert.equal(decodeURIComponent(encoded ?? ''), f.name);
    const long = await put(`${'😀'.repeat(150)}.wav`);
    assert.equal(long.mime, 'audio/wav');
    assert.equal((await get(anna, long)).status, 200);
  });

  it('are delivered in parts', async () => {
    const f = await put('a.mp4');
    const part = async (range: string, more = {}) => {
      const res = await get(anna, f, { range, ...more });
      return [res.status, res.headers.get('content-range'), res.headers.get('content-length'), await res.text()];
    };
    assert.deepEqual(await part('bytes=0-3'), [206, 'bytes 0-3/10', '4', '0123']);
    assert.deepEqual(await part('bytes=4-'), [206, 'bytes 4-9/10', '6', '456789']);
    assert.deepEqual(await part('bytes=8-99'), [206, 'bytes 8-9/10', '2', '89']);
    assert.deepEqual(await part('bytes=-3'), [206, 'bytes 7-9/10', '3', '789']);
    assert.deepEqual(await part('bytes=10-'), [416, 'bytes */10', null, '']);
    assert.deepEqual(await part('bytes=0-3', { 'if-range': '"other"' }), [200, null, '10', '0123456789']);
    assert.equal((await get(anna, f)).headers.get('accept-ranges'), 'bytes');
    const head = await get(anna, f, {}, 'HEAD');
    assert.deepEqual([head.status, head.headers.get('content-length'), await head.text()], [200, '10', '']);

    assert.equal(rangeOf('bytes=-0', 10), 'none');
    assert.equal(rangeOf('bytes=0-', 0), 'none');
    assert.deepEqual(rangeOf('bytes=-99', 10), { start: 0, end: 9 });
    for (const ignored of [undefined, 'bytes=-', 'bytes=3-1', 'bytes=0-1,4-5', 'lines=0-1']) assert.equal(rangeOf(ignored, 10), null);
  });

  it('need a project and stay below the limit', async () => {
    assert.equal((await upload(anna, 'a.txt', 'x', 'nope')).status, 400);
    assert.equal((await send(anna, 'POST', '/files', { projectId: project['id'] })).status, 400);
    assert.equal((await upload(anna, 'a.txt', 'x'.repeat(60 * 1024 * 1024 + 1))).status, 413);
    assert.equal(ctx.sqlite.prepare('SELECT count(*) FROM file').pluck().get(), 0);
  });

  it('survive the sweep and the trash, and go with their project for good', async () => {
    const f = await put('a.txt');
    const { trashId } = (await send(anna, 'DELETE', `/kind/project/${project['id']}`)).body;
    await syncImages(ctx);
    assert.equal(await sweepStore(ctx, Date.now() + 864e5), 0);
    assert.ok(stored(f));

    const { undo } = (await send(anna, 'DELETE', `/trash/${trashId}`)).body;
    assert.deepEqual(undo, [], 'without its files it cannot come back');
    assert.equal((await get(anna, f)).status, 404);
    await syncImages(ctx);
    assert.ok(!stored(f));
    assert.equal(ctx.sqlite.prepare('SELECT count(*) FROM image_gone').pluck().get(), 0);
  });
});
