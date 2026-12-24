import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { Kind, Step } from '@shared/api.js';
import type { Milestone, Task } from '@shared/model.js';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Hono } from 'hono';
import { createDbCtx } from '../server/db.js';
import { EventBus } from '../server/events.js';
import { dataRoutes } from '../server/routes.js';
import { addUser, signedIn } from '../server/testing.js';
import type { Bootstrap } from './api.js';
import { draw, editOf, find, ownId, perform, placeOf, rebase, stepsOf, type Fields, type Server, type Work } from './work.js';

/** Against the real server: what is drawn ahead must be what comes out. */
let app: Hono;
let base: Bootstrap;
let project: string;
/** What gets lost on the way: `ask` before it arrives, `answer` after it. */
let lose: 'ask' | 'answer' | null = null;

async function call<T>(method: string, path: string, body?: unknown, key?: string): Promise<T> {
  const cut = (at: typeof lose): void => {
    if (lose !== at) return;
    lose = null;
    throw new TypeError('Failed to fetch');
  };
  cut('ask');
  const res = await app.request(path, { method, headers: { 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  cut('answer');
  const said = (await res.json()) as T & { error?: string; current?: unknown };
  if (!res.ok) throw Object.assign(new Error(said.error), { status: res.status, current: said.current });
  return said;
}
const api: Server = {
  create: (kind, input, key) => call('POST', `/kind/${kind}`, input, key),
  patch: (kind, id, version, changes, key) => call('PATCH', `/kind/${kind}/${id}`, { version, changes }, key),
  steps: (steps, key) => call('POST', '/steps', { steps }, key),
  bulk: (items, action, key) => call('POST', '/bulk', { items, action }, key),
  restoreTrash: (id, key) => call('POST', `/trash/${id}/restore`, undefined, key),
  emptyTrash: (ids, key) => call('POST', '/trash/purge', { ids }, key),
};
const load = async (): Promise<void> => void (base = await call('GET', '/bootstrap'));
let n = 0;
const send = (works: Work[], key = `key-${String(++n).padStart(20, '0')}`) =>
  perform(works, key, { api, base: () => base, know: (change) => void (base = change(base)) });

/** Without what only the server knows. */
const plain = (b: Bootstrap): unknown =>
  Object.fromEntries(
    (['tasks', 'milestones', 'groups', 'notes', 'terms', 'pillars', 'catalogs', 'marks', 'projects', 'stages', 'headings', 'releases'] as const).map((k) => [
      k,
      (b[k] as unknown as Fields[])
        .map(({ version: _v, ref: _r, updatedAt: _u, doneAt, createdAt: _c, color: _f, ...x }) => ({ ...x, doneAt: !!doneAt }))
        .sort((x, y) => (String((x as Fields)['id']) < String((y as Fields)['id']) ? -1 : 1)),
    ]),
  );
/** Draws, sends, loads and compares. */
async function check(...works: Work[]): Promise<Step[]> {
  const ahead = works.reduce(draw, base);
  const { undo } = await send(works);
  await load();
  assert.deepEqual(plain(ahead), plain(base));
  assert.deepEqual(plain(works.reduce(draw, base)), plain(base), 'drawn once more it must not change anything');
  return undo;
}
const create = (kind: Kind, input: Fields): Work & { do: 'create' } => ({ do: 'create', kind, input: { ...input, id: ownId(kind) } });
const task = async (title: string, more: Fields = {}): Promise<string> => {
  const w = create('task', { projectId: project, title, ...more });
  await send([w]);
  await load();
  return w.input.id;
};
const get = (id: string): Task => find(base, 'task', id) as Task;

beforeEach(async () => {
  const ctx = createDbCtx(':memory:');
  migrate(ctx.db, { migrationsFolder: './db/migrations' });
  app = signedIn(addUser(ctx, 'anna'), dataRoutes(ctx, new EventBus()));
  lose = null;
  await load();
  const p = create('project', { name: 'Garden' });
  await send([p]);
  project = p.input.id;
  await load();
});

describe('what is drawn ahead is what the server makes of it', () => {
  it('for the trash: back out of it, and out of it for good', async () => {
    const [a, b] = [await task('A'), await task('B')];
    await send([stepsOf(base, [{ op: 'trash', kind: 'task', id: a }, { op: 'trash', kind: 'task', id: b }])]);
    const { entries } = await call<{ entries: { id: string; title: string }[] }>('GET', '/trash');
    const of = (title: string): string => entries.find((e) => e.title === title)!.id;
    const back: Work = { do: 'restore', trashId: of('A') };
    lose = 'answer';
    await assert.rejects(send([back], 'key-of-the-trash-0001'));
    const { restored, reload } = await send([back], 'key-of-the-trash-0001');
    assert.deepEqual([restored?.id, reload], [a, true]);
    await send([{ do: 'empty', trashIds: [of('B')] }]);
    await load();
    assert.ok(get(a) && !get(b));
    assert.deepEqual((await call<{ entries: unknown[] }>('GET', '/trash')).entries, []);
  });

  it('for new things', async () => {
    const milestone = create('milestone', { projectId: project, title: 'Spring' });
    const group = create('group', { projectId: project, title: 'Tools' });
    await check(milestone, group);
    const parent = create('task', { projectId: project, title: 'Beds', milestoneId: milestone.input.id, tags: ['soil'] });
    await check(parent, create('task', { projectId: project, title: 'Dig', parentId: parent.input.id }), create('task', { projectId: project, groupId: group.input.id }));
    const section = create('task', { projectId: project, title: 'Plan', doc: true });
    await check(section, create('task', { projectId: project, title: 'Paths', parentId: section.input.id }));
    const note = create('note', { projectId: project, title: 'Ideas' });
    await check(note, create('note', { projectId: project, parentId: note.input.id, desc: 'x' }));
    await check(create('term', { projectId: project, term: 'Loam' }), create('pillar', { projectId: project, name: 'Calm' }), create('mark', { projectId: project, emoji: '🌱', name: 'Seed' }));
    await check(create('catalog', { projectId: project, name: 'Seeds', columns: [], rows: [] }), create('release', { projectId: project, title: 'One' }));
    const release = base.releases[0]?.id;
    await check(create('stage', { releaseId: release, name: 'Shop' }), create('heading', { releaseId: release, title: 'New' }));
  });

  it('for a status, several edits in a row, and going back', async () => {
    const [a, b] = [await task('a'), await task('b')];
    const first = plain(base);
    const w1 = editOf(base, 'task', a, { status: 'progress' });
    const ahead = draw(base, w1);
    const undo = await check(w1, editOf(ahead, 'task', a, { title: 'A', tags: ['x'] }), editOf(ahead, 'task', b, { status: 'done' }));
    await send([stepsOf(base, undo)]);
    await load();
    assert.deepEqual(plain(base), first);
  });

  it('for moving, alone and several together', async () => {
    const group = create('group', { projectId: project, title: 'Tools' });
    await send([group]);
    const groupId = group.input.id;
    const ids = [];
    for (const t of ['a', 'b', 'c', 'd', 'e']) ids.push(await task(t, { groupId }));
    const [a, b, c, d, e] = ids as [string, string, string, string, string];
    const loose = await task('loose');
    const move = (id: string, target: Fields): Work => stepsOf(base, [{ op: 'move', id, version: get(id).version, target }]);
    await check(move(d, { groupId, index: 1 }));
    await check(move(loose, { groupId, index: 0 }));
    await check(move(b, { parentId: a, index: 0 }));
    await check(placeOf(base, [e, c], { groupId, index: 1 }));
    await check(placeOf(base, [e, c], { parentId: a }));
    const other = create('project', { name: 'House' });
    await send([other]);
    await load();
    await check(move(a, { projectId: other.input.id, index: 0 }));
    assert.equal(get(b).projectId, other.input.id);
  });

  it('for taking moves back, although the order had gaps', async () => {
    const ids: string[] = [];
    for (const t of ['a', 'b', 'gone', 'c', 'd']) ids.push(await task(t));
    await send([stepsOf(base, [{ op: 'trash', kind: 'task', id: ids[2] as string }])]);
    await load();
    const names = (): string => base.tasks.filter((t) => !t.parentId).sort((x, y) => x.order - y.order).map((t) => t.title).join('');
    const back: Step[][] = [];
    for (const [i, target] of [[3, { index: 3 }], [3, { index: 0 }], [4, { parentId: ids[0] }]] as const) {
      const id = ids[i] as string;
      back.unshift(await check(stepsOf(base, [{ op: 'move', id, version: get(id).version, target: target as Fields }])));
    }
    assert.equal(names(), 'cab');
    back.unshift(await check(placeOf(base, [ids[1] as string, ids[3] as string], { parentId: ids[0] as string })));
    for (const undo of back) await check(stepsOf(base, undo));
    assert.equal(names(), 'abcd');
  });

  it('for a new task that is given a place at once, and for grouping', async () => {
    const [a, b] = [await task('a'), await task('b')];
    const made = create('task', { projectId: project, title: 'Both' });
    const there = draw(base, made);
    const put = stepsOf(there, [{ op: 'move', id: made.input.id, version: 1, target: { index: 0 } }]);
    await check(made, put, placeOf(draw(there, put), [b, a], { parentId: made.input.id }));
  });

  it('for the trash, the archive and the outline', async () => {
    const [a, b, c] = [await task('a'), await task('b'), await task('c')];
    await send([editOf(base, 'task', c, { deps: [a, b] })]);
    await load();
    await check(stepsOf(base, [{ op: 'trash', kind: 'task', id: a }]));
    await check(stepsOf(base, [{ op: 'trash', kind: 'task', id: b }]), { do: 'purge' });
    const [x, y, z] = [await task('x', { doc: true }), await task('y', { doc: true }), await task('z', { doc: true })];
    await check(stepsOf(base, [{ op: 'outline', projectId: project, rows: [{ id: z, level: 1 }, { id: x, level: 2 }, { id: y, level: 1 }] }]));
    await check(stepsOf(base, [{ op: 'archive', kind: 'task', id: c }]));
  });
});

describe('sending', () => {
  it('does it once, whether the question or the answer got lost', async () => {
    for (const what of ['ask', 'answer'] as const) {
      const w = create('task', { projectId: project, title: what });
      const edit = editOf(draw(base, w), 'task', w.input.id, { title: `${what}!` });
      lose = what;
      const key = `${what}-${'k'.repeat(20)}`;
      await assert.rejects(send([w, edit], key), TypeError);
      await send([w, edit], key);
      await load();
      assert.deepEqual(base.tasks.filter((t) => t.title.startsWith(what)).map((t) => t.title), [`${what}!`]);
    }
  });

  it('keeps what somebody else changed in the meantime', async () => {
    const id = await task('a', { desc: 'one\ntwo\nthree', tags: ['x', 'y'] });
    const mine = editOf(base, 'task', id, { prio: 2, desc: 'one\ntwo\nthree!', tags: ['y', 'z'] });
    await api.patch('task', id, get(id).version, { title: 'theirs', desc: 'ONE\ntwo\nthree', tags: ['x', 'y', 'w'] }, 't'.repeat(20));
    // What one has here still knows nothing of it.
    await send([mine]);
    await load();
    const { title, prio, desc, tags } = get(id);
    assert.deepEqual({ title, prio, desc, tags: [...tags].sort() }, { title: 'theirs', prio: 2, desc: 'ONE\ntwo\nthree!', tags: ['w', 'y', 'z'] });
  });

  it('refuses to write over the same field, and to take back what has changed since', async () => {
    const id = await task('a');
    const mine = editOf(base, 'task', id, { title: 'mine' });
    await api.patch('task', id, get(id).version, { title: 'theirs' }, 'u'.repeat(20));
    await assert.rejects(send([mine]), { status: 409 });
    await load();
    const { undo } = await send([editOf(base, 'task', id, { prio: 3 })]);
    const back = stepsOf(base, undo);
    await api.patch('task', id, get(id).version, { prio: 1 }, 'v'.repeat(20));
    await assert.rejects(send([back]), { status: 409 });
  });

  it('says what somebody else wrote in the same place of a text, and what is in the trash names what it holds', async () => {
    const id = await task('a', { desc: 'old' });
    const mine = editOf(base, 'task', id, { desc: 'mine' });
    await api.patch('task', id, get(id).version, { desc: 'theirs' }, 'x'.repeat(20));
    const { lost } = await send([mine]);
    assert.deepEqual(lost, [{ kind: 'task', id, base: 'old', ours: 'mine', theirs: 'theirs' }]);
    assert.equal(get(id).desc, 'mine');
    await call('DELETE', `/kind/task/${id}`);
    const { entries } = await call<{ entries: { holds: string[] }[] }>('GET', '/trash');
    assert.ok(entries.some((e) => e.holds.includes(id)));
    // Known here still, but no longer there.
    await assert.rejects(send([editOf(base, 'task', id, { prio: 1 })]), { status: 404 });
  });

  it('moves something although somebody else has renamed it, but not away from a new place', async () => {
    const [a, b, c] = [await task('a'), await task('b'), await task('c')];
    const into = (id: string): Work => stepsOf(base, [{ op: 'move', id, version: get(id).version, target: { parentId: c } }]);
    const [first, second] = [into(a), into(b)];
    await api.patch('task', a, get(a).version, { title: 'renamed' }, 'w'.repeat(20));
    await call('POST', '/move', { id: b, version: get(b).version, parentId: a });
    await send([first]);
    await assert.rejects(send([second]), { status: 409 });
    await load();
    assert.deepEqual([get(a).parentId, get(b).parentId], [c, a]);
  });

  it('knows without loading what an edit did', async () => {
    const m = create('milestone', { projectId: project, title: 'Spring' });
    await send([m]);
    await load();
    const id = await task('a');
    const { reload } = await send([editOf(base, 'task', id, { status: 'done' })]);
    assert.equal(reload, false);
    const said = get(id);
    await load();
    assert.deepEqual(said, get(id));
    assert.equal((await send([editOf(base, 'milestone', m.input.id, { status: 'done' })])).reload, true);
    assert.equal((find(base, 'milestone', m.input.id) as Milestone).status, 'done');
  });
});

it('rebase leaves alone what nobody else touched', () => {
  assert.deepEqual(rebase({ a: 1, order: 5 }, { a: 1, order: 2 }, { a: 2, order: 3 }), { changes: { a: 2, order: 3 }, lost: false });
});
