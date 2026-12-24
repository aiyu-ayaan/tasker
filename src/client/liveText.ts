import * as Y from 'yjs';
import { updateYFragment, yXmlFragmentToProseMirrorRootNode } from 'y-prosemirror';
import { LIVE_FIELD } from '@shared/live.js';
import { mergeText } from '@shared/mergeText.js';
import { parseMarkdown, serializeMarkdown, withTrailingLine } from './design/editor/markdown.js';
import { schema } from './design/editor/schema.js';

/**
 * A page or description as a document that several people can write in, and back to Markdown. The
 * server does it (`noteDoc.ts`), and in encrypted projects one of the clients.
 */

/** As long as `desc` may be in any other request. */
const MAX_TEXT = 200_000;

const parse = (md: string) => withTrailingLine(parseMarkdown(md));
const markdownOf = (doc: Y.Doc): string =>
  serializeMarkdown(yXmlFragmentToProseMirrorRootNode(doc.getXmlFragment(LIVE_FIELD), schema));

export const write = (doc: Y.Doc, md: string): void =>
  doc.transact(() => updateYFragment(doc, doc.getXmlFragment(LIVE_FIELD), parse(md), { mapping: new Map(), isOMark: new Map() }));

/** Brings in what was written in a document that is no more: `base` is what it began with, `mine` how it ended, both as Yjs states. */
export function bringIn(doc: Y.Doc, base: Uint8Array, mine: Uint8Array): void {
  const [before, ours] = [base, mine].map((state) => {
    const old = new Y.Doc();
    Y.applyUpdate(old, state);
    return markdownOf(old);
  }) as [string, string];
  const now = markdownOf(doc);
  const merged = mergeText(before, ours, now).text;
  if (merged !== now) write(doc, merged);
}

/** `text`: what the page says from now on. `wrote`: `doc` was changed. `full`: too long to be stored. */
export type Together = { text: string; wrote: boolean; full: boolean };

/**
 * Brings a page and its document together. `base` is what the page said when they last were the
 * same, `now` what it says; what was written on either side since then is merged. Without a
 * document yet (`base` is `null`), it is made from the page.
 */
export function bringTogether(doc: Y.Doc, base: string | null, now: string): Together {
  if (base === null) {
    write(doc, now);
    return { text: now, wrote: true, full: false };
  }
  const ours = markdownOf(doc);
  const theirs = serializeMarkdown(parse(now));
  // Parsing drops empty paragraphs. Compared with that, an untouched document would look changed and win.
  const before = ours === base ? ours : serializeMarkdown(parse(base));
  const merged = now === base ? ours : mergeText(before, ours, theirs).text;
  const wrote = merged !== ours;
  if (wrote) write(doc, merged);
  // Opening a page must not rewrite Markdown that only looks different.
  if (merged === theirs) return { text: now, wrote, full: false };
  // The base stays, so nothing is lost: as soon as it is short enough, it is stored.
  if (merged.length > MAX_TEXT) return { text: now, wrote, full: true };
  return { text: merged, wrote, full: false };
}
