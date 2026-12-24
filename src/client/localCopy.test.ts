import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Settings } from '@shared/model.js';
import type { Account, Bootstrap } from './api.js';
import { LocalCopy, mayKeep, readable, soon, type Storage } from './localCopy.js';
import type { KeptPage } from './liveSocket.js';
import { Outbox, type Change } from './outbox.js';
import type { Work } from './work.js';

function memory(): Storage & { all: Map<string, unknown> } {
  const all = new Map<string, unknown>();
  return {
    all,
    get: async (key) => structuredClone(all.get(key)),
    put: async (key, value) => void all.set(key, structuredClone(value)),
    add: async (key, value) => void (all.has(key) || all.set(key, value)),
    list: async (prefix) => [...all].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)),
    remove: async (key) => void all.delete(key),
  };
}
const person = (id: string): Account => ({ id, email: `${id}@example.org`, name: id, avatar: '', admin: false, owner: false });
const settings = { velocity: 8 } as Settings;
const LISTS = ['projects', 'marks', 'groups', 'milestones', 'releases', 'stages', 'headings', 'tasks', 'pillars', 'terms', 'catalogs', 'notes', 'stubs', 'refStubs', 'drawings', 'sharedNotes', 'shared'];
const boot = (more: object): Bootstrap =>
  ({ ...Object.fromEntries(LISTS.map((k) => [k, []])), archiveCounts: {}, milestoneLog: {}, access: {}, ...more }) as unknown as Bootstrap;

/** `open` is a project as any other, `shut` an encrypted one, opened as the page has it. Everything secret says so. */
const SECRET = 'secret';
const both = boot({
  projects: [{ id: 'open', name: 'Garden', sealed: false }, { id: 'shut', name: SECRET, sealed: true }],
  tasks: [{ id: 't1', projectId: 'open', title: 'Water' }, { id: 't2', projectId: 'shut', title: SECRET }],
  archivedTasks: [{ id: 't3', projectId: 'shut', title: SECRET }],
  ...Object.fromEntries(['marks', 'groups', 'milestones', 'pillars', 'terms', 'catalogs', 'notes'].map((k) => [k, [{ id: `${k}2`, projectId: 'shut', title: SECRET }]])),
  releases: [{ id: 'r2', projectId: 'shut', title: SECRET }],
  stages: [{ id: 's2', releaseId: 'r2', name: SECRET }],
  headings: [{ id: 'h2', releaseId: 'r2', title: SECRET }],
  drawings: [{ id: 'd1', taskId: 't1', name: 'Bed' }, { id: 'd2', taskId: 't2', name: SECRET }],
  stubs: [{ id: 'x', title: SECRET }],
  refStubs: [{ id: 'x', title: SECRET }],
  sharedNotes: [{ id: 'x', title: SECRET }],
  access: { open: { role: 'owner' }, shut: { role: 'owner' } },
  keys: { shut: SECRET },
  somethingNew: SECRET,
});
const edit = (id: string, title: string): Work => ({ do: 'edit', kind: 'task', id, changes: { title }, was: {} });

describe('the local copy', () => {
  it('gives back what the server said last, and who was there', async () => {
    const s = memory();
    const before = new LocalCopy(s);
    await before.signedIn(person('anna'));
    await before.keep(boot({ projects: [{ id: 'open', sealed: false }] }), settings);
    const later = new LocalCopy(s);
    assert.equal((await later.lastAccount())?.id, 'anna');
    const kept = await later.kept();
    assert.deepEqual(kept?.boot.projects.map((p) => p.id), ['open']);
    assert.deepEqual(kept?.settings, settings);
  });

  it('sends what was left again, in the same order and with the same key', async () => {
    const s = memory();
    const before = new LocalCopy(s);
    await before.signedIn(person('anna'));
    for (const key of ['z', 'a', 'm']) void before.add({ key, title: key, works: [edit('t1', key)] });
    await before.kept();
    assert.ok(before.has('m'));

    const later = new LocalCopy(s);
    await later.lastAccount();
    const sent: string[] = [];
    const box = new Outbox({
      changed: () => later.only(new Set(box.changes.map((c) => c.key))),
      refused: () => assert.fail(),
      held: () => {},
      settle: async () => true,
    });
    const left = await later.changes();
    assert.deepEqual(left.map((c) => c.works), ['z', 'a', 'm'].map((t) => [edit('t1', t)]));
    // New ones come after the old ones, even if the clock was set back.
    const now = Date.now;
    Date.now = () => 5;
    void later.add({ key: 'b', title: '', works: [] });
    Date.now = now;
    assert.deepEqual((await later.changes()).map((c) => c.key), ['z', 'a', 'm', 'b']);
    box.add(...left.map((c) => ({ ...c, send: async (self: Change) => (sent.push(self.key), { undo: [] }) })));
    box.add({ key: 'b', title: '', send: async (self) => (sent.push(self.key), { undo: [] }) });
    await box.flushed(true);
    await new Promise((go) => setTimeout(go, 5));
    assert.deepEqual(sent, ['z', 'a', 'm', 'b']);
    assert.deepEqual(await later.changes(), [], 'what has arrived is not kept');
  });

  it('keeps a question that is still open until it is settled, in its newest form', async () => {
    const s = memory();
    const before = new LocalCopy(s);
    await before.signedIn(person('anna'));
    const ask = { key: 'q', kind: 'task', id: 't1', title: '', field: 'title', mine: 'a', theirs: 'b', now: 'b' } as const;
    void before.add({ key: 'q', title: '', works: [], ask });
    void before.add({ key: 'k', title: '', works: [edit('t1', 'x')], restores: true });
    await before.add({ key: 'q', title: '', works: [], ask: { ...ask, mine: 'c' } });
    const later = new LocalCopy(s);
    await later.lastAccount();
    const left = await later.changes();
    assert.deepEqual(left.map((c) => [c.key, c.ask && 'mine' in c.ask && c.ask.mine, c.restores]), [['q', 'c', undefined], ['k', undefined, true]]);
    later.only(new Set(['k']));
    assert.deepEqual((await later.changes()).map((c) => c.key), ['k']);
  });

  it('shows nobody what belongs to somebody else', async () => {
    const s = memory();
    const copy = new LocalCopy(s);
    await copy.signedIn(person('anna'));
    await copy.keep(boot({}), settings);
    await copy.add({ key: 'k', title: '', works: [] });
    await copy.signedIn(person('ben'));
    assert.equal(await copy.kept(), null);
    assert.deepEqual(await copy.changes(), []);
    // The session is over: without the server nobody gets in.
    await copy.signedIn(null);
    assert.equal(await new LocalCopy(s).lastAccount(), null);
    // Another tab still shows Anna's while Ben has signed in: what it gets now is his.
    const tab = new LocalCopy(s);
    await tab.signedIn(person('anna'));
    await copy.signedIn(person('ben'));
    await tab.keep(boot({ shared: ['his'] }), settings);
    assert.ok(!JSON.stringify([...s.all]).includes('his'));
    // Anna finds hers again.
    await copy.signedIn(person('anna'));
    assert.equal((await copy.changes()).length, 1);
  });

  it('keeps encrypted projects and their keys where only this browser and this person can open them', async () => {
    const s = memory();
    const copy = new LocalCopy(s);
    await copy.signedIn(person('anna'));
    assert.ok(copy.guarded);
    await copy.keep(both, settings, { shut: SECRET });
    await copy.add({ key: 'k', title: SECRET, works: [edit('t2', SECRET)] });
    const bytes = (n: string): Uint8Array => new TextEncoder().encode(n);
    await copy.keepPage('n', { project: 'shut', epoch: new Uint8Array(8), role: 'edit', state: bytes(SECRET), confirmed: bytes(SECRET) }, true);
    const all = [...s.all.values()].flatMap((v) => [v, ...Object.values(v as object)]);
    const written = all.map((v) => (v instanceof Uint8Array ? Buffer.from(v).toString('latin1') : JSON.stringify(v))).join('\n');
    assert.ok(!written.includes(SECRET) && !written.includes('Water'), written);
    const guard = s.all.get('guard/anna') as CryptoKey;
    assert.equal(guard.extractable, false);
    await assert.rejects(crypto.subtle.exportKey('raw', guard));

    const later = new LocalCopy(s);
    // Asked at once, as when somebody signs in again.
    void later.signedIn(person('anna'));
    const changes = later.changes();
    assert.equal((await changes)[0]?.title, SECRET);
    const kept = await later.kept();
    assert.deepEqual([kept?.boot.tasks.length, kept?.keys], [2, { shut: SECRET }]);
    assert.deepEqual((await later.readPage('n')).map((x) => Buffer.from(x.page.state).toString()), [SECRET]);
    await later.forget();
    assert.equal(s.all.size, 0);
  });

  it('keeps nothing of encrypted projects, no keys, and nothing it does not know where nothing can be sealed', async (t) => {
    const s = memory();
    const real = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!;
    Object.defineProperty(globalThis, 'crypto', { value: { getRandomValues: real.get?.call(globalThis).getRandomValues.bind(real.get.call(globalThis)) }, configurable: true });
    t.after(() => Object.defineProperty(globalThis, 'crypto', real));
    const copy = new LocalCopy(s);
    await copy.signedIn(person('anna'));
    assert.ok(!copy.guarded);
    await copy.keep(both, settings, { shut: SECRET });
    assert.ok(!(await copy.keepPage('n', { project: 'shut', epoch: new Uint8Array(8), role: 'edit', state: new Uint8Array(1), confirmed: null }, true)));
    const written = JSON.stringify([...s.all]);
    assert.ok(!written.includes(SECRET), written);
    assert.ok(written.includes('Water') && written.includes('Bed'));
    assert.deepEqual(readable(both).tasks.map((t) => t.id), ['t1']);
  });

  it('keeps no change that has to do with an encrypted project', () => {
    const may = (...works: Work[]): boolean => mayKeep(works, [both, both]);
    assert.ok(may(edit('t1', 'x')));
    assert.ok(!may(edit('t2', 'x')));
    assert.ok(!may(edit('archived', 'x')), 'unknown');
    assert.ok(!may(edit('t1', 'x'), { do: 'steps', steps: [{ op: 'trash', kind: 'task', id: 't2' }], seen: [null] }));
    assert.ok(!may({ do: 'place', ids: ['t1'], target: { projectId: 'shut' }, seen: [] }));
    const made = boot({ ...both, tasks: [...both.tasks, { id: 'new', projectId: 'shut', title: SECRET }] });
    const create: Work = { do: 'create', kind: 'task', input: { id: 'new', projectId: 'shut', title: SECRET } };
    assert.ok(!mayKeep([create], [both, made]));
    // From an encrypted project into another one: the name is still the secret one's.
    const moved = boot({ ...both, tasks: [{ id: 't2', projectId: 'open', title: SECRET }] });
    assert.ok(!mayKeep([{ do: 'place', ids: ['t2'], target: { projectId: 'open' }, seen: [] }], [both, moved]));
  });

  it('keeps what waits in two tabs apart, and removes only what was read', async () => {
    const s = memory();
    const [one, two, three] = [new LocalCopy(s), new LocalCopy(s), new LocalCopy(s)] as const;
    for (const c of [one, two, three]) await c.signedIn(person('anna'));
    const page = (n: number, project: string | null = null): KeptPage => ({ project, epoch: new Uint8Array(8), role: 'edit', state: new Uint8Array([n]), confirmed: null });
    assert.ok(await one.keepPage('n1', page(1), true));
    await two.keepPage('n1', page(2), true);
    assert.deepEqual((await three.readPage('n1')).map((p) => p.waits), [true, true]);
    assert.deepEqual(await three.waitingPages(), ['n1']);
    // Written on in the other tab, after it was read here.
    await one.keepPage('n1', page(3), true);
    await three.keepPage('n1', page(4), false);
    assert.deepEqual((await two.readPage('n1')).map((p) => p.page.state[0]), [3]);
    // From before there was a key of the browser: a readable one, and one sealed with the key of its project.
    s.all.set('page/anna/old', page(6));
    s.all.set('page/anna/n2', page(5, 'p1'));
    assert.equal((await two.readPage('n2'))[0]?.page.sealed, true);
    await two.dropReadable(() => true);
    assert.deepEqual([...s.all.keys()].filter((k) => k.startsWith('page/')), ['page/anna/n1', 'page/anna/n2']);
    await two.forget();
    assert.deepEqual([...s.all.keys()], []);
  });

  it('is gone after signing out, and nothing comes after it', async () => {
    const s = memory();
    const copy = new LocalCopy(s);
    await copy.signedIn(person('anna'));
    await copy.keep(boot({}), settings);
    void copy.add({ key: 'k', title: '', works: [] });
    await copy.forget();
    await copy.keep(boot({}), settings);
    assert.equal(s.all.size, 0);
    // Started without a connection after that.
    const later = new LocalCopy(s);
    assert.equal(await later.lastAccount(), null);
    assert.equal(await later.kept(), null);
    assert.deepEqual(await later.changes(), []);
  });

  it('writes and reads nothing while nobody is signed in, as for a guest', async () => {
    const s = memory();
    const anna = new LocalCopy(s);
    await anna.signedIn(person('anna'));
    await anna.keep(boot({}), settings);
    const guest = new LocalCopy(s);
    await guest.signedIn(null);
    const before = s.all.size;
    await guest.keep(boot({}), settings);
    await guest.add({ key: 'k', title: '', works: [] });
    assert.equal(s.all.size, before);
    assert.equal(await guest.kept(), null);
    assert.deepEqual(await guest.changes(), []);
  });

  it('stops nothing if the browser stores nothing, refuses or never answers', async () => {
    const no = (): Promise<never> => Promise.reject(new Error('blocked'));
    const never = (): Promise<never> => new Promise(() => {});
    const warn = console.warn;
    console.warn = () => {};
    for (const s of [null, { get: no, put: no, add: no, list: no, remove: no }, { get: never, put: never, add: never, list: never, remove: never }]) {
      const copy = new LocalCopy(s, 5);
      await copy.signedIn(person('anna'));
      await copy.keep(boot({}), settings);
      await copy.add({ key: 'k', title: '', works: [] });
      assert.equal(copy.has('k'), false, 'the page still asks before it closes');
      assert.equal(await copy.kept(), null);
      assert.deepEqual(await copy.changes(), []);
      assert.equal(await copy.lastAccount(), null);
      await copy.forget();
    }
    console.warn = warn;
  });
});

it('a server that does not answer in time counts as no connection', async () => {
  // Without a status, as when there is no connection.
  await assert.rejects(soon(new Promise(() => {}), 5), (e: { status?: number }) => e.status === undefined);
  assert.equal(await soon(Promise.resolve(1), 5), 1);
  await assert.rejects(soon(Promise.reject({ status: 401 }), 5), { status: 401 });
});
