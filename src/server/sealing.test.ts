/** Encrypted projects on the server: what it keeps, and what it refuses. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Hono } from 'hono';
import { importKey, newKey, openText, sealBytes, sealName, sealText, toBase64Url, wrapKey, type Key } from '../shared/sealed.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus } from './events.js';
import { dataRoutes } from './routes.js';
import { addUser, signedIn } from './testing.js';

const dir = mkdtempSync(join(tmpdir(), 'tasker-sealing-'));
const opened: DbCtx[] = [];
after(() => {
  for (const c of opened) c.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

type Any = Record<string, any>;
let ctx: DbCtx;
let anna: Hono;
let bob: Hono;
let key: Key;
let n = 0;
let secret: Any;
let open: Any;

const send = async (app: Hono, method: string, path: string, body?: unknown): Promise<{ status: number; body: Any }> => {
  const res = await app.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as Any };
};
const mk = async (kind: string, input: unknown): Promise<Any> => {
  const res = await send(anna, 'POST', `/kind/${kind}`, input);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
};
const patch = (kind: string, x: Any, changes: unknown) => send(anna, 'PATCH', `/kind/${kind}/${x['id']}`, { version: x['version'], changes });
const seal = (s: string): Promise<string> => sealText(key, secret['id'], s);
const read = (s: string): Promise<string> => openText(s, () => key, { locked: '?', removed: '-' });

before(async () => void (key = await importKey(newKey())));
beforeEach(async () => {
  ctx = createDbCtx(join(dir, `s${n++}.db`));
  opened.push(ctx);
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  const routes = dataRoutes(ctx, new EventBus());
  anna = signedIn(addUser(ctx, 'anna'), routes);
  bob = signedIn(addUser(ctx, 'bob'), routes);
  [secret, open] = [await mk('project', { name: 'Secret' }), await mk('project', { name: 'Open' })];
  ctx.sqlite.prepare('UPDATE project SET sealed = 1 WHERE id = ?').run(secret['id']);
});

describe('an encrypted project', () => {
  it('takes sealed texts, also the longest ones, and refuses longer', async () => {
    const task = await mk('task', { projectId: secret['id'], title: await seal('ä'.repeat(500)), desc: await seal('€'.repeat(200_000)), tags: [await sealName(key, secret['id'], 'x'.repeat(60))] });
    assert.equal(await read(task['title']), 'ä'.repeat(500));
    assert.equal((await patch('task', task, { title: await seal('x'.repeat(5000)) })).status, 400);
    assert.equal((await patch('task', task, { title: await seal('new') })).status, 200);
    const note = await mk('note', { projectId: secret['id'], title: await seal('Page'), icon: await seal('👩‍🚀') });
    assert.equal(await read(note['icon']), '👩‍🚀');
  });

  it('refuses readable text wherever it can stand', async () => {
    const projectId = secret['id'];
    const refused = async (what: Promise<{ status: number; body: Any }>): Promise<void> => {
      const r = await what;
      assert.equal(r.status, 400, JSON.stringify(r.body));
      assert.match(r.body['error'], /encrypted/);
    };
    const create = (kind: string, input: unknown) => send(anna, 'POST', `/kind/${kind}`, input);
    await refused(create('task', { projectId, title: 'readable' }));
    await refused(create('task', { projectId, title: await seal('a'), tags: ['readable'] }));
    await refused(create('note', { projectId, desc: `${await seal('a')} readable` }));
    await refused(create('catalog', { projectId, name: await seal('a'), columns: [{ id: 'c', name: 'readable', type: 'text' }] }));
    await refused(create('catalog', { projectId, name: await seal('a'), rows: [{ id: 'r', cells: { c: 5 } }] }));
    await refused(send(anna, 'POST', '/intake/task', { projectId, title: 'readable' }));
    const task = await mk('task', { projectId, title: await seal('a') });
    await refused(patch('task', task, { changelog: 'readable' }));
    await refused(send(anna, 'POST', '/steps', { steps: [{ op: 'patch', kind: 'task', id: task['id'], version: task['version'], changes: { title: 'readable' } }] }));
    await refused(patch('project', secret, { name: 'readable' }));
    await refused(patch('project', secret, { labelCovers: { readable: 'b1' } }));
    const release = await mk('release', { projectId, name: await seal('1.0') });
    await refused(create('stage', { releaseId: release['id'], name: 'readable' }));
    await refused(send(anna, 'POST', '/drawings', { taskId: task['id'] }));
    const drawing = (await send(anna, 'POST', '/drawings', { taskId: task['id'], name: await seal('D') })).body;
    await refused(send(anna, 'PATCH', `/drawings/${drawing['id']}`, { version: 1, changes: { scene: { elements: [{ text: 'readable' }] } } }));
    assert.equal((await send(anna, 'PATCH', `/drawings/${drawing['id']}`, { version: 1, changes: { scene: { elements: [await seal('{}')] }, svg: await seal('<svg/>') } })).status, 200);
    // Not text: this goes on without a key.
    assert.equal((await patch('task', task, { status: 'done', prio: 1 })).status, 200);
  });

  it('keeps text sealed with its key to itself', async () => {
    const task = await mk('task', { projectId: secret['id'], title: await seal('a') });
    assert.equal((await send(anna, 'POST', '/kind/task', { projectId: open['id'], title: await seal('a') })).status, 400);
    assert.equal((await send(anna, 'POST', '/move', { id: task['id'], version: task['version'], projectId: open['id'] })).status, 400);
    const other = await mk('task', { projectId: open['id'], title: 'a' });
    assert.equal((await send(anna, 'POST', '/move', { id: other['id'], version: other['version'], projectId: secret['id'] })).status, 400);
    const ms = await mk('milestone', { projectId: open['id'], title: 'a' });
    assert.equal((await patch('milestone', ms, { projectId: secret['id'] })).status, 400);
  });

  it('still shows the titles of archived tasks that a text refers to', async () => {
    const old = await mk('task', { projectId: secret['id'], title: await seal('Old') });
    await send(anna, 'POST', `/kind/task/${old['id']}/archive`);
    await mk('note', { projectId: secret['id'], desc: await seal(`see $${old['ref']}`) });
    const { body } = await send(anna, 'GET', '/bootstrap');
    assert.deepEqual(body['refStubs'].map((r: Any) => r['id']), [old['id']]);
  });
});

describe('the keys of a person', () => {
  const proofOf = async (account: Key): Promise<string> => toBase64Url(await sealBytes(account, 'account', newKey()));

  it('are kept wrapped, and only for projects they may open', async () => {
    const account = await importKey(newKey());
    const proof = await proofOf(account);
    const wrapped = await wrapKey(account, secret['id'], newKey());
    assert.deepEqual((await send(anna, 'GET', '/keys')).body, { proof: null, keys: {} });
    // Without an account key nobody could open it.
    assert.equal((await send(anna, 'PUT', `/keys/${secret['id']}`, { proof, wrapped })).status, 409);
    assert.equal((await send(anna, 'PUT', '/keys', { was: null, proof, keys: {} })).status, 200);
    assert.equal((await send(anna, 'PUT', `/keys/${secret['id']}`, { proof, wrapped })).status, 200);
    assert.deepEqual((await send(anna, 'GET', '/keys')).body, { proof, keys: { [secret['id']]: wrapped } });
    assert.deepEqual((await send(bob, 'GET', '/keys')).body, { proof: null, keys: {} });
    assert.deepEqual((await send(bob, 'PUT', '/keys', { was: null, proof, keys: { [secret['id']]: wrapped } })).body, { proof, keys: {} });
    assert.equal((await send(bob, 'PUT', `/keys/${secret['id']}`, { proof, wrapped })).status, 404);
  });

  it('are not replaced by a device that does not know the latest, or that would lose one', async () => {
    const [a, b] = [await importKey(newKey()), await importKey(newKey())];
    const [first, second] = [await proofOf(a), await proofOf(b)];
    const wrapped = await wrapKey(a, secret['id'], newKey());
    await send(anna, 'PUT', '/keys', { was: null, proof: first, keys: { [secret['id']]: wrapped } });
    assert.equal((await send(anna, 'PUT', '/keys', { was: null, proof: second, keys: { [secret['id']]: wrapped } })).status, 409);
    assert.equal((await send(anna, 'PUT', '/keys', { was: first, proof: second, keys: {} })).status, 409);
    assert.equal((await send(anna, 'GET', '/keys')).body['proof'], first);
    assert.equal((await send(anna, 'PUT', '/keys', { was: first, proof: second, keys: { [secret['id']]: wrapped } })).status, 200);
  });
});
