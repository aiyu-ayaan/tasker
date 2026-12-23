/**
 * Pictures and files of encrypted projects reach the browser sealed. This stands in between and
 * lets an open page of the app open them, so `<img>`, players and downloads need not know.
 * It has no keys and stores nothing.
 */
const PATH = /^\/api\/(bilder|files)\/[^/]+$/;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
// After a forced reload a page is without its worker until it asks.
self.addEventListener('message', (e) => e.data === 'claim' && e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // `raw`: the page wants the bytes as they are stored.
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || !PATH.test(url.pathname) || url.searchParams.has('raw')) return;
  e.respondWith(serve(e.request, url, e.clientId));
});

/** The last file, because a player asks for one piece after the other. */
let last = null;

async function serve(request, url, clientId) {
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
  if (range && last?.path === url.pathname) return answer(last, range);
  let res = await fetch(request);
  if (!res.headers.get('x-sealed')) return res;
  // Sealed, there are no pieces: it opens as a whole.
  if (res.status === 206 || res.status === 416) res = await fetch(url);
  if (!res.ok) return res;
  const opened = await openIn(clientId, await res.arrayBuffer(), nameIn(res.headers));
  if (!opened) return new Response(null, { status: 403 });
  const file = { path: url.pathname, bytes: opened.bytes, name: opened.name, type: res.headers.get('content-type'), shown: res.headers.get('content-disposition')?.split(';')[0] };
  if (file.shown) last = file;
  return answer(file, range);
}

const nameIn = (headers) => {
  const encoded = /filename\*=UTF-8''([^;]*)/.exec(headers.get('content-disposition') ?? '')?.[1];
  return encoded ? decodeURIComponent(encoded) : '';
};

/** Asks the page that wants it, or else any other: a picture opened in a tab of its own has no app around it. */
async function openIn(clientId, bytes, name) {
  const all = await self.clients.matchAll({ type: 'window' });
  all.sort((a, b) => (b.id === clientId) - (a.id === clientId));
  for (const client of all) {
    const opened = await new Promise((resolve) => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = (e) => resolve(e.data);
      // Pages that show no app do not answer.
      setTimeout(resolve, 20_000, null);
      client.postMessage({ open: bytes, name }, [port2]);
    });
    if (opened) return opened;
  }
  return null;
}

function answer({ bytes, name, type, shown }, range) {
  const headers = {
    'Content-Type': type ?? 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Accept-Ranges': 'bytes',
    ...(shown ? { 'Content-Disposition': `${shown}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}` } : {}),
  };
  const size = bytes.byteLength;
  if (!range || (!range[1] && !range[2])) return new Response(bytes, { headers: { ...headers, 'Content-Length': String(size) } });
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start >= size || end < start) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  return new Response(bytes.slice(start, end + 1), {
    status: 206,
    headers: { ...headers, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}` },
  });
}
