import { Fragment, Slice, type Node as PMNode } from 'prosemirror-model';
import { TextSelection, type EditorState, type Transaction } from 'prosemirror-state';
import { decode, encode } from './cursors.js';
import { parseMarkdown, serializeMarkdown } from './markdown.js';
import { schema } from './schema.js';

/** What the AI gets of a text, and how its answer comes back into it. */

const N = schema.nodes;
/** Holds one line, so an answer becomes one too. */
const ONE_LINE = new Set([N.table_cell, N.table_header, N.decision_title, N.decision_why]);

const markdownOf = (doc: PMNode, from: number, to: number): string => serializeMarkdown(doc.cut(from, to)).trim();

/** A place in the text that moves along while others, or oneself, go on writing. */
export type Spot = { from: number; to: number; live: [string, string] | null; markdown: string };

export function spotOf(state: EditorState): Spot {
  const { from, to } = state.selection;
  const [a, b] = [encode(state, from), encode(state, to)];
  return { from, to, live: a !== null && b !== null ? [a, b] : null, markdown: from === to ? '' : markdownOf(state.doc, from, to) };
}

/** To be called for every change. In a live text positions do not survive a change by others, so there the letters count. */
export const moved = (spot: Spot, tr: Transaction): Spot => ({ ...spot, from: tr.mapping.map(spot.from, 1), to: tr.mapping.map(spot.to, -1) });

const now = (state: EditorState, spot: Spot): { from: number; to: number } | null => {
  const [from, to] = spot.live ? spot.live.map((c) => decode(state, c)) : [spot.from, spot.to];
  return typeof from === 'number' && typeof to === 'number' && from >= 0 && from <= to && to <= state.doc.content.size ? { from, to } : null;
};

const isCode = (state: EditorState): boolean => !!state.selection.$from.parent.type.spec.code;

/** What the panel offers. An answer about code is about it and does not take its place. */
export const modeOf = (state: EditorState): 'page' | 'code' | 'selection' => (state.selection.empty ? 'page' : isCode(state) ? 'code' : 'selection');

/** The page as a whole, or up to where it goes on. */
export const pageText = (state: EditorState, spot: Spot, upToHere: boolean): string =>
  markdownOf(state.doc, 0, upToHere ? (now(state, spot)?.to ?? state.doc.content.size) : state.doc.content.size);

const linesIn = (doc: PMNode): PMNode[] => {
  const out: PMNode[] = [];
  doc.descendants((n) => {
    if (!n.isTextblock) return true;
    if (n.content.size) out.push(n);
    return false;
  });
  return out;
};

/** `null`: what was selected is gone, or somebody has changed it. Their words are not written over. */
export function replaceWith(state: EditorState, spot: Spot, answer: string): Transaction | null {
  const at = now(state, spot);
  if (!at || at.from === at.to || markdownOf(state.doc, at.from, at.to) !== spot.markdown) return null;
  const [$from, $to] = [state.doc.resolve(at.from), state.doc.resolve(at.to)];
  const same = $from.sameParent($to);
  const oneLine = ONE_LINE.has($from.parent.type) || ONE_LINE.has($to.parent.type);
  // From one cell into another: there is no one place for it.
  if (oneLine && !same) return null;
  const doc = parseMarkdown(answer);
  const lines = linesIn(doc);
  if (!lines.length) return null;
  // One line for a part of one line: the paragraph, heading or list item around it stays what it is.
  if (oneLine || (same && lines.length === 1 && !lines[0]!.type.spec.code)) {
    const inline = lines.reduce((all, n, i) => (i ? all.append(Fragment.from(schema.text(' '))) : all).append(n.content), Fragment.empty);
    return state.tr.replaceWith(at.from, at.to, inline).scrollIntoView();
  }
  return state.tr.replaceRange(at.from, at.to, Slice.maxOpen(doc.content)).scrollIntoView();
}

/** Below the block it was asked for, or in place of the empty line somebody stood in. */
export function insertAnswer(state: EditorState, spot: Spot, answer: string): Transaction {
  const { content } = parseMarkdown(answer);
  const to = now(state, spot)?.to ?? state.doc.content.size;
  const $to = state.doc.resolve(to);
  const block = $to.depth ? $to.node(1) : null;
  const empty = block?.type === N.paragraph && !block.content.size;
  const at = empty ? $to.before(1) : $to.depth ? $to.after(1) : to;
  const tr = empty ? state.tr.replaceWith(at, $to.after(1), content) : state.tr.insert(at, content);
  return tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(at + content.size, tr.doc.content.size)), -1)).scrollIntoView();
}
