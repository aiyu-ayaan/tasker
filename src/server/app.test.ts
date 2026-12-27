/** Accounts over HTTP: signing up and in, who may do what, and the move from the one account before. */
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { hash } from '@node-rs/argon2';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { claimUnowned, ownedBy } from './access.js';
import { buildApp } from './app.js';
import { checkPassword, createUser, serverOwner } from './auth.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus } from './events.js';
import { challengeOf } from './oauth.js';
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
  it('signs the one person of the desktop app in, only with its key', async () => {
    const own = buildApp(ctx, new EventBus(), { localKey: 'k'.repeat(64) });
    assert.equal((await send('GET', `/api/local?key=${'k'.repeat(64)}`, undefined, {}, own)).status, 404, 'nobody yet');
    await createUser(ctx, { email: 'me@tasker.local', name: 'me', password: null });
    for (const key of ['', '?key=', '?key=wrong']) assert.equal((await send('GET', `/api/local${key}`, undefined, {}, own)).status, 404);
    const came = await send('GET', `/api/local?key=${'k'.repeat(64)}`, undefined, {}, own);
    assert.equal(came.status, 302);
    assert.equal((await send('GET', '/api/me', undefined, came, own)).body['account'].local, true);
    assert.equal((await send('POST', '/api/signup', { email: 'x@example.com', name: 'x', password: 'long-enough' }, {}, own)).status, 403);
    assert.equal((await send('GET', '/api/local?key=', undefined)).status, 404, 'a server without a key');
  });

  it('signs up, in and out; only the first person is the administrator', async () => {
    assert.deepEqual((await send('GET', '/api/signup')).body, { open: true, setup: true, providers: [], pending: null });
    const anna = await signUp('anna');
    const bob = await signUp('bob');
    const me = (await send('GET', '/api/me', undefined, anna)).body;
    assert.deepEqual(me, {
      account: { id: me['account'].id, email: 'anna@example.com', name: 'anna', avatar: '🙂', admin: true, owner: true },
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
    // The first person sets the server up, closed or not.
    assert.deepEqual((await send('GET', '/api/signup', undefined, {}, closed)).body, { open: true, setup: true, providers: [], pending: null });
    assert.equal((await send('POST', '/api/signup', { email: 'p0@example.com', password: 'p0-password' }, {}, closed)).status, 201);
    assert.deepEqual((await send('GET', '/api/signup', undefined, {}, closed)).body, { open: false, setup: false, providers: [], pending: null });
    assert.equal((await send('POST', '/api/signup', { email: 'x@example.com', password: 'long-enough' }, {}, closed)).status, 403);

    for (let i = 1; i < 5; i++) await signUp(`p${i}`);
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
    const { token, id } = (await send('POST', '/api/tokens', { name: 'Laptop', access: ['read', 'create', 'edit', 'delete'] }, bob)).body;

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

describe('administration', () => {
  const idOf = async (admin: Auth, email: string): Promise<string> =>
    ((await send('GET', '/api/users', undefined, admin)).body['users'] as Any[]).find((u) => u['email'] === email)?.['id'];

  it('opens and closes sign-up, and lets people in while it is closed', async () => {
    const anna = await signUp('anna');
    const bob = await signUp('bob');
    assert.equal((await send('PATCH', '/api/server', { signup: false }, bob)).status, 403);
    assert.equal((await send('PATCH', '/api/server', { signup: false }, anna)).body['signup'], false);
    assert.equal((await send('POST', '/api/signup', { email: 'x@example.com', password: 'long-enough' })).status, 403);
    const made = await send('POST', '/api/users', { email: 'carl@example.com' }, anna);
    assert.equal(made.status, 201);
    assert.equal((await send('POST', '/api/login', { email: 'carl@example.com', password: '!' })).status, 401);
    assert.equal((await send('POST', '/api/reset', { token: made.body['token'], password: 'carl-password' })).status, 200);
    assert.equal((await send('POST', '/api/login', { email: 'carl@example.com', password: 'carl-password' })).status, 200);
  });

  it('removes a person and keeps their projects', async () => {
    const anna = await signUp('anna');
    const bob = await signUp('bob');
    const project = (await send('POST', '/api/kind/project', { name: 'Bobs' }, bob)).body['id'];
    const { token } = (await send('POST', '/api/tokens', { name: 'Laptop', access: ['read', 'create', 'edit', 'delete'] }, bob)).body;
    const [annaId, bobId] = [await idOf(anna, 'anna@example.com'), await idOf(anna, 'bob@example.com')];
    assert.equal((await send('DELETE', `/api/users/${annaId}`, undefined, bob)).status, 403);
    assert.equal((await send('DELETE', `/api/users/${annaId}`, undefined, anna)).status, 409);
    assert.equal((await send('PATCH', `/api/users/${annaId}`, { admin: false }, anna)).status, 409, 'the owner');
    assert.equal((await send('DELETE', `/api/users/${bobId}`, undefined, anna)).status, 200);
    assert.equal((await send('GET', '/api/me', undefined, bob)).status, 401);
    assert.equal((await send('GET', '/api/bootstrap', undefined, { token })).status, 401);
    const boot = (await send('GET', '/api/bootstrap', undefined, anna)).body;
    assert.deepEqual((boot['projects'] as Any[]).map((p) => p['id']), [project]);
  });
});

describe('the owner of the server', () => {
  const idOf = async (admin: Auth, name: string): Promise<string> =>
    ((await send('GET', '/api/users', undefined, admin)).body['users'] as Any[]).find((u) => u['name'] === name)?.['id'];

  it('alone decides about administrators, who cannot touch the owner or each other', async () => {
    const [anna, bob, carl, dora] = [await signUp('anna'), await signUp('bob'), await signUp('carl'), await signUp('dora')];
    const id = { anna: await idOf(anna, 'anna'), bob: await idOf(anna, 'bob'), carl: await idOf(anna, 'carl'), dora: await idOf(anna, 'dora') };
    for (const who of [id.bob, id.carl]) assert.equal((await send('PATCH', `/api/users/${who}`, { admin: true }, anna)).status, 200);
    assert.equal((await send('PATCH', `/api/users/${id.dora}`, { admin: true }, bob)).status, 403);
    for (const who of [id.anna, id.carl]) {
      assert.equal((await send('PATCH', `/api/users/${who}`, { admin: false }, bob)).status, 403);
      assert.equal((await send('DELETE', `/api/users/${who}`, undefined, bob)).status, 403);
      assert.equal((await send('POST', `/api/users/${who}/reset`, undefined, bob)).status, 403);
    }
    assert.equal((await send('POST', `/api/users/${id.bob}/reset`, undefined, bob)).status, 201, 'their own');
    assert.equal((await send('POST', `/api/users/${id.dora}/reset`, undefined, bob)).status, 201);
    assert.equal((await send('DELETE', `/api/users/${id.dora}`, undefined, bob)).status, 200);
    assert.equal((await send('DELETE', `/api/users/${id.carl}`, undefined, anna)).status, 200);
  });

  it('gives the server away with the password only, and stays an administrator', async () => {
    const [anna, bob] = [await signUp('anna'), await signUp('bob')];
    const id = await idOf(anna, 'bob');
    const give = (password: string, who: Auth) => send('POST', '/api/server/owner', { id, password }, who);
    assert.equal((await give('bob-password', bob)).status, 403);
    assert.equal((await give('wrong', anna)).status, 403);
    assert.equal((await give('anna-password', anna)).status, 200);
    const me = async (who: Auth) => (await send('GET', '/api/me', undefined, who)).body['account'];
    assert.deepEqual([(await me(anna)).owner, (await me(anna)).admin, (await me(bob)).owner, (await me(bob)).admin], [false, true, true, true]);
    assert.equal((await give('anna-password', anna)).status, 403);
    assert.throws(() => ctx.sqlite.prepare('UPDATE user SET owner = 1').run(), /UNIQUE/);
  });

  it('is the administrator who has been there longest, on a server from before', () => {
    const c = open();
    const folder = mkdtempSync(join(dir, 'm'));
    cpSync('db/migrations', folder, { recursive: true });
    const path = join(folder, 'meta/_journal.json');
    const journal = JSON.parse(readFileSync(path, 'utf8')) as { entries: { idx: number }[] };
    writeFileSync(path, JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.idx < 42) }));
    migrate(c.db, { migrationsFolder: folder });
    const put = c.sqlite.prepare("INSERT INTO user (id, email, name, avatar, password_hash, admin, created_at) VALUES (?, ?, '', '', '!', ?, ?)");
    put.run('u1', 'a', 0, '2020');
    put.run('u3', 'c', 1, '2022');
    put.run('u2', 'b', 1, '2021');
    migrate(c.db, { migrationsFolder: 'db/migrations' });
    assert.deepEqual(c.sqlite.prepare('SELECT id FROM user WHERE owner = 1').pluck().all(), ['u2']);
  });
});

describe('profile picture', () => {
  const webp = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBP'), Buffer.alloc(20, 7)]);
  const put = async (bytes: Buffer, auth: Auth): Promise<{ status: number; avatar: string }> => {
    const res = await app.request('/api/account/picture', { method: 'PUT', body: new Uint8Array(bytes), headers: { cookie: auth.cookie ?? '', 'x-forwarded-for': address } });
    return { status: res.status, avatar: ((await res.json().catch(() => null)) as Any)?.['account']?.avatar ?? '' };
  };

  it('is set, seen by its address, replaced and taken away', async () => {
    const anna = await signUp('anna');
    const first = await put(webp, anna);
    assert.match(first.avatar, /^\/api\/avatars\/[\w-]{24}$/);
    const seen = await app.request(first.avatar);
    assert.deepEqual([seen.status, seen.headers.get('content-type')], [200, 'image/webp']);
    assert.ok(Buffer.from(await seen.arrayBuffer()).equals(webp));
    // An older app sends the avatar back when only the name changes.
    assert.equal((await send('PATCH', '/api/account', { name: 'Anna B', avatar: first.avatar }, anna)).body['account'].avatar, first.avatar);
    const second = await put(webp, anna);
    assert.notEqual(second.avatar, first.avatar);
    assert.equal((await app.request(first.avatar)).status, 404);
    assert.equal((await send('PATCH', '/api/account', { avatar: '🦊' }, anna)).body['account'].avatar, '🦊');
    assert.equal((await app.request(second.avatar)).status, 404);
  });

  it('is a picture of one\'s own, not anything', async () => {
    const [anna, bob] = [await signUp('anna'), await signUp('bob')];
    assert.equal((await put(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), anna)).status, 400);
    assert.equal((await put(Buffer.concat([webp, Buffer.alloc(1024 * 1024)]), anna)).status, 413);
    assert.equal((await put(webp, {})).status, 401);
    const { avatar } = await put(webp, anna);
    assert.equal((await send('PATCH', '/api/account', { avatar }, bob)).status, 400);
    assert.equal((await send('PATCH', '/api/account', { avatar: 'https://evil.example/x.png' }, bob)).status, 400);
  });
});

describe('signing in with an account elsewhere', () => {
  let who: Any;
  const provider = (async (input: unknown) =>
    new Response(JSON.stringify(String(input).endsWith('/token') ? { access_token: 'at' } : who))) as typeof fetch;
  const setUp = async (): Promise<Auth> => {
    app = buildApp(ctx, new EventBus(), { fetch: provider });
    const anna = await signUp('anna');
    const set = { name: 'google', clientId: 'cid', clientSecret: 'very-secret', origin: 'https://tasker.example.com/x' };
    const res = await send('PATCH', '/api/server', { provider: set }, anna);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.doesNotMatch(JSON.stringify(res.body), /very-secret/);
    return anna;
  };
  /** To the provider and back: where the browser is sent then, and its session. */
  const through = async (query = '', cookie = ''): Promise<{ to: string; session: string; pending: string }> => {
    const start = await app.request(`/api/oauth/google${query}`);
    const url = new URL(start.headers.get('location') ?? '');
    assert.equal(url.searchParams.get('redirect_uri'), 'https://tasker.example.com/api/oauth/google/callback');
    const kept = start.headers.get('set-cookie')?.split(';')[0];
    const back = await app.request(`/api/oauth/google/callback?code=c&state=${url.searchParams.get('state')}`, {
      headers: { cookie: [kept, cookie].filter(Boolean).join('; ') },
    });
    const set = (name: string) => back.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(';')[0] ?? '';
    return { to: decodeURIComponent(back.headers.get('location') ?? ''), session: set('tasker_session'), pending: set('tasker_oauth_pending') };
  };
  /** The first time, by somebody who is new here. */
  const newHere = async (): Promise<string> => {
    const res = await send('POST', '/api/oauth/create', undefined, { cookie: (await through()).pending });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.headers.getSetCookie().find((c) => c.startsWith('tasker_session='))?.split(';')[0] ?? '';
  };
  const me = async (cookie: string) => (await send('GET', '/api/me', undefined, { cookie })).body['account'] as Any;

  it('asks before it creates an account, and signs in to the same one after', async () => {
    await setUp();
    who = { sub: '1', email: 'gina@example.com', email_verified: true, name: 'Gina' };
    const first = await through();
    assert.deepEqual([first.to, first.session], ['/', '']);
    const asked = (await send('GET', '/api/signup', undefined, { cookie: first.pending })).body['pending'];
    assert.deepEqual(asked, { provider: 'google', email: 'gina@example.com', taken: false });
    const a = await newHere();
    who = { ...who, email: 'changed@example.com' };
    const b = await through();
    assert.equal((await me(a))['email'], 'gina@example.com');
    assert.equal((await me(a))['admin'], false);
    assert.equal((await me(b.session))['id'], (await me(a))['id']);
  });

  it('does not take over an account with the same email, but can be connected to it', async () => {
    const anna = await setUp();
    who = { sub: '2', email: 'anna@example.com', email_verified: true, name: 'Anna' };
    const refused = await through();
    assert.equal(refused.session, '');
    assert.equal((await send('GET', '/api/signup', undefined, { cookie: refused.pending })).body['pending'].taken, true);
    assert.equal((await send('POST', '/api/oauth/create', undefined, { cookie: refused.pending })).status, 409);
    assert.equal((await through('?link=1', anna.cookie)).to, '/#oauth-linked=google');
    assert.equal((await me((await through()).session))['email'], 'anna@example.com');
    assert.deepEqual((await send('GET', '/api/connections', undefined, anna)).body['connected'], [{ provider: 'google', email: 'anna@example.com', picture: false }]);
  });

  it('connects an account with another email from the sign-in page, with its password', async () => {
    await setUp();
    who = { sub: '5', email: 'anna@elsewhere.example', email_verified: true, name: 'A' };
    const { pending } = await through();
    const connect = (password: string, cookie = pending) => send('POST', '/api/oauth/connect', { email: 'anna@example.com', password }, { cookie });
    assert.equal((await connect('wrong')).status, 401);
    assert.equal((await connect('anna-password', '')).status, 410);
    assert.equal((await connect('anna-password')).body['account'].email, 'anna@example.com');
    assert.equal((await connect('anna-password')).status, 410, 'only once');
    assert.equal((await me((await through()).session))['email'], 'anna@example.com');
  });

  it('moves over from an account made by accident, but not from one in use', async () => {
    const anna = await setUp();
    who = { sub: '6', email: 'second@example.com', email_verified: true, name: 'Second' };
    const second = await newHere();
    const id = (await me(second))['id'] as string;
    ctx.sqlite.prepare('INSERT INTO resource_owner (id, user_id) VALUES (?, ?)').run('p1', id);
    assert.match((await through('?link=1', anna.cookie)).to, /^\/#oauth-error=.*in use/);
    assert.match((await through('?link=1&admin=1', anna.cookie)).to, /^\/admin#oauth-error=.*in use/);
    ctx.sqlite.prepare('DELETE FROM resource_owner').run();
    assert.equal((await through('?link=1&admin=1', anna.cookie)).to, '/admin#oauth-linked=google');
    assert.equal((await me((await through()).session))['email'], 'anna@example.com');
    assert.equal((await send('GET', '/api/me', undefined, { cookie: second })).status, 401);
  });

  it('can be disconnected, unless it is the only way in', async () => {
    const anna = await setUp();
    who = { sub: '7', email: 'gina@example.com', email_verified: true, name: 'Gina' };
    const gina = await newHere();
    assert.equal((await send('DELETE', '/api/connections/google', undefined, { cookie: gina })).status, 409);
    who = { sub: '8', email: 'x@example.com', email_verified: true };
    await through('?link=1', anna.cookie);
    assert.deepEqual((await send('DELETE', '/api/connections/google', undefined, anna)).body['connected'], []);
    assert.equal((await through()).session, '');
  });

  it('lends its picture, but only from where the provider keeps them', async () => {
    const anna = await setUp();
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 1]);
    const asked: string[] = [];
    let down = false;
    app = buildApp(ctx, new EventBus(), {
      fetch: (async (input: unknown, init?: RequestInit) => {
        if (!String(input).includes('usercontent')) return provider(String(input), init);
        asked.push(String(input));
        if (down) throw new TypeError('fetch failed');
        return new Response(jpeg);
      }) as typeof fetch,
    });
    const take = () => send('POST', '/api/account/picture/google', undefined, anna);
    assert.equal((await take()).status, 400, 'not connected');
    who = { sub: '9', email: 'x@example.com', email_verified: true, picture: 'https://lh3.googleusercontent.com/a/abc=s96-c' };
    await through('?link=1', anna.cookie);
    assert.equal((await send('GET', '/api/connections', undefined, anna)).body['connected'][0].picture, true);
    assert.match((await take()).body['account'].avatar, /^\/api\/avatars\//);
    assert.deepEqual(asked, ['https://lh3.googleusercontent.com/a/abc=s256-c']);
    down = true;
    assert.match((await take()).body['error'], /try again/);
    down = false;
    who = { ...who, picture: 'https://169.254.169.254/latest' };
    await through();
    assert.equal((await take()).status, 400);
    assert.equal(asked.length, 2);
  });

  it('needs a confirmed email, open sign-up and the browser it began in', async () => {
    const anna = await setUp();
    who = { sub: '3', email: 'x@example.com', email_verified: false };
    assert.match((await through()).to, /no confirmed email/);
    who['email_verified'] = true;
    await send('PATCH', '/api/server', { signup: false }, anna);
    assert.equal((await send('POST', '/api/oauth/create', undefined, { cookie: (await through()).pending })).status, 403);
    const forged = await app.request('/api/oauth/google/callback?code=c&state=s');
    assert.match(forged.headers.get('location') ?? '', /oauth-error/);
    assert.match((await app.request('/api/oauth/github')).headers.get('location') ?? '', /oauth-error/);
  });

  it('hands a code to an app on the device, good once and only with its secret', async () => {
    await setUp();
    who = { sub: '4', email: 'app@example.com', email_verified: true };
    const challenge = challengeOf('app-secret');
    assert.equal((await app.request(`/api/oauth/google?app=https://evil.example/&challenge=${challenge}`)).status, 404);
    const code = async () => new URL((await through(`?app=http://127.0.0.1:4711/&challenge=${challenge}`)).to).searchParams.get('code');
    const exchange = (c: unknown, verifier: string) => send('POST', '/api/oauth/exchange', { code: c, verifier });
    assert.equal((await exchange(await code(), 'wrong')).status, 400);
    const good = await code();
    const asked = await exchange(good, 'app-secret');
    assert.equal(asked.body['account'], null);
    assert.equal((await send('POST', '/api/oauth/create', undefined, { cookie: asked.cookie })).status, 201);
    const again = await code();
    const res = await exchange(again, 'app-secret');
    assert.equal(res.body['account']['email'], 'app@example.com');
    assert.match(res.cookie, /tasker_session=/);
    assert.equal((await exchange(good, 'app-secret')).status, 400);
  });

  it('refuses an app a code that was caught, forged, used or is too old, and signs nobody in', async (t) => {
    await setUp();
    who = { sub: '10', email: 'phone@example.com', email_verified: true };
    await newHere();
    const start = `?app=web%2Btasker:oauth&challenge=${challengeOf('phone-secret')}`;
    const code = async () => /^web\+tasker:oauth\?code=([\w-]+)$/.exec((await through(start)).to)?.[1];
    const exchange = (c: unknown, verifier = 'phone-secret') => send('POST', '/api/oauth/exchange', { code: c, verifier });
    const refused = async (res: ReturnType<typeof exchange>) => {
      const { status, headers } = await res;
      assert.deepEqual([status, headers.getSetCookie()], [400, []]);
    };
    for (const to of ['web%2Btasker:other', 'web%2Btasker:oauth/../x', 'https://evil.example/', 'http://127.0.0.1:4711@evil.example/'])
      assert.equal((await app.request(`/api/oauth/google?app=${to}&challenge=${challengeOf('phone-secret')}`)).status, 404, to);
    assert.equal((await app.request('/api/oauth/google?app=web%2Btasker:oauth')).status, 404, 'without a challenge');

    const caught = await code();
    await refused(exchange(caught, 'guessed'));
    await refused(exchange(caught));
    await refused(exchange('forged'));

    const good = await code();
    assert.equal((await exchange(good)).body['account'].email, 'phone@example.com');
    await refused(exchange(good));

    const old = await code();
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 2 * 60_000 + 1 });
    await refused(exchange(old));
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
    const me = serverOwner(c);
    assert.ok(me);
    assert.equal(claimUnowned(c, me.id), 3);
    assert.equal(claimUnowned(c, me.id), 0);

    assert.deepEqual({ ...me, id: '' }, { id: '', email: 'me@example.com', name: 'Me', avatar: '🦊', admin: true, owner: true });
    assert.equal((await checkPassword(c, 'me@example.com', 'old-password', 'test'))?.id, me.id);
    assert.deepEqual(ownedBy(c, me.id).sort(), ['o1', 'p0', 'p1']);
    assert.deepEqual(c.sqlite.prepare('SELECT user_id FROM session UNION ALL SELECT user_id FROM api_token').pluck().all(), [me.id, me.id]);
    const settings = getSettings(c, me.id);
    assert.deepEqual([settings.theme, settings.velocity, settings.imageMaxKb], ['dark', 21, 700]);
    assert.deepEqual(c.sqlite.prepare("SELECT key FROM setting WHERE key LIKE 'account.%' OR key LIKE 'ui.%'").all(), []);
    assert.equal(c.sqlite.prepare('SELECT count(*) FROM note').pluck().get(), 1);
  });
});

describe('gzip', () => {
  it('packs what is sent whole, only for those who ask for it, and holds back no stream', async () => {
    const { cookie } = (await signUp('anna')) as { cookie: string };
    const get = (path: string, encoding?: string) => app.request(path, { headers: { cookie, 'x-forwarded-for': address, ...(encoding ? { 'accept-encoding': encoding } : {}) } });
    // More than the limit under which packing is not worth it.
    for (let i = 0; i < 10; i++) await send('POST', '/api/kind/project', { name: `Project ${i}` }, { cookie });
    const plain = await get('/api/bootstrap');
    const packed = await get('/api/bootstrap', 'gzip, br');
    assert.equal(plain.headers.get('content-encoding'), null);
    assert.equal(packed.headers.get('content-encoding'), 'gzip');
    assert.match(packed.headers.get('vary') ?? '', /accept-encoding/i);
    const [a, b] = [Buffer.from(await plain.arrayBuffer()), Buffer.from(await packed.arrayBuffer())];
    assert.ok(b.length < a.length / 2);
    assert.deepEqual(JSON.parse(gunzipSync(b).toString('utf8')), JSON.parse(a.toString('utf8')));

    const events = await get('/api/events', 'gzip');
    assert.match(events.headers.get('content-type') ?? '', /event-stream/);
    assert.equal(events.headers.get('content-encoding'), null);
    await events.body?.cancel();
  });
});
