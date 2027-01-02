/** The service worker, run with stand-ins for the browser around it. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

type Asked = { request: { url: string; method: string; headers: Headers }; clientId: string; respondWith: (r: Promise<Response>) => void };

/** `pages`: what each open page answers; upper case stands for opened. */
function worker(pages: Record<string, (s: string) => string | null>, serve: (path: string, range: string | null) => Response) {
  const on: Record<string, (e: unknown) => void> = {};
  let fetched = 0;
  const clients = Object.entries(pages).map(([id, open]) => ({
    id,
    postMessage: ({ open: bytes, name }: { open: ArrayBuffer; name: string }, [port]: [MessagePort]) => {
      const text = open(Buffer.from(bytes).toString());
      port.postMessage(text === null ? null : { bytes: new TextEncoder().encode(text).buffer, name: open(name) });
      port.close();
    },
  }));
  const self = { addEventListener: (k: string, f: (e: unknown) => void) => (on[k] = f), clients: { matchAll: async () => clients }, location: { origin: 'https://t' } };
  const fetch = async (r: URL | { url: string; headers: Headers }): Promise<Response> => {
    fetched++;
    return r instanceof URL ? serve(r.pathname, null) : serve(new URL(r.url).pathname, r.headers.get('range'));
  };
  // Unreferenced, so that the time limit for an answer does not hold up the test.
  const setTimeout = (...a: Parameters<typeof globalThis.setTimeout>) => globalThis.setTimeout(...a).unref();
  vm.runInNewContext(readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8'), { self, fetch, setTimeout, URL, Response, MessageChannel, Promise });
  return {
    fetched: () => fetched,
    get: (path: string, range?: string, clientId = 'b'): Promise<Response> | null => {
      let out: Promise<Response> | null = null;
      const headers = new Headers(range ? { range } : {});
      on['fetch']!({ request: { url: `https://t${path}`, method: 'GET', headers }, clientId, respondWith: (r) => (out = r) } satisfies Asked);
      return out;
    },
  };
}

test('the app opens without a connection, and nothing the server says about people is kept', async () => {
  const on: Record<string, (e: unknown) => void> = {};
  const kept = new Map<string, Response>();
  const path = (r: string | { url: string }): string => (typeof r === 'string' ? r : new URL(r.url).pathname);
  const cache = { match: async (r: string) => kept.get(path(r))?.clone(), put: async (r: string, res: Response) => void kept.set(path(r), res) };
  const caches = { open: async () => cache, delete: async () => kept.clear() };
  let online = true;
  let hangs = false;
  const said = (p: string): Response => (p.startsWith('/assets/') ? new Response('code') : p === '/splash.css' ? new Response('look') : new Response('<div id="root">', { headers: { 'content-type': 'text/html' } }));
  const fetch = async (r: { url: string }): Promise<Response> => {
    if (hangs) return new Promise(() => {});
    if (!online) throw new TypeError('Failed to fetch');
    return said(path(r));
  };
  const self = { addEventListener: (k: string, f: (e: unknown) => void) => (on[k] = f), clients: {}, location: { origin: 'https://t' } };
  vm.runInNewContext(readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8'), { self, fetch, caches, URL, Response, Promise, setTimeout: (go: (x: unknown) => void, ms: number, x: unknown) => void (hangs && ms === 3000 && go(x)) });
  const get = (p: string, mode: string): Promise<Response> | null => {
    let out: Promise<Response> | null = null;
    on['fetch']!({ request: { url: `https://t${p}`, method: 'GET', mode }, respondWith: (r: Promise<Response>) => (out = r) });
    return out;
  };
  await get('/p1/plan', 'navigate');
  await get('/assets/a-1.js', 'cors');
  await get('/splash.css', 'cors');
  for (const p of ['/api/bootstrap', '/api/me']) assert.equal(get(p, 'cors'), null, p);
  assert.equal(get('/api/oauth/google', 'navigate'), null);
  online = false;
  assert.equal(await (await get('/p2/notes', 'navigate'))?.text(), '<div id="root">');
  assert.equal(await (await get('/assets/a-1.js', 'cors'))?.text(), 'code');
  hangs = true;
  assert.equal(await (await get('/p2/notes', 'navigate'))?.text(), '<div id="root">', 'a server that does not answer');
  assert.equal(await (await get('/splash.css', 'cors'))?.text(), 'look');
  assert.deepEqual([...kept.keys()].sort(), ['/', '/assets/a-1.js', '/splash.css']);
});

test('a page opened with the kept version keeps its parts, until the new version is the one that opens', async () => {
  const on: Record<string, (e: unknown) => void> = {};
  const kept = new Map<string, Response>();
  const path = (r: string | { url: string }): string => (typeof r === 'string' ? r : new URL(r.url).pathname);
  const caches = {
    open: async () => ({ match: async (r: string) => kept.get(path(r))?.clone(), put: async (r: string, res: Response) => void kept.set(path(r), res) }),
    delete: async () => kept.clear(),
  };
  let version = 'old';
  let answer: (() => void) | null = null;
  let slow = false;
  const html = (v: string): string => `<div id="root"><script type="module" src="/assets/${v}.js"></script>`;
  const fetch = async (r: { url: string }): Promise<Response> => {
    const p = path(r);
    if (p.startsWith('/assets/')) return p === `/assets/${version}.js` ? new Response(version) : new Response('', { status: 404 });
    if (slow) await new Promise<void>((go) => (answer = go));
    return new Response(html(version), { headers: { 'content-type': 'text/html' } });
  };
  const self = { addEventListener: (k: string, f: (e: unknown) => void) => (on[k] = k === 'message' && on[k] ? ((first) => (e: unknown) => (first(e), f(e)))(on[k]!) : f), clients: {}, location: { origin: 'https://t' } };
  vm.runInNewContext(readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8'), { self, fetch, caches, URL, Request: class { url: string; constructor(u: string) { this.url = new URL(u, 'https://t').href; } }, Response, Promise, setTimeout: (go: (x: unknown) => void, ms: number, x: unknown) => void (slow && ms === 3000 && setImmediate(go, x)) });
  const get = async (p: string, mode = 'cors'): Promise<string> => {
    let out!: Promise<Response>;
    on['fetch']!({ request: { url: `https://t${p}`, method: 'GET', mode }, respondWith: (r: Promise<Response>) => (out = r) });
    return (await out).text();
  };
  const settled = (): Promise<void> => new Promise((go) => setTimeout(go, 20));
  await get('/', 'navigate');
  await get('/assets/old.js');

  // The server is updated, and its first answer takes too long.
  version = 'new';
  slow = true;
  assert.equal(await get('/', 'navigate'), html('old'));
  answer!();
  await settled();
  assert.equal(await get('/assets/old.js'), 'old', 'the page that opened still finds its code');

  // The running page reports what it uses; that must not bring in the other version either.
  slow = false;
  const report = async (v: string): Promise<void> => {
    let done: unknown;
    on['message']!({ data: { keep: [`https://t/assets/${v}.js`] }, waitUntil: (p: unknown) => (done = p) });
    await done;
  };
  await report('old');
  assert.equal(await get('/assets/old.js'), 'old');

  assert.equal(await get('/', 'navigate'), html('new'));
  assert.equal(await get('/assets/new.js'), 'new');
  assert.deepEqual([...kept.keys()].sort(), ['/', '/assets/new.js'], 'the old version is gone');

  // A forced reload goes past the worker: then the report is what brings the new version in.
  version = 'newer';
  await report('newer');
  assert.deepEqual([...kept.keys()].sort(), ['/', '/assets/newer.js']);
});

const upper = (s: string): string => s.toUpperCase();
const sealed = (path: string, range: string | null): Response =>
  new Response(range ? 'piece' : 'content', {
    status: range ? 206 : 200,
    headers: { 'x-sealed': 'p1', 'content-type': 'video/mp4', ...(path.includes('files') ? { 'content-disposition': "inline; filename=\"f1.mp4\"; filename*=UTF-8''n%20%7B%7D" } : {}) },
  });

test('leaves alone what is not a picture or a file, or is wanted as stored', () => {
  const w = worker({ b: upper }, sealed);
  for (const p of ['/api/bootstrap', '/api/bilder', '/api/bilder/b1?raw=1', '/index.html']) assert.equal(w.get(p), null, p);
});

test('hands readable ones on as they are', async () => {
  const w = worker({ b: upper }, () => new Response('content'));
  assert.equal(await (await w.get('/api/bilder/b1')!).text(), 'content');
});

test('opens a picture in the page that wants it, or in another that can', async () => {
  const w = worker({ a: upper, b: () => null }, sealed);
  const res = await w.get('/api/bilder/b1')!;
  assert.deepEqual([await res.text(), res.headers.get('content-type'), res.headers.get('cache-control')], ['CONTENT', 'video/mp4', 'no-store']);
  assert.equal((await worker({ b: () => null }, sealed).get('/api/bilder/b1')!).status, 403);
});

test('gives a player its pieces from the whole file, fetched once, with its real name', async () => {
  const w = worker({ b: upper }, sealed);
  const first = await w.get('/api/files/f1.mp4', 'bytes=0-')!;
  assert.deepEqual([first.status, await first.text(), first.headers.get('content-range')], [206, 'CONTENT', 'bytes 0-6/7']);
  assert.equal(first.headers.get('content-disposition'), "inline; filename*=UTF-8''N%20%7B%7D");
  const before = w.fetched();
  const next = await w.get('/api/files/f1.mp4', 'bytes=2-3')!;
  assert.deepEqual([await next.text(), next.headers.get('content-range'), next.headers.get('content-length')], ['NT', 'bytes 2-3/7', '2']);
  assert.equal(await (await w.get('/api/files/f1.mp4', 'bytes=-2')!).text(), 'NT');
  assert.equal((await w.get('/api/files/f1.mp4', 'bytes=9-')!).status, 416);
  assert.equal(w.fetched(), before);
});
