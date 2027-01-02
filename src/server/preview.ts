import { lookup } from 'node:dns';
import { request as http, type IncomingMessage } from 'node:http';
import { request as https } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { Preview } from '../shared/links.js';

/**
 * What a page says about itself, for the card at a link. Anybody signed in can name an address, so this
 * must never reach what only the server can: its own machine, the home network, the metadata of a cloud.
 */
const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, bits, 'ipv4');
const global6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
// These carry an IPv4 address inside, or are for examples and tests.
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) blocked.addSubnet(net, bits, 'ipv6');

export const isPublic = (ip: string): boolean => {
  const v = isIP(ip);
  if (v === 4) return !blocked.check(ip, 'ipv4');
  return v === 6 && global6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6');
};

/** Checked at the very moment of connecting: a name that answers differently the second time gains nothing. */
const publicOnly: LookupFunction = (host, options, done) =>
  lookup(host, { ...options, all: true }, (e, all) => {
    if (e) return done(e, []);
    const bad = !all.length || all.some((a) => !isPublic(a.address));
    if (bad) return done(new Error('not public'), []);
    if (options.all) done(null, all);
    else done(null, all[0]!.address, all[0]!.family);
  });

export type Fetched = { status: number; type: string; to: string | null; body: () => Promise<Buffer | null> };
export type Get = (url: URL, accept: string, max: number, whole: boolean, signal: AbortSignal) => Promise<Fetched>;

/** `whole`: what is longer than `max` counts as nothing. Otherwise its beginning up to the end of the head is enough. */
export async function read(res: IncomingMessage, max: number, whole: boolean): Promise<Buffer | null> {
  const packed = { gzip: createGunzip, br: createBrotliDecompress, deflate: createInflate }[String(res.headers['content-encoding'])];
  const from = packed ? res.pipe(packed()) : res;
  res.on('error', (e) => from.destroy(e));
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of from as AsyncIterable<Buffer>) {
      const seam = parts.at(-1)?.subarray(-6) ?? Buffer.alloc(0);
      parts.push(chunk);
      size += chunk.length;
      if (!whole && /<\/head>/i.test(Buffer.concat([seam, chunk]).toString('latin1'))) break;
      if (size > max) return whole ? null : Buffer.concat(parts).subarray(0, max);
    }
    return Buffer.concat(parts);
  } finally {
    res.destroy();
  }
}

export const reach: Get = (url, accept, max, whole, signal) =>
  new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    // An address in numbers is not looked up, so it is checked here.
    if (isIP(host) && !isPublic(host)) return reject(new Error('not public'));
    const req = (url.protocol === 'https:' ? https : http)(
      url,
      { lookup: publicOnly, signal, agent: false, headers: { accept, 'accept-encoding': 'gzip, br', 'user-agent': 'Mozilla/5.0 (compatible; TaskerPreview/1.0)' } },
      (res) => {
        const body = (): Promise<Buffer | null> => read(res, max, whole);
        resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type'] ?? ''), to: res.headers.location ?? null, body });
      },
    );
    req.on('error', reject);
    req.end();
  });

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', middot: '·' };
const plain = (s: string): string =>
  s
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (all, dec: string, hex: string, name: string) => {
      if (name) return NAMED[name.toLowerCase()] ?? all;
      const code = dec ? Number(dec) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();

export function readPage(html: string): { title: string; description: string; site: string; image: string } {
  const meta = new Map<string, string>();
  for (const [tag] of html.matchAll(/<meta\s[^>]{1,4000}>/gi)) {
    const at = new Map([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)].map((m) => [m[1]!.toLowerCase(), m[2] ?? m[3] ?? m[4] ?? '']));
    const name = (at.get('property') ?? at.get('name') ?? '').toLowerCase();
    if (name && at.get('content') && !meta.has(name)) meta.set(name, plain(at.get('content')!));
  }
  const first = (...names: string[]): string => names.map((n) => meta.get(n)).find(Boolean) ?? '';
  return {
    title: (first('og:title', 'twitter:title') || plain(/<title[^>]*>([^<]{0,1000})/i.exec(html)?.[1] ?? '')).slice(0, 200),
    description: first('og:description', 'twitter:description', 'description').slice(0, 400),
    site: first('og:site_name').slice(0, 80),
    image: first('og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src'),
  };
}

/** Large sites have a megabyte of scripts before their title. */
const PAGE_MAX = 3 * 1024 * 1024;
const IMAGE_MAX = 600 * 1024;

/** Follows a few redirects; each step is checked like the first. */
export async function follow(get: Get, start: URL, accept: string, max: number, whole: boolean, signal: AbortSignal): Promise<{ url: URL; res: Fetched } | null> {
  let url = start;
  for (let i = 0; i < 5; i++) {
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || (url.port && !['80', '443'].includes(url.port))) return null;
    const res = await get(url, accept, max, whole, signal);
    if (res.status < 300 || res.status > 399 || !res.to) return res.status === 200 ? { url, res } : null;
    void res.body().catch(() => null);
    url = new URL(res.to, url);
  }
  return null;
}

/** `null` if there is nothing to show, whatever the reason: the answer must not tell what is in a network. */
export async function previewOf(address: string, get: Get = reach): Promise<Preview | null> {
  const signal = AbortSignal.timeout(8000);
  try {
    const page = await follow(get, new URL(address), 'text/html,application/xhtml+xml', PAGE_MAX, false, signal);
    if (!page || !/html/i.test(page.res.type)) return null;
    const bytes = (await page.res.body()) ?? Buffer.alloc(0);
    const charset = /charset=["']?([\w-]+)/i.exec(page.res.type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(bytes.subarray(0, 2048).toString('latin1'))?.[1] ?? 'utf-8';
    let html: string;
    try {
      html = new TextDecoder(charset).decode(bytes);
    } catch {
      html = bytes.toString('utf8');
    }
    const { image, ...said } = readPage(html);
    if (!said.title) return null;
    // Sent along, so that the browser of the reader never asks a stranger's server.
    const picture = image && URL.canParse(image, page.url) ? await pictureOf(new URL(image, page.url), get, signal).catch(() => null) : null;
    return { ...said, site: said.site || page.url.hostname.replace(/^www\./, ''), image: picture };
  } catch {
    return null;
  }
}

async function pictureOf(url: URL, get: Get, signal: AbortSignal): Promise<string | null> {
  const got = await follow(get, url, 'image/*', IMAGE_MAX, true, signal);
  const type = /^image\/(?:png|jpeg|webp|gif)/i.exec(got?.res.type ?? '')?.[0];
  if (!got || !type) return null;
  const bytes = await got.res.body();
  return bytes?.length ? `data:${type.toLowerCase()};base64,${bytes.toString('base64')}` : null;
}
