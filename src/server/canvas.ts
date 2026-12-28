import { canvasItem, type CanvasBody, type CanvasRow } from '../shared/canvas.js';
import { tx } from '../shared/i18n/index.js';
import type { DbCtx } from './db.js';
import { NotFound, storeText } from './repo.js';
import { checkSealed, isSealed } from './sealing.js';

/** The items of the canvas pages, see `src/shared/canvas.ts`. */

type Page = { project_id: string; type: string; desc: string };
function pageOf(ctx: DbCtx, noteId: string): Page {
  const page = ctx.sqlite.prepare('SELECT project_id, type, desc FROM note WHERE id = ?').get(noteId) as Page | undefined;
  if (page?.type !== 'canvas') throw new NotFound();
  return page;
}

export function loadCanvas(ctx: DbCtx, noteId: string): CanvasRow[] {
  pageOf(ctx, noteId);
  return ctx.sqlite.prepare('SELECT id, data FROM canvas_item WHERE note_id = ?').all(noteId) as CanvasRow[];
}

const valid = (data: string): boolean => {
  try {
    return canvasItem.safeParse(JSON.parse(data)).success;
  } catch {
    return false;
  }
};

/** Gives back the page if its words changed. */
export function changeCanvas(ctx: DbCtx, noteId: string, { items, text }: CanvasBody): ReturnType<typeof storeText> | null {
  return ctx.sqlite.transaction(() => {
    const page = pageOf(ctx, noteId);
    const sealed = isSealed(ctx, page.project_id);
    const now = new Date().toISOString();
    // An id from another canvas changes nothing there.
    const put = ctx.sqlite.prepare(
      `INSERT INTO canvas_item (id, note_id, data, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at WHERE note_id = excluded.note_id`,
    );
    const drop = ctx.sqlite.prepare('DELETE FROM canvas_item WHERE id = ? AND note_id = ?');
    for (const { id, data } of items) {
      if (data === null) {
        drop.run(id, noteId);
        continue;
      }
      checkSealed(ctx, page.project_id, 'canvas', { data });
      if (!sealed && !valid(data)) throw new Error(tx('index.invalidRequest'));
      if (!put.run(id, noteId, data, now).changes) throw new Error(tx('index.invalidRequest'));
    }
    if (text !== undefined && text !== page.desc) return storeText(ctx, 'note', noteId, text);
    // The version stays, as with a text that several people write in.
    ctx.sqlite.prepare('UPDATE note SET updated_at = ? WHERE id = ?').run(now, noteId);
    return null;
  })();
}
