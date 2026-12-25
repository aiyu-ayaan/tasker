import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Bootstrap } from './api.js';
import { lostIn, Outbox, putBack, without, type Change } from './outbox.js';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const failure = (status: number): Error => Object.assign(new Error(`said ${status}`), { status });

function box() {
  const log: string[] = [];
  const o = new Outbox(
    {
      changed: () => undefined,
      refused: (c, m) => log.push(`refused ${c.title}: ${m}`),
      held: (s) => log.push(`held ${s}`),
      settle: async (done) => (log.push(`settle ${done.map((c) => c.title).join()}`), true),
    },
    50_000,
  );
  const change = (title: string, send: () => Promise<void> = () => wait(5)): Change => ({
    title,
    key: title,
    send: async () => {
      log.push(`send ${title}`);
      await send();
      return { undo: [] };
    },
  });
  return { o, log, change };
}

describe('outbox', () => {
  it('sends one after another and loads once at the end', async () => {
    const { o, log, change } = box();
    for (const t of ['a', 'b', 'c']) o.add(change(t));
    assert.equal(o.changes.length, 3);
    // Not a fixed time: on a busy computer 60 ms were too short now and then.
    for (let i = 0; i < 200 && o.changes.length; i++) await wait(10);
    assert.deepEqual(log, ['send a', 'send b', 'send c', 'settle a,b,c']);
    assert.equal(o.changes.length, 0);
  });

  it('takes out what was not sent yet, and only that', async () => {
    const { o, log, change } = box();
    const [a, b] = [change('a'), change('b')];
    o.add(a);
    o.add(b);
    assert.equal(o.cancel(b), true);
    assert.equal(o.cancel(a), false);
    await wait(40);
    assert.deepEqual(log, ['send a', 'settle a']);
  });

  it('puts back what the server refuses and goes on', async () => {
    const { o, log, change } = box();
    o.add(change('a', () => Promise.reject(failure(400))));
    o.add(change('gone', () => Promise.reject(failure(404))));
    o.add(change('b'));
    await wait(40);
    assert.deepEqual(log, ['send a', 'refused a: said 400', 'send gone', 'send b', 'settle gone,b']);
  });

  it('waits without a connection, keeps the order and goes on when it is back', async () => {
    const { o, log, change } = box();
    let online = false;
    // `fetch` throws a TypeError without a status; a sign-in page of a network answers with 200.
    o.add(change('a', () => (online ? Promise.resolve() : Promise.reject(new TypeError('Failed to fetch')))));
    o.add(change('b'));
    await wait(20);
    assert.deepEqual(log, ['send a', 'held 0']);
    assert.equal(o.changes.length, 2);
    const patient = o.flushed(true).then(() => log.push('all there'));
    await o.flushed();
    assert.equal(log.includes('all there'), false);
    online = true;
    o.hurry();
    await wait(40);
    await patient;
    assert.deepEqual(log.filter((x) => x !== 'all there'), ['send a', 'held 0', 'send a', 'send b', 'settle a,b']);
  });
});

describe('without', () => {
  const list = { releases: [], stages: [], headings: [], groups: [], marks: [], pillars: [], terms: [], catalogs: [] };
  const boot = {
    ...list,
    projects: [{ id: 'p', parentId: null }, { id: 'q', parentId: 'p' }],
    milestones: [{ id: 'm', projectId: 'p', releaseId: null, deps: ['t'], archivedAt: null }],
    tasks: [
      { id: 't', projectId: 'p', parentId: null, milestoneId: 'm', sectionId: null, deps: [], pillars: [] },
      { id: 'kid', projectId: 'p', parentId: 't', milestoneId: null, sectionId: null, deps: [], pillars: [] },
      { id: 'q1', projectId: 'q', parentId: null, milestoneId: null, sectionId: 'kid', deps: ['t'], pillars: [] },
    ],
    notes: [{ id: 'n', projectId: 'p', parentId: null }, { id: 'sub', projectId: 'p', parentId: 'n' }],
  } as unknown as Bootstrap;
  const ids = (l: { id: string }[]): string => l.map((x) => x.id).join();

  it('a task takes its subtasks along, and nothing refers to them any more', () => {
    const b = without(boot, 'task', 't');
    assert.equal(ids(b.tasks), 'q1');
    assert.deepEqual([b.tasks[0]!.deps, b.tasks[0]!.sectionId, b.milestones[0]!.deps], [[], null, []]);
  });

  it('a milestone leaves its tasks, a page takes its subpages, a project everything but its sub-projects', () => {
    assert.equal(without(boot, 'milestone', 'm').tasks[0]!.milestoneId, null);
    assert.equal(ids(without(boot, 'note', 'n').notes), '');
    const b = without(boot, 'project', 'p');
    assert.deepEqual([ids(b.projects), ids(b.tasks), ids(b.notes), ids(b.milestones)], ['q', 'q1', '', '']);
    assert.equal(b.projects[0]!.parentId, null);
  });

  it('comes back as it was', () => {
    const b = without(boot, 'project', 'p');
    const back = putBack(b, lostIn(boot, b));
    const sorted = (x: Bootstrap): unknown => [x.projects, x.tasks, x.notes, x.milestones].map((l) => [...(l as { id: string }[])].sort((a, c) => a.id.localeCompare(c.id)));
    assert.deepEqual(sorted(back), sorted(boot));
  });
});
