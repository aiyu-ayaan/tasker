import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { userAvatars, users } from '../../db/schema.js';
import { AVATARS } from '../shared/avatar.js';
import { tx } from '../shared/i18n/index.js';
import { userById, type User } from './auth.js';
import type { DbCtx } from './db.js';

/**
 * Profile pictures. They are small, so they are in the database, and so in every backup too. `user.avatar`
 * holds the address, which is why every place that knows somebody's emoji knows their picture as well.
 */

export const MAX_AVATAR = 1024 * 1024;

/** Its message is for the person who sent the picture. */
export class AvatarError extends Error {}

/** By what is in it, not by what it is called: nothing else may be served from our address. */
function kindOf(b: Buffer): string | null {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export function setAvatar(ctx: DbCtx, userId: string, bytes: Buffer): User | null {
  const mime = kindOf(bytes);
  if (!mime || bytes.length > MAX_AVATAR) throw new AvatarError(tx('avatar.notAPicture'));
  // Each picture has an address of its own that nobody can guess, since whoever has it may see it: on a shared page, guests too.
  const row = { id: randomBytes(18).toString('base64url'), mime, bytes };
  ctx.sqlite.transaction(() => {
    ctx.db.insert(userAvatars).values({ userId, ...row }).onConflictDoUpdate({ target: userAvatars.userId, set: row }).run();
    ctx.db.update(users).set({ avatar: AVATARS + row.id }).where(eq(users.id, userId)).run();
  })();
  return userById(ctx, userId);
}

export const avatarBytes = (ctx: DbCtx, id: string): { mime: string; bytes: Buffer } | undefined =>
  ctx.db.select({ mime: userAvatars.mime, bytes: userAvatars.bytes }).from(userAvatars).where(eq(userAvatars.id, id)).get();

/** Only from where Google and GitHub keep them, whatever an answer says. */
const HOSTS = /^(lh\d\.googleusercontent\.com|avatars\.githubusercontent\.com)$/;

export async function fetchAvatar(address: string, get: typeof fetch = fetch): Promise<Buffer> {
  const url = new URL(address);
  if (url.protocol !== 'https:' || !HOSTS.test(url.hostname)) throw new AvatarError(tx('avatar.notThere'));
  const res = await get(url.href, { redirect: 'error', signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (res && !res.ok) throw new AvatarError(tx('avatar.notThere'));
  const bytes = await res?.arrayBuffer().catch(() => null);
  if (!bytes) throw new AvatarError(tx('avatar.unreachable'));
  return Buffer.from(bytes);
}
