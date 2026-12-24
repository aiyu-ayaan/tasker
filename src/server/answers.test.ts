import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Hono } from 'hono';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus } from './events.js';
import { newId } from './ids.js';
import { dataRoutes } from './routes.js';
import { addUser, signedIn } from './testing.js';

let ctx: DbCtx;
let anna: Hono;
let ben: Hono;
let project: string;
const KEY = 'k'.repeat(24);

const ask = (app: Hono, method: string, path: string, body?: unknown, key?: string) =>
  app.request(path, { method, headers: { 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const count = (table: string): number => ctx.sqlite.prepare(`SELECT count(*) FROM ${table}`).pluck().get() as number;

beforeEach(async () => {
  ctx = createDbCtx(':memory:');
  migrate(ctx.db, { migrationsFolder: './db/migrations' });
  const routes = dataRoutes(ctx, new EventBus());
  anna = signedIn(addUser(ctx, 'anna'), routes);
  ben = signedIn(addUser(ctx, 'ben'), routes);
  project = ((await (await ask(anna, 'POST', '/kind/project', { name: 'Garden' })).json()) as { id: string }).id;
});

describe('a change that is sent twice', () => {
  it('happens once and gets the same answer', async () => {
    const input = { projectId: project, title: 'Dig' };
    const a = await ask(anna, 'POST', '/kind/task', input, KEY);
    const b = await ask(anna, 'POST', '/kind/task', input, KEY);
    assert.deepEqual([a.status, b.status], [201, 201]);
    assert.deepEqual(await a.json(), await b.json());
    assert.equal(count('task'), 1);
  });

  it('works for deleting, where the second time nothing is there any more', async () => {
    const id = newId('t');
    await ask(anna, 'POST', '/kind/task', { id, projectId: project, title: 'Dig' });
    const a = await (await ask(anna, 'DELETE', `/kind/task/${id}`, undefined, KEY)).json();
    const b = await ask(anna, 'DELETE', `/kind/task/${id}`, undefined, KEY);
    assert.equal(b.status, 200);
    assert.deepEqual(a, await b.json());
    assert.equal(count('trash'), 1);
  });

  it('a key belongs to one person and one request, and what was refused may be tried again', async () => {
    await ask(anna, 'POST', '/kind/task', { projectId: project, title: 'Dig' }, KEY);
    assert.equal((await ask(anna, 'POST', '/kind/note', { projectId: project }, KEY)).status, 400);
    assert.equal((await ask(ben, 'POST', '/kind/task', { projectId: project, title: 'Dig' }, KEY)).status, 404);
    const other = 'x'.repeat(24);
    assert.equal((await ask(anna, 'POST', '/kind/task', { projectId: project, title: 'Sow', prio: 99 }, other)).status, 400);
    assert.equal((await ask(anna, 'POST', '/kind/task', { projectId: project, title: 'Sow' }, other)).status, 201);
  });

  it('no answer with readable texts stays when a project is encrypted', async () => {
    await ask(anna, 'POST', '/kind/task', { projectId: project, title: 'Dig' }, KEY);
    assert.equal(count('answer'), 1);
    const { forgetAnswers } = await import('./answers.js');
    forgetAnswers(ctx);
    assert.equal(count('answer'), 0);
  });
});

describe('an id made on the device', () => {
  it('is taken over, but not twice, not in a wrong shape and not while it lies in the trash', async () => {
    const id = newId('t');
    const make = (x: unknown) => ask(anna, 'POST', '/kind/task', { id: x, projectId: project, title: 'Dig' });
    assert.equal(((await (await make(id)).json()) as { id: string }).id, id);
    assert.equal((await make(id)).status, 409);
    await ask(anna, 'DELETE', `/kind/task/${id}`);
    assert.equal((await make(id)).status, 409);
    for (const bad of ['t1', newId('n'), 't/../../etc/pw', 5, '']) assert.equal((await make(bad)).status, 400, String(bad));
  });
});
