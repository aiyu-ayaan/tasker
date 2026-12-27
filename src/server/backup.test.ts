import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, beforeEach, describe, it } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { ZipReader, ZipWriter, BlobReader, BlobWriter, TextReader } from '@zip.js/zip.js';
import { backupName, type BackupAdmin } from '../shared/backup.js';
import { sure } from './backupTargets.js';
import { buildApp } from './app.js';
import { nextRun, startBackups, type Backups } from './backup.js';
import { readArchive } from './backupZip.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus } from './events.js';
import { imageStore } from './imageStore.js';
import { applyRestore, asideOf, stageRestore } from './restore.js';
import { openSecret, sealSecret } from './secrets.js';
import { getSetting, setSetting } from './settings.js';

type Any = any;
const KEY = 'a-key-for-the-tests';
process.env['BACKUP_KEY'] = KEY;
delete process.env['SERVER_KEY'];

const root = mkdtempSync(join(tmpdir(), 'tasker-backup-'));
const cleanup: (() => void)[] = [];
after(() => {
  for (const c of cleanup) c();
  rmSync(root, { recursive: true, force: true });
});

let dir: string;
let ctx: DbCtx;
let backups: Backups;
let app: ReturnType<typeof buildApp>;
let cookie: string;
let restarts: number;
let sent: { url: string; body: Any; headers: Any }[];
let answer: (url: string, init: RequestInit) => Response | Promise<Response>;
let n = 0;

const open = (path: string): DbCtx => {
  const c = createDbCtx(path);
  cleanup.push(() => c.sqlite.close());
  return c;
};
const call = async (method: string, path: string, body?: unknown, as = cookie): Promise<{ status: number; body: Any }> => {
  const raw = body instanceof Uint8Array;
  const res = await app.request(path, { method, headers: { cookie: as, 'x-forwarded-for': `10.9.0.${n}`, ...(raw ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: raw ? (body as Any) : JSON.stringify(body) }) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const admin = (method: string, path: string, body?: unknown) => call(method, `/api/admin/backup${path}`, body);
const folderTarget = async (keep = 3): Promise<string> => {
  const r = await admin('POST', '/targets', { kind: 'folder', name: 'Disk', on: true, keep, fields: { path: join(dir, 'kept') } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (r.body as BackupAdmin).targets.at(-1)!.id;
};
const run = async (): Promise<BackupAdmin> => {
  assert.equal((await admin('POST', '/run')).status, 202);
  await backups.idle();
  return (await admin('GET', '')).body as BackupAdmin;
};

beforeEach(async () => {
  dir = join(root, `s${++n}`);
  mkdirSync(dir);
  ctx = open(join(dir, 'tasker.db'));
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  [restarts, sent, answer] = [0, [], () => new Response('{}')];
  const fake = (async (url: Any, init: RequestInit = {}) => {
    sent.push({ url: String(url), body: typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : init.body, headers: init.headers });
    return answer(String(url), init);
  }) as typeof fetch;
  backups = startBackups(ctx, { fetch: fake, restart: () => restarts++, every: 3600_000 });
  cleanup.push(backups.stop);
  app = buildApp(ctx, new EventBus(), { backups, fetch: fake });
  const res = await app.request('/api/signup', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.8.0.${n}` }, body: JSON.stringify({ email: 'anna@example.com', name: 'Anna', password: 'anna-password' }) });
  cookie = res.headers.get('set-cookie')!.split(';')[0]!;
});

describe('a backup', () => {
  it('brings everything back on another server: data, pictures, settings and what is sealed', async () => {
    setSetting(ctx, 'oauth.github.id', 'cid');
    setSetting(ctx, 'sealed', sealSecret(ctx, 'x', 'an API key'));
    const picture = Buffer.from('picture'.repeat(1000));
    await imageStore(ctx).put('projekte/p1/bilder/b1.webp', picture, 'image/webp');
    await folderTarget();
    const o = await run();
    assert.equal(o.runs[0]!.error, null);
    assert.deepEqual(o.runs[0]!.targets, [{ name: 'Disk', error: null }]);
    assert.equal(existsSync(join(dir, 'tasker.db.backup')), false, 'no readable copy stays');

    const file = join(dir, 'kept', o.runs[0]!.name);
    assert.doesNotMatch(readFileSync(file).toString('latin1'), /anna@example/);
    const other = join(dir, 'other');
    mkdirSync(other);
    const db = join(other, 'tasker.db');
    await stageRestore(db, file, KEY);
    assert.equal(existsSync(db), false, 'nothing is in place before the start');
    assert.equal(applyRestore(db, false), true);
    assert.equal(applyRestore(db, false), false, 'only once');
    const c = open(db);
    assert.equal(c.sqlite.prepare('SELECT email FROM user').pluck().get(), 'anna@example.com');
    assert.equal(c.sqlite.prepare('SELECT count(*) FROM session').pluck().get(), 0);
    assert.equal(getSetting(c, 'oauth.github.id'), 'cid');
    assert.equal(openSecret(c, 'x', getSetting(c, 'sealed')!), 'an API key');
    assert.deepEqual(await imageStore(c).get('projekte/p1/bilder/b1.webp'), picture);
  });

  it('carries SERVER_KEY along, so that a server without it opens everything', async () => {
    process.env['SERVER_KEY'] = 'the-key-of-the-old-server';
    try {
      setSetting(ctx, 'sealed', sealSecret(ctx, 'x', 'secret'));
      await folderTarget();
      const o = await run();
      const db = join(dir, 'new.db');
      await stageRestore(db, join(dir, 'kept', o.runs[0]!.name), KEY);
      delete process.env['SERVER_KEY'];
      applyRestore(db, false);
      const c = open(db);
      assert.equal(openSecret(c, 'x', getSetting(c, 'sealed')!), 'secret');
    } finally {
      delete process.env['SERVER_KEY'];
    }
  });

  it('is refused with another key, when a byte is wrong, cut off or added to, and then changes nothing', async () => {
    await folderTarget();
    const name = (await run()).runs[0]!.name;
    const good = readFileSync(join(dir, 'kept', name));
    const db = join(dir, 'tasker.db');
    const tries: [Buffer, string, RegExp][] = [[good, 'another-key-altogether', /another BACKUP_KEY/], [good.subarray(0, good.length - 200), KEY, /damaged/], [Buffer.from('no zip'), KEY, /damaged/]];
    for (const at of [0.02, 0.2, 0.5, 0.8]) {
      const bad = Buffer.from(good);
      bad[Math.floor(bad.length * at)]! ^= 1;
      tries.push([bad, KEY, /damaged|another/]);
    }
    for (const [bytes, key, why] of tries) {
      writeFileSync(join(dir, 'bad.zip'), bytes);
      await assert.rejects(stageRestore(db, join(dir, 'bad.zip'), key), why);
      assert.equal(applyRestore(db, false), false);
    }
    assert.deepEqual(readdirSync(dir).filter((f) => f.includes('restore')), []);
  });

  it('does not write outside its folder, even if the archive was made with the right key', async () => {
    const zip = new ZipWriter(new BlobWriter(), { password: KEY, encryptionStrength: 3 });
    const part = (t: string) => ({ size: t.length, sha256: createHash('sha256').update(t).digest('hex') });
    const parts = { 'tasker.db': part('x'), 'files/../../evil': part('x') };
    for (const name of Object.keys(parts)) await zip.add(name, new TextReader('x'));
    await zip.add('manifest.json', new TextReader(JSON.stringify({ format: 1, version: '', at: '', parts })));
    writeFileSync(join(dir, 'evil.zip'), Buffer.from(await (await zip.close()).arrayBuffer()));
    await assert.rejects(readArchive(join(dir, 'evil.zip'), KEY, join(dir, 'a', 'b')), /damaged/);
    assert.equal(existsSync(join(dir, 'evil')), false);
  });

  it('is an ordinary zip that other programs open with the key', async () => {
    await folderTarget();
    const bytes = readFileSync(join(dir, 'kept', (await run()).runs[0]!.name));
    const entries = await new ZipReader(new BlobReader(new Blob([bytes]))).getEntries();
    assert.ok(entries.every((e) => e.encrypted));
    assert.deepEqual(entries.map((e) => e.filename).filter((f) => !f.startsWith('files/')), ['tasker.db', 'manifest.json'].filter((f) => entries.some((e) => e.filename === f)));
  });

  it('goes on after a start that was cut off in the middle', async () => {
    await folderTarget();
    const name = (await run()).runs[0]!.name;
    setSetting(ctx, 'later', '1');
    await imageStore(ctx).put('projekte/p1/bilder/b2.webp', Buffer.from('later'), 'image/webp');
    ctx.sqlite.close();
    const db = join(dir, 'tasker.db');
    await stageRestore(db, join(dir, 'kept', name), KEY);
    // As if only the pictures had been moved aside when the power went.
    mkdirSync(join(`${db}.restore`, 'begun'));
    mkdirSync(asideOf(db));
    const { renameSync } = await import('node:fs');
    renameSync(join(dir, 'bilder'), join(asideOf(db), 'bilder'));
    assert.equal(applyRestore(db, false), true);
    ctx = open(db);
    assert.equal(getSetting(ctx, 'later'), null);
    assert.equal(existsSync(join(dir, 'bilder/projekte/p1/bilder/b2.webp')), false);
    assert.equal(existsSync(join(asideOf(db), 'bilder/projekte/p1/bilder/b2.webp')), true);
    const old = open(join(asideOf(db), 'tasker.db'));
    assert.equal(getSetting(old, 'later'), '1');
  });
});

describe('places', () => {
  it('keep only so many, and nothing is deleted when a new one did not arrive', async () => {
    const id = await folderTarget(2);
    const kept = join(dir, 'kept');
    mkdirSync(kept, { recursive: true });
    const old = [1, 2, 3].map((d) => backupName(new Date(Date.UTC(2020, 0, d))));
    const others = ['notes.txt', backupName(new Date(Date.UTC(2020, 0, 1)), '-before-restore')];
    for (const f of [...old, ...others]) writeFileSync(join(kept, f), 'old');
    const { name } = (await run()).runs[0]!;
    assert.deepEqual(readdirSync(kept).sort(), [old[2]!, name, ...others].sort());

    const dav = { kind: 'webdav', name: 'Cloud', on: true, keep: 1, fields: { davUrl: 'https://cloud.example/dav/t' } };
    const cloud = ((await admin('POST', '/targets', dav)).body as BackupAdmin).targets[1]!.id;
    await admin('DELETE', `/targets/${id}`);
    answer = (_, init) => (init.method === 'PROPFIND' ? new Response(`<d:multistatus><d:response><d:href>/dav/t/${old[0]}</d:href><d:getcontentlength>3</d:getcontentlength></d:response></d:multistatus>`) : new Response(''));
    const o = await run();
    assert.match(o.runs[0]!.targets[0]!.error!, /did not arrive/);
    assert.equal(o.targets.find((t) => t.id === cloud)!.error, o.runs[0]!.targets[0]!.error);
    assert.ok(!sent.some((s) => s.url.includes(old[0]!)));
  });

  it('work over WebDAV and S3 against a real server', async () => {
    const files = new Map<string, Buffer>();
    const http: Server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c)).on('end', () => {
        const url = new URL(req.url!, 'http://x');
        const path = url.pathname;
        const under = [...files].filter(([k]) => k.startsWith(path.replace(/\/?$/, '/')));
        if (req.method === 'PUT') return void (files.set(path, Buffer.concat(chunks)), res.end());
        if (req.method === 'DELETE') return void (files.delete(path), res.writeHead(204).end());
        if (req.method === 'PROPFIND') return void res.writeHead(207).end(`<D:multistatus xmlns:D="DAV:"><D:response><D:href>${path}</D:href></D:response>${under.map(([k, v]) => `<D:response><D:href>${k}</D:href><D:propstat><D:prop><D:getcontentlength>${v.length}</D:getcontentlength></D:prop></D:propstat></D:response>`).join('')}</D:multistatus>`);
        if (url.searchParams.has('list-type')) return void res.end(`<ListBucketResult><IsTruncated>false</IsTruncated>${under.map(([k, v]) => `<Contents><Key>${k.slice(path.replace(/\/?$/, '/').length)}</Key><Size>${v.length}</Size></Contents>`).join('')}</ListBucketResult>`);
        const f = files.get(path);
        return void (f ? res.end(f) : res.writeHead(404).end());
      });
    });
    await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
    cleanup.push(() => http.close());
    const at = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
    answer = (url, init) => fetch(url, init);
    await admin('POST', '/targets', { kind: 'webdav', name: 'Cloud', on: true, keep: 1, fields: { davUrl: `${at}/dav`, user: 'u', password: 'p' } });
    const s3 = await admin('POST', '/targets', { kind: 's3', name: 'S3', on: true, keep: 1, fields: { endpoint: at, bucket: 'b', prefix: 'tasker', accessKeyId: 'a', secretAccessKey: 'very-secret' } });
    assert.doesNotMatch(JSON.stringify(s3.body), /very-secret/);
    for (const t of (s3.body as BackupAdmin).targets) assert.equal((await admin('POST', `/targets/${t.id}/test`)).body.error, null);
    const o = await run();
    assert.deepEqual(o.runs[0]!.targets.map((t) => t.error), [null, null]);
    const listed = (await admin('GET', '/files')).body.places as Any[];
    assert.deepEqual(listed.map((p) => p.files.map((f: Any) => f.name)), [[o.runs[0]!.name], [o.runs[0]!.name]]);
    for (const t of o.targets) {
      const res = await app.request(`/api/admin/backup/files/${t.id}/${o.runs[0]!.name}`, { headers: { cookie } });
      writeFileSync(join(dir, 'down.zip'), Buffer.from(await res.arrayBuffer()));
      await readArchive(join(dir, 'down.zip'), KEY);
      assert.equal((await app.request(`/api/admin/backup/files/${t.id}/..%2Ftasker.db`, { headers: { cookie } })).status, 404);
    }
  });

  it('connect Google Drive and keep backups there', async () => {
    await call('PATCH', '/api/server', { provider: { name: 'google', clientId: 'cid', clientSecret: 's', origin: 'https://t.example' } });
    const id = ((await admin('POST', '/targets', { kind: 'drive', name: 'Drive', on: true, keep: 1, fields: {} })).body as BackupAdmin).targets[0]!.id;
    assert.match((await run()).runs[0]!.targets[0]!.error!, /not connected/);
    const files: { id: string; name: string; size: string }[] = [{ id: 'old', name: backupName(new Date(0)), size: '3' }];
    let folder = false;
    let upload = '';
    answer = async (url, init) => {
      if (url.endsWith('/token')) return Response.json({ access_token: 'at', refresh_token: 'very-lasting' });
      if (url === 'https://up') return void files.push({ id: 'new', name: upload, size: String((init.body as Blob).size) }), Response.json({});
      if (url.includes('/upload/')) return (upload = JSON.parse(init.body as string).name), new Response('', { headers: { location: 'https://up' } });
      if (init.method === 'POST') return (folder = true), Response.json({ id: 'home' });
      if (init.method === 'DELETE') return files.splice(files.findIndex((f) => url.endsWith(f.id)), 1), new Response(null, { status: 204 });
      return Response.json({ files: new URL(url).searchParams.get('q')!.startsWith('name') ? (folder ? [{ id: 'home', name: 'Tasker backups' }] : []) : files });
    };
    const start = await app.request(`/api/oauth/google?drive=${id}`, { headers: { cookie } });
    const url = new URL(start.headers.get('location')!);
    assert.equal(url.searchParams.get('access_type'), 'offline');
    const kept = start.headers.get('set-cookie')!.split(';')[0]!;
    const back = `/api/oauth/google/callback?code=c&state=${url.searchParams.get('state')}`;
    assert.match((await app.request(back, { headers: { cookie: kept } })).headers.get('location')!, /^\/admin#backup-error=/);
    assert.equal((await app.request(back, { headers: { cookie: `${kept}; ${cookie}` } })).headers.get('location'), '/admin#backup-linked');
    const o = await run();
    assert.equal(o.runs[0]!.targets[0]!.error, null);
    assert.deepEqual(files.map((f) => f.name), [o.runs[0]!.name]);
    assert.doesNotMatch(JSON.stringify(o), /very-lasting/);
  });

  it('do not send a secret to another address', async () => {
    const t = { kind: 'webdav', name: 'Cloud', on: true, keep: 1, fields: { davUrl: 'https://a.example', user: 'u', password: 'p' } };
    const id = ((await admin('POST', '/targets', t)).body as BackupAdmin).targets[0]!.id;
    const change = (fields: Any) => admin('PUT', `/targets/${id}`, { ...t, fields });
    assert.deepEqual((await change({ davUrl: 'https://a.example', user: 'v' })).body.targets[0].secrets, ['password']);
    assert.equal((await change({ davUrl: 'https://evil.example', user: 'u' })).status, 400);
    assert.equal((await change({ davUrl: 'https://b.example', user: 'u', password: 'q' })).status, 200);
  });
});

describe('messages', () => {
  it('reach every kind of channel, and those for failures only when one fails', async () => {
    const add = (kind: string, fields: Any, when = 'always') => admin('POST', '/channels', { kind, name: kind, on: true, when, fields });
    await add('telegram', { botToken: '1:abc', chatId: '42' });
    await add('ntfy', { topicUrl: 'https://ntfy.sh/mine', accessToken: 'tk' });
    await add('gotify', { serverUrl: 'https://g.example/', appToken: 'app' });
    await add('discord', { webhookUrl: 'https://discord.example/1' });
    await add('slack', { webhookUrl: 'https://slack.example/1' });
    const last = await add('webhook', { webhookUrl: 'https://hook.example/secret' }, 'failed');
    assert.doesNotMatch(JSON.stringify(last.body), /1:abc|hook\.example/);
    await folderTarget();
    await run();
    assert.deepEqual(sent.map((s) => s.url).sort(), ['https://api.telegram.org/bot1:abc/sendMessage', 'https://discord.example/1', 'https://g.example/message', 'https://ntfy.sh/', 'https://slack.example/1']);
    const ntfy = sent.find((s) => s.url.includes('ntfy'))!;
    assert.deepEqual([ntfy.body.topic, ntfy.headers.authorization], ['mine', 'Bearer tk']);
    sent = [];
    answer = (url) => (url.includes('telegram') ? new Response('{"description":"chat not found"}', { status: 400 }) : new Response('{}'));
    delete process.env['BACKUP_KEY'];
    try {
      const o = await run();
      assert.match(o.runs[0]!.error!, /BACKUP_KEY/);
      assert.equal(sent.find((s) => s.url.includes('hook.example'))!.body.ok, false);
      assert.match(o.channels[0]!.error!, /400.*chat not found/);
      assert.doesNotMatch(o.channels[0]!.error!, /1:abc/);
    } finally {
      process.env['BACKUP_KEY'] = KEY;
    }
  });
});

describe('the log of a run', () => {
  it('has every step, and what went wrong with its cause', async () => {
    await folderTarget();
    const good = (await run()).runs[0]!.log!.join('\n');
    for (const step of [/Copying/, /Packing/, /check/, /Disk: sending/, /Disk: arrived/, /Finished$/]) assert.match(good, step);
    await admin('POST', '/targets', { kind: 'webdav', name: 'Cloud', on: true, keep: 3, fields: { davUrl: 'https://dav.example/secret-path', user: 'me', password: 'pass-word' } });
    answer = () => Promise.reject(new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ECONNREFUSED' }) }));
    const bad = (await run()).runs[0]!.log!.join('\n');
    assert.match(bad, /Cloud: .*\[TypeError, ECONNREFUSED\]/);
    assert.match(bad, /Finished with errors$/);
    assert.doesNotMatch(bad, /secret-path|pass-word|dav\.example/);
  });

  it('tells a key that is too short from one that is missing', async () => {
    await folderTarget();
    process.env['BACKUP_KEY'] = 'short';
    try {
      const o = await run();
      assert.deepEqual([o.key, o.keyShort], [false, true]);
      assert.match(o.runs[0]!.error!, /too short/);
      assert.doesNotMatch(JSON.stringify(o), /"short"/);
      delete process.env['BACKUP_KEY'];
      const none = await run();
      assert.deepEqual([none.key, none.keyShort], [false, false]);
      assert.match(none.runs[0]!.log!.join(), /not set/);
    } finally {
      process.env['BACKUP_KEY'] = KEY;
    }
  });
});

describe('the schedule', () => {
  it('runs in its time zone and is refused when it is none', async () => {
    const s = { on: true, cron: '0 3 * * *', zone: 'Asia/Kolkata' };
    assert.equal(nextRun(s, new Date('2026-12-24T00:00:00Z'))!.toISOString(), '2026-12-24T21:30:00.000Z');
    assert.equal((await admin('PUT', '/schedule', s)).status, 200);
    for (const bad of [{ cron: 'every day' }, { cron: '0 0 3 * * *' }, { zone: 'Nowhere/Land' }]) assert.equal((await admin('PUT', '/schedule', { ...s, ...bad })).status, 400, JSON.stringify(bad));
  });

  it('makes up once for what was missed, and not for what lies before it was set', async () => {
    await folderTarget();
    await admin('PUT', '/schedule', { on: true, cron: '0 3 * * *', zone: 'UTC' });
    assert.equal(backups.tick(), null);
    setSetting(ctx, 'backup.last', '2020-01-01T00:00:00Z');
    await backups.tick();
    assert.equal(backups.tick(), null);
    assert.equal(backups.overview().runs.filter((r) => r.what === 'schedule').length, 1);
  });
});

describe('restoring in the panel', () => {
  it('is for the owner with the password, keeps the present state and restarts', async () => {
    const target = await folderTarget();
    const { name } = (await run()).runs[0]!;
    setSetting(ctx, 'later', '1');
    const go = (password: string, as = cookie, body: Any = {}) => call('POST', '/api/admin/backup/restore', { target, name, password, ...body }, as);
    assert.equal((await go('wrong')).status, 403);
    assert.equal((await go('anna-password', cookie, { name: '../tasker.db' })).status, 404);
    assert.equal((await go('anna-password')).status, 202);
    assert.equal((await admin('POST', '/run')).status, 409, 'one at a time');
    await backups.idle();
    assert.equal(restarts, 1);
    assert.match(readdirSync(join(dir, 'backups')).join(), /-before-restore\.zip$/);
    ctx.sqlite.close();
    applyRestore(join(dir, 'tasker.db'), false);
    const now = open(join(dir, 'tasker.db'));
    assert.equal(getSetting(now, 'later'), null);
    assert.deepEqual((JSON.parse(getSetting(now, 'backup.runs')!) as Any[]).map((r) => r.what), ['restore', 'manual']);
  });

  it('takes a file, and says what is wrong with it', async () => {
    await folderTarget();
    const { name } = (await run()).runs[0]!;
    const good = readFileSync(join(dir, 'kept', name));
    const restore = async (bytes: Uint8Array) => {
      assert.equal((await admin('POST', '/upload', new Uint8Array(bytes))).status, 200);
      assert.equal((await admin('POST', '/restore', { target: 'upload', name: 'mine.zip', password: 'anna-password' })).status, 202);
      await backups.idle();
      return backups.overview().runs[0]!.error;
    };
    assert.match((await restore(good.subarray(0, 500)))!, /damaged/);
    assert.equal(restarts, 0);
    assert.equal(await restore(good), null);
    assert.equal(restarts, 1);
  });

  it('is closed to everybody else', async () => {
    const res = await app.request('/api/signup', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.7.0.${n}` }, body: JSON.stringify({ email: 'bob@example.com', password: 'bob-password' }) });
    const bob = res.headers.get('set-cookie')!.split(';')[0]!;
    for (const [m, p] of [['GET', ''], ['POST', '/run'], ['GET', '/files'], ['POST', '/upload']] as const) {
      assert.equal((await call(m, `/api/admin/backup${p}`, undefined, bob)).status, 403);
      assert.equal((await call(m, `/api/admin/backup${p}`, undefined, '')).status, 401);
    }
    ctx.sqlite.prepare("UPDATE user SET admin = 1 WHERE email = 'bob@example.com'").run();
    assert.equal((await call('GET', '/api/admin/backup', undefined, bob)).status, 200);
    assert.equal((await call('POST', '/api/admin/backup/upload', new Uint8Array(3), bob)).status, 403);
    assert.equal((await call('POST', '/api/admin/backup/restore', { target: 'upload', name: 'x', password: 'bob-password' }, bob)).status, 403);
  });
});

describe('what a service says when it refuses', () => {
  const said = (body: string) => sure(new Response(body, { status: 403 })).then(() => '', (e: Error) => e.message);
  it('is one sentence, not JSON or HTML', async () => {
    assert.match(await said('{"error":{"code":403,"message":"Drive API is off."}}'), /\(403\)\. Drive API is off\.$/);
    assert.match(await said('{"ok":false,"description":"chat not found"}'), /chat not found$/);
    assert.match(await said('<h1>No</h1>'), / No$/);
    assert.match(await said(''), /\(403\)\.$/);
  });
});
