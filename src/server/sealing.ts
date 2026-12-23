import { projectRole } from './access.js';
import type { DbCtx } from './db.js';
import { sealedFor } from '../shared/sealed.js';
import { textSlots, type TextKind } from '../shared/sealedFields.js';
import { tx } from '../shared/i18n/index.js';

/** Encrypted projects as the server sees them: it keeps wrapped keys and sealed texts, and refuses readable ones. */

/** `*`, because migrations are tested on databases from before there was the column. */
export const isSealed = (ctx: DbCtx, projectId: string | null): boolean =>
  !!projectId && (ctx.sqlite.prepare('SELECT * FROM project WHERE id = ?').get(projectId) as { sealed?: number } | undefined)?.sealed === 1;

/**
 * Readable text does not get into an encrypted project, and sealed text not into any other:
 * after encryption was turned off, nobody might have the key any more.
 */
export function checkSealed(ctx: DbCtx, projectId: string | null, kind: TextKind, fields: Record<string, unknown>): void {
  const sealed = isSealed(ctx, projectId);
  if (kind === 'trash') {
    // Words of the server may stand between the sealed ones. What they are made of is checked by itself.
    const has = (s: unknown): boolean => String(s ?? '').includes(`tsk1.${projectId}.`);
    if (sealed ? fields['title'] && !has(fields['title']) : has(fields['title']) || has(fields['where'])) throw new Error(tx(sealed ? 'sealing.needsKey' : 'sealing.notEncrypted'));
    return;
  }
  for (const { value } of textSlots(kind, fields)) {
    if (value === '') continue;
    const by = typeof value === 'string' ? sealedFor(value) : null;
    if (by !== (sealed ? projectId : null)) throw new Error(tx(sealed ? 'sealing.needsKey' : 'sealing.notEncrypted'));
  }
}

/** While a request runs that brings the texts for another project: what has moved. */
let crossed: string[] | null = null;

/** Moving changes the key a text is sealed with. The server cannot do that, so the request has to bring the texts. */
export function checkStays(ctx: DbCtx, id: string, from: string, to: string): void {
  if (from === to || !(isSealed(ctx, from) || isSealed(ctx, to))) return;
  if (!crossed) throw new Error(tx('sealing.cannotMove'));
  crossed.push(id);
}

/** Lets `fn` move items to projects with another key. The caller checks their texts. */
export function crossing<T>(fn: () => T): { result: T; crossed: string[] } {
  crossed = [];
  try {
    return { result: fn(), crossed };
  } finally {
    crossed = null;
  }
}

/* -------------------------------------------------------------------- Keys */

export type Keys = { proof: string | null; keys: Record<string, string> };

export function keysOf(ctx: DbCtx, userId: string): Keys {
  const rows = ctx.sqlite.prepare('SELECT project_id, wrapped FROM project_key WHERE user_id = ?').all(userId) as {
    project_id: string;
    wrapped: string;
  }[];
  return {
    proof: (ctx.sqlite.prepare('SELECT proof FROM account_key WHERE user_id = ?').pluck().get(userId) as string | undefined) ?? null,
    keys: Object.fromEntries(rows.map((r) => [r.project_id, r.wrapped])),
  };
}

const put = (ctx: DbCtx, userId: string, projectId: string, wrapped: string): void =>
  void ctx.sqlite
    .prepare('INSERT INTO project_key (project_id, user_id, wrapped) VALUES (?, ?, ?) ON CONFLICT (project_id, user_id) DO UPDATE SET wrapped = excluded.wrapped')
    .run(projectId, userId, wrapped);

/**
 * Sets the account key. `was` is the proof the device knew. If another device was faster, nothing
 * changes and the answer is `false`: its keys would be lost. Every stored key has to come along,
 * wrapped with the new one, for the same reason.
 */
export const setAccountKey = (ctx: DbCtx, userId: string, was: string | null, next: { proof: string; keys: Record<string, string> }): boolean =>
  ctx.sqlite.transaction(() => {
    const now = keysOf(ctx, userId);
    if (now.proof !== was || Object.keys(now.keys).some((id) => !next.keys[id])) return false;
    ctx.sqlite
      .prepare('INSERT INTO account_key (user_id, proof) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET proof = excluded.proof')
      .run(userId, next.proof);
    for (const [id, wrapped] of Object.entries(next.keys)) if (now.keys[id] || projectRole(ctx, { id: userId }, id)) put(ctx, userId, id, wrapped);
    return true;
  })();

/** `proof`: the account key it was wrapped with. With an old one, nobody could open it any more. */
export const setProjectKey = (ctx: DbCtx, userId: string, projectId: string, proof: string, wrapped: string): boolean =>
  ctx.sqlite.transaction(() => {
    if (keysOf(ctx, userId).proof !== proof) return false;
    put(ctx, userId, projectId, wrapped);
    return true;
  })();
