import type { DbCtx } from './db.js';
import { openSecret, sealSecret } from './secrets.js';
import { sealedFor } from '../shared/sealed.js';
import { textSlots, type TextKind } from '../shared/sealedFields.js';
import { tx } from '../shared/i18n/index.js';

/** Encrypted projects as the server sees them: it stores sealed texts only and refuses readable ones. It has the keys, for everybody who may open the project. */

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

const aboutKey = (projectId: string): string => `project.${projectId}`;

/** The keys to these projects. Also of one that is no longer encrypted: its pictures and files may still need it. */
export function keysOf(ctx: DbCtx, projects: string[]): Record<string, string> {
  const rows = ctx.sqlite.prepare('SELECT project_id AS id, value FROM sealed_key WHERE project_id IN (SELECT value FROM json_each(?))').all(JSON.stringify(projects)) as {
    id: string;
    value: string;
  }[];
  return Object.fromEntries(
    rows.flatMap(({ id, value }) => {
      const key = openSecret(ctx, aboutKey(id), value);
      if (!key) console.error(`The key of project ${id} does not open. Is SERVER_KEY or server.key another one than before?`);
      return key ? [[id, key]] : [];
    }),
  );
}

/** Takes the place of the one from an earlier time. */
export const setProjectKey = (ctx: DbCtx, projectId: string, key: string): void =>
  void ctx.sqlite
    .prepare('INSERT INTO sealed_key (project_id, value) VALUES (?, ?) ON CONFLICT (project_id) DO UPDATE SET value = excluded.value')
    .run(projectId, sealSecret(ctx, aboutKey(projectId), key));
