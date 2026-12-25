import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { asTree, inherited } from './agents.js';

const p = (id: string, parentId: string | null, order = 0) => ({ id, parentId, order });
const all = [p('low', 'mid'), p('b', null, 2), p('mid', 'a'), p('a', null, 1), p('lost', 'not-mine', 3)];

describe('projects in the permission screen', () => {
  it('stand as a tree, also below a project that is not open', () => {
    assert.deepEqual(asTree(all).map((x) => [x.project.id, x.depth]), [['a', 0], ['mid', 1], ['low', 2], ['b', 0], ['lost', 0]]);
  });
  it('follow the nearest entry above, else the default', () => {
    const low = all[0] as (typeof all)[number];
    assert.deepEqual(inherited(all, { a: ['read'], mid: [] }, ['read', 'edit'], low), []);
    assert.deepEqual(inherited(all, { a: ['read'] }, [], low), ['read']);
    assert.deepEqual(inherited(all, { low: ['read'] }, [], low), []);
  });
});
