import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { Bootstrap } from './api.js';
import { added, settling, sortOut, textClash, type Unsettled } from './clash.js';
import type { Fields, Work } from './work.js';

const boot = (...tasks: Fields[]): Bootstrap => ({ tasks }) as unknown as Bootstrap;
const edit = (id: string, changes: Fields, was: Fields): Work => ({ do: 'edit', kind: 'task', id, changes, was });

it('asks about the same field, and sends the others again', () => {
  const { ask, again } = sortOut([edit('a', { title: 'mine', prio: 2 }, { title: 'old', prio: 0 })], boot({ id: 'a', title: 'theirs', prio: 0 }), 'old');
  assert.equal(ask.length, 1);
  const c = ask[0] as Unsettled & { field: string };
  assert.deepEqual([c.field, c.mine, c.theirs, c.title], ['title', 'mine', 'theirs', 'theirs']);
  assert.deepEqual(again, [edit('a', { prio: 2 }, { prio: 0 })]);
  assert.deepEqual(settling(c, 'mine'), edit('a', { title: 'mine' }, { title: 'theirs' }));
  assert.equal(settling(c, 'theirs'), null);
});

it('of several things asks only about the one that does not fit', () => {
  const step = (id: string) => ({ op: 'patch' as const, kind: 'task' as const, id, version: 1, changes: { status: 'done' } });
  const works: Work[] = [{ do: 'steps', steps: [step('a'), step('b'), step('c')], seen: [{ status: 'open' }, { status: 'open' }, { status: 'open' }] }];
  const { ask, again } = sortOut(works, boot({ id: 'a', status: 'blocked' }, { id: 'b', status: 'open' }, { id: 'c', status: 'done' }), '');
  assert.deepEqual(ask.map((c) => c.id), ['a']);
  assert.deepEqual(again, [edit('b', { status: 'done' }, { status: 'open' })]);
});

it('asks nothing and sends nothing again when it was refused for another reason', () => {
  assert.deepEqual(sortOut([edit('a', { prio: 9 }, { prio: 0 })], boot({ id: 'a', prio: 0 }), ''), { ask: [], again: [] });
  assert.deepEqual(sortOut([edit('gone', { prio: 9 }, {}), { do: 'purge' }], boot(), ''), { ask: [], again: [] });
});

it('what is gone keeps the whole change, also when more is changed meanwhile', () => {
  const gone = (changes: Fields, was: Fields): Unsettled => sortOut([edit('a', changes, was)], boot(), 'A').ask[0]!;
  const list = added(added([], gone({ title: 'x' }, { title: 'A' })), gone({ title: 'y', prio: 1 }, { title: 'x', prio: 0 }));
  assert.equal(list.length, 1);
  const c = list[0] as Unsettled & { field: null };
  assert.deepEqual([c.field, c.changes, c.was], [null, { title: 'y', prio: 1 }, { title: 'A', prio: 0 }]);
});

it('a text keeps what fits, and offers both where it does not', () => {
  const c = textClash({ kind: 'task', id: 'a', base: '1\n2\n3\n4\n5', ours: '1a\n2\nX\n4\n5', theirs: '1\n2\nY\n4\n5b' }, 'A') as Unsettled & { field: string };
  assert.deepEqual([c.mine, c.theirs, c.both], ['1a\n2\nX\n4\n5b', '1a\n2\nY\n4\n5b', '1a\n2\nX\nY\n4\n5b']);
  assert.equal(settling(c, c.mine), null);
  assert.equal(added([c], { ...c, key: 'other' }).length, 2);
});
