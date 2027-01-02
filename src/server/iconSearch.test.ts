import assert from 'node:assert/strict';
import { it } from 'node:test';
import { pictureAt, searchIcons } from './iconSearch.js';
import type { Fetched, Get } from './preview.js';

const answer = (body: string, type: string): Fetched => ({ status: 200, type, to: null, body: async () => Buffer.from(body) });

it('lists the names of found icons and nothing else', async () => {
  const get: Get = async () => answer(JSON.stringify({ icons: ['mdi:home', '../x', 3] }), 'application/json');
  assert.deepEqual(await searchIcons('home', get), ['mdi:home']);
  assert.equal(await searchIcons('home', async () => answer('<html>', 'text/html')), null);
});

it('gives pictures only', async () => {
  assert.equal((await pictureAt('https://a.example/x.png', async () => answer('png', 'image/png')))?.type, 'image/png');
  assert.equal(await pictureAt('https://a.example/', async () => answer('<html>', 'text/html')), null);
  assert.equal(await pictureAt('http://127.0.0.1/x.png'), null);
  assert.equal(await pictureAt('no address'), null);
});
