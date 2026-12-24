import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DbCtx } from './db.js';

/**
 * What the server has to know but should not lie readable in the database or its backups: keys of
 * encrypted projects and of AI providers. The key for it comes from `SERVER_KEY`; without that the
 * server makes one and keeps it in `server.key` beside the database.
 */

const inMemory = new WeakMap<DbCtx, Buffer>();
const derive = (secret: string): Buffer => createHash('sha256').update(`tasker.server-key.${secret}`).digest();

/** Usually one line; after a backup was brought back, also those of the server it came from. */
const linesOf = (path: string): string[] => readFileSync(path, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean);

function fileKeys(ctx: DbCtx, make: boolean): Buffer[] {
  if (ctx.sqlite.memory) {
    if (!inMemory.has(ctx)) inMemory.set(ctx, randomBytes(32));
    return [inMemory.get(ctx)!];
  }
  const path = join(dirname(ctx.sqlite.name), 'server.key');
  if (!existsSync(path)) {
    if (!make) return [];
    writeFileSync(path, `${randomBytes(32).toString('hex')}\n`, { mode: 0o600, flag: 'wx' });
  }
  return linesOf(path).map(derive);
}

/** Everything that opens what is sealed here, for a backup, which is worth nothing without it. */
export function keyLines(ctx: DbCtx): string[] {
  const path = join(dirname(ctx.sqlite.name), 'server.key');
  const given = process.env['SERVER_KEY'];
  return [...(given ? [given] : []), ...(existsSync(path) ? linesOf(path) : [])];
}

/** The first one seals. The others still open what was sealed before `SERVER_KEY` was set. */
function serverKeys(ctx: DbCtx, make: boolean): Buffer[] {
  const given = process.env['SERVER_KEY'];
  if (given && given.length < 16) throw new Error('SERVER_KEY is shorter than 16 characters. Make one with: openssl rand -hex 32');
  return [...(given ? [derive(given)] : []), ...fileKeys(ctx, make && !given)];
}

/** `about`: what it is for. It opens for nothing else, so nobody can swap two rows. */
export function sealSecret(ctx: DbCtx, about: string, value: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', serverKeys(ctx, true)[0]!, iv).setAAD(Buffer.from(about));
  return Buffer.concat([iv, c.update(value, 'utf8'), c.final(), c.getAuthTag()]).toString('base64url');
}

/** `null`: the server has another key now, or the row is damaged. */
export function openSecret(ctx: DbCtx, about: string, sealed: string): string | null {
  const raw = Buffer.from(sealed, 'base64url');
  for (const key of serverKeys(ctx, false)) {
    try {
      const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12)).setAAD(Buffer.from(about)).setAuthTag(raw.subarray(-16));
      return Buffer.concat([d.update(raw.subarray(12, -16)), d.final()]).toString('utf8');
    } catch {
      // Perhaps the next one.
    }
  }
  return null;
}
