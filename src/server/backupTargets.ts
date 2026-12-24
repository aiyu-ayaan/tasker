import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createReadStream, openAsBlob } from 'node:fs';
import { copyFile, mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { TargetKind } from '../shared/backup.js';
import { tx } from '../shared/i18n/index.js';
import { BackupError } from './backupZip.js';

/** The places backups go to. Each knows only names and bytes; `backup.ts` decides what is kept. */
export type Place = {
  put(name: string, path: string): Promise<void>;
  list(): Promise<{ name: string; size: number }[]>;
  get(name: string): Promise<ReadableStream<Uint8Array>>;
  delete(name: string): Promise<void>;
};
export type PlaceContext = { fetch: typeof fetch; /** Where a folder without a path is. */ folder: string; /** An access token for Google Drive. */ drive: (refresh: string) => Promise<string> };

const HOUR = 3600_000;
const slash = (s: string): string => (s === '' || s.endsWith('/') ? s : `${s}/`);

/** The sentence in an answer: most services wrap it in JSON, each under a name of its own. */
function saidIn(body: string): string {
  try {
    const o = JSON.parse(body) as Record<string, unknown>;
    const e = (typeof o['error'] === 'object' && o['error'] ? o['error'] : o) as Record<string, unknown>;
    const said = ['message', 'description', 'errorDescription', 'error_description', 'error'].map((k) => e[k]).find((v) => typeof v === 'string');
    return (said as string | undefined) ?? body;
  } catch {
    return body;
  }
}

/** Answers that are no success, without the address: it may have a secret in it. */
export async function sure(res: Response): Promise<Response> {
  if (res.ok) return res;
  const text = saidIn(await res.text().catch(() => '')).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  throw new BackupError(tx('backup.answered', res.status, text.slice(0, 300)).trim());
}

function folder(root: string): Place {
  return {
    async put(name, path) {
      await mkdir(root, { recursive: true, mode: 0o700 });
      const part = join(root, `${name}.part`);
      try {
        await copyFile(path, part);
        const file = await open(part, 'r+');
        await file.sync().finally(() => file.close());
        await rename(part, join(root, name));
      } catch (e) {
        await rm(part, { force: true });
        throw e;
      }
    },
    async list() {
      const names = await readdir(root).catch((e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? [] : Promise.reject(e)));
      return Promise.all(names.map(async (name) => ({ name, size: (await stat(join(root, name))).size })));
    },
    async get(name) {
      await stat(join(root, name));
      return Readable.toWeb(createReadStream(join(root, name))) as ReadableStream<Uint8Array>;
    },
    delete: (name) => rm(join(root, name), { force: true }),
  };
}

function s3(f: Record<string, string>): Place {
  const client = new S3Client({
    endpoint: f['endpoint']!,
    region: f['region'] || 'auto',
    credentials: { accessKeyId: f['accessKeyId']!, secretAccessKey: f['secretAccessKey'] ?? '' },
    forcePathStyle: true,
    // Many S3-compatible services do not know the newer checksums.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  const [Bucket, prefix] = [f['bucket']!, slash(f['prefix'] ?? '')];
  return {
    // shortcut: one request, at most 5 GB; upload in parts when a backup gets larger.
    async put(name, path) {
      await client.send(new PutObjectCommand({ Bucket, Key: prefix + name, Body: createReadStream(path), ContentLength: (await stat(path)).size, ContentType: 'application/zip' }));
    },
    async list() {
      const out: { name: string; size: number }[] = [];
      let token: string | undefined;
      do {
        const res = await client.send(new ListObjectsV2Command({ Bucket, Prefix: prefix, ContinuationToken: token }));
        for (const o of res.Contents ?? []) if (o.Key) out.push({ name: o.Key.slice(prefix.length), size: o.Size ?? 0 });
        token = res.IsTruncated ? res.NextContinuationToken : undefined;
      } while (token);
      return out;
    },
    async get(name) {
      const res = await client.send(new GetObjectCommand({ Bucket, Key: prefix + name }));
      return res.Body!.transformToWebStream() as ReadableStream<Uint8Array>;
    },
    async delete(name) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: prefix + name }));
    },
  };
}

function webdav(f: Record<string, string>, get: typeof fetch): Place {
  const root = slash(f['davUrl']!);
  const headers = { ...(f['user'] ? { authorization: `Basic ${Buffer.from(`${f['user']}:${f['password'] ?? ''}`).toString('base64')}` } : {}) };
  const ask = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}): Promise<Response> =>
    get(root + path, { ...init, headers: { ...headers, ...init.headers }, signal: AbortSignal.timeout(HOUR) });
  return {
    async put(name, path) {
      const body = await openAsBlob(path);
      let res = await ask(name, { method: 'PUT', body });
      if (res.status === 404 || res.status === 409) {
        // The folder is not there yet.
        await ask('', { method: 'MKCOL' });
        res = await ask(name, { method: 'PUT', body });
      }
      await sure(res);
    },
    async list() {
      const res = await ask('', { method: 'PROPFIND', headers: { depth: '1' } });
      if (res.status === 404) return [];
      const xml = await (await sure(res)).text();
      return [...xml.matchAll(/<(?:[\w-]+:)?response[\s>][\s\S]*?<\/(?:[\w-]+:)?response>/gi)].flatMap(([one]) => {
        const href = /<(?:[\w-]+:)?href[^>]*>\s*([^<]+?)\s*</i.exec(one)?.[1];
        const size = /<(?:[\w-]+:)?getcontentlength[^>]*>\s*(\d+)/i.exec(one)?.[1];
        return href && size ? [{ name: decodeURIComponent(href.split('/').at(-1) ?? ''), size: Number(size) }] : [];
      });
    },
    async get(name) {
      return (await sure(await ask(name))).body as ReadableStream<Uint8Array>;
    },
    async delete(name) {
      const res = await ask(name, { method: 'DELETE' });
      if (res.status !== 404) await sure(res);
    },
  };
}

/** Google Drive, with the right to see only what Tasker itself has put there. */
function drive(f: Record<string, string>, c: PlaceContext): Place {
  const API = 'https://www.googleapis.com/drive/v3/files';
  let token: Promise<string> | undefined;
  const ask = async (url: string, init: RequestInit & { headers?: Record<string, string> } = {}): Promise<Response> => {
    if (!f['refresh']) throw new BackupError(tx('backup.driveNotConnected'));
    token ??= c.drive(f['refresh']);
    return sure(await c.fetch(url, { ...init, headers: { authorization: `Bearer ${await token}`, ...init.headers }, signal: AbortSignal.timeout(HOUR) }));
  };
  const find = async (q: string): Promise<{ id: string; name: string; size: number }[]> => {
    const out: { id: string; name: string; size: number }[] = [];
    let page = '';
    do {
      const query = new URLSearchParams({ q, fields: 'nextPageToken,files(id,name,size)', pageSize: '1000', ...(page ? { pageToken: page } : {}) });
      const r = (await (await ask(`${API}?${query}`)).json()) as { files: { id: string; name: string; size?: string }[]; nextPageToken?: string };
      out.push(...r.files.map((x) => ({ ...x, size: Number(x.size ?? 0) })));
      page = r.nextPageToken ?? '';
    } while (page);
    return out;
  };
  const json = { 'content-type': 'application/json' };
  const FOLDER = 'application/vnd.google-apps.folder';
  const home = async (make: boolean): Promise<string | null> => {
    const there = (await find(`name = 'Tasker backups' and mimeType = '${FOLDER}' and trashed = false`))[0];
    if (there || !make) return there?.id ?? null;
    return ((await (await ask(API, { method: 'POST', headers: json, body: JSON.stringify({ name: 'Tasker backups', mimeType: FOLDER }) })).json()) as { id: string }).id;
  };
  const all = async () => {
    const id = await home(false);
    return id ? find(`'${id}' in parents and trashed = false`) : [];
  };
  const idOf = async (name: string): Promise<string> => {
    const found = (await all()).find((x) => x.name === name);
    if (!found) throw new BackupError(tx('index.notFound'));
    return found.id;
  };
  return {
    async put(name, path) {
      const parent = await home(true);
      const start = await ask('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable', { method: 'POST', headers: json, body: JSON.stringify({ name, parents: [parent] }) });
      const to = start.headers.get('location');
      if (!to) throw new BackupError(tx('backup.answered', start.status, ''));
      await ask(to, { method: 'PUT', headers: { 'content-type': 'application/zip' }, body: await openAsBlob(path) });
    },
    list: all,
    async get(name) {
      return (await ask(`${API}/${await idOf(name)}?alt=media`)).body as ReadableStream<Uint8Array>;
    },
    async delete(name) {
      await ask(`${API}/${await idOf(name)}`, { method: 'DELETE' });
    },
  };
}

export function placeOf(kind: TargetKind, f: Record<string, string>, c: PlaceContext): Place {
  if (kind === 's3') return s3(f);
  if (kind === 'webdav') return webdav(f, c.fetch);
  if (kind === 'drive') return drive(f, c);
  return folder(f['path'] || c.folder);
}
