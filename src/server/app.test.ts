/** Accounts over HTTP: signing up and in, who may do what, and the move from the one account before. */
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { hash } from '@node-rs/argon2';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { claimUnowned, ownedBy } from './access.js';
import { buildApp } from './app.js';
import { administrator, bootstrapAccount, checkPassword } from './auth.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus } from './events.js';
import { getSettings } from './settings.js';

const dir = mkdtempSync(join(tmpdir(), 'tasker-app-'));
const opened: DbCtx[] = [];
after(() => {
  for (const c of opened) c.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const open = (): DbCtx => {
  const c = createDbCtx(join(dir, `p${opened.length}.db`));
  opened.push(c);
  return c;
};

let ctx: DbCtx;
let app: ReturnType<typeof buildApp>;
let addresses = 0;
let address: string;

beforeEach(() => {
  ctx = open();
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  app = buildApp(ctx, new EventBus(), { status: { database: '/secret/path' } });
  // The locks count per address and live as long as the process.
  address = `10.0.0.${++addresses}`;
});

type Any = Record<string, any>;
type Auth = { cookie?: string; token?: string };
const send = async (method: string, path: string, body?: unknown, auth: Auth = {}, on = app) => {
  const res = await on.request(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': address,
      ...(auth.cookie ? { cookie: auth.cookie } : {}),
      ...(auth.token ? { authorization: `Bearer ${auth.token}` } : {}),
    },
  });
  const cookie = res.headers.get('set-cookie')?.split(';')[0] ?? '';
  return { status: res.status, body: (await res.json().catch(() => null)) as Any, cookie, headers: res.headers };
};
const signUp = async (name: string): Promise<Auth> => {
  const res = await send('POST', '/api/signup', { email: `${name}@example.com`, name, password: `${name}-password` });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { cookie: res.cookie };
};

describe('accounts', () => {
  it('signs up, in and out; only the first person is the administrator', async () => {
    assert.deepEqual((await send('GET', '/api/signup')).body, { open: true });
    const anna = await signUp('anna');
    const bob = await signUp('bob');
    const me = (await send('GET', '/api/me', undefined, anna)).body;
    assert.deepEqual(me, {
      account: { id: me['account'].id, email: 'anna@example.com', name: 'anna', avatar: '🙂', admin: true },
    });
    assert.equal((await send('GET', '/api/me', undefined, bob)).body['account'].admin, false);

    const again = await send('POST', '/api/signup', { email: ' ANNA@example.com ', password: 'another-password' });
    assert.equal(again.status, 409);
    assert.equal((await send('POST', '/api/signup', { email: 'nobody', password: 'long-enough' })).status, 400);
    assert.equal((await send('POST', '/api/signup', { email: 'c@example.com', password: 'short' })).status, 400);

    assert.equal((await send('POST', '/api/login', { email: 'bob@example.com', password: 'anna-password' })).status, 401);
    const back = await send('POST', '/api/login', { email: 'Bob@Example.com', password: 'bob-password' });
    assert.equal(back.status, 200);
    assert.match(back.headers.get('set-cookie') ?? '', /HttpOnly/);
    assert.equal((await send('POST', '/api/logout', undefined, bob)).status, 200);
    assert.equal((await send('GET', '/api/me', undefined, bob)).status, 401);
    assert.equal((await send('GET', '/api/me', undefined, { cookie: back.cookie })).status, 200, 'the other session stays');
    assert.doesNotMatch(JSON.stringify(ctx.sqlite.prepare('SELECT * FROM user').all()), /bob-password/);
  });

  it('can be closed, and limits how often one address signs up', async () => {
    const closed = buildApp(ctx, new EventBus(), { signup: false });
    assert.deepEqual((await send('GET', '/api/signup', undefined, {}, closed)).body, { open: false });
    assert.equal((await send('POST', '/api/signup', { email: 'x@example.com', password: 'long-enough' }, {}, closed)).status, 403);

    for (let i = 0; i < 5; i++) await signUp(`p${i}`);
    assert.equal((await send('POST', '/api/signup', { email: 'p6@example.com', password: 'long-enough' })).status, 429);
    address += '9';
    await signUp('from-elsewhere');
  });

  it('locks an address after ten wrong passwords, not the person', async () => {
    await signUp('anna');
    for (let i = 0; i < 10; i++) {
      assert.equal((await send('POST', '/api/login', { email: 'anna@example.com', password: 'wrong' })).status, 401);
    }
    const right = { email: 'anna@example.com', password: 'anna-password' };
    assert.equal((await send('POST', '/api/login', right)).status, 429);
    address += '9';
    assert.equal((await send('POST', '/api/login', right)).status, 200);
  });

  it('changes a password and ends only this person’s other sessions', async () => {
    const anna = await signUp('anna');
    const bob = await signUp('bob');
    const phone = { cookie: (await send('POST', '/api/login', { email: 'bob@example.com', password: 'bob-password' })).cookie };
    assert.equal((await send('POST', '/api/password', { current: 'wrong', next: 'new-password' }, bob)).status, 403);
    assert.equal((await send('POST', '/api/password', { current: 'bob-password', next: 'new-password' }, bob)).status, 200);
    assert.deepEqual(
      await Promise.all([anna, bob, phone].map(async (a) => (await send('GET', '/api/me', undefined, a)).status)),
      [200, 200, 401],
    );
  });

  it('lets the administrator hand out a link that sets a new password once', async () => {
    const anna = await signUp('anna');
    const bob = await signUp('bob');
    const users = (await send('GET', '/api/users', undefined, anna)).body['users'] as Any[];
    assert.deepEqual(users.map((u) => u['email']), ['anna@example.com', 'bob@example.com']);
    assert.doesNotMatch(JSON.stringify(users), /argon2/);
    const id = users[1]?.['id'];

    for (const [method, path] of [['GET', '/api/users'], ['POST', `/api/users/${id}/reset`], ['GET', '/api/status']] as const) {
      const res = await send(method, path, undefined, bob);
      assert.equal(res.status, 403, path);
      assert.doesNotMatch(JSON.stringify(res.body), /secret|token/);
    }

    const old = (await send('POST', `/api/users/${id}/reset`, undefined, anna)).body['token'];
    const { token } = (await send('POST', `/api/users/${id}/reset`, undefined, anna)).body;
    const reset = (t: unknown, password = 'fresh-password') => send('POST', '/api/reset', { token: t, password });
    assert.equal((await reset(old)).status, 400, 'a newer link replaces the older one');
    assert.equal((await reset(token, 'short')).status, 400);
    assert.equal((await reset(token)).status, 200);
    assert.equal((await reset(token)).status, 400, 'works once');
    assert.equal((await send('GET', '/api/me', undefined, bob)).status, 401, 'ends the sessions');
    assert.equal((await send('POST', '/api/login', { email: 'bob@example.com', password: 'fresh-password' })).status, 200);

    const late = (await send('POST', `/api/users/${id}/reset`, undefined, anna)).body['token'];
    ctx.sqlite.prepare('UPDATE password_reset SET expires_at = ?').run('2020-01-01T00:00:00.000Z');
    assert.equal((await reset(late)).status, 400, 'expires');
  });

  it('gives a token the rights of its owner, on its few routes', async () => {
    const anna = await signUp('anna');
    const bob = await signUp('bob');
    await send('POST', '/api/kind/project', { name: 'Annas' }, anna);
    await send('POST', '/api/kind/project', { name: 'Bobs' }, bob);
    const { token, id } = (await send('POST', '/api/tokens', { name: 'Laptop' }, bob)).body;

    const boot = await send('GET', '/api/bootstrap', undefined, { token });
    assert.deepEqual((boot.body['projects'] as Any[]).map((p) => p['name']), ['Bobs']);
    assert.deepEqual((await send('GET', '/api/settings', undefined, { token })).body, { velocity: 8 });
    for (const path of ['/api/trash', '/api/me', '/api/tokens', '/api/users']) {
      assert.equal((await send('GET', path, undefined, { token })).status, 401, path);
    }
    assert.deepEqual((await send('GET', '/api/tokens', undefined, anna)).body, { tokens: [] });
    assert.equal((await send('DELETE', `/api/tokens/${id}`, undefined, anna)).status, 404);
    assert.equal((await send('DELETE', `/api/tokens/${id}`, undefined, bob)).status, 200);
    assert.equal((await send('GET', '/api/bootstrap', undefined, { token })).status, 401);
  });
});

describe('the one account from before', () => {
  /** The migrations up to the one that brings the accounts. */
  const before = (): string => {
    const folder = join(dir, 'before');
    cpSync('db/migrations', folder, { recursive: true });
    const path = join(folder, 'meta/_journal.json');
    const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { idx: number }[] };
    journal.entries = journal.entries.filter((e) => e.idx < 35);
    writeFileSync(path, JSON.stringify(journal));
    return folder;
  };

  it('becomes the administrator and keeps password, sessions, tokens, settings and all data', async () => {
    const c = open();
    migrate(c.db, { migrationsFolder: before() });
    const put = c.sqlite.prepare('INSERT INTO setting (key, value) VALUES (?, ?)');
    put.run('account.email', 'Me@Example.com');
    put.run('account.name', 'Me');
    put.run('account.avatar', '🦊');
    put.run('account.passwordHash', await hash('old-password'));
    put.run('ui.theme', 'dark');
    put.run('ui.velocity', '21');
    put.run('bild.maxKb', '700');
    c.sqlite.exec(`
      INSERT INTO session (id, expires_at) VALUES ('s', '2999-01-01T00:00:00.000Z');
      INSERT INTO api_token (id, hash, name, hint) VALUES ('a', 'h', 'Laptop', 'tsk_');
      INSERT INTO project (id, name) VALUES ('p1', 'One');
      INSERT INTO note (id, project_id, title) VALUES ('n1', 'p1', 'Note');
      INSERT INTO image_folder (id, name) VALUES ('o1', 'Loose');
      INSERT INTO trash (id, kind, title, payload) VALUES ('x1', 'project', 'Gone', '{"kind":"project","row":{"id":"p0"},"tasks":[]}');
    `);

    migrate(c.db, { migrationsFolder: 'db/migrations' });
    await bootstrapAccount(c, { TASKER_EMAIL: 'other@example.com', TASKER_PASSWORD: 'ignored-now' });
    const me = administrator(c);
    assert.ok(me);
    assert.equal(claimUnowned(c, me.id), 3);
    assert.equal(claimUnowned(c, me.id), 0);

    assert.deepEqual({ ...me, id: '' }, { id: '', email: 'me@example.com', name: 'Me', avatar: '🦊', admin: true });
    assert.equal((await checkPassword(c, 'me@example.com', 'old-password', 'test'))?.id, me.id);
    assert.deepEqual(ownedBy(c, me.id).sort(), ['o1', 'p0', 'p1']);
    assert.deepEqual(c.sqlite.prepare('SELECT user_id FROM session UNION ALL SELECT user_id FROM api_token').pluck().all(), [me.id, me.id]);
    const settings = getSettings(c, me.id);
    assert.deepEqual([settings.theme, settings.velocity, settings.imageMaxKb], ['dark', 21, 700]);
    assert.deepEqual(c.sqlite.prepare("SELECT key FROM setting WHERE key LIKE 'account.%' OR key LIKE 'ui.%'").all(), []);
    assert.equal(c.sqlite.prepare('SELECT count(*) FROM note').pluck().get(), 1);
  });

  it('is created from the environment on an empty server', async () => {
    await bootstrapAccount(ctx, { TASKER_EMAIL: 'me@example.com', TASKER_PASSWORD: 'first-password' });
    assert.equal(administrator(ctx)?.email, 'me@example.com');
    await bootstrapAccount(ctx, { TASKER_PASSWORD_RESET: '1', TASKER_PASSWORD: 'second-password' });
    assert.ok(await checkPassword(ctx, 'me@example.com', 'second-password', 'test'));
    assert.equal(await checkPassword(ctx, 'me@example.com', 'first-password', 'test'), null);
  });
});
