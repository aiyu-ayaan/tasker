import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Person } from './liveSocket.js';
import { decodeWhere, encodeWhere, presentIn } from './where.js';

const person = (id: number, cursor: string | null): Person => ({ id, name: `p${id}`, avatar: '', guest: false, cursor, wroteAt: 0 });

describe('who is where', () => {
  it('reads what it wrote', () => {
    const w = { view: 'timeline', item: 'ab-C_1', writing: true } as const;
    assert.deepEqual(decodeWhere(encodeWhere(w)), w);
    assert.deepEqual(decodeWhere(encodeWhere({ view: 'plan', item: null, writing: false })), { view: 'plan', item: null, writing: false });
    assert.ok(encodeWhere({ view: 'skilltree', item: 'x'.repeat(64), writing: true }).length <= 200, 'the live server takes no more');
  });
  it('lets nothing through that is not a view or an id', () => {
    for (const bad of [null, '', '{', '[]', '{"v":"nope"}', '{"v":{}}', 'null']) assert.equal(decodeWhere(bad), null, String(bad));
    assert.equal(decodeWhere('{"v":"plan","i":"x\\"]{}*"}')?.item, null);
  });
  it('shows somebody in several rooms once, with the item', () => {
    const at = (item: string | null) => encodeWhere({ view: 'plan', item, writing: false });
    const got = presentIn([{ others: [person(1, at(null)), person(2, at(null))] }, { others: [person(1, at('t1'))] }, { others: [person(1, at(null))] }]);
    assert.deepEqual(got.map((p) => [p.person.id, p.where?.item]), [[1, 't1'], [2, null]]);
  });
});
