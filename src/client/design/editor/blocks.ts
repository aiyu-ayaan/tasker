import { chainCommands, lift, setBlockType, splitBlock, wrapIn } from 'prosemirror-commands';
import { keymap } from 'prosemirror-keymap';
import { Fragment, Slice, type Attrs, type Node as PMNode, type NodeType, type ResolvedPos } from 'prosemirror-model';
import { liftListItem } from 'prosemirror-schema-list';
import { EditorState, Plugin, Selection, TextSelection, type Command, type Transaction } from 'prosemirror-state';
import { isInTable } from 'prosemirror-tables';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import {
  CALLOUT,
  CLOSED,
  COLUMN,
  OPEN,
  SYNCED,
  TOC,
  fileKind,
  isCallout,
  isColumn,
  isOwnHref,
  linkText,
  pageHref,
  pageIdOf,
  personIdOf,
  signLength,
  toggleOpen,
  toneOf,
} from '@shared/pageBlocks.js';
import { DIAGRAM } from '../../../shared/diagrams.js';
import { fenceOf } from './codeBlocks.js';
import { tx } from '../../../shared/i18n/index.js';
import { inType, insertBlock, isFocused, toggleList, type EditorEnv } from './plugins.js';
import { schema } from './schema.js';
import type { EmbedSlot } from './views.js';

const N = schema.nodes;
const M = schema.marks;

/* ------------------------------------------------------------- Commands */

/** Several commands as one step, each on what the one before left. */
function inOne(state: EditorState, steps: (run: (cmd: Command) => boolean, tr: Transaction) => boolean): Transaction | null {
  const tr = state.tr;
  const run = (cmd: Command): boolean =>
    cmd(EditorState.create({ doc: tr.doc, selection: tr.selection }), (t) => {
      for (const s of t.steps) tr.step(s);
      tr.setSelection(TextSelection.create(tr.doc, t.selection.anchor, t.selection.head));
    });
  return steps(run, tr) ? tr : null;
}

const asCommand = (steps: Parameters<typeof inOne>[1]): Command => (state, dispatch) => {
  const tr = inOne(state, steps);
  if (tr) dispatch?.(tr.scrollIntoView());
  return !!tr;
};

/** Makes the line a paragraph, heading, quote or code, wherever it stands: a list or quote around it is left first. */
const become = (run: (cmd: Command) => boolean, tr: Transaction, type: NodeType, attrs?: Attrs): boolean => {
  while (listItemAt(tr.selection.$from) >= 0 && run(liftItem));
  while (inType(tr.selection.$from, N.blockquote) > Math.max(0, columnAt(tr.selection.$from)) && run(lift));
  if (type === N.blockquote) {
    if (tr.selection.$from.parent.type !== N.paragraph) run(setBlockType(N.paragraph));
    return run(wrapIn(type));
  }
  // It may be one already, and then there is nothing to change.
  return tr.selection.$from.parent.hasMarkup(type, attrs) || run(setBlockType(type, attrs));
};

export const turnInto = (type: NodeType, attrs?: Attrs): Command => asCommand((run, tr) => become(run, tr, type, attrs));

/** A quote with an emoji in front. */
export const makeCallout: Command = asCommand((run, tr) => {
  if (!become(run, tr, N.blockquote)) return false;
  tr.insertText(`${CALLOUT} `, tr.selection.$from.start());
  return true;
});

export const makeToggle: Command = asCommand((run, tr) => {
  const at = (): number => listItemAt(tr.selection.$from);
  const item = at() < 0 ? null : tr.selection.$from.node(at());
  if (item && toggleOpen(item.firstChild?.textContent ?? '') !== null) return false;
  if ((!item || item.attrs['checked'] !== null) && !run(toggleList(N.bullet_list))) return false;
  if (at() < 0) return false;
  tr.insertText(`${OPEN} `, tr.selection.$from.start(at()) + 1);
  return true;
});

/** The list entry the caret is in, else the block of the page or column. In the title of a column it is the column. */
const blockAt = ($pos: ResolvedPos): { from: number; to: number } => {
  const col = columnAt($pos);
  const depth = Math.max(1, listItemAt($pos), col >= 0 && $pos.index(col) > 0 ? col + 1 : col);
  return { from: $pos.before(depth), to: $pos.after(depth) };
};

export const duplicateBlock: Command = (state, dispatch) => {
  const { from, to } = blockAt(state.selection.$from);
  dispatch?.(state.tr.insert(to, state.doc.nodeAt(from)!).scrollIntoView());
  return true;
};

export const deleteBlock: Command = (state, dispatch) => {
  const { from, to } = blockAt(state.selection.$from);
  const tr = state.tr;
  if (to - from === state.doc.content.size) tr.replaceWith(from, to, N.paragraph.create());
  else tr.deleteRange(from, to);
  dispatch?.(tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(from, tr.doc.content.size)))).scrollIntoView());
  return true;
};

const linkNode = (title: string, href: string): PMNode => schema.text(linkText(title) || tx('notes.untitled'), [M.link.create({ href })]);

export const insertPageLink = (id: string, title: string): Command => insertLink(title, pageHref(id));

/** A page, button or person, with a space to go on behind it. */
export function insertLink(title: string, href: string): Command {
  return (state, dispatch) => {
    const { from, to } = state.selection;
    const link = linkNode(title, href);
    const tr = state.tr.replaceWith(from, to, [link, schema.text(' ')]);
    dispatch?.(tr.setSelection(TextSelection.create(tr.doc, from + link.nodeSize + 1)).scrollIntoView());
    return true;
  };
}

/** A link that is a paragraph of its own: a file, or a synced page. */
export const insertLoneLink = (title: string, href: string): Command => insertBlock(N.paragraph.create(null, linkNode(title, href)));
export const insertSynced = (id: string, title: string): Command => insertLoneLink(`${SYNCED} ${title || tx('notes.untitled')}`, pageHref(id));

/** Colours the selection, or without one the whole line; `null` takes the colour away. Real links keep their address. */
export const setColor = (href: string | null): Command => (state, dispatch) => {
  const { $from, empty } = state.selection;
  const from = empty ? $from.start() : state.selection.from;
  // The space that `/` stood behind is not to be coloured.
  const to = empty ? from + $from.parent.textBetween(0, $from.parent.content.size, undefined, '￼').trimEnd().length : state.selection.to;
  const tr = state.tr;
  let first = 0;
  state.doc.nodesBetween(from, to, (node, pos) => {
    // Read back, a coloured sign or `[TOC]` would not be one any more.
    if (node.isTextblock) {
      first = pos + 1 + signLength(node.textContent);
      return !node.type.spec.code && node.textContent !== TOC;
    }
    if (!node.isInline) return true;
    const a = Math.max(from, pos, first);
    const b = Math.min(to, pos + node.nodeSize);
    if (a >= b || (hrefOf(node) && !toneOf(hrefOf(node)))) return false;
    if (href) tr.addMark(a, b, M.link.create({ href }));
    else tr.removeMark(a, b, M.link);
    return false;
  });
  dispatch?.(tr);
  return true;
};

/** Puts a node on a new line below the block at `pos`; a to-do joins the list that is there. */
export function insertBelow(state: EditorState, pos: number, node: PMNode): Transaction {
  const $pos = state.doc.resolve(pos);
  let depth = $pos.depth;
  while (depth > 1 && !$pos.node(depth - 1).canReplaceWith($pos.indexAfter(depth - 1), $pos.indexAfter(depth - 1), node.type)) depth--;
  const at = $pos.after(depth);
  const next = state.doc.nodeAt(at);
  return node.type === N.bullet_list && next?.type === node.type && !isColumns(next) ? state.tr.insert(at + 1, node.firstChild!) : state.tr.insert(at, node);
}

export const newTodo = (text: string): PMNode =>
  N.bullet_list.create(null, N.list_item.create({ checked: false }, N.paragraph.create(null, text ? schema.text(text) : null)));

/* ------------------------------------------------------------- Columns */

const isColumns = (n: PMNode): boolean => {
  if (n.type !== N.bullet_list) return false;
  for (let i = 0; i < n.childCount; i++) if (!isColumn(n.child(i).firstChild!.textContent)) return false;
  return true;
};

/** Depth of the column the position is in, or -1. */
export function columnAt($pos: ResolvedPos): number {
  for (let d = $pos.depth - 1; d > 0; d--) if (isColumns($pos.node(d))) return d + 1;
  return -1;
}

/** Depth of the list entry the position is in, or -1. A column is none, although it is stored as one. */
export const listItemAt = ($pos: ResolvedPos): number => {
  const d = inType($pos, N.list_item);
  return d === columnAt($pos) ? -1 : d;
};

const inColumnTitle = ($pos: ResolvedPos): boolean => {
  const col = columnAt($pos);
  return col > 0 && $pos.depth === col + 1 && $pos.index(col) === 0;
};
const afterSign = ($pos: ResolvedPos): number => Math.min($pos.start() + COLUMN.length + 1, $pos.end());

export const makeColumns = (count: number): Command => (state, dispatch) => {
  const column = (_: unknown, i: number): PMNode =>
    N.list_item.create(null, N.paragraph.create(null, schema.text(`${COLUMN} ${tx('sectionEditor.columnTitle', i + 1)}`)));
  const list = N.bullet_list.create(null, Array.from({ length: count }, column));
  return insertBlock(list)(state, dispatch && ((tr) => {
    // The first title is selected, so that typing replaces it.
    const title = tr.selection.from - 1 - list.nodeSize + 3;
    dispatch(tr.setSelection(TextSelection.create(tr.doc, title + 2, title + list.firstChild!.firstChild!.content.size)));
  }));
};

/** An entry of a list right in a column becomes blocks of the column. Lifted like any other it would be a column itself. */
const leaveListInColumn: Command = (state, dispatch) => {
  const { $from } = state.selection;
  const d = listItemAt($from);
  if (d < 0 || columnAt($from) !== d - 2) return false;
  const list = $from.node(d - 1);
  const at = $from.index(d - 1);
  const part = (from: number, to: number): PMNode[] => (from < to ? [list.copy(Fragment.from(list.content.content.slice(from, to)))] : []);
  const above = part(0, at);
  const start = $from.before(d - 1);
  const tr = state.tr.replaceWith(start, $from.after(d - 1), [...above, ...$from.node(d).content.content, ...part(at + 1, list.childCount)]);
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, start + (above[0]?.nodeSize ?? 0) + $from.pos - $from.start(d))).scrollIntoView());
  return true;
};
export const liftItem: Command = (state, dispatch) => leaveListInColumn(state, dispatch) || liftListItem(N.list_item)(state, dispatch);

/** From the title of a column to a new line below it; blocks go there, the title stays. */
export const belowColumnTitle: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if (!inColumnTitle($from)) return false;
  const tr = state.tr.insert($from.after(), N.paragraph.create());
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, $from.after() + 1)));
  return true;
};

/** Enter goes on inside the column, always: an entry without the sign would end them all. */
const enterColumn: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  const col = columnAt($from);
  if (!empty || col < 0) return false;
  if ($from.depth === col + 1 && ($from.parent.type === N.paragraph || $from.parent.type === N.heading)) return splitBlock(state, dispatch);
  return !$from.parent.content.size && $from.depth === listItemAt($from) + 1 && $from.node(-1).childCount === 1 && leaveListInColumn(state, dispatch);
};

/** Backspace at the beginning of a column makes ordinary text of it. */
const leaveColumn: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || !inColumnTitle($from) || $from.pos > afterSign($from)) return false;
  return asCommand((run, tr) => {
    if (!run(liftListItem(N.list_item))) return false;
    tr.delete(tr.selection.$from.start(), afterSign(tr.selection.$from));
    return true;
  })(state, dispatch);
};

const leftOfColumn: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || !inColumnTitle($from) || $from.pos > afterSign($from)) return false;
  const before = Selection.findFrom(state.doc.resolve($from.before(columnAt($from))), -1);
  if (before) dispatch?.(state.tr.setSelection(before).scrollIntoView());
  return true;
};

/** The sign of a column is not shown, so the caret must not get in front of it either. */
const columns = new Plugin({
  appendTransaction: (_trs, _old, state) => {
    const s = state.selection;
    if (!(s instanceof TextSelection) || !s.$from.sameParent(s.$to) || !inColumnTitle(s.$from)) return null;
    const first = afterSign(s.$from);
    return s.from >= first ? null : state.tr.setSelection(TextSelection.create(state.doc, Math.max(first, s.anchor), Math.max(first, s.head)));
  },
  props: {
    // Markdown drops the space behind the sign of an empty title.
    handleTextInput: (view, from, to, text) => {
      const { $from } = view.state.selection;
      if ($from.parent.textContent !== COLUMN || !inColumnTitle($from)) return false;
      view.dispatch(view.state.tr.insertText(` ${text}`, from, to));
      return true;
    },
  },
});

/* ------------------------------------------------------------- Toggles */

/** The toggle around the caret: where its title begins, and whether it is open. */
function toggleAt($pos: ResolvedPos): { depth: number; start: number; open: boolean } | null {
  for (let depth = $pos.depth; depth > 0; depth--) {
    if ($pos.node(depth).type !== N.list_item) continue;
    const open = toggleOpen($pos.node(depth).firstChild!.textContent);
    if (open !== null) return { depth, start: $pos.start(depth) + 1, open };
  }
  return null;
}

/** Opens or closes a toggle; a caret in what disappears goes to its title. */
export const flipToggle = (at?: number): Command => (state, dispatch) => {
  const t = toggleAt(at === undefined ? state.selection.$from : state.doc.resolve(at));
  if (!t) return false;
  const $title = state.doc.resolve(t.start);
  const tr = state.tr.insertText(t.open ? CLOSED : OPEN, t.start, t.start + 1);
  const { from } = state.selection;
  if (t.open && from > $title.end() && from < $title.after($title.depth - 1)) tr.setSelection(TextSelection.create(tr.doc, $title.end()));
  dispatch?.(tr);
  return true;
};

/** Enter in an open toggle goes on inside it; an empty line there leaves it, as in any list. */
const enterToggle: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  const t = toggleAt($from);
  if (empty && t && !t.open && $from.depth === t.depth + 1 && $from.pos > t.start + 1) {
    // Splitting the entry would hand what is folded away to the new one.
    const rest = $from.parent.content.cut($from.parentOffset);
    const tr = state.tr.insert($from.after(t.depth), N.list_item.create(null, N.paragraph.create(null, rest))).delete($from.pos, $from.end());
    dispatch?.(tr.setSelection(TextSelection.near(tr.doc.resolve(tr.mapping.map($from.after(t.depth), -1)))).scrollIntoView());
    return true;
  }
  if (!empty || !t?.open || $from.depth !== t.depth + 1 || $from.parent.type !== N.paragraph || !$from.parent.content.size) return false;
  // In front of the arrow there is room for an entry above.
  if ($from.pos <= t.start + 1) return false;
  return splitBlock(state, dispatch);
};

/* -------------------------------------------- Links to pages, buttons, persons */

/** The page, button or person right before (-1) or behind (1) the caret. It is shown as one piece, so it is also deleted as one. */
function pieceBeside($pos: ResolvedPos, dir: -1 | 1): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null;
  $pos.parent.forEach((child, offset) => {
    const from = $pos.start() + offset;
    const to = from + child.nodeSize;
    if (isPiece(child) && (dir < 0 ? from < $pos.pos && $pos.pos <= to : from <= $pos.pos && $pos.pos < to)) found = { from, to };
  });
  return found;
}

export const hrefOf = (n: PMNode): string => String(n.marks.find((m) => m.type === M.link)?.attrs['href'] ?? '');
const isPiece = (n: PMNode): boolean => !!pageIdOf(hrefOf(n)) || (isOwnHref(hrefOf(n)) && !/^color:/i.test(hrefOf(n)));

/** The link a paragraph consists of, if there is nothing else in it. */
function loneLink(p: PMNode): PMNode | null {
  const said = p.type === N.paragraph ? p.content.content.filter((n) => !n.isText || n.text!.trim()) : [];
  return said.length === 1 && hrefOf(said[0]!) ? said[0]! : null;
}

/** What is copied takes the titles along that the pages have now. */
const freshTitles = (nodes: Fragment, env: EditorEnv): Fragment =>
  Fragment.from(
    nodes.content.map((n) => {
      if (!n.isText) return n.copy(freshTitles(n.content, env));
      const id = pageIdOf(hrefOf(n));
      const title = id && linkText(env.page(id)?.title ?? '');
      return title ? schema.text(n.text!.startsWith(`${SYNCED} `) ? `${SYNCED} ${title}` : title, n.marks) : n;
    }),
  );

const besideLink = (dir: -1 | 1, act: (tr: Transaction, link: { from: number; to: number }) => Transaction): Command => (state, dispatch) => {
  const { $from, empty } = state.selection;
  const link = empty && $from.parent.isTextblock ? pieceBeside($from, dir) : null;
  if (!link) return false;
  dispatch?.(act(state.tr, link).scrollIntoView());
  return true;
};
const removeLink = (dir: -1 | 1): Command => besideLink(dir, (tr, l) => tr.delete(l.from, l.to));
const overLink = (dir: -1 | 1): Command => besideLink(dir, (tr, l) => tr.setSelection(TextSelection.create(tr.doc, dir < 0 ? l.from : l.to)));

/* ------------------------------------------------------------- Equations */

/** An equation in a line: $`E=mc^2`$ */
export const equation = (tex: string): PMNode[] => [schema.text('$'), schema.text(tex, [M.code.create()]), schema.text('$')];

/** Makes one of the selection; without one there is an `x` to be typed over. */
export const insertEquation: Command = (state, dispatch) => {
  const { from, to } = state.selection;
  const tex = state.doc.textBetween(from, to, ' ').trim() || 'x';
  const tr = state.tr.replaceWith(from, to, equation(tex));
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, from + 1, from + 1 + tex.length)));
  return true;
};

/** Also a diagram: both are drawn from their source. */
type Equation = { from: number; to: number; tex: string; block: boolean; diagram?: boolean };
const found = new WeakMap<PMNode, Equation[]>();

function equationsIn(doc: PMNode): Equation[] {
  const known = found.get(doc);
  if (known) return known;
  const list: Equation[] = [];
  found.set(doc, list);
  doc.descendants((node, pos) => {
    if (node.type === N.code_block && node.attrs['params'] === 'math') list.push({ from: pos, to: pos + node.nodeSize, tex: node.textContent, block: true });
    if (node.type === N.code_block && fenceOf(node.attrs['params'] as string).toLowerCase() === DIAGRAM) list.push({ from: pos, to: pos + node.nodeSize, tex: node.textContent, block: true, diagram: true });
    if (!node.isTextblock) return true;
    node.forEach((child, offset, i) => {
      if (!child.isText || !M.code.isInSet(child.marks) || !i || i + 1 >= node.childCount) return;
      const at = pos + 1 + offset;
      if (node.child(i - 1).text?.endsWith('$') && node.child(i + 1).text?.startsWith('$'))
        list.push({ from: at - 1, to: at + child.nodeSize + 1, tex: child.text!, block: false });
    });
    return false;
  });
  return list;
}

/** What stood at a place last, so that a diagram does not vanish with every letter. */
const lastDrawn = new WeakMap<EditorView, Map<number, string>>();

function equationDom(e: Equation): (view: EditorView, getPos: () => number | undefined) => HTMLElement {
  return (view, getPos) => {
    const el: HTMLElement = document.createElement(e.block ? 'div' : 'span');
    el.className = 'math-out';
    if (!e.tex.trim()) el.textContent = tx(e.diagram ? 'diagrams.empty' : 'sectionEditor.emptyEquation');
    else if (e.diagram) {
      const places = lastDrawn.get(view) ?? new Map<number, string>();
      lastDrawn.set(view, places);
      const before = places.get(e.from);
      void import('./diagram.js').then(async ({ drawDiagram, placeholder }) => {
        placeholder(el, before);
        // While somebody writes, only the pause is drawn.
        if (before) await new Promise((go) => setTimeout(go, 300));
        if (before && !el.isConnected) return;
        const url = await drawDiagram(el, e.tex, before);
        if (url) places.set(e.from, url);
      });
    }
    else {
      el.textContent = e.tex;
      void import('./katex.js').then(
        ({ drawEquation }) => drawEquation(el, e.tex, e.block),
        () => el.classList.add('bad'),
      );
    }
    el.addEventListener('mousedown', (event) => {
      const at = getPos();
      if (!view.editable || event.button || at === undefined) return;
      event.preventDefault();
      // `at` is behind the equation: one step back is the end of its source.
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at - 1)));
      view.focus();
    });
    return el;
  };
}

/** Equations are drawn; where the caret is, the source shows as well. */
export const equations = new Plugin({
  props: {
    decorations: (state) => {
      const all = equationsIn(state.doc);
      if (!all.length) return null;
      const { from, to } = state.selection;
      const here = isFocused(state);
      return DecorationSet.create(
        state.doc,
        all.flatMap((e) => {
          const attrs = { class: here && from <= e.to && to >= e.from ? 'math-src' : 'math-src away' };
          return [
            e.block ? Decoration.node(e.from, e.to, attrs) : Decoration.inline(e.from, e.to, attrs),
            Decoration.widget(e.to, equationDom(e), { side: -1, key: `${e.diagram ? 'diagram' : 'math'}${e.block}${e.tex}`, stopEvent: () => true, ignoreSelection: true }),
          ];
        }),
      );
    },
  },
});

/** The arrow keys go into the source of an equation block, which is hidden until the caret is there. */
const intoEquation = (dir: 'up' | 'down' | 'left' | 'right'): Command => (state, dispatch, view) => {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock || !view?.endOfTextblock(dir)) return false;
  const back = dir === 'up' || dir === 'left';
  // Also out of the first or last entry of a list.
  let d = $from.depth;
  while (d > 1 && (back ? !$from.index(d - 1) : $from.indexAfter(d - 1) === $from.node(d - 1).childCount)) d--;
  const edge = back ? $from.before(d) : $from.after(d);
  const block = equationsIn(state.doc).find((e) => e.block && (back ? e.to : e.from) === edge);
  if (!block) return false;
  dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, back ? block.to - 1 : block.from + 1)).scrollIntoView());
  return true;
};

/* ------------------------------------------------------------- Keys and looks */

const inColumnOnly: Command = (state) => columnAt(state.selection.$from) >= 0 && listItemAt(state.selection.$from) < 0 && !isInTable(state);

export function pageBlocks(env: EditorEnv): Plugin[] {
  return [
    keymap({
      Enter: chainCommands(enterToggle, enterColumn),
      'Mod-Enter': flipToggle(),
      Backspace: chainCommands(removeLink(-1), leaveColumn),
      Delete: chainCommands(removeLink(1)),
      ArrowLeft: chainCommands(overLink(-1), leftOfColumn, intoEquation('left')),
      ArrowRight: chainCommands(overLink(1), intoEquation('right')),
      ArrowUp: intoEquation('up'),
      ArrowDown: intoEquation('down'),
      // A column cannot be put into the one beside it.
      Tab: inColumnOnly,
      'Shift-Tab': chainCommands(inColumnOnly, leaveListInColumn),
    }),
    columns,
    new Plugin({
      props: {
        transformCopied: (slice) => new Slice(freshTitles(slice.content, env), slice.openStart, slice.openEnd),
        handleDOMEvents: {
          mousedown: (view, event) => {
            const arrow = event.target instanceof Element ? event.target.closest('.toggle-arrow') : null;
            if (!arrow || event.button !== 0 || !view.editable) return false;
            event.preventDefault();
            return flipToggle(view.posAtDOM(arrow, 0))(view.state, view.dispatch);
          },
        },
      },
    }),
  ];
}

type Heading = { level: number; text: string };

function tocDom(headings: Heading[]): (view: EditorView) => HTMLElement {
  return (view) => {
    const nav = document.createElement('nav');
    nav.className = 'toc-list';
    nav.contentEditable = 'false';
    nav.setAttribute('aria-label', tx('sectionEditor.toc'));
    if (!headings.length) nav.textContent = tx('sectionEditor.tocEmpty');
    headings.forEach((h, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = h.text;
      b.style.paddingInlineStart = `${(h.level - 1) * 16}px`;
      // Without the headings of synced pages, which are shown inside this one.
      b.onclick = () => [...view.dom.querySelectorAll('.md-h')].filter((el) => el.closest('.pm') === view.dom)[i]?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      nav.append(b);
    });
    return nav;
  };
}

function mediaDom(kind: 'video' | 'audio', src: string): () => HTMLElement {
  return () => {
    const el = document.createElement(kind);
    el.className = 'media-out';
    el.controls = true;
    el.preload = 'metadata';
    el.src = src;
    return el;
  };
}

const slotOf = new WeakMap<Node, EmbedSlot>();

/** How everything looks that is stored as ordinary text. */
export function blockDecorations(doc: PMNode, env: EditorEnv): Decoration[] {
  const out: Decoration[] = [];
  const headings: Heading[] = [];
  const tocs: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type === N.heading) headings.push({ level: node.attrs['level'] as number, text: node.textContent });
    if (node.type === N.blockquote && isCallout(node.textContent)) out.push(Decoration.node(pos, pos + node.nodeSize, { class: 'callout' }));
    if (node.type === N.list_item) {
      const open = toggleOpen(node.firstChild!.textContent);
      if (open !== null) {
        out.push(Decoration.node(pos, pos + node.nodeSize, { class: open ? 'toggle' : 'toggle closed' }));
        out.push(Decoration.inline(pos + 2, pos + 3, { class: 'toggle-arrow', title: tx('sectionEditor.toggleHint') }));
      }
    }
    if (node.type === N.paragraph && node.textContent === TOC) {
      out.push(Decoration.node(pos, pos + node.nodeSize, { class: 'toc-line', 'data-toc': tx('sectionEditor.toc') }));
      tocs.push(pos + node.nodeSize);
    }
    if (isColumns(node)) {
      out.push(Decoration.node(pos, pos + node.nodeSize, { class: 'page-cols' }));
      node.forEach((item, offset) => {
        const title = pos + offset + 3;
        out.push(Decoration.inline(title, title + Math.min(2, item.firstChild!.content.size), { class: 'sign-off' }));
      });
    }
    if (!node.isTextblock) return true;
    const end = pos + node.nodeSize;
    const lone = loneLink(node);
    const kind = lone && fileKind(hrefOf(lone));
    if (kind) out.push(Decoration.node(pos, end, { class: `file-line ${kind}` }));
    if (kind === 'video' || kind === 'audio')
      out.push(Decoration.widget(end, mediaDom(kind, hrefOf(lone!)), { side: -1, key: hrefOf(lone!), stopEvent: () => true, ignoreSelection: true }));
    const synced = lone?.text?.startsWith(`${SYNCED} `) ? pageIdOf(hrefOf(lone)) : null;
    if (synced && env.synced?.shows(synced)) {
      const { slots } = env.synced;
      const draw = (): HTMLElement => {
        const dom = document.createElement('div');
        const slot: EmbedSlot = { dom, kind: 'synced', name: synced, selected: false };
        slotOf.set(dom, slot);
        slots.add(slot);
        return dom;
      };
      const destroy = (dom: Node): void => slots.remove(slotOf.get(dom)!);
      out.push(Decoration.widget(end, draw, { side: -1, key: `synced${synced}`, stopEvent: () => true, ignoreSelection: true, destroy }));
    }
    node.forEach((child, offset) => {
      const page = env.page(pageIdOf(hrefOf(child)) ?? '');
      const person = env.person(personIdOf(hrefOf(child)) ?? '');
      const shown = page ? (synced && env.synced ? `${SYNCED} ` : '') + page.label : person ? `@${person}` : null;
      if (shown) out.push(Decoration.inline(pos + 1 + offset, pos + 1 + offset + child.nodeSize, { class: 'page-link', 'data-page': shown }));
    });
    return false;
  });
  for (const at of tocs) out.push(Decoration.widget(at, tocDom(headings), { side: -1, key: `toc${JSON.stringify(headings)}`, stopEvent: () => true, ignoreSelection: true }));
  return out;
}
