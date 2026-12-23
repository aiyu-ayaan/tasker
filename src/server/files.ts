import type { DbCtx } from './db.js';
import { newId } from './ids.js';
import { imageStore } from './imageStore.js';
import { tx } from '../shared/i18n/index.js';

/**
 * Files, videos and sounds that a text links to as `[name.ext](/api/files/<id>.<ext>)`. The
 * rows are in the database, the bytes next to the images: `projekte/<project>/dateien/<id>`.
 * They go for good with their project; nothing else removes them.
 */

export const MAX_FILE_MB = 60;

export type FileMeta = { id: string; name: string; mime: string; size: number; url: string };

/** The only types a browser may show from our address. Everything else is a download. */
const MEDIA: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
};
const DOWNLOAD = 'application/octet-stream';

const storageKey = (projectId: string, id: string): string => `projekte/${projectId}/dateien/${id}`;

/** The id in the last part of an address, with or without an extension; '' for anything else. */
export const fileIdIn = (part: string): string => /^([\w-]{2,64})(\.[a-z0-9]{1,8})?$/.exec(part)?.[1] ?? '';

const extOf = (name: string): string => /\.([a-z0-9]{1,8})$/.exec(name.toLowerCase())?.[1] ?? 'bin';

/** Without path separators, control characters and marks that turn the reading direction around. */
const cleanName = (name: string): string =>
  // From the end, so that a long name keeps its extension; the Buffer replaces half a surrogate pair.
  Buffer.from(name.replace(/[\p{Cc}/\\\u202a-\u202e\u2066-\u2069]/gu, '').slice(-200)).toString() || tx('files.unnamed');

/** `null` if the project is not there (any more). */
export async function putFile(ctx: DbCtx, projectId: string, file: File): Promise<FileMeta | null> {
  const there = ctx.sqlite.prepare('SELECT 1 FROM project WHERE id = ?');
  if (!there.get(projectId)) return null;
  const id = newId('f');
  const name = cleanName(file.name);
  const ext = extOf(name);
  const key = storageKey(projectId, id);
  const store = imageStore(ctx);
  await store.put(key, Buffer.from(await file.arrayBuffer()), DOWNLOAD);
  // The project can have been deleted while the bytes were on their way.
  if (!there.get(projectId)) {
    await store.delete(key);
    return null;
  }
  ctx.sqlite.prepare('INSERT INTO file (id, project_id, name, ext, size) VALUES (?, ?, ?, ?, ?)').run(id, projectId, name, ext, file.size);
  return { id, name, mime: MEDIA[ext] ?? DOWNLOAD, size: file.size, url: `/api/files/${id}.${ext}` };
}

/** One range as in RFC 9110. `null`: none, or one that may be ignored; 'none': outside of the file. */
export function rangeOf(header: string | undefined, size: number): { start: number; end: number } | 'none' | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  if (m[1] && m[2] && Number(m[1]) > Number(m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start < size ? { start, end } : 'none';
}

/** The answer to a request for a file, or `null` if there is none. */
export async function serveFile(
  ctx: DbCtx,
  id: string,
  o: { range?: string | undefined; ifRange?: string | undefined; head?: boolean },
): Promise<Response | null> {
  const row = ctx.sqlite.prepare('SELECT project_id, name, ext, size FROM file WHERE id = ?').get(id) as
    | { project_id: string; name: string; ext: string; size: number }
    | undefined;
  if (!row) return null;
  const etag = `"${id}"`;
  const mime = MEDIA[row.ext];
  // RFC 5987: what encodeURIComponent leaves but the header does not allow.
  const encoded = encodeURIComponent(row.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const headers: Record<string, string> = {
    'Content-Type': mime ?? DOWNLOAD,
    'Content-Disposition': `${mime ? 'inline' : 'attachment'}; filename="${id}.${row.ext}"; filename*=UTF-8''${encoded}`,
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
    // As for images: not for shared caches.
    'Cache-Control': 'private, max-age=31536000, immutable',
    ETag: etag,
  };
  const range = o.ifRange && o.ifRange !== etag ? null : rangeOf(o.range, row.size);
  if (range === 'none') {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${row.size}`, 'Cache-Control': 'no-store' } });
  }
  if (range) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${row.size}`;
  headers['Content-Length'] = String(range ? range.end - range.start + 1 : row.size);
  // Nobody would read, and so close, the stream of a HEAD request.
  const body = o.head ? null : await imageStore(ctx).stream(storageKey(row.project_id, id), range ?? undefined);
  if (!body && !o.head) return null;
  return new Response(body, { status: range ? 206 : 200, headers });
}

/** The project is gone for good. The bytes follow in the next `syncImages`, by the same list as those of images. */
export function purgeProjectFiles(ctx: DbCtx, projectId: string): number {
  ctx.sqlite
    .prepare(
      `INSERT OR IGNORE INTO image_gone (key, mime, image_id)
       SELECT 'projekte/' || project_id || '/dateien/' || id, ?, id FROM file WHERE project_id = ?`,
    )
    .run(DOWNLOAD, projectId);
  return ctx.sqlite.prepare('DELETE FROM file WHERE project_id = ?').run(projectId).changes;
}
