import { baseKeymap, chainCommands, setBlockType, toggleMark, wrapIn } from 'prosemirror-commands';
import { dropCursor } from 'prosemirror-dropcursor';
import { GapCursor, gapCursor } from 'prosemirror-gapcursor';
import { closeHistory, history, redo, undo } from 'prosemirror-history';
import { InputRule, inputRules, wrappingInputRule } from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import type { Node as PMNode, NodeType, ResolvedPos } from 'prosemirror-model';
import { liftListItem, sinkListItem, splitListItem, wrapInList } from 'prosemirror-schema-list';
import { EditorState, NodeSelection, Plugin, PluginKey, TextSelection, type Command, type Transaction } from 'prosemirror-state';
import { addRowAfter, goToNextCell, isInTable, selectedRect, tableEditing } from 'prosemirror-tables';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { ligatureAt } from '@shared/ligatures.js';
import { termHits } from '@shared/glossary.js';
import { todayStamp } from '@shared/designStats.js';
import { addressesIn, loneAddress } from '@shared/links.js';
import { LIVE_FIELD } from '@shared/live.js';
import { redoCommand, undoCommand, ySyncPlugin, ySyncPluginKey, yUndoPlugin } from 'y-prosemirror';
import type { LiveDoc } from '../../liveSocket.js';
import { blockDecorations, columnAt, equation, equations, liftItem, listItemAt, pageBlocks } from './blocks.js';
import { liveCursors } from './cursors.js';
import { schema } from './schema.js';
import { codeBlocks } from './codeBlocks.js';
import type { EmbedRegistry } from './views.js';
import { tx } from '../../../shared/i18n/index.js';

const N = schema.nodes;
const M = schema.marks;

/** Was die Erweiterungen vom Designbuch wissen müssen – als Abfrage, weil es sich ändert. */
export type EditorEnv = {
  /** Die Glossar-Begriffe des Projekts mit „hat Erklärung“. */
  terms: () => { term: string; defined: boolean }[];
  /** „§3.2“ → feste Nummer des Abschnitts, oder `null`. */
  sectionRef: (num: string) => number | null;
  /** Die Leitfrage für den leeren Abschnitt (T3). */
  guide: () => string;
  /** Strg+K: Link setzen (die schwebende Leiste fragt nach der Adresse). */
  onLink: () => void;
  /** What a link to this page shows now, or `null` if one cannot see the page. */
  page: (id: string) => { title: string; label: string } | null;
  /** The name a person has now, or `null` if they are not in the project. */
  person: (id: string) => string | null;
  /** Where the text of synced pages gets drawn, and whether there is one to show for this page. */
  synced?: { slots: EmbedRegistry; shows: (id: string) => boolean };
  /** The language button of a code block was pressed. */
  onCodeLanguage: (button: HTMLElement, at: () => number | undefined) => void;
  /** Draws what is behind a link that has a line to itself; `null` where none may be asked for. */
  linkCard?: (() => ((url: string) => HTMLElement) | null) | undefined;
};

/* ------------------------------------------------------------- Befehle */

export const inType = ($pos: ResolvedPos, type: NodeType): number => {
  for (let d = $pos.depth; d > 0; d--) if ($pos.node(d).type === type) return d;
  return -1;
};

/** Den Textblock unter der Schreibmarke in eine Frage verwandeln (oder zurück). */
export const toggleQuestion: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if ($from.parent.type === N.question) return setBlockType(N.paragraph)(state, dispatch);
  // Aus einem Listenpunkt wird die Frage erst herausgehoben.
  if (listItemAt($from) >= 0) {
    if (!dispatch) return true;
    let tr = state.tr;
    liftItem(state, (t) => (tr = t));
    const s2 = state.apply(tr);
    setBlockType(N.question)(s2, (t) => t.steps.forEach((s) => tr.step(s)));
    dispatch(tr.scrollIntoView());
    return true;
  }
  return setBlockType(N.question)(state, dispatch);
};

/** Liste ein- und ausschalten; `checked` macht daraus eine Checkliste. */
export function toggleList(type: NodeType, checked: boolean | null = null): Command {
  return (state, dispatch) => {
    const { $from } = state.selection;
    const d = listItemAt($from);
    if (d >= 0) {
      const list = $from.node(d - 1);
      const item = $from.node(d);
      const same = list.type === type && (item.attrs['checked'] === null) === (checked === null);
      if (same) return liftItem(state, dispatch);
      if (!dispatch) return true;
      const tr = state.tr;
      if (list.type !== type) tr.setNodeMarkup($from.before(d - 1), type);
      list.forEach((child, offset) => {
        tr.setNodeMarkup($from.start(d - 1) + offset, null, { ...child.attrs, checked: checked === null ? null : !!child.attrs['checked'] });
      });
      dispatch(tr);
      return true;
    }
    if ($from.parent.type === N.question && !dispatch) return true;
    let base = state;
    let tr = state.tr;
    if ($from.parent.type === N.question) {
      tr.setBlockType($from.pos, $from.pos, N.paragraph);
      base = state.apply(tr);
    }
    let ok = false;
    wrapInList(type)(base, (t) => {
      ok = true;
      t.steps.forEach((s) => tr.step(s));
    });
    if (!ok) return false;
    if (checked !== null && dispatch) {
      const $p = tr.doc.resolve(tr.mapping.map($from.pos));
      const di = inType($p, N.list_item);
      // Several blocks at once become an entry each.
      if (di > 0) tr.doc.nodesBetween($p.pos, Math.max($p.pos, tr.mapping.map(state.selection.to)), (n, pos, parent) => {
        if (parent === $p.node(di - 1)) tr.setNodeMarkup(pos, null, { ...n.attrs, checked: false });
      });
    }
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** Einen Block hinter dem aktuellen einfügen und dahinter eine Zeile lassen (W2). */
export function insertBlock(node: PMNode, select: 'inside' | 'after' = 'after'): Command {
  return (state, dispatch) => {
    if (!dispatch) return true;
    const { $from } = state.selection;
    const tr = state.tr;
    // In a column it goes into the column, else between the blocks of the page.
    const base = Math.max(1, columnAt($from) + 1);
    // Steht man in einer leeren Zeile, ersetzt der Block sie.
    const top = $from.depth >= 1 ? $from.before(base) : 0;
    const topNode = $from.depth >= 1 ? $from.node(base) : null;
    const emptyLine = topNode?.type === N.paragraph && topNode.content.size === 0;
    const at = emptyLine ? top : $from.depth >= 1 ? $from.after(base) : state.doc.content.size;
    if (emptyLine) tr.replaceWith(top, top + topNode!.nodeSize, node);
    else tr.insert(at, node);
    const end = at + node.nodeSize;
    if (end >= tr.doc.content.size || tr.doc.resolve(end).nodeAfter?.type !== N.paragraph) {
      tr.insert(end, N.paragraph.create());
    }
    if (select === 'inside' && node.type === N.table) {
      // In die erste Zelle, ihr Text markiert – Tippen ersetzt ihn.
      const first = node.firstChild?.firstChild;
      tr.setSelection(TextSelection.create(tr.doc, at + 3, at + 3 + (first?.content.size ?? 0)));
    } else if (select === 'inside' && node.isTextblock === false && node.firstChild?.isTextblock) {
      tr.setSelection(TextSelection.create(tr.doc, at + 2));
    } else if (select === 'inside' && node.isTextblock) {
      tr.setSelection(TextSelection.create(tr.doc, at + 1));
    } else {
      tr.setSelection(TextSelection.create(tr.doc, end + 1));
    }
    dispatch(tr.scrollIntoView());
    return true;
  };
}

/** Eine neue Tabelle: Kopf mit zwei Spalten, eine leere Zeile – wie in Beschreibungen. */
export const newTable = (): PMNode =>
  N.table.create(null, [
    N.table_row.create(null, [N.table_header.create(null, schema.text(tx('plugins.column1'))), N.table_header.create(null, schema.text(tx('plugins.column2')))]),
    N.table_row.create(null, [N.table_cell.create(), N.table_cell.create()]),
  ]);

/**
 * In der Zeile darunter weiter – in derselben Spalte oder (`first`) vorn. In
 * der letzten Zeile kommt eine neue dazu.
 */
function rowBelow(first: boolean): Command {
  return (state, dispatch) => {
    if (!isInTable(state)) return false;
    if (!dispatch) return true;
    let tr = state.tr;
    let rect = selectedRect(state);
    if (rect.bottom >= rect.map.height) {
      addRowAfter(state, (t) => (tr = t));
      rect = selectedRect(state.apply(tr));
    }
    const cell = rect.tableStart + rect.map.map[rect.bottom * rect.map.width + (first ? 0 : rect.left)]!;
    dispatch(tr.setSelection(TextSelection.create(tr.doc, cell + 1)).scrollIntoView());
    return true;
  };
}

/** Tab: nächste Zelle, hinter der letzten eine neue Zeile. */
const tabInTable: Command = (state, dispatch) =>
  isInTable(state) && (goToNextCell(1)(state, dispatch) || rowBelow(true)(state, dispatch));

/** In einer Zelle steht nur eine Zeile – Enter geht in die Zelle darunter. */
const enterInTable = rowBelow(false);

export const newDecision = (): PMNode =>
  N.decision.create({ date: todayStamp() }, [N.decision_title.create(), N.decision_why.create()]);

/** Enter in einer Frage: nächste Frage, in einer leeren eine normale Zeile (W3). */
const enterQuestion: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if ($from.parent.type !== N.question || !empty) return false;
  if ($from.parent.content.size === 0) return setBlockType(N.paragraph)(state, dispatch);
  if (!dispatch) return true;
  const tr = state.tr.split($from.pos, 1, [{ type: N.question, attrs: { answer: null } }]);
  dispatch(tr.scrollIntoView());
  return true;
};

/** Enter in einer Entscheidung: vom Titel in die Begründung, aus der Begründung heraus. */
const enterDecision: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if ($from.parent.type === N.decision_title) {
    if (dispatch) dispatch(state.tr.setSelection(TextSelection.create(state.doc, $from.after() + 1)).scrollIntoView());
    return true;
  }
  if ($from.parent.type !== N.decision_why) return false;
  if (!dispatch) return true;
  const after = $from.after(-1 + $from.depth);
  const tr = state.tr;
  const next = state.doc.resolve(after).nodeAfter;
  if (next?.type !== N.paragraph || next.content.size) tr.insert(after, N.paragraph.create());
  tr.setSelection(TextSelection.create(tr.doc, after + 1));
  dispatch(tr.scrollIntoView());
  return true;
};

/** Enter in Listen: der neue Punkt einer Checkliste ist offen; leer verlässt die Liste. */
const enterList: Command = (state, dispatch) => {
  const { $from } = state.selection;
  const d = inType($from, N.list_item);
  if (d < 0) return false;
  const checked = $from.node(d).attrs['checked'];
  return splitListItem(N.list_item, checked === null ? undefined : { checked: false })(state, dispatch);
};

/**
 * Backspace hinter einem Block (W4): die leere Zeile geht, der Block bleibt.
 * Das zweite Backspace wählt den Block aus, das dritte löscht ihn.
 */
const backspaceAfterBlock: Command = (state, dispatch) => {
  const sel = state.selection;
  if (sel instanceof GapCursor) {
    const before = sel.$from.nodeBefore;
    if (!before) return false;
    if (dispatch) dispatch(state.tr.setSelection(NodeSelection.create(state.doc, sel.from - before.nodeSize)));
    return true;
  }
  const { $from, empty } = sel;
  if (!empty || $from.parentOffset !== 0 || $from.depth !== 1) return false;
  const index = $from.index(0);
  if (index === 0) return false;
  const prev = state.doc.child(index - 1);
  const para = $from.parent;
  if (prev.isTextblock) return false;
  if (!dispatch) return true;
  const start = $from.before(1);
  if (para.type === N.paragraph && para.content.size === 0) {
    const tr = state.tr.delete(start, start + para.nodeSize);
    // Hinter einem Block ohne Text steht danach die Lücken-Marke, sonst das Textende.
    const $end = tr.doc.resolve(start);
    const textEnd = TextSelection.findFrom($end, -1, true);
    if (prev.isAtom || !textEnd) {
      // Kein Platz zum Weiterschreiben mehr dahinter? Dann bleibt die Zeile stehen und der Block wird gewählt.
      if (start >= tr.doc.content.size) {
        dispatch(state.tr.setSelection(NodeSelection.create(state.doc, start - prev.nodeSize)));
        return true;
      }
      tr.setSelection(new GapCursor($end));
    } else tr.setSelection(textEnd);
    dispatch(tr.scrollIntoView());
    return true;
  }
  dispatch(state.tr.setSelection(NodeSelection.create(state.doc, start - prev.nodeSize)));
  return true;
};

/**
 * Alt+Pfeil: den Block unter der Schreibmarke (oder alle markierten) mit dem
 * Nachbarn tauschen. In einer Liste wandern die Listenpunkte, sonst die Blöcke
 * des Abschnitts – Fragen, Absätze, Entscheidungen, Einbettungen.
 */
export function moveBlock(dir: -1 | 1): Command {
  return (state, dispatch) => {
    const sel = state.selection;
    const { $from, $to } = sel;
    let depth = 1;
    const dl = inType($from, N.list_item);
    // Below the title of a column its blocks change places, not the columns.
    const body = dl >= 0 && columnAt($from) === dl && $from.index(dl) > 0;
    if (body && $to.depth > dl && $to.node(dl) === $from.node(dl)) depth = dl + 1;
    else if (dl >= 0 && $to.depth >= dl - 1 && $to.node(dl - 1) === $from.node(dl - 1)) depth = dl;
    const pd = depth - 1;
    const parent = $from.node(pd);
    const first = $from.index(pd);
    // Steht das Ende zwischen zwei Blöcken (ausgewählter Block), zählt der davor.
    const last = $to.depth === pd && $to.pos > $from.pos ? $to.index(pd) - 1 : $to.index(pd);
    if (last < first) return false;
    const target = dir < 0 ? first - 1 : last + 1;
    if (target < (depth === dl + 1 && body ? 1 : 0) || target >= parent.childCount) return false;
    if (!dispatch) return true;
    let rangeStart = $from.start(pd);
    for (let i = 0; i < first; i++) rangeStart += parent.child(i).nodeSize;
    let rangeEnd = rangeStart;
    for (let i = first; i <= last; i++) rangeEnd += parent.child(i).nodeSize;
    const other = parent.child(target);
    const tr = state.tr;
    let shift: number;
    if (dir < 0) {
      tr.delete(rangeStart - other.nodeSize, rangeStart);
      tr.insert(rangeEnd - other.nodeSize, other);
      shift = -other.nodeSize;
    } else {
      tr.delete(rangeEnd, rangeEnd + other.nodeSize);
      tr.insert(rangeStart, other);
      shift = other.nodeSize;
    }
    if (sel instanceof NodeSelection) tr.setSelection(NodeSelection.create(tr.doc, sel.from + shift));
    else if (sel instanceof GapCursor) tr.setSelection(new GapCursor(tr.doc.resolve(sel.from + shift)));
    else tr.setSelection(TextSelection.create(tr.doc, sel.anchor + shift, sel.head + shift));
    dispatch(tr.scrollIntoView());
    return true;
  };
}

/** Backspace am Anfang einer Frage macht sie wieder zur Zeile. */
const backspaceQuestion: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || $from.parent.type !== N.question || $from.parentOffset !== 0) return false;
  return setBlockType(N.paragraph)(state, dispatch);
};

/** Ctrl+A inside code takes the code, not the whole page. */
export const selectCode: Command = (state, dispatch) => {
  const { $from, $to } = state.selection;
  if (!$from.parent.type.spec.code || !$from.sameParent($to)) return false;
  dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, $from.start(), $from.end())));
  return true;
};

/** Together with others only one's own steps are undone. */
const together = (alone: Command, live: Command): Command => (state, dispatch, view) =>
  (ySyncPluginKey.getState(state) ? live : alone)(state, dispatch, view);

export function designKeymap(env: EditorEnv): Plugin[] {
  return [
    keymap({
      'Mod-a': selectCode,
      'Mod-z': together(undo, undoCommand),
      'Shift-Mod-z': together(redo, redoCommand),
      'Mod-y': together(redo, redoCommand),
      'Mod-b': toggleMark(M.strong),
      'Mod-i': toggleMark(M.em),
      'Mod-e': toggleMark(M.code),
      'Shift-Mod-x': toggleMark(M.strike),
      'Mod-k': (state) => {
        if (state.selection.empty) return false;
        env.onLink();
        return true;
      },
      Enter: chainCommands(enterInTable, enterQuestion, enterDecision, enterList),
      'Shift-Enter': (state, dispatch) => {
        if (isInTable(state)) return enterInTable(state, dispatch);
        if (state.selection.$from.parent.type.spec.code) return false;
        dispatch?.(state.tr.replaceSelectionWith(N.hard_break.create()).scrollIntoView());
        return true;
      },
      Tab: (state, dispatch) =>
        tabInTable(state, dispatch) || sinkListItem(N.list_item)(state, dispatch) || inType(state.selection.$from, N.list_item) >= 0,
      'Shift-Tab': (state, dispatch) =>
        (isInTable(state) && (goToNextCell(-1)(state, dispatch) || true)) ||
        liftListItem(N.list_item)(state, dispatch) ||
        inType(state.selection.$from, N.list_item) >= 0,
      Backspace: chainCommands(backspaceQuestion, backspaceAfterBlock),
      'Alt-ArrowUp': moveBlock(-1),
      'Alt-ArrowDown': moveBlock(1),
    }),
    keymap(baseKeymap),
  ];
}

/* ------------------------------------------------------- Eingaberegeln */

/** `**fett**`, `*kursiv*`, `` `code` ``, `~~weg~~` beim Tippen. */
function markRule(re: RegExp, mark: (typeof M)[keyof typeof M]): InputRule {
  return new InputRule(re, (state, match, start, end) => {
    const text = match[1];
    if (!text) return null;
    const $start = state.doc.resolve(start);
    if ($start.parent.type.spec.code) return null;
    const lead = match[0].length - match[0].trimStart().length;
    const tr = state.tr.delete(start + lead, end).insertText(text, start + lead);
    tr.addMark(start + lead, start + lead + text.length, mark.create());
    tr.removeStoredMark(mark);
    return tr;
  });
}

const ligatureRule = new InputRule(/(?:←>|<=>|->|<-|=>|\.\.\.| -- )$/, (state, match, start, end) => {
  const $s = state.doc.resolve(start);
  if ($s.parent.type.spec.code || state.doc.rangeHasMark(start, end, M.code)) return null;
  const edit = ligatureAt(match[0], match[0].length);
  if (!edit) return null;
  return state.tr.insertText(edit.text, start + edit.from, end);
});

export function designInputRules(env: EditorEnv): Plugin {
  const checkRule = new InputRule(/^\[( |x|X)?\]\s$/, (state, match, start, end) => {
    const checked = !!match[1]?.trim();
    const $s = state.doc.resolve(start);
    const d = inType($s, N.list_item);
    const tr = state.tr.delete(start, end);
    if (d >= 0) return tr.setNodeMarkup($s.before(d), null, { checked });
    let out: Transaction | null = null;
    const s2 = state.apply(tr);
    wrapInList(N.bullet_list)(s2, (t) => (out = t));
    if (!out) return null;
    const o = out as Transaction;
    o.steps.forEach((s) => tr.step(s));
    const $p = tr.doc.resolve(tr.mapping.map(start));
    const di = inType($p, N.list_item);
    if (di >= 0) tr.setNodeMarkup($p.before(di), null, { checked });
    return tr;
  });

  const questionRule = new InputRule(/^\?\s$/, (state, _m, start, end) => {
    const tr = state.tr.delete(start, end);
    const s2 = state.apply(tr);
    let ok = false;
    toggleQuestion(s2, (t) => {
      ok = true;
      t.steps.forEach((s) => tr.step(s));
    });
    return ok ? tr : null;
  });

  // Eine ausgeschriebene Nummer wird beim Leerzeichen zum festen Verweis (N5).
  const sectionNumRule = new InputRule(/(^|[^\w§])§(\d+(?:\.\d+){0,2}) $/, (state, match, start, end) => {
    const ref = env.sectionRef(match[2]!);
    if (ref === null) return null;
    const from = start + match[1]!.length;
    return state.tr.replaceWith(from, end, [N.ref.create({ n: ref }), schema.text(' ')]);
  });

  return inputRules({
    rules: [
      wrappingInputRule(/^\s*([-+*])\s$/, N.bullet_list),
      wrappingInputRule(/^(\d+)\.\s$/, N.ordered_list, (m) => ({ order: Number(m[1]) }), (m, node) => node.childCount + (node.attrs['order'] as number) === Number(m[1])),
      wrappingInputRule(/^\s*>\s$/, N.blockquote),
      checkRule,
      questionRule,
      sectionNumRule,
      markRule(/(?:^|\s)\*\*([^*\s][^*]*[^*\s]|[^*\s])\*\*$/, M.strong),
      markRule(/(?:^|[^*\w])\*([^*\s][^*]*[^*\s]|[^*\s])\*$/, M.em),
      markRule(/(?:^|\s)`([^`]+)`$/, M.code),
      // $`E=mc^2`$ typed by hand.
      new InputRule(/\$`([^`]+)`\$$/, (state, m, start, end) =>
        state.doc.resolve(start).parent.type.spec.code ? null : state.tr.replaceWith(start, end, equation(m[1]!)).removeStoredMark(M.code),
      ),
      markRule(/(?:^|\s)~~([^~\s][^~]*[^~\s]|[^~\s])~~$/, M.strike),
      ligatureRule,
    ],
  });
}

/* --------------------------------------------- Glossar, Leitfrage, Stellen */

const decoKey = new PluginKey<{ focused: boolean }>('design-deco');
export const isFocused = (state: EditorState): boolean => !!decoKey.getState(state)?.focused;

/** Für Erweiterungen, die neu zeichnen müssen, wenn sich das Glossar ändert. */
export const refreshDecorations = (tr: Transaction): Transaction => tr.setMeta(decoKey, { refresh: true });

function decorate(doc: PMNode, env: EditorEnv, focused: boolean): DecorationSet {
  const decos: Decoration[] = blockDecorations(doc, env);
  const terms = env.terms();
  const names = terms.map((t) => t.term);
  const seen = new Set<string>();
  const card = env.linkCard?.();
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code) return false;
    // Drawn, not stored, like the links themselves.
    if (card) for (const url of loneLinks(node)) decos.push(Decoration.widget(pos + node.nodeSize, () => card(url), { side: -1, key: `card ${url}`, ignoreSelection: true, stopEvent: () => true }));
    // Was kein Text ist (Verweise, Bilder, Umbrüche), zählt als ein Zeichen – wie in ProseMirror.
    let text = '';
    node.forEach((child) => {
      text += child.isText && !child.marks.some((m) => m.type === M.code || m.type === M.link) ? child.text : '￼'.repeat(child.nodeSize);
    });
    // Only drawn as links: the text stays as it was written. No <a>, or typing in it would make a real one.
    for (const a of addressesIn(text)) decos.push(Decoration.inline(pos + 1 + a.from, pos + 1 + a.to, { class: 'address', 'data-url': a.href, role: 'link' }));
    if (names.length) {
      for (const hit of termHits(text, names, seen)) {
        const def = terms.find((t) => t.term === hit.term);
        decos.push(
          Decoration.inline(pos + 1 + hit.from, pos + 1 + hit.to, {
            class: `term${def?.defined ? '' : ' nodef'}`,
            'data-term': hit.term,
          }),
        );
      }
    }
    // Hinter jeder markierten Stelle die Nummer der Aufgabe (U1).
    let open: { ref: number; end: number } | null = null;
    node.forEach((child, offset) => {
      const m = child.marks.find((x) => x.type === M.linked);
      const at = pos + 1 + offset;
      if (open && (!m || m.attrs['ref'] !== open.ref)) {
        decos.push(linkedTag(open.end, open.ref));
        open = null;
      }
      if (m) open = { ref: m.attrs['ref'] as number, end: at + child.nodeSize };
    });
    if (open) {
      const o = open as { ref: number; end: number };
      decos.push(linkedTag(o.end, o.ref));
    }
    return false;
  });
  // Die Leitfrage im leeren Abschnitt (T3) – beim Hineinklicken weg, leer verlassen wieder da.
  if (!focused && doc.childCount === 1 && doc.firstChild?.type === N.paragraph && doc.firstChild.content.size === 0) {
    decos.push(Decoration.node(0, doc.firstChild.nodeSize, { class: 'ph', 'data-ph': env.guide() }));
  }
  return DecorationSet.create(doc, decos);
}

/** The web addresses of the lines that are one link and nothing else. */
export function loneLinks(node: PMNode): string[] {
  if (node.type !== N.paragraph) return [];
  const lines: PMNode[][] = [[]];
  node.forEach((child) => void (child.type === N.hard_break ? lines.push([]) : lines.at(-1)!.push(child)));
  return lines.flatMap((line) => {
    const hrefs = new Set<string>();
    let rest = '';
    for (const child of line) {
      const link = child.marks.find((m) => m.type === M.link)?.attrs['href'] as string | undefined;
      if (link) hrefs.add(link);
      else if (!child.isText || child.marks.some((m) => m.type === M.code)) return [];
      else rest += child.text;
    }
    const url = hrefs.size ? (hrefs.size === 1 && !rest.trim() ? [...hrefs][0]! : null) : loneAddress(rest);
    return url && /^https?:/i.test(url) ? [url] : [];
  });
}

const linkedTag = (pos: number, ref: number): Decoration =>
  Decoration.widget(
    pos,
    () => {
      const s = document.createElement('sup');
      s.className = 'linked-ref';
      s.dataset['ref'] = String(ref);
      s.textContent = `$${ref}`;
      return s;
    },
    { side: -1, key: `l${ref}` },
  );

export function decorationsPlugin(env: EditorEnv): Plugin {
  return new Plugin<{ focused: boolean; set: DecorationSet }>({
    key: decoKey as unknown as PluginKey<{ focused: boolean; set: DecorationSet }>,
    state: {
      init: (_, state) => ({ focused: false, set: decorate(state.doc, env, false) }),
      apply: (tr, prev) => {
        const meta = tr.getMeta(decoKey) as { focused?: boolean; refresh?: boolean } | undefined;
        const focused = meta?.focused ?? prev.focused;
        if (!tr.docChanged && !meta) return prev;
        return { focused, set: decorate(tr.doc, env, focused) };
      },
    },
    props: {
      decorations: (state) => (decoKey.getState(state) as unknown as { set: DecorationSet }).set,
      handleDOMEvents: {
        focus: (view) => {
          view.dispatch(view.state.tr.setMeta(decoKey, { focused: true }));
          return false;
        },
        blur: (view) => {
          view.dispatch(view.state.tr.setMeta(decoKey, { focused: false }));
          return false;
        },
      },
    },
  });
}

/* --------------------------------------------------- Immer eine Zeile am Ende */

/** Am Ende eines Abschnitts steht immer eine Zeile zum Schreiben (W2). */
export const trailingLine = new Plugin({
  appendTransaction: (trs, _old, state) => {
    // What others write is complete with them; if everybody added a line here, there would be hundreds.
    const live = !!ySyncPluginKey.getState(state);
    if (live && !trs.some((t) => t.docChanged && !t.getMeta(ySyncPluginKey))) return null;
    const last = state.doc.lastChild;
    if (last && last.type === N.paragraph) return null;
    // Live, the mark of the last transaction counts for all of them: the edit itself could not be undone.
    const undoable = live && trs.every((t) => t.getMeta('addToHistory') !== false);
    return state.tr.insert(state.doc.content.size, N.paragraph.create()).setMeta('addToHistory', undoable);
  },
});

/**
 * Klick in den Raum unter dem letzten Block: Schreibmarke in die Zeile
 * dahinter (W2). ProseMirror selbst setzt sie dort nicht immer hin.
 */
export const clickBelow = new Plugin({
  props: {
    handleClick: (view, _pos, event) => {
      const box = view.dom.getBoundingClientRect();
      const last = view.dom.lastElementChild?.getBoundingClientRect();
      if (!last || event.clientY <= last.bottom || event.clientY > box.bottom + 40) return false;
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.doc.content.size - 1)));
      view.focus();
      return true;
    },
  },
});

/** A press on the box in front of a checklist entry ticks it. The box is drawn left of the entry itself. */
export const tickBox = new Plugin({
  props: {
    handleDOMEvents: {
      mousedown: (view, event) => {
        const li = event.target instanceof Element ? event.target.closest('li.todo') : null;
        if (!li || event.button !== 0 || event.clientX >= li.getBoundingClientRect().left) return false;
        const $at = view.state.doc.resolve(view.posAtDOM(li, 0));
        for (let d = $at.depth; d > 0; d--) {
          const item = $at.node(d);
          if (item.type !== N.list_item) continue;
          view.dispatch(view.state.tr.setNodeMarkup($at.before(d), null, { ...item.attrs, checked: !item.attrs['checked'] }));
          event.preventDefault();
          return true;
        }
        return false;
      },
    },
  },
});

/** A page that several people write in: its live document, and how that belongs to the editor's. */
export type Together = { page: LiveDoc; mapping: unknown };

export function designPlugins(env: EditorEnv, live?: Together): Plugin[] {
  return [
    // First, so that undoing finds it.
    ...(live ? [ySyncPlugin(live.page.doc.getXmlFragment(LIVE_FIELD), { mapping: live.mapping as never }) as Plugin, yUndoPlugin() as Plugin, liveCursors(live.page)] : []),
    // Zuerst, damit Pfeiltasten und Mehrfachauswahl in Tabellen bei ihr landen.
    tableEditing(),
    designInputRules(env),
    ...pageBlocks(env),
    ...designKeymap(env),
    ...(live ? [] : [history()]),
    gapCursor(),
    dropCursor({ color: 'var(--accent)' }),
    trailingLine,
    clickBelow,
    tickBox,
    decorationsPlugin(env),
    equations,
    codeBlocks(env.onCodeLanguage),
  ];
}

export { wrapIn };

/**
 * Replaces the document but touches only the stretch that differs, so that the
 * caret stays where it is. Not a step for Ctrl+Z, unless it is `ours`: someone else wrote it.
 */
export function applyDoc(view: EditorView, doc: PMNode, ours = false): void {
  const old = view.state.doc;
  const from = old.content.findDiffStart(doc.content);
  const end = old.content.findDiffEnd(doc.content);
  if (from === null || !end) return;
  const overlap = Math.max(0, from - Math.min(end.a, end.b));
  const tr = view.state.tr.replace(from, end.a + overlap, doc.slice(from, end.b + overlap));
  if (tr.doc.eq(doc)) view.dispatch(ours ? closeHistory(tr) : tr.setMeta('addToHistory', false));
  // Live, the state has to stay the one that is connected to the others.
  else if (ours) view.dispatch(closeHistory(view.state.tr.replaceWith(0, old.content.size, doc.content)));
  // The stretch could not be fitted in exactly: take the whole document.
  else view.updateState(EditorState.create({ doc, plugins: view.state.plugins }));
}
