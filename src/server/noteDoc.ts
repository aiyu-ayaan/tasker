import * as Y from 'yjs';
import type { DbCtx } from './db.js';
import { storeText, textOf, type TextKind } from './repo.js';
import { bringTogether, write } from '../client/liveText.js';

export type Synced =
  | { gone: true }
  /** `data`: what the live document lacks. `text`: what the page now says. `full`: too long to be stored. */
  | { data: string | null; text: string; full?: true };

/**
 * Brings a page and its live document together. `text` is what the page said when they last
 * were the same; what was written on either side since then is merged. Without a document yet
 * (`state`), it is made from the page.
 */
export function syncText(
  ctx: DbCtx,
  id: string,
  state: string | null,
  text: string | null,
  stored: (kind: TextKind, object: ReturnType<typeof storeText>) => void,
): Synced {
  const found = textOf(ctx, id);
  if (!found) return { gone: true };
  const { kind, desc } = found;

  const doc = new Y.Doc();
  if (state) Y.applyUpdate(doc, Buffer.from(state, 'base64'));
  const before = Y.encodeStateVector(doc);
  const r = bringTogether(doc, state === null ? null : text, desc);
  const answer = (now: string, wrote = r.wrote): Synced => ({
    data: wrote ? Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString('base64') : null,
    text: now,
    ...(r.full ? { full: true } : {}),
  });
  if (r.text === desc) return answer(desc);
  const now = storeText(ctx, kind, id, r.text);
  // Pictures of other projects became copies, so their addresses changed.
  if (now.desc !== r.text) write(doc, now.desc);
  stored(kind, now);
  return answer(now.desc, r.wrote || now.desc !== r.text);
}
