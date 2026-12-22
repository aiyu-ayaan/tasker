import { hash, verify } from '@node-rs/argon2';
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, lt, ne } from 'drizzle-orm';
import { passwordResets, sessions, users } from '../../db/schema.js';
import type { DbCtx } from './db.js';
import { newId } from './ids.js';
import { tx } from '../shared/i18n/index.js';

export const SESSION_COOKIE = 'tasker_session';
const KEEP_DAYS = 90;
const RESET_HOURS = 24;

/* ------------------------------------------------------------------ Konten */

export type User = { id: string; email: string; name: string; avatar: string; admin: boolean };

const toUser = (r: typeof users.$inferSelect): User => ({
  id: r.id,
  email: r.email,
  name: r.name,
  avatar: r.avatar,
  admin: r.admin,
});

const normal = (email: string): string => email.trim().toLowerCase();

export const userById = (ctx: DbCtx, id: string): User | null => {
  const row = ctx.db.select().from(users).where(eq(users.id, id)).get();
  return row ? toUser(row) : null;
};

export const listUsers = (ctx: DbCtx): User[] => ctx.db.select().from(users).orderBy(users.createdAt).all().map(toUser);

export const administrator = (ctx: DbCtx): User | null => {
  const row = ctx.db.select().from(users).where(eq(users.admin, true)).get();
  return row ? toUser(row) : null;
};

export class EmailTaken extends Error {
  constructor() {
    super(tx('auth.emailTaken'));
  }
}

/** Creates an account. The first one on a server is the administrator. */
export async function createUser(ctx: DbCtx, input: { email: string; name: string; password: string }): Promise<User> {
  const passwordHash = await hash(input.password);
  const email = normal(input.email);
  // Nothing is awaited from here on, so two sign-ups cannot both be the first.
  return ctx.sqlite.transaction(() => {
    if (ctx.db.select({ id: users.id }).from(users).where(eq(users.email, email)).get()) throw new EmailTaken();
    const row = {
      id: newId('u'),
      email,
      name: input.name.trim() || email.split('@')[0] || tx('auth.account'),
      avatar: '🙂',
      passwordHash,
      admin: !administrator(ctx),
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
  }
  return userById(ctx, id);
}

/**
 * Legt beim ersten Start das Konto aus TASKER_EMAIL und TASKER_PASSWORD an.
 *
 * Existiert schon eins, werden beide Variablen ignoriert – sonst würde ein im
 * Profil geändertes Passwort beim nächsten Deploy überschrieben. Zum
 * Zurücksetzen des vergessenen Administrator-Passworts dient TASKER_PASSWORD_RESET.
 */
export async function bootstrapAccount(ctx: DbCtx, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const email = env['TASKER_EMAIL']?.trim();
  const password = env['TASKER_PASSWORD'];
  const admin = administrator(ctx);

  if (!admin) {
    if (!email || !password) {
      console.warn(tx('auth.warningThereIsNoAccount') + tx('auth.firstSignUpIsAdmin'));
      return;
    }
    await createUser(ctx, { email, name: env['TASKER_NAME'] ?? '', password });
    console.log(tx('auth.accountCreatedFor', email));
    return;
  }

  if (env['TASKER_PASSWORD_RESET'] === '1') {
    if (!password) {
      console.warn(tx('auth.taskerPasswordReset1Is'));
      return;
    }
    ctx.db.update(users).set({ passwordHash: await hash(password) }).where(eq(users.id, admin.id)).run();
    ctx.db.delete(sessions).where(eq(sessions.userId, admin.id)).run();
    console.warn(tx('auth.passwordWasResetAndAll') + tx('auth.nowRemoveTaskerPasswordReset'));
  }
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
  if (!row || !(await verify(row.passwordHash, current))) return false;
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
