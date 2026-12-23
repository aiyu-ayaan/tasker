import type { StrayFile } from '../shared/sealedFields.js';
import { bytesSealedFor } from '../shared/sealed.js';
import { tx } from '../shared/i18n/index.js';
import { inScope, scopeParams, type Scope } from './access.js';
import type { DbCtx } from './db.js';
import { checkSealed, isSealed } from './sealing.js';

/** Pictures and files of encrypted projects. The server keeps them as they come and says which do not fit their project. */

/** Bytes for an encrypted project have to be sealed for it, and those for any other readable. */
export function checkBytes(ctx: DbCtx, projectId: string, ...all: Uint8Array[]): void {
  const sealed = isSealed(ctx, projectId);
  for (const b of all) {
    if (bytesSealedFor(b) !== (sealed ? projectId : null)) throw new Error(tx(sealed ? 'sealing.needsKey' : 'sealing.notEncrypted'));
  }
}

/** The project a picture or file is in, if what is to replace it fits there. */
export function checkReplacement(ctx: DbCtx, kind: 'image' | 'file', id: string, name: string, ...all: Uint8Array[]): boolean {
  const projectId = ctx.sqlite.prepare(`SELECT project_id FROM ${kind} WHERE id = ?`).pluck().get(id) as string | undefined;
  if (!projectId) return false;
  checkSealed(ctx, projectId, kind, { name });
  checkBytes(ctx, projectId, ...all);
  return true;
}

/** Whether anything is still sealed with a key from before, here or as a copy in another project. */
export const filesNeedKey = (ctx: DbCtx, project: string): boolean =>
  !!ctx.sqlite
    .prepare(
      `SELECT 1 FROM image WHERE sealed = :p OR (project_id = :p AND sealed IS NOT NULL)
       UNION ALL SELECT 1 FROM file WHERE sealed = :p LIMIT 1`,
    )
    .get({ p: project });

/** What still has the wrong key, or none: after encryption was turned on or off, or a move copied a picture. */
export const strayFiles = (ctx: DbCtx, scope: Scope): StrayFile[] =>
  (['image', 'file'] as const).flatMap(
    (kind) =>
      ctx.sqlite
        .prepare(
          `SELECT '${kind}' AS kind, x.id, x.project_id AS projectId, x.name, ${kind === 'file' ? "'/api/files/' || x.id || '.' || x.ext" : "'/api/bilder/' || x.id"} AS url
             FROM ${kind} x JOIN project p ON p.id = x.project_id
            WHERE x.sealed IS NOT CASE p.sealed WHEN 1 THEN p.id END AND ${inScope('x.project_id')}`,
        )
        .all(scopeParams(scope)) as StrayFile[],
  );
