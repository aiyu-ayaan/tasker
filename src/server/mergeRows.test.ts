/** Two copies of a project that both went on since they were last the same. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { clashKey, mergeRows } from './mergeRows.js';

const task = (id: string, o: Record<string, string | number | null> = {}) => ({ id, ref: 1, title: id, desc: '', version: 1, ...o });

describe('merge of two copies', () => {
  it('takes what only one side changed, field by field', () => {
    const base = { task: [task('a')] };
    const got = mergeRows(base, { task: [task('a', { title: 'mine', version: 2 })] }, { task: [task('a', { desc: 'theirs', version: 3 })] });
    assert.deepEqual(got.rows['task'], [task('a', { title: 'mine', desc: 'theirs', version: 3 })]);
    assert.deepEqual(got.clashes, []);
    assert.deepEqual(got.changes, [{ part: 'task', id: 'a', what: 'changed' }]);
  });

  it('asks about the same field, and keeps mine until answered', () => {
    const got = mergeRows({ task: [task('a')] }, { task: [task('a', { title: 'mine' })] }, { task: [task('a', { title: 'theirs' })] });
    assert.equal(got.rows['task']![0]!['title'], 'mine');
    assert.deepEqual(got.clashes, [{ part: 'task', id: 'a', column: 'title', mine: 'mine', theirs: 'theirs' }]);
  });

  it('adds and removes, and never loses an edit to a deletion', () => {
    const base = { task: [task('gone'), task('edited'), task('deleted')] };
    const got = mergeRows(
      base,
      { task: [task('gone'), task('mine', { ref: 2 })] },
      { task: [task('edited', { title: 'new' }), task('theirs', { ref: 3 }), task('deleted')] },
    );
    assert.deepEqual(got.rows['task']!.map((r) => r['id']).sort(), ['edited', 'mine', 'theirs']);
    assert.deepEqual(got.clashes, [{ part: 'task', id: 'edited', column: null, mine: null, theirs: 'changed' }]);
    assert.deepEqual(got.changes, [{ part: 'task', id: 'gone', what: 'removed' }, { part: 'task', id: 'edited', what: 'added' }, { part: 'task', id: 'theirs', what: 'added' }]);
  });

  it('never asks about what lies on a canvas', () => {
    const item = (id: string, data: string) => ({ id, note_id: 'n', data });
    const got = mergeRows(
      { canvas_item: [item('both', '1'), item('gone', '1'), item('kept', '1')] },
      { canvas_item: [item('both', '2'), item('kept', '1')] },
      { canvas_item: [item('both', '3'), item('gone', '2')] },
    );
    assert.deepEqual(got.clashes, []);
    assert.deepEqual(got.rows['canvas_item'], [item('both', '2'), item('gone', '2')]);
  });

  it('knows rows without an id of their own', () => {
    const tag = (t: string) => ({ task_id: 'a', tag: t });
    const got = mergeRows({ task_tag: [tag('old'), tag('keep')] }, { task_tag: [tag('keep'), tag('mine')] }, { task_tag: [tag('old'), tag('keep'), tag('theirs')] });
    assert.deepEqual(got.rows['task_tag']!.map((r) => r['tag']).sort(), ['keep', 'mine', 'theirs']);
  });

  it('keeps both changes of one text where they do not meet, and asks where they do', () => {
    const base = { task: [task('a', { desc: 'one\ntwo\nthree' })] };
    const apart = mergeRows(base, { task: [task('a', { desc: 'ONE\ntwo\nthree' })] }, { task: [task('a', { desc: 'one\ntwo\nTHREE' })] });
    assert.deepEqual([apart.rows['task']![0]!['desc'], apart.clashes], ['ONE\ntwo\nTHREE', []]);
    const met = mergeRows(base, { task: [task('a', { desc: 'one\nmine\nthree' })] }, { task: [task('a', { desc: 'one\ntheirs\nthree' })] });
    assert.equal(met.clashes.length, 1);
  });

  it('does as the person says', () => {
    const base = { task: [task('a'), task('b')] };
    const mine = { task: [task('a', { title: 'mine', done_at: 'x' })] };
    const theirs = { task: [task('a', { title: 'theirs', done_at: 'y' }), task('b', { title: 'new' })] };
    const said = (side: 'mine' | 'theirs') => mergeRows(base, mine, theirs, new Map(mergeRows(base, mine, theirs).clashes.map((c) => [clashKey(c), side])));
    assert.deepEqual([said('mine').rows, said('mine').clashes, said('mine').changes], [mine, [], []]);
    assert.deepEqual([said('theirs').rows, said('theirs').clashes], [theirs, []]);
  });

  it('leaves to each device what is its own, and does not ask about the order', () => {
    const got = mergeRows({ task: [task('a', { sort_order: 1 })] }, { task: [task('a', { sort_order: 2, sealed: 1, size: 9 })] }, { task: [task('a', { sort_order: 3, sealed: 0, size: 5 })] });
    assert.deepEqual([got.rows['task'], got.clashes, got.changes], [[task('a', { sort_order: 2, sealed: 1, size: 9 })], [], []]);
  });
});
