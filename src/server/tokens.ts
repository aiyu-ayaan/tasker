import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { apiTokens } from '../../db/schema.js';
import { userById, type User } from './auth.js';
import type { Cap } from '../shared/agents.js';
import type { DbCtx } from './db.js';

/**
 * Zugangs-Tokens für den MCP-Endpunkt (`/mcp`) und die in index.ts
 * freigegebenen Datenrouten (`TOKEN_ROUTES`). Ein Token ersetzt dort die
 * Anmeldung: wer es hat, darf lesen und schreiben wie der Nutzer selbst.
 *
 * Gespeichert wird nur der SHA-256 – ein langes Zufallstoken braucht kein
 * langsames Passwort-Hashing, und so kostet die Prüfung bei jeder Anfrage
 * nichts. Das Token selbst bekommt der Nutzer einmal zu sehen, danach nie wieder.
 */

const PREFIX = 'tsk_';

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');

export type TokenInfo = { id: string; name: string; hint: string; createdAt: string; lastUsedAt: string | null };

export function listTokens(ctx: DbCtx, userId: string): TokenInfo[] {
  return ctx.db
    .select({
      id: apiTokens.id,
      name: apiTokens.name,
      hint: apiTokens.hint,
      createdAt: apiTokens.createdAt,
      lastUsedAt: apiTokens.lastUsedAt,
    })
    .from(apiTokens)
    .where(eq(apiTokens.userId, userId))
    .orderBy(desc(apiTokens.createdAt))
    .all();
}

/** Legt ein Token an und gibt es genau dieses eine Mal im Klartext zurück. */
/** `access`: what it may do in all projects; without it, it follows the person's default. */
export function createToken(ctx: DbCtx, userId: string, name: string, access: Cap[] | null = null): TokenInfo & { token: string } {
  const token = PREFIX + randomBytes(32).toString('base64url');
  const row = {
    id: 'a' + randomBytes(9).toString('base64url'),
    hash: hashOf(token),
    name: name.trim() || 'Token',
    hint: token.slice(0, PREFIX.length + 4),
    createdAt: new Date().toISOString(),
    userId,
    access: access && access.join(','),
  };
  ctx.db.insert(apiTokens).values(row).run();
  return { id: row.id, name: row.name, hint: row.hint, createdAt: row.createdAt, lastUsedAt: null, token };
}

export function revokeToken(ctx: DbCtx, userId: string, id: string): boolean {
  return ctx.db.delete(apiTokens).where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId))).run().changes > 0;
}

/**
 * Wem das Token aus dem Authorization-Header gehört. Der Vergleich läuft über den
 * Hash in einem eindeutigen Index – die Laufzeit verrät damit nichts über das
 * Token selbst.
 */
export function tokenOf(ctx: DbCtx, header: string | undefined): { user: User; tokenId: string } | null {
  const token = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token?.startsWith(PREFIX)) return null;
  const row = ctx.db.select().from(apiTokens).where(eq(apiTokens.hash, hashOf(token))).get();
  if (!row?.userId) return null;
  ctx.db.update(apiTokens).set({ lastUsedAt: new Date().toISOString() }).where(eq(apiTokens.id, row.id)).run();
  const user = userById(ctx, row.userId);
  return user && { user, tokenId: row.id };
}

export const tokenUser = (ctx: DbCtx, header: string | undefined): User | null => tokenOf(ctx, header)?.user ?? null;
