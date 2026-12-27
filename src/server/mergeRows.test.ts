/** Two copies of a project that both went on since they were last the same. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergeRows } from './mergeRows.js';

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

  it('knows rows without an id of their own', () => {
    const tag = (t: string) => ({ task_id: 'a', tag: t });
    const got = mergeRows({ task_tag: [tag('old'), tag('keep')] }, { task_tag: [tag('keep'), tag('mine')] }, { task_tag: [tag('old'), tag('keep'), tag('theirs')] });
    assert.deepEqual(got.rows['task_tag']!.map((r) => r['tag']).sort(), ['keep', 'mine', 'theirs']);
  });

  it('says when both sides gave out the same number', () => {
    const got = mergeRows({ task: [] }, { task: [task('a', { ref: 7 })] }, { task: [task('b', { ref: 7 })] });
    assert.deepEqual(got.clashes, [{ part: 'task', id: 'b', column: 'ref', mine: 'a', theirs: 7 }]);
  });
});
