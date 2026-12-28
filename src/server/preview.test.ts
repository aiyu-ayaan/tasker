import assert from 'node:assert/strict';
import { createServer, get as httpGet, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import { isPublic, previewOf, reach, read, readPage, type Fetched, type Get } from './preview.js';

const answer = (body: string | Buffer, more: Partial<Fetched> = {}): Fetched => ({ status: 200, type: 'text/html; charset=utf-8', to: null, body: async () => Buffer.from(body as string), ...more });

it('knows which addresses are public', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '64:ff9b::a00:1', '2002:7f00:1::', 'nonsense']) assert.equal(isPublic(ip), false, ip);
  for (const ip of ['1.1.1.1', '140.82.121.4', '2606:4700:4700::1111']) assert.equal(isPublic(ip), true, ip);
});

it('never connects to this machine, by number, by name or through another spelling', async () => {
  let hits = 0;
  const server = createServer((_q, r) => (hits++, r.setHeader('content-type', 'text/html'), r.end('<title>inside</title>')));
  await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
  const { port } = server.address() as AddressInfo;
  for (const url of [`http://127.0.0.1:${port}/`, 'http://127.0.0.1/', 'http://localhost/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'file:///etc/passwd', 'http://a:b@example.com/', 'no address']) assert.equal(await previewOf(url), null, url);
  // Past the check of the port, the fetcher itself refuses, for names at the moment of connecting.
  for (const host of ['127.0.0.1', 'localhost', '2130706433', '[::ffff:127.0.0.1]']) await assert.rejects(reach(new URL(`http://${host}:${port}/`), '*/*', 100, false, AbortSignal.timeout(3000)), /not public/, host);
  server.close();
  assert.equal(hits, 0);
});

it('checks every step of a redirect like the first', async () => {
  const asked: string[] = [];
  const get: Get = async (url) => (asked.push(url.href), answer('', { status: 302, to: asked.length === 1 ? '/next' : 'http://a.example:8080/admin' }));
  assert.equal(await previewOf('https://a.example/', get), null);
  assert.deepEqual(asked, ['https://a.example/', 'https://a.example/next']);
  let n = 0;
  assert.equal(await previewOf('https://a.example/', async () => (n++, answer('', { status: 301, to: '/again' }))), null);
  assert.equal(n, 5);
});

it('reads what a page says about itself, and brings the picture along', async () => {
  const html = `<html><head><title>Plain</title><meta property="og:title" content="Fish &amp; chips &#x1F41F;"><meta content='It&#39;s "good"' name=description><meta property="og:image" content="/p.png"></head>`;
  const get: Get = async (url) => (url.pathname === '/p.png' ? answer(Buffer.from([1, 2, 3]), { type: 'image/png' }) : answer(html));
  assert.deepEqual(await previewOf('https://www.a.example/x', get), { title: 'Fish & chips 🐟', description: 'It\'s "good"', site: 'a.example', image: 'data:image/png;base64,AQID' });
  assert.equal(readPage('<title>\n Only\n this </title>').title, 'Only this');
});

it('leaves out pictures that are too large or can hold scripts, and pages that are none', async () => {
  const html = '<title>T</title><meta property="og:image" content="/p">';
  const withPicture = (p: Partial<Fetched>): Get => async (url) => (url.pathname === '/p' ? answer('x', p) : answer(html));
  for (const p of [{ type: 'image/svg+xml' }, { type: 'image/png', body: async () => null }, { type: 'image/png', status: 404 }]) assert.equal((await previewOf('https://a.example/', withPicture(p)))!.image, null);
  assert.equal(await previewOf('https://a.example/', async () => answer('{}', { type: 'application/json' })), null);
  assert.equal(await previewOf('https://a.example/', async () => answer('<p>nothing</p>')), null);
});

it('reads as far as the head of a page goes, and no further', async () => {
  const head = `<head><script>${'x'.repeat(900_000)}</script><meta property="og:title" content="Late"></he`;
  let sent = 0;
  const server = createServer((_q, r) => {
    r.write(head);
    setTimeout(() => {
      r.write('ad>');
      const more = setInterval(() => (sent++, r.write('y'.repeat(100_000))), 5);
      r.on('close', () => clearInterval(more));
    }, 20);
  });
  await new Promise<void>((go) => server.listen(0, '127.0.0.1', go));
  const { port } = server.address() as AddressInfo;
  // The fetcher refuses this machine, so only its way of reading is tried.
  const res = await new Promise<IncomingMessage>((go) => httpGet(`http://127.0.0.1:${port}/`, go));
  const got = (await read(res, 3 * 1024 * 1024, false))!.toString();
  server.close();
  assert.equal(readPage(got).title, 'Late');
  assert.ok(got.length < 1_500_000 && sent < 10);
});
