import { chainCommands, lift, setBlockType, splitBlock, wrapIn } from 'prosemirror-commands';
import { keymap } from 'prosemirror-keymap';
import type { Attrs, Node as PMNode, NodeType, ResolvedPos } from 'prosemirror-model';
import { liftListItem } from 'prosemirror-schema-list';
import { EditorState, Plugin, TextSelection, type Command, type Transaction } from 'prosemirror-state';
import { Decoration, type EditorView } from 'prosemirror-view';
import { CALLOUT, CLOSED, OPEN, TOC, isCallout, linkText, pageHref, pageIdOf, toggleOpen } from '@shared/pageBlocks.js';
import { tx } from '../../../shared/i18n/index.js';
import { inType, toggleList, type EditorEnv } from './plugins.js';
import { schema } from './schema.js';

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
  while (inType(tr.selection.$from, N.list_item) >= 0 && run(liftListItem(N.list_item)));
  while (inType(tr.selection.$from, N.blockquote) >= 0 && run(lift));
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
  const at = (): number => inType(tr.selection.$from, N.list_item);
  const item = at() < 0 ? null : tr.selection.$from.node(at());
  if (item && toggleOpen(item.firstChild?.textContent ?? '') !== null) return false;
  if ((!item || item.attrs['checked'] !== null) && !run(toggleList(N.bullet_list))) return false;
  if (at() < 0) return false;
  tr.insertText(`${OPEN} `, tr.selection.$from.start(at()) + 1);
  return true;
});

/** The list entry the caret is in, else the block of the page. */
const blockAt = ($pos: ResolvedPos): { from: number; to: number } => {
  const depth = Math.max(1, inType($pos, N.list_item));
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

export function insertPageLink(id: string, title: string): Command {
  return (state, dispatch) => {
    const { from, to } = state.selection;
    const link = schema.text(linkText(title) || tx('notes.untitled'), [M.link.create({ href: pageHref(id) })]);
    const tr = state.tr.replaceWith(from, to, [link, schema.text(' ')]);
    dispatch?.(tr.setSelection(TextSelection.create(tr.doc, from + link.nodeSize + 1)).scrollIntoView());
    return true;
  };
}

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

/* ---------------------------------------------------------- Links to pages */

/** The link to a page right before (-1) or behind (1) the caret. It is shown as one piece, so it is also deleted as one. */
function pageLinkBeside($pos: ResolvedPos, dir: -1 | 1): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null;
  $pos.parent.forEach((child, offset) => {
    const from = $pos.start() + offset;
    const to = from + child.nodeSize;
    if (isPageLink(child) && (dir < 0 ? from < $pos.pos && $pos.pos <= to : from <= $pos.pos && $pos.pos < to)) found = { from, to };
  });
  return found;
}

const isPageLink = (n: PMNode): string | null => pageIdOf(String(n.marks.find((m) => m.type === M.link)?.attrs['href'] ?? ''));

const besideLink = (dir: -1 | 1, act: (tr: Transaction, link: { from: number; to: number }) => Transaction): Command => (state, dispatch) => {
  const { $from, empty } = state.selection;
  const link = empty && $from.parent.isTextblock ? pageLinkBeside($from, dir) : null;
  if (!link) return false;
  dispatch?.(act(state.tr, link).scrollIntoView());
  return true;
};
const removeLink = (dir: -1 | 1): Command => besideLink(dir, (tr, l) => tr.delete(l.from, l.to));
const overLink = (dir: -1 | 1): Command => besideLink(dir, (tr, l) => tr.setSelection(TextSelection.create(tr.doc, dir < 0 ? l.from : l.to)));

/* ------------------------------------------------------------- Keys and looks */

export function pageBlocks(): Plugin[] {
  return [
    keymap({
      Enter: enterToggle,
      'Mod-Enter': flipToggle(),
      Backspace: removeLink(-1),
      Delete: chainCommands(removeLink(1)),
      ArrowLeft: overLink(-1),
      ArrowRight: overLink(1),
    }),
    new Plugin({
      props: {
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
      b.style.paddingLeft = `${(h.level - 1) * 16}px`;
      b.onclick = () => view.dom.querySelectorAll('.md-h')[i]?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      nav.append(b);
    });
    return nav;
  };
}

/** How toggles, callouts, the table of contents and links to pages look. */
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
    if (!node.isTextblock) return true;
    node.forEach((child, offset) => {
      const id = isPageLink(child);
      const title = id && env.page(id);
      if (title) out.push(Decoration.inline(pos + 1 + offset, pos + 1 + offset + child.nodeSize, { class: 'page-link', 'data-page': title }));
    });
    return false;
  });
  for (const at of tocs) out.push(Decoration.widget(at, tocDom(headings), { side: -1, key: `toc${JSON.stringify(headings)}`, stopEvent: () => true, ignoreSelection: true }));
  return out;
}
