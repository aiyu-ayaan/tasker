import { hash, verify } from '@node-rs/argon2';
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, lt, ne, sql } from 'drizzle-orm';
import { apiTokens, oauthIdentities, passwordResets, resourceOwners, sessions, settings, users, userAvatars } from '../../db/schema.js';
import type { DbCtx } from './db.js';
import { newId } from './ids.js';
import { tx } from '../shared/i18n/index.js';

export const SESSION_COOKIE = 'tasker_session';
const KEEP_DAYS = 90;
const RESET_HOURS = 24;

/* ------------------------------------------------------------------ Konten */

export type User = { id: string; email: string; name: string; avatar: string; admin: boolean; owner: boolean };

const toUser = (r: typeof users.$inferSelect): User => ({
  id: r.id,
  email: r.email,
  name: r.name,
  avatar: r.avatar,
  admin: r.admin,
  owner: r.owner,
});

const normal = (email: string): string => email.trim().toLowerCase();

export const userById = (ctx: DbCtx, id: string): User | null => {
  const row = ctx.db.select().from(users).where(eq(users.id, id)).get();
  return row ? toUser(row) : null;
};

/** Everybody, for the administrator. */
export function listUsers(ctx: DbCtx) {
  const seen = ctx.sqlite.prepare('SELECT max(last_seen_at) FROM session WHERE user_id = ?').pluck();
  const projects = ctx.sqlite
    .prepare('SELECT count(*) FROM resource_owner o JOIN project p ON p.id = o.id WHERE o.user_id = ?')
    .pluck();
  return ctx.db.select().from(users).orderBy(users.createdAt).all().map((r) => ({
    ...toUser(r),
    createdAt: r.createdAt,
    lastSeenAt: seen.get(r.id) as string | null,
    projects: projects.get(r.id) as number,
    providers: providersOf(ctx, r.id),
  }));
}

/** Where else somebody can sign in from. */
export const providersOf = (ctx: DbCtx, userId: string): string[] =>
  ctx.db.select({ p: oauthIdentities.provider }).from(oauthIdentities).where(eq(oauthIdentities.userId, userId)).all().map((r) => r.p);

/** Whose server it is; `null` until somebody has set it up. */
export const serverOwner = (ctx: DbCtx): User | null => {
  const row = ctx.db.select().from(users).where(eq(users.owner, true)).get();
  return row ? toUser(row) : null;
};

export class EmailTaken extends Error {
  constructor() {
    super(tx('auth.emailTaken'));
  }
}

/** Stands where the hash would be if somebody has no password; no password matches it. */
const NO_PASSWORD = '!';

export const hasPassword = (ctx: DbCtx, id: string): boolean =>
  (ctx.db.select({ h: users.passwordHash }).from(users).where(eq(users.id, id)).get()?.h ?? NO_PASSWORD) !== NO_PASSWORD;

export const emailInUse = (ctx: DbCtx, email: string): boolean =>
  !!ctx.db.select({ id: users.id }).from(users).where(eq(users.email, normal(email))).get();

/** Creates an account, without a password for somebody who signs in elsewhere. The first one on a server owns it. */
export async function createUser(ctx: DbCtx, input: { email: string; name: string; password: string | null }): Promise<User> {
  const passwordHash = input.password === null ? NO_PASSWORD : await hash(input.password);
  const email = normal(input.email);
  // Nothing is awaited from here on, so two sign-ups cannot both be the first.
  return ctx.sqlite.transaction(() => {
    if (ctx.db.select({ id: users.id }).from(users).where(eq(users.email, email)).get()) throw new EmailTaken();
    const first = !serverOwner(ctx);
    const row = {
      id: newId('u'),
      email,
      name: input.name.trim() || email.split('@')[0] || tx('auth.account'),
      avatar: '🙂',
      passwordHash,
      admin: first,
      owner: first,
    };
    ctx.db.insert(users).values(row).run();
    return userById(ctx, row.id) as User;
  })();
}

/** Name und Avatar gehören dem Nutzer; die E-Mail ist die Anmeldung und bleibt. */
export function updateUser(ctx: DbCtx, id: string, patch: { name?: string; avatar?: string }): User | null {
  if (patch.name !== undefined) {
    ctx.db.update(users).set({ name: patch.name.trim() || tx('auth.account') }).where(eq(users.id, id)).run();
  }
  if (patch.avatar !== undefined) {
    ctx.db.update(users).set({ avatar: patch.avatar.trim() || '🙂' }).where(eq(users.id, id)).run();
    ctx.db.delete(userAvatars).where(eq(userAvatars.userId, id)).run();
  }
  return userById(ctx, id);
}

/** Whether `me`, an administrator, may remove `other` or reset their password: the owner everybody's, others only that of people who are no administrators. */
export const mayManage = (me: User, other: User): boolean => me.owner || !other.admin;

/** Gives or takes the administration. The owner always keeps it. */
export const setAdmin = (ctx: DbCtx, id: string, admin: boolean): void => {
  ctx.db.update(users).set({ admin }).where(and(eq(users.id, id), eq(users.owner, false))).run();
};

/** Makes somebody else the owner; who owned the server before stays an administrator. */
export function handOver(ctx: DbCtx, to: string): void {
  ctx.sqlite.transaction(() => {
    ctx.db.update(users).set({ owner: false }).where(eq(users.owner, true)).run();
    ctx.db.update(users).set({ owner: true, admin: true }).where(eq(users.id, to)).run();
  })();
}

/** Removes an account. Its projects are not deleted: they go to `heir`. */
export function removeUser(ctx: DbCtx, id: string, heir: string): void {
  ctx.sqlite.transaction(() => {
    ctx.db.update(resourceOwners).set({ userId: heir }).where(eq(resourceOwners.userId, id)).run();
    // These two got their column later, without a cascade.
    ctx.db.delete(sessions).where(eq(sessions.userId, id)).run();
    ctx.db.delete(apiTokens).where(eq(apiTokens.userId, id)).run();
    const prefix = `user.${id}.`;
    ctx.db.delete(settings).where(eq(sql`substr(${settings.key}, 1, ${prefix.length})`, prefix)).run();
    ctx.db.delete(users).where(eq(users.id, id)).run();
  })();
}

/**
 * Ein neues Passwort meldet alle anderen Geräte ab – sonst bliebe angemeldet,
 * wer das alte kannte. Die Sitzung, aus der geändert wird, bleibt bestehen.
 */
export async function changePassword(
  ctx: DbCtx,
  userId: string,
  current: string,
  next: string,
  keepSession?: string,
): Promise<boolean> {
  const row = ctx.db.select().from(users).where(eq(users.id, userId)).get();
  if (!row || !(await verify(row.passwordHash, current).catch(() => false))) return false;
  ctx.db.update(users).set({ passwordHash: await hash(next) }).where(eq(users.id, userId)).run();
  ctx.db.delete(sessions)
    .where(and(eq(sessions.userId, userId), keepSession ? ne(sessions.id, tokenHash(keepSession)) : undefined))
    .run();
  return true;
}

/** A token for a one-time link to set a new password. An older link of the same person stops working. */
export function createResetLink(ctx: DbCtx, userId: string): string {
  const token = randomBytes(32).toString('base64url');
  ctx.db.delete(passwordResets).where(eq(passwordResets.userId, userId)).run();
  ctx.db.insert(passwordResets)
    .values({
      id: tokenHash(token),
      userId,
      expiresAt: new Date(Date.now() + RESET_HOURS * 3600_000).toISOString(),
    })
    .run();
  return token;
}

export async function resetPassword(ctx: DbCtx, token: string, password: string): Promise<boolean> {
  const id = tokenHash(token);
  const link = ctx.db.select().from(passwordResets).where(eq(passwordResets.id, id)).get();
  if (!link || link.expiresAt <= new Date().toISOString()) return false;
  const passwordHash = await hash(password);
  // Deleted after hashing and counted, so that the same link cannot be used twice at once.
  if (!ctx.db.delete(passwordResets).where(eq(passwordResets.id, id)).run().changes) return false;
  ctx.db.update(users).set({ passwordHash }).where(eq(users.id, link.userId)).run();
  ctx.db.delete(sessions).where(eq(sessions.userId, link.userId)).run();
  return true;
}

/* ---------------------------------------------------------------- Anmeldung */

/**
 * Einfache Sperre gegen Durchprobieren. Der Prozess ist einzeln, deshalb reicht
 * ein Zähler im Speicher – nach einem Neustart ist er weg, was hier vertretbar ist.
 *
 * Gezählt wird je Absender: ein gemeinsamer Zähler ließe jeden, der die Adresse
 * kennt, den Nutzer mit ein paar falschen Versuchen aussperren. Dazu kommt eine
 * hohe Grenze über alle Absender als Notbremse gegen verteiltes Durchprobieren –
 * hoch genug, dass die Tippfehler vieler Nutzer sie nicht auslösen.
 */
const LIMIT = { tries: 10, allTries: 1000, windowMs: 15 * 60_000 };
const failures = new Map<string, number[]>();
let allFailures: number[] = [];

/** Sekunden, bis `list` wieder unter `max` Einträgen liegt – 0, wenn schon jetzt. */
const waitFor = (list: number[], max: number, windowMs = LIMIT.windowMs): number => {
  const first = list[list.length - max];
  return first === undefined ? 0 : Math.max(0, Math.ceil((first + windowMs - Date.now()) / 1000));
};

const forget = (map: Map<string, number[]>, since: number): void => {
  for (const [key, list] of map) {
    const kept = list.filter((t) => t > since);
    if (kept.length) map.set(key, kept);
    else map.delete(key);
  }
};

export function loginLocked(client: string): number {
  const since = Date.now() - LIMIT.windowMs;
  allFailures = allFailures.filter((t) => t > since);
  forget(failures, since);
  return Math.max(waitFor(failures.get(client) ?? [], LIMIT.tries), waitFor(allFailures, LIMIT.allTries));
}

const SIGNUP = { max: 5, windowMs: 3600_000 };
const signups = new Map<string, number[]>();

/** Counts one attempt to sign up. Seconds to wait if this address has had too many, otherwise 0. */
export function signupLocked(client: string): number {
  forget(signups, Date.now() - SIGNUP.windowMs);
  const list = signups.get(client) ?? [];
  const wait = waitFor(list, SIGNUP.max, SIGNUP.windowMs);
  if (!wait) signups.set(client, [...list, Date.now()]);
  return wait;
}

/** Immer gleich teuer, egal ob es das Konto gibt – sonst verrät die Laufzeit es. */
const DUMMY_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHRzYWx0c2E$Uu1rBFI0hM4pqTRWpcVCPQoEHKTnhcHkQyXQTvKXHVk';

export async function checkPassword(ctx: DbCtx, email: string, password: string, client: string): Promise<User | null> {
  const row = ctx.db.select().from(users).where(eq(users.email, normal(email))).get();
  const ok = await verify(row?.passwordHash ?? DUMMY_HASH, password).catch(() => false);
  if (row && ok) {
    failures.delete(client);
    return toUser(row);
  }
  const now = Date.now();
  failures.set(client, [...(failures.get(client) ?? []), now]);
  allFailures.push(now);
  return null;
}

/* ---------------------------------------------------------------- Sitzungen */

/** In der Datenbank steht nur der Hash des Tokens, nicht das Token selbst. */
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

export type NewSession = { token: string; maxAgeSeconds: number | null };

export function createSession(ctx: DbCtx, userId: string, keepSignedIn: boolean, userAgent?: string): NewSession {
  const token = randomBytes(32).toString('base64url');
  const maxAgeSeconds = keepSignedIn ? KEEP_DAYS * 24 * 60 * 60 : null;
  // Auch eine reine Browsersitzung läuft serverseitig ab, damit nichts ewig gültig bleibt.
  const lifetimeMs = (maxAgeSeconds ?? 24 * 60 * 60) * 1000;
  ctx.db.insert(sessions)
    .values({
      id: tokenHash(token),
      userId,
      expiresAt: new Date(Date.now() + lifetimeMs).toISOString(),
      userAgent: userAgent?.slice(0, 200),
    })
    .run();
  return { token, maxAgeSeconds };
}

export function sessionUser(ctx: DbCtx, token: string | undefined): User | null {
  if (!token) return null;
  const id = tokenHash(token);
  const row = ctx.db.select().from(sessions).where(eq(sessions.id, id)).get();
  if (!row?.userId) return null;
  if (row.expiresAt <= new Date().toISOString()) {
    ctx.db.delete(sessions).where(eq(sessions.id, id)).run();
    return null;
  }
  ctx.db.update(sessions).set({ lastSeenAt: new Date().toISOString() }).where(eq(sessions.id, id)).run();
  return userById(ctx, row.userId);
}

/** Whether a session is still good, without counting as a visit. */
export const sessionOpen = (ctx: DbCtx, token: string): boolean =>
  !!ctx.sqlite.prepare('SELECT 1 FROM session WHERE id = ? AND expires_at > ?').get(tokenHash(token), new Date().toISOString());

export function destroySession(ctx: DbCtx, token: string | undefined): void {
  if (token) ctx.db.delete(sessions).where(eq(sessions.id, tokenHash(token))).run();
}

export function purgeExpiredSessions(ctx: DbCtx): void {
  const now = new Date().toISOString();
  ctx.db.delete(sessions).where(lt(sessions.expiresAt, now)).run();
  ctx.db.delete(passwordResets).where(lt(passwordResets.expiresAt, now)).run();
}
