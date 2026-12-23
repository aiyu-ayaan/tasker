import * as Y from 'yjs';
import { updateYFragment, yXmlFragmentToProseMirrorRootNode } from 'y-prosemirror';
import type { DbCtx } from './db.js';
import { storeNoteText } from './repo.js';
import { parseMarkdown, serializeMarkdown, withTrailingLine } from '../client/design/editor/markdown.js';
import { schema } from '../client/design/editor/schema.js';
import { LIVE_FIELD } from '../shared/live.js';
import { mergeText } from '../shared/mergeText.js';
import type { Note } from '../shared/model.js';

/** A page as a document that several people can write in, and back to Markdown. */

/** As long as `desc` may be in any other request. */
const MAX_TEXT = 200_000;

const parse = (md: string) => withTrailingLine(parseMarkdown(md));
const markdownOf = (doc: Y.Doc): string =>
  serializeMarkdown(yXmlFragmentToProseMirrorRootNode(doc.getXmlFragment(LIVE_FIELD), schema));
const write = (doc: Y.Doc, md: string): void =>
  doc.transact(() => updateYFragment(doc, doc.getXmlFragment(LIVE_FIELD), parse(md), { mapping: new Map(), isOMark: new Map() }));

export type Synced =
  | { gone: true }
  /** `data`: what the live document lacks. `text`: what the page now says. `full`: too long to be stored. */
  | { data: string | null; text: string; full?: true };

/**
 * Brings a page and its live document together. `text` is what the page said when they last
 * were the same; what was written on either side since then is merged. Without a document yet
 * (`state`), it is made from the page.
 */
export function syncNote(
  ctx: DbCtx,
  id: string,
  state: string | null,
  text: string | null,
  stored: (note: Note) => void,
): Synced {
  const desc = ctx.sqlite.prepare('SELECT desc FROM note WHERE id = ?').pluck().get(id) as string | undefined;
  if (desc === undefined) return { gone: true };

  const doc = new Y.Doc();
  if (state) Y.applyUpdate(doc, Buffer.from(state, 'base64'));
  const before = Y.encodeStateVector(doc);
  const answer = (now: string, full = false): Synced => {
    const after = Y.encodeStateAsUpdate(doc, before);
    const changed = !Buffer.from(before).equals(Y.encodeStateVector(doc)) || wrote;
    return { data: changed ? Buffer.from(after).toString('base64') : null, text: now, ...(full ? { full } : {}) };
  };
  let wrote = false;
  const set = (md: string): void => {
    write(doc, md);
    wrote = true;
  };
  if (state === null || text === null) {
    set(desc);
    return answer(desc);
  }

  const ours = markdownOf(doc);
  const theirs = serializeMarkdown(parse(desc));
  // Parsing drops empty paragraphs. Compared with that, an untouched document would look changed and win.
  const base = ours === text ? ours : serializeMarkdown(parse(text));
  const merged = desc === text ? ours : mergeText(base, ours, theirs).text;
  if (merged !== ours) set(merged);
  // Opening a page must not rewrite Markdown that only looks different.
  if (merged === theirs) return answer(desc);
  // The base stays, so nothing is lost: as soon as it is short enough, it is stored.
  if (merged.length > MAX_TEXT) return answer(desc === text ? text : desc, true);
  const note = storeNoteText(ctx, id, merged);
  // Pictures of other projects became copies, so their addresses changed.
  if (note.desc !== merged) set(note.desc);
  stored(note);
  return answer(note.desc);
}
