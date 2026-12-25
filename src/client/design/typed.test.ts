import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plain, typed } from './typed.js';

test('a field nobody wrote in does not count as written, whatever is stored by now', () => {
  assert.equal(typed('Old title', 'Old title'), false);
  assert.equal(typed('Old\u00a0title\n', ' Old title'), false);
  assert.equal(typed('Old title!', 'Old title'), true);
  assert.equal(typed('', 'Old title'), true);
  assert.equal(plain('a\u00a0b '), 'a b');
});
