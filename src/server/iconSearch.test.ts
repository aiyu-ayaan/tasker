import assert from 'node:assert/strict';
import { it } from 'node:test';
import { pictureAt, searchIcons } from './iconSearch.js';
import type { Fetched, Get } from './preview.js';

const answer = (body: string, type: string): Fetched => ({ status: 200, type, to: null, body: async () => Buffer.from(body) });

it('draws the found icons from their sets, and nothing else', async () => {
  const asked: string[] = [];
  const get: Get = async (url) => {
    asked.push(url.host + url.pathname);
    if (url.host === 'api.iconify.design' && url.pathname === '/search') return { ...answer('', 'text/plain'), status: 429 };
    if (url.pathname === '/search') return answer(JSON.stringify({ icons: ['mdi:home', '../x', 3, 'mdi:house'] }), 'application/json');
    return answer(JSON.stringify({ width: 24, height: 24, icons: { home: { body: '<path/>' } }, aliases: { house: { parent: 'home' } } }), 'application/json');
  };
  const found = await searchIcons('home', true, get);
  assert.deepEqual(found?.map((i) => i.name), ['mdi:home', 'mdi:house']);
  assert.match(found![1]!.svg, /viewBox="0 0 24 24"><path\/><\/svg>/);
  // The second name answers for the first, and one request brings both icons.
  assert.deepEqual(asked, ['api.iconify.design/search', 'api.simplesvg.com/search', 'api.iconify.design/mdi.json']);
  assert.equal(await searchIcons('home', true, async () => answer('<html>', 'text/html')), null);
});

it('gives pictures only', async () => {
  assert.equal((await pictureAt('https://a.example/x.png', async () => answer('png', 'image/png')))?.type, 'image/png');
  assert.equal(await pictureAt('https://a.example/', async () => answer('<html>', 'text/html')), null);
  assert.equal(await pictureAt('http://127.0.0.1/x.png'), null);
  assert.equal(await pictureAt('no address'), null);
});
