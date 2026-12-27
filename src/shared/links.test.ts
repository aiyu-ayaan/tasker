import assert from 'node:assert/strict';
import { it } from 'node:test';
import { addressesIn, loneAddress } from './links.js';

const found = (text: string): string[] => addressesIn(text).map((a) => a.href);

it('finds addresses, without what belongs to the sentence', () => {
  assert.deepEqual(found('See https://a.example/x?y=1#z, or www.b.example.'), ['https://a.example/x?y=1#z', 'https://www.b.example']);
  assert.deepEqual(found('(https://a.example/x) and https://en.example/wiki/A_(b)'), ['https://a.example/x', 'https://en.example/wiki/A_(b)']);
  assert.deepEqual(found('**https://a.example** <https://b.example>'), ['https://a.example', 'https://b.example']);
  const [a] = addressesIn('go https://a.example!');
  assert.deepEqual([a!.from, a!.to], [3, 20]);
});

it('leaves alone what is none', () => {
  assert.deepEqual(found('http:// https:// www. javascript:alert(1) me@www.b.example xhttps://a.example'), []);
});

it('knows a text that is only an address', () => {
  assert.equal(loneAddress(' https://a.example/x \n'), 'https://a.example/x');
  assert.equal(loneAddress('see https://a.example'), null);
  assert.equal(loneAddress('https://a.example https://b.example'), null);
});
