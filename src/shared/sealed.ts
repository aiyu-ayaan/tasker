import { refsIn } from './refs.js';

/**
 * The text of encrypted projects: `tsk1.<project>.<iv and ciphertext>{<references>}`.
 *
 * The part in braces stays readable: numbers and addresses that the text refers to. The server
 * finds the use of pictures and the titles of references by it (see docs/superpowers/specs,
 * "encrypted projects"). It can also stand inside a longer string, as in "in Milestone X".
 *
 * WebCrypto is only there on HTTPS and localhost.
 */

export type Bytes = Uint8Array<ArrayBuffer>;

const TOKEN = /tsk1\.([\w-]{1,64})\.([\w-]{38,})\{([^{}]*)\}/g;
const WHOLE = /^tsk1\.([\w-]{1,64})\.[\w-]{38,}\{[^{}]*\}$/;
const IV = 12;
const KEY = 32;

const utf8 = new TextEncoder();
const text = new TextDecoder('utf-8', { fatal: true });

/* ------------------------------------------------------------------- Bytes */

export function toBase64Url(b: Uint8Array): string {
  let s = '';
  // In pieces: `fromCharCode` takes only so many arguments.
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
export const fromBase64Url = (s: string): Bytes =>
  Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

export const newKey = (): Bytes => crypto.getRandomValues(new Uint8Array(KEY));

/** A key ready for use. `mac` is only for labels, see `sealName`. */
export type Key = { aes: CryptoKey; mac: CryptoKey };

export async function importKey(raw: Bytes): Promise<Key> {
  const from = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  const derive = (info: string, algorithm: AesKeyGenParams | HmacKeyGenParams, use: KeyUsage[]): Promise<CryptoKey> =>
    crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: utf8.encode(info) }, from, algorithm, false, use);
  return {
    aes: await derive('tasker.aes', { name: 'AES-GCM', length: 256 }, ['encrypt', 'decrypt']),
    mac: await derive('tasker.mac', { name: 'HMAC', hash: 'SHA-256', length: 256 }, ['sign']),
  };
}

const random = (): Bytes => crypto.getRandomValues(new Uint8Array(IV));

/** `about` is not stored. Opening needs the same, so nothing can be passed off as something else. */
export async function sealBytes(key: Key, about: string, data: Bytes, iv: Bytes = random()): Promise<Bytes> {
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(about) }, key.aes, data);
  const out = new Uint8Array(IV + sealed.byteLength);
  out.set(iv);
  out.set(new Uint8Array(sealed), IV);
  return out;
}

/** Throws if the key is another one or the data was changed. */
export async function openBytes(key: Key, about: string, data: Bytes): Promise<Bytes> {
  const o = { name: 'AES-GCM', iv: data.subarray(0, IV), additionalData: utf8.encode(about) };
  return new Uint8Array(await crypto.subtle.decrypt(o, key.aes, data.subarray(IV)));
}

/* ------------------------------------------------------ Pictures and files */

/** Sealed bytes say themselves for which project, so a picture can always be read, whatever its row says. */
const FILE_MARK = /^tskb1\.([\w-]{1,64})\./;

/** The project bytes are sealed for, or `null` if they are readable. */
export const bytesSealedFor = (b: Uint8Array): string | null => FILE_MARK.exec(String.fromCharCode(...b.subarray(0, 72)))?.[1] ?? null;

export async function sealFile(key: Key, project: string, data: Bytes): Promise<Bytes> {
  const mark = utf8.encode(`tskb1.${project}.`);
  const sealed = await sealBytes(key, `file.${project}`, data);
  const out = new Uint8Array(mark.length + sealed.length);
  out.set(mark);
  out.set(sealed, mark.length);
  return out;
}

/** Throws if the key is another one or the data was changed. */
export const openFile = (key: Key, project: string, data: Bytes): Promise<Bytes> =>
  openBytes(key, `file.${project}`, data.subarray(`tskb1.${project}.`.length));

/** In place of the plain hash of a picture: the server still finds duplicates, but cannot recognise a picture it knows. */
export async function sealedHash(key: Key, project: string, data: Bytes): Promise<string> {
  const plain = toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', data)));
  return `b${toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key.mac, utf8.encode(`image.${project}\n${plain}`)))).slice(0, 24)}`;
}

/* -------------------------------------------------------------------- Text */

/** The project a string is sealed for, or `null` if any of it is readable. */
export const sealedFor = (s: string): string | null => WHOLE.exec(s)?.[1] ?? null;

const IMAGE = /\/api\/bilder\/([\w-]+)/g;
const FILE = /\/api\/files\/[\w-]+(?:\.[a-z0-9]{1,8})?/g;
const imagesIn = (s: string): string[] => [...new Set([...s.matchAll(IMAGE)].map((m) => m[1] as string))];

/** The pictures come first and in their order: `open` finds by it which one was replaced. */
const referencesOf = (s: string): string =>
  [
    ...imagesIn(s).map((id) => `![](/api/bilder/${id})`),
    ...new Set(s.match(FILE) ?? []),
    ...[...new Set(refsIn(s))].map((n) => `$${n}`),
  ].join('|');

/** Nothing stays nothing: an empty text has no content to hide, and the server may see that it is empty. */
export async function sealText(key: Key, project: string, s: string): Promise<string> {
  if (!s) return s;
  const data = await sealBytes(key, `text.${project}`, utf8.encode(s));
  return `tsk1.${project}.${toBase64Url(data)}{${referencesOf(s)}}`;
}

/**
 * For labels: the same one is always the same sealed string, because the server compares them.
 * So it can tell which tasks share a label, but not what it says.
 */
export async function sealName(key: Key, project: string, s: string): Promise<string> {
  if (!s) return s;
  const iv = new Uint8Array(await crypto.subtle.sign('HMAC', key.mac, utf8.encode(`${project}\n${s}`))).slice(0, IV);
  return `tsk1.${project}.${toBase64Url(await sealBytes(key, `text.${project}`, utf8.encode(s), iv))}{}`;
}

/** The server gave a picture another address (a copy), or removed it for good. */
function followImages(s: string, references: string, removed: string): string {
  const now = references.split('|');
  const moved = new Map<string, string>();
  imagesIn(s).forEach((id, i) => {
    const next = /^!\[\]\(\/api\/bilder\/([\w-]+)\)$/.exec(now[i] ?? '')?.[1];
    if (!next) s = s.replace(new RegExp(String.raw`!\[[^\]]*\]\(\s*/api/bilder/${id}(?![\w-])[^)]*\)`, 'g'), () => removed);
    else if (next !== id) moved.set(id, next);
  });
  return moved.size ? s.replace(IMAGE, (all, id: string) => (moved.has(id) ? `/api/bilder/${moved.get(id)}` : all)) : s;
}

const openOne = async (key: Key, project: string, data: string, references: string, removed: string): Promise<string> =>
  followImages(text.decode(await openBytes(key, `text.${project}`, fromBase64Url(data))), references, removed);

/** One sealed text, or an empty one. Throws if it cannot be opened: for whoever is going to store it again. */
export async function openWhole(key: Key, project: string, s: string, removed: string): Promise<string> {
  if (!s) return s;
  const m = [...s.matchAll(TOKEN)][0];
  if (!m || m[0] !== s || m[1] !== project) throw new Error('not sealed for this project');
  return openOne(key, project, m[2] as string, m[3] as string, removed);
}

/**
 * Opens everything sealed in a string. `keyOf` gives the key of a project; without one, or
 * with a wrong one, `locked` stands there instead. `removed` takes the place of deleted pictures.
 */
export async function openText(
  s: string,
  keyOf: (project: string) => Key | undefined,
  o: { locked: string; removed: string },
): Promise<string> {
  if (!s.includes('tsk1.')) return s;
  const out: string[] = [];
  let at = 0;
  for (const m of s.matchAll(TOKEN)) {
    const [all, project, data, references] = m as unknown as [string, string, string, string];
    const key = keyOf(project);
    let plain = o.locked;
    if (key) {
      try {
        plain = await openOne(key, project, data, references, o.removed);
      } catch {
        // Another key, or damaged: it stays locked, and the sealed text on the server stays as it is.
      }
    }
    out.push(s.slice(at, m.index), plain);
    at = m.index + all.length;
  }
  return out.join('') + s.slice(at);
}

/* -------------------------------------------------------------------- Keys */

/** Without I, L, O and U: easy to mistake when written down. */
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CHECK = 3;

const checkOf = async (raw: Bytes): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest('SHA-256', raw)).subarray(0, CHECK);

/** A key to write down: 14 groups of four, with a check for typing errors. */
export async function showKey(raw: Bytes): Promise<string> {
  let bits = '';
  for (const b of [...raw, ...(await checkOf(raw))]) bits += b.toString(2).padStart(8, '0');
  const letters = (bits.match(/.{5}/g) as string[]).map((b) => LETTERS[parseInt(b, 2)]).join('');
  return (letters.match(/.{4}/g) as string[]).join('-');
}

/** `null`: mistyped or incomplete. */
export async function readKey(shown: string): Promise<Bytes | null> {
  const letters = shown.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  if (letters.length !== ((KEY + CHECK) * 8) / 5 || [...letters].some((l) => !LETTERS.includes(l))) return null;
  const bits = [...letters].map((l) => LETTERS.indexOf(l).toString(2).padStart(5, '0')).join('');
  const all = Uint8Array.from(bits.match(/.{8}/g) as string[], (b) => parseInt(b, 2));
  const raw = all.slice(0, KEY);
  return (await checkOf(raw)).every((b, i) => b === all[KEY + i]) ? raw : null;
}

/** A project key as the server may keep it: only the account key opens it. */
export const wrapKey = async (account: Key, project: string, raw: Bytes): Promise<string> =>
  toBase64Url(await sealBytes(account, `key.${project}`, raw));
/** Throws if it was wrapped with another account key. */
export const unwrapKey = (account: Key, project: string, wrapped: string): Promise<Bytes> =>
  openBytes(account, `key.${project}`, fromBase64Url(wrapped));
