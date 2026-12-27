import assert from 'node:assert/strict';
import { test } from 'node:test';
import all from 'emojibase-data/en/compact.json' with { type: 'json' };
import { findEmoji } from './emojiSearch.js';

test('Emoji findet man nach Name, Stichwort und Zeichen', () => {
  const found = (q: string) => findEmoji(all, q).map((e) => e.unicode);
  assert.ok(found('rocket').includes('🚀'));
  assert.ok(found('test tube').includes('🧪'));
  assert.deepEqual(found('🚀'), ['🚀']);
  assert.deepEqual(found('zzzz'), []);
});
