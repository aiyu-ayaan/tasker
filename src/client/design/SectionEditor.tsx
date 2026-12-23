import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { toggleMark } from 'prosemirror-commands';
import { EditorState, TextSelection, type Command, type Transaction } from 'prosemirror-state';
import { addColumnAfter, addRowAfter, deleteColumn, deleteRow, isInTable } from 'prosemirror-tables';
import { EditorView } from 'prosemirror-view';
import { guideQuestion } from '@shared/design.js';
import { implicitStatus } from '@shared/parentStatus.js';
import { TOC, linkText, searchPages } from '@shared/pageBlocks.js';
import { todayStamp } from '@shared/designStats.js';
import { mergeText } from '@shared/mergeText.js';
import type { Catalog } from '@shared/model.js';
import { mayEdit, pageAlone, useStore } from '../store.js';
import { useDrag } from '../ui/dnd.js';
import { useDictation } from '../ui/dictation.js';
import { DrawingEmbed, useDrawings } from '../ui/Drawings.js';
import { noteTitle } from '../ui/NotesNav.js';
import { TOOL_ICON } from '../ui/icons.js';
import { useUpload } from '../ui/imageDrop.js';
import { refLabel, refResolver, searchRefs, type RefTarget } from '../ui/refs.js';
import { imageUrl } from '../api.js';
import { CatalogBlock, NEW_CATALOG_COLUMNS } from './Catalog.js';
import { createDesign, type Book } from './data.js';
import { parseMarkdown, serializeMarkdown, withTrailingLine } from './editor/markdown.js';
import {
  applyDoc,
  designPlugins,
  insertBlock,
  moveBlock,
  newDecision,
  newTable,
  refreshDecorations,
  toggleList,
  toggleQuestion,
  type EditorEnv,
} from './editor/plugins.js';
import { deleteBlock, duplicateBlock, insertPageLink, makeCallout, makeToggle, turnInto } from './editor/blocks.js';
import { schema } from './editor/schema.js';
import { initProseMirrorDoc, ySyncPluginKey } from 'y-prosemirror';
import { LIVE_FIELD } from '@shared/live.js';
import type { LivePage } from '../live.js';
import { DecisionView, EmbedRegistry, EmbedView, QuestionView, RefView, type RefLook } from './editor/views.js';
import { tx } from '../../shared/i18n/index.js';

const N = schema.nodes;
const M = schema.marks;

/** Wie lange nach dem letzten Tastendruck gespeichert wird. */
const SAVE_MS = 700;

/** Neu angelegte Aufgaben blinken kurz in der Liste (U5). */
export const freshTasks = new Map<string, number>();

/** Die Befehle im `/`-Menü (W9): wie in Beschreibungen, dazu Entscheidung, Katalog, Zeichnung. */
type Slash = { id: string; group: 'blocks' | 'insert' | 'line'; label: string; hint: string; keywords: string[]; inline?: boolean };
const SLASH: Slash[] = [
  { id: 'text', group: 'blocks', label: tx('sectionEditor.plainText'), hint: '', keywords: ['text', 'paragraph', 'plain'] },
  { id: 'h1', group: 'blocks', label: tx('sectionEditor.heading1'), hint: '#', keywords: ['h1', 'heading', 'title'] },
  { id: 'h2', group: 'blocks', label: tx('sectionEditor.heading2'), hint: '##', keywords: ['h2', 'heading', 'subtitle'] },
  { id: 'h3', group: 'blocks', label: tx('sectionEditor.heading3'), hint: '###', keywords: ['h3', 'heading'] },
  { id: 'list', group: 'blocks', label: tx('sectionEditor.bulletedList'), hint: '-', keywords: ['list', 'bullet', 'points', 'ul'] },
  { id: 'olist', group: 'blocks', label: tx('sectionEditor.numberedList'), hint: '1.', keywords: ['list', 'number', 'ordered', 'ol'] },
  { id: 'todo', group: 'blocks', label: tx('sectionEditor.todolist'), hint: '[ ]', keywords: ['todo', 'checklist', 'checkbox', 'tasks'] },
  { id: 'toggle', group: 'blocks', label: tx('sectionEditor.toggleList'), hint: '▾', keywords: ['toggle', 'fold', 'collapse', 'details'] },
  { id: 'quote', group: 'blocks', label: tx('sectionEditor.quote'), hint: '>', keywords: ['quote', 'cite', 'blockquote'] },
  { id: 'callout', group: 'blocks', label: tx('sectionEditor.callout'), hint: '💡', keywords: ['callout', 'info', 'tip', 'warning', 'box'] },
  { id: 'code', group: 'blocks', label: tx('sectionEditor.codeBlock'), hint: '```', keywords: ['code', 'snippet', 'pre'] },
  { id: 'question', group: 'blocks', label: tx('sectionEditor.openQuestion'), hint: '?', keywords: ['unclear', 'open', 'question'] },
  { id: 'pagelink', group: 'insert', label: tx('sectionEditor.linkToPage'), hint: '[[', keywords: ['page', 'link', 'mention'], inline: true },
  { id: 'page', group: 'insert', label: tx('sectionEditor.subpage'), hint: '', keywords: ['page', 'subpage', 'note', 'new'], inline: true },
  { id: 'ref', group: 'insert', label: tx('sectionEditor.taskLink'), hint: '$', keywords: ['task', 'link', 'mention', 'reference'], inline: true },
  { id: 'section', group: 'insert', label: tx('sectionEditor.sectionLink'), hint: '§', keywords: ['section', 'link', 'reference'], inline: true },
  { id: 'link', group: 'insert', label: tx('sectionEditor.webLink'), hint: '', keywords: ['link', 'url', 'web', 'bookmark', 'embed'], inline: true },
  { id: 'date', group: 'insert', label: tx('sectionEditor.todaysDate'), hint: '', keywords: ['date', 'today', 'now'], inline: true },
  { id: 'image', group: 'insert', label: tx('sectionEditor.image'), hint: '', keywords: ['image', 'picture', 'photo', 'upload', 'media'] },
  { id: 'table', group: 'insert', label: tx('sectionEditor.table'), hint: '', keywords: ['table', 'columns', 'rows'] },
  { id: 'divider', group: 'insert', label: tx('sectionEditor.divider'), hint: '---', keywords: ['divider', 'line', 'separator', 'rule', 'hr'] },
  { id: 'toc', group: 'insert', label: tx('sectionEditor.toc'), hint: '', keywords: ['toc', 'contents', 'outline'] },
  { id: 'decision', group: 'insert', label: tx('sectionEditor.decision'), hint: '', keywords: ['decision', 'resolution'] },
  { id: 'catalog', group: 'insert', label: tx('sectionEditor.catalog'), hint: '', keywords: ['catalog', 'table', 'enemies', 'list'] },
  { id: 'draw', group: 'insert', label: tx('sectionEditor.drawing'), hint: '', keywords: ['drawing', 'sketch', 'excalidraw', 'draw'] },
  { id: 'task', group: 'line', label: tx('sectionEditor.lineToTask'), hint: '', keywords: ['task', 'create', 'turn'] },
  { id: 'duplicate', group: 'line', label: tx('sectionEditor.duplicate'), hint: '', keywords: ['duplicate', 'copy'] },
  { id: 'up', group: 'line', label: tx('sectionEditor.moveUp'), hint: 'Alt ↑', keywords: ['move', 'up'] },
  { id: 'down', group: 'line', label: tx('sectionEditor.moveDown'), hint: 'Alt ↓', keywords: ['move', 'down'] },
  { id: 'delete', group: 'line', label: tx('sectionEditor.deleteBlock'), hint: '', keywords: ['delete', 'remove'] },
];
const GROUP = { blocks: tx('sectionEditor.groupBlocks'), insert: tx('sectionEditor.insert'), line: tx('sectionEditor.groupLine') };
/** Catalogs and drawings hang on a section; subpages exist only in notes. */
const HIDDEN = { task: ['page'], note: ['catalog', 'draw'] };
/** In a cell or a decision stands one line, so only what fits into a line is offered there. */
const ONE_LINE = new Set([N.table_cell, N.table_header, N.decision_title, N.decision_why]);

/** An entry of the page picker; without `id` the page is still to be created. */
type PagePick = { id: string | null; title: string; label: string; where: string };

/** What is being written: a section of the design book, or a page of the notes. */
export type EditorPage = {
  kind: 'task' | 'note';
  id: string;
  projectId: string;
  title: string;
  desc: string;
  version: number;
  /** The number in the outline; notes have none. */
  num: string;
};

type Menu =
  | { kind: 'slash'; from: number; to: number; items: Slash[] }
  | { kind: 'page'; from: number; to: number; items: PagePick[] }
  | { kind: 'ref' | 'sec'; from: number; to: number; items: RefTarget[] };

type Bubble = { left: number; top: number; text: string; link: boolean };

/** Ein Katalogname, der im Projekt noch frei ist. */
const freeName = (catalogs: Catalog[], base = tx('sectionEditor.catalog')): string => {
  const taken = new Set(catalogs.map((c) => c.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
};

/** Keeps the chosen entry in sight while the arrow keys run through the list. */
const showActive = (el: HTMLElement | null): void => el?.scrollIntoView({ block: 'nearest' });

export function SectionEditor({
  page,
  book,
  reading,
  onJump,
  onAddTerm,
  onNewPage,
  live = null,
  addRef,
}: {
  page: EditorPage;
  book: Book;
  reading: boolean;
  /** Zu einem Abschnitt im Designbuch springen. */
  onJump: (id: string) => void;
  /** „Ins Glossar“ aus der Markierung (L4). */
  onAddTerm?: (text: string) => void;
  /** Notes only: create a subpage from the `/` menu; the id it got, or `null` if that failed. */
  onNewPage?: (title: string) => Promise<string | null>;
  /** Notes only: the page as others write in it too. Without `doc` its text is still on the way. */
  live?: LivePage | null;
  /** Filled in here: puts a link to a task at the end of the text. */
  addRef?: React.RefObject<((ref: number) => void) | null>;
}) {
  const ws = useStore((s) => s.ws);
  const notes = useStore((s) => s.boot?.notes);
  const stubs = useStore((s) => s.boot?.refStubs);
  const patch = useStore((s) => s.patch);
  /** The live server takes care of saving and merging. */
  const together = useStore((s) => page.kind === 'note' && !!s.boot?.live);
  const lookingOnly = useStore((s) => !mayEdit(s, page.projectId, page.kind === 'note' ? 'notes' : 'all'));
  const locked = lookingOnly || (together && !live?.canWrite);
  const lockedNow = useRef(locked);
  lockedNow.current = locked;
  /** The text of somebody else is on its way into the editor. */
  const absorbing = useRef(false);
  const caret = useRef<number | null>(null);
  const canUpload = useStore((s) => mayEdit(s, page.projectId) && !pageAlone(s));
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  /** The text the server is known to have, its version, and whether a save is under way. */
  const saved = useRef('');
  const seen = useRef(0);
  const sending = useRef<Promise<void> | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const registry = useMemo(() => new EmbedRegistry(), []);
  const slots = useSyncExternalStore(registry.subscribe, registry.get);
  const drawings = useDrawings({ kind: 'task', id: page.id }, page.desc);
  const gddFolder = useStore((s) => s.settings.designImageFolder);
  const uploader = useUpload(page.projectId, { top: gddFolder });
  const file = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [active, setActive] = useState(0);
  const [menuPos, setMenuPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const dismissed = useRef<number | null>(null);
  const [bubble, setBubble] = useState<Bubble | null>(null);
  const [href, setHref] = useState('');
  const [focused, setFocused] = useState(false);
  // Steht die Schreibmarke in einer Tabelle, zeigt die Leiste Zeilen und Spalten.
  const [inTable, setInTable] = useState(false);

  // Was die Erweiterungen nachschlagen, immer zum neuesten Stand.
  const latest = useRef({ book, ws, stubs, page, notes, canUpload, onNewPage });
  latest.current = { book, ws, stubs, page, notes, canUpload, onNewPage };

  const resolve = (n: number): RefTarget | null => {
    const l = latest.current;
    return l.ws ? refResolver(l.ws, l.stubs)(n) : null;
  };
  const look: RefLook = (n) => {
    const t = resolve(n);
    if (!t) return { label: `$${n}`, className: 'ref missing', title: tx('sectionEditor.doesNotExistAnymoreDeleted', n) };
    const task = t.kind === 'task' && !t.section && !t.archived ? latest.current.ws?.task(t.id) : null;
    const status = task && latest.current.ws ? ` st-${implicitStatus(latest.current.ws, task) ?? task.status}` : '';
    const cls = `ref${status}${t.section ? ' sec-ref' : ''}${t.done ? ' done' : ''}${t.archived || t.dropped ? ' gone' : ''}`;
    return {
      label: refLabel(t),
      className: cls,
      title: tx('sectionEditor.clickToOpen', n, t.archived ? tx('common.suffixArchived') : '', t.dropped ? tx('common.suffixDiscarded') : '', t.done ? tx('common.suffixDone') : ''),
    };
  };

  const env: EditorEnv = {
    terms: () => latest.current.book.terms.filter((t) => t.term.trim()).map((t) => ({ term: t.term, defined: !!t.desc.trim() })),
    sectionRef: (num) => latest.current.book.sections.find((s) => s.num === num)?.task.ref ?? null,
    guide: () => (latest.current.page.kind === 'note' ? tx('sectionEditor.noteGuide') : guideQuestion(latest.current.page.title)),
    onLink: () => {
      setHref('');
      setBubble((b) => (b ? { ...b, link: true } : b));
    },
    page: (id) => {
      const n = latest.current.notes?.find((x) => x.id === id);
      return n ? `${n.icon || '📄'} ${noteTitle(n)}` : null;
    },
  };

  /* ------------------------------------------------------------ Speichern */

  const flush = (): void => {
    if (together) return;
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const v = view.current;
    if (!v) return;
    const md = serializeMarkdown(v.state.doc);
    // While a save is under way the next one waits: it needs the new version.
    if (md === saved.current || sending.current) return;
    sending.current = patch(page.kind, page.id, { desc: md }).then((ok) => {
      sending.current = null;
      if (ok) saved.current = md;
      const absorbed = absorb();
      // The store reports every conflict; one that could be merged is none.
      if (!ok && absorbed === 'merged') useStore.getState().say(null);
      // Typed on in the meantime, or merged with another device: save again.
      if (ok || absorbed) schedule();
    });
  };
  const schedule = (): void => {
    if (together) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, SAVE_MS);
  };

  /**
   * Takes over what another device (or undo, or MCP) wrote, even while someone
   * types here: unsaved changes of ours stay and are merged with it.
   */
  const absorb = (): 'merged' | 'lost' | null => {
    const v = view.current;
    const boot = useStore.getState().boot;
    const now = (page.kind === 'note' ? boot?.notes : boot?.tasks)?.find((x) => x.id === page.id);
    // An older version is a reload that was overtaken by our own save.
    if (together || !v || !now || sending.current || now.version < seen.current) return null;
    seen.current = now.version;
    const theirs = serializeMarkdown(withTrailingLine(parseMarkdown(now.desc)));
    if (theirs === saved.current) return null;
    const ours = serializeMarkdown(v.state.doc);
    const { text, lost } = mergeText(saved.current, ours, theirs);
    saved.current = theirs;
    if (text !== ours) {
      absorbing.current = true;
      applyDoc(v, withTrailingLine(parseMarkdown(text)));
      absorbing.current = false;
    }
    if (lost) useStore.getState().say(tx('sectionEditor.sameSpotChanged'));
    return lost ? 'lost' : 'merged';
  };

  /* -------------------------------------------------------- Menüs am Cursor */

  const readMenu = (state: EditorState): void => {
    const { $from, empty } = state.selection;
    if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code) {
      setMenu(null);
      return;
    }
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
    let next: Menu | null = null;
    const slash = /(?:^|\s)\/((?:[\p{L}\d][\p{L}\d ]{0,20})?)$/u.exec(before);
    const bracket = /(?:^|[^!])\[\[([^\[\]\n￼]{0,60})$/.exec(before);
    const dollar = /(^|[^\w$])\$([^\s$￼]{0,40})$/.exec(before);
    const para = /(^|[^\w§])§([^\s§￼]{0,40})$/.exec(before);
    const l = latest.current;
    if (slash) {
      const q = (slash[1] ?? '').toLowerCase();
      const away = new Set([
        ...HIDDEN[l.page.kind],
        ...(l.onNewPage ? [] : ['page']),
        ...(l.canUpload ? [] : ['image']),
        // There has to be something to make a task of.
        ...($from.parent.textContent.trim() === `/${slash[1]}`.trim() ? ['task'] : []),
      ]);
      const items = SLASH.filter((c) => !away.has(c.id) && (c.inline || !ONE_LINE.has($from.parent.type))).filter(
        (c) => !q || c.label.toLowerCase().includes(q) || c.keywords.some((k) => k.startsWith(q)),
      );
      next = { kind: 'slash', from: $from.pos - q.length - 1, to: $from.pos, items };
    } else if (bracket) {
      const q = bracket[1] ?? '';
      const items: PagePick[] = searchPages(l.notes ?? [], q, l.page.projectId, l.page.id).map((n) => ({
        id: n.id,
        title: noteTitle(n),
        label: `${n.icon || '📄'} ${noteTitle(n)}`,
        where: n.projectId === l.page.projectId ? '' : (l.ws?.project(n.projectId)?.name ?? ''),
      }));
      if (q.trim() && l.onNewPage) items.push({ id: null, title: q.trim(), label: tx('sectionEditor.newPage', q.trim()), where: '' });
      next = { kind: 'page', from: $from.pos - q.length - 2, to: $from.pos, items };
    } else if (dollar && l.ws) {
      const q = dollar[2] ?? '';
      next = { kind: 'ref', from: $from.pos - q.length - 1, to: $from.pos, items: searchRefs(l.ws, q, l.page.projectId, l.page.id) };
    } else if (para && l.ws) {
      const q = para[2] ?? '';
      next = { kind: 'sec', from: $from.pos - q.length - 1, to: $from.pos, items: searchRefs(l.ws, q, l.page.projectId, l.page.id, true) };
    }
    if (next && dismissed.current === next.from) next = null;
    if (!next || next.from !== dismissed.current) dismissed.current = null;
    if (next && !next.items.length) next = null;
    setMenu((m) => {
      if (m?.from !== next?.from || m?.to !== next?.to) setActive(0);
      return next;
    });
  };

  const takeMenu = (item: Slash | RefTarget | PagePick): void => {
    const v = view.current;
    if (!v || !menu) return;
    const tr = v.state.tr.delete(menu.from, menu.to);
    v.dispatch(tr);
    if (menu.kind === 'slash') runCommand((item as Slash).id);
    else if (menu.kind === 'page') void linkPage(item as PagePick);
    else v.dispatch(v.state.tr.replaceSelectionWith(N.ref.create({ n: (item as RefTarget).ref })).insertText(' '));
    // `[[`, `$` and `§` from the menu have opened the next one, which stays.
    setMenu((m) => (m === menu ? null : m));
    v.focus();
  };

  /* -------------------------------------------------------------- Befehle */

  /** Puts a link to a page into the text, creating the page first if there is none yet. */
  const linkPage = async (p: PagePick, open = false): Promise<void> => {
    const id = p.id ?? (await latest.current.onNewPage?.(linkText(p.title)));
    const v = view.current;
    if (!id || !v) return;
    insertPageLink(id, p.title)(v.state, v.dispatch);
    if (!open) return;
    flush();
    useStore.getState().reveal(id);
  };

  /** Ohne Schreibmarke im Abschnitt kommt Neues ans Ende. */
  const ensureCaret = (): EditorView | null => {
    const v = view.current;
    if (!v) return null;
    if (!v.hasFocus()) {
      const end = v.state.doc.content.size - 1;
      v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, Math.max(1, end))));
      v.focus();
    }
    return v;
  };

  const addCatalog = async (): Promise<void> => {
    const v = ensureCaret();
    if (!v) return;
    const name = freeName(latest.current.book.catalogs);
    const created = await createDesign<Catalog>('catalog', {
      projectId: latest.current.page.projectId,
      name,
      columns: NEW_CATALOG_COLUMNS(),
      rows: [],
    });
    if (!created) return;
    insertBlock(N.embed.create({ kind: 'katalog', name }))(v.state, v.dispatch);
  };

  const addDrawing = (): void => {
    const v = ensureCaret();
    if (!v) return;
    void drawings.add((token) => {
      const name = /^!\[\[zeichnung:(.+)\]\]$/.exec(token)?.[1] ?? '';
      const cur = view.current;
      if (cur) insertBlock(N.embed.create({ kind: 'zeichnung', name }))(cur.state, cur.dispatch);
    });
  };

  const insertImages = async (files: FileList | File[] | null | undefined, at?: number): Promise<void> => {
    const added = await uploader.upload(files);
    const v = view.current;
    if (!v || !added.length) return;
    let tr = v.state.tr;
    if (at !== undefined) tr = tr.setSelection(TextSelection.near(tr.doc.resolve(at)));
    for (const m of added) tr = tr.replaceSelectionWith(N.image.create({ src: imageUrl(m.id), alt: m.name.replace(/[[\]]/g, '') }));
    v.dispatch(tr.scrollIntoView());
    v.focus();
  };

  const runCommand = (id: string): void => {
    const v = id === 'catalog' || id === 'draw' ? null : ensureCaret();
    if (id === 'catalog') return void addCatalog();
    if (id === 'draw') return addDrawing();
    if (id === 'image') return file.current?.click();
    if (id === 'page') return void linkPage({ id: null, title: '', label: '', where: '' }, true);
    if (!v) return;
    const { state, dispatch } = v;
    if (id === 'list') toggleList(N.bullet_list)(state, dispatch);
    else if (id === 'olist') toggleList(N.ordered_list)(state, dispatch);
    else if (id === 'todo') toggleList(N.bullet_list, false)(state, dispatch);
    else if (id === 'question') toggleQuestion(state, dispatch);
    else if (id === 'decision') insertBlock(newDecision(), 'inside')(state, dispatch);
    else if (id === 'table') insertBlock(newTable(), 'inside')(state, dispatch);
    else if (id === 'text') turnInto(N.paragraph)(state, dispatch);
    else if (id === 'h1' || id === 'h2' || id === 'h3') turnInto(N.heading, { level: Number(id[1]) })(state, dispatch);
    else if (id === 'code') turnInto(N.code_block)(state, dispatch);
    else if (id === 'quote') turnInto(N.blockquote)(state, dispatch);
    else if (id === 'callout') makeCallout(state, dispatch);
    else if (id === 'toggle') makeToggle(state, dispatch);
    else if (id === 'divider') insertBlock(N.horizontal_rule.create())(state, dispatch);
    else if (id === 'toc') insertBlock(N.paragraph.create(null, schema.text(TOC)))(state, dispatch);
    else if (id === 'duplicate') duplicateBlock(state, dispatch);
    else if (id === 'delete') deleteBlock(state, dispatch);
    else if (id === 'up' || id === 'down') moveBlock(id === 'up' ? -1 : 1)(state, dispatch);
    else if (id === 'date') dispatch(state.tr.insertText(`${todayStamp()} `));
    else if (id === 'task') {
      const { $from } = state.selection;
      dispatch(state.tr.setSelection(TextSelection.create(state.doc, $from.start(), $from.end())));
      void makeTask();
      // Left selected, the line would be gone with the next letter.
      v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, v.state.selection.to)));
    } else if (id === 'link') {
      const at = v.coordsAtPos(state.selection.from);
      setHref('');
      setBubble({ left: at.left, top: at.top, text: '', link: true });
      return;
    } else if (id === 'ref' || id === 'section' || id === 'pagelink') dispatch(state.tr.insertText({ ref: '$', section: '§', pagelink: '[[' }[id]));
    v.focus();
  };

  // Diktiertes kommt an die Schreibmarke, mit Leerzeichen davor, wo es fehlt.
  const dictation = useDictation((text) => {
    const v = ensureCaret();
    if (!v) return;
    const { $from } = v.state.selection;
    const before = $from.parent.textBetween(0, $from.parentOffset);
    v.dispatch(v.state.tr.insertText((before && !/\s$/.test(before) ? ' ' : '') + text).scrollIntoView());
  });

  if (addRef) {
    addRef.current = (n) => {
      const v = view.current;
      if (!v) return;
      const { doc, tr } = v.state;
      // Before the empty line that a text ends with.
      const last = doc.lastChild;
      const at = doc.content.size - (last?.isTextblock && !last.content.size ? last.nodeSize : 0);
      v.dispatch(tr.insert(at, N.paragraph.create(null, N.ref.create({ n }))));
      flush();
    };
  }

  /* -------------------------------------------------- Schwebende Leiste */

  const readBubble = (v: EditorView): void => {
    const sel = v.state.selection;
    if (sel.empty || !(sel instanceof TextSelection) || !v.hasFocus()) {
      setBubble((b) => (b?.link ? b : null));
      return;
    }
    const text = v.state.doc.textBetween(sel.from, sel.to, ' ', ' ').trim();
    if (!text) {
      setBubble(null);
      return;
    }
    const a = v.coordsAtPos(sel.from);
    const b = v.coordsAtPos(sel.to);
    setBubble((old) => ({ left: (a.left + b.left) / 2, top: Math.min(a.top, b.top), text, link: old?.link ?? false }));
  };

  const makeTask = async (): Promise<void> => {
    const v = view.current;
    if (!v) return;
    const { from, to } = v.state.selection;
    const text = v.state.doc.textBetween(from, to, ' ', ' ').replace(/\s+/g, ' ').trim();
    if (!text) return;
    const cut = text.length > 60 ? tx('sectionEditor.text', text.slice(0, 57).trimEnd()) : text;
    const title = cut.charAt(0).toUpperCase() + cut.slice(1);
    const docBefore = v.state.doc;
    setBubble(null);
    const id = await useStore.getState().addTask({ projectId: page.projectId, title, ...(page.kind === 'task' ? { sectionId: page.id } : {}) });
    const t = id ? useStore.getState().ws?.task(id) : null;
    const cur = view.current;
    if (!t || !cur) return;
    freshTasks.set(t.id, Date.now());
    // Die Stelle bleibt markiert und bekommt die Nummer der Aufgabe (U1).
    const map = cur.state.doc.eq(docBefore) ? { from, to } : null;
    if (map) cur.dispatch(cur.state.tr.addMark(map.from, map.to, M.linked.create({ ref: t.ref })));
    flush();
    useStore
      .getState()
      .say(
        page.kind === 'note'
          ? tx('sectionEditor.createdFromNote', t.ref)
          : tx('sectionEditor.createdAttachedToTheSpot', t.ref, latest.current.page.num),
      );
  };

  const applyLink = (): void => {
    const v = view.current;
    if (!v) return;
    const { from, to } = v.state.selection;
    const url = href.trim();
    const tr = v.state.tr.removeMark(from, to, M.link);
    // Without a selection the address itself becomes the text.
    if (url && from === to) tr.insertText(url, from);
    if (url) tr.addMark(from, from === to ? from + url.length : to, M.link.create({ href: /^[a-z]+:|^\/|^#/i.test(url) ? url : `https://${url}` }));
    v.dispatch(tr);
    setBubble(null);
    v.focus();
  };

  // `editable` is asked again only when the view updates.
  useEffect(() => {
    view.current?.setProps({ editable: () => !locked });
  }, [locked]);

  /* ------------------------------------------------------ Editor anlegen */

  useEffect(() => {
    if (!host.current) return;
    const shared = live?.doc ? initProseMirrorDoc(live.doc.getXmlFragment(LIVE_FIELD), schema) : null;
    const doc = shared?.doc ?? withTrailingLine(parseMarkdown(page.desc));
    saved.current = serializeMarkdown(doc);
    seen.current = page.version;
    const state = EditorState.create({ doc, plugins: designPlugins(env, live && shared ? { page: live.page, mapping: shared.mapping } : undefined) });
    const v = new EditorView(host.current, {
      state,
      attributes: { class: 'pm body-text', spellcheck: 'false', 'aria-label': page.kind === 'note' ? tx('sectionEditor.noteText') : tx('sectionEditor.textOf', page.num, page.title) },
      nodeViews: {
        question: (node, view, getPos) => new QuestionView(node, view, getPos),
        decision: (node) => new DecisionView(node),
        embed: (node) => new EmbedView(node, registry),
        ref: (node) => new RefView(node, () => look),
      },
      editable: () => !lockedNow.current,
      dispatchTransaction(tr: Transaction) {
        // Checkboxes and buttons in the text do not ask whether it can be edited.
        const theirs = !!tr.getMeta(ySyncPluginKey);
        if (lockedNow.current && tr.docChanged && !absorbing.current && !theirs) return;
        const next = v.state.apply(tr);
        v.updateState(next);
        if (tr.docChanged) schedule();
        readMenu(next);
        if (!theirs) readBubble(v);
        setInTable(isInTable(next));
      },
      handleKeyDown(_v, e) {
        const m = menuRef.current;
        if (!m || !m.items.length) return false;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : m.items.length - 1)) % m.items.length);
          return true;
        }
        if ((e.key === 'Enter' || e.key === 'Tab') && !e.ctrlKey && !e.metaKey) {
          const item = m.items[Math.min(activeRef.current, m.items.length - 1)];
          if (item) takeRef.current(item);
          return true;
        }
        if (e.key === 'Escape') {
          dismissed.current = m.from;
          setMenu(null);
          return true;
        }
        return false;
      },
      handleClickOn(_v, _pos, node, _nodePos, event) {
        // Ein Verweis springt; in einem Abschnitt des Designbuchs dorthin.
        if (node.type === N.ref) {
          const t = resolve(node.attrs['n'] as number);
          if (!t) return true;
          if (t.section) onJumpRef.current(t.id);
          else useStore.getState().follow(t.id);
          event.preventDefault();
          return true;
        }
        return false;
      },
      handleDOMEvents: {
        click: (_v, e) => {
          const sup = (e.target as HTMLElement).closest<HTMLElement>('sup.linked-ref');
          if (!sup) return false;
          const t = resolve(Number(sup.dataset['ref']));
          if (t) useStore.getState().follow(t.id);
          return true;
        },
        focus: () => {
          setFocused(true);
          return false;
        },
        blur: (_v, e) => {
          const to = (e as FocusEvent).relatedTarget as Node | null;
          if (!to || !hostBox.current?.contains(to)) {
            setFocused(false);
            setMenu(null);
            flush();
          }
          return false;
        },
      },
      handlePaste(_v, e) {
        const files = e.clipboardData?.files;
        if (!files?.length) return false;
        void insertImages(files);
        return true;
      },
      handleDrop(v2, e) {
        // A row dragged here from the plan becomes a link to it.
        const drag = useDrag.getState().drag;
        if (drag) {
          const l = latest.current;
          const refs = (drag.kind === 'task' ? drag.ids : [drag.id]).map((id) => (l.ws?.task(id) ?? l.ws?.milestone(id))?.ref);
          const pos = v2.posAtCoords({ left: (e as DragEvent).clientX, top: (e as DragEvent).clientY })?.pos;
          if (pos !== undefined && (drag.kind === 'task' || drag.kind === 'milestone')) {
            let tr = v2.state.tr.setSelection(TextSelection.near(v2.state.doc.resolve(pos)));
            // Right after a word `$142` would not be a reference when it is read again.
            const before = tr.selection.$from.parent.textBetween(0, tr.selection.$from.parentOffset, undefined, ' ');
            if (before && !/\s$/.test(before)) tr = tr.insertText(' ');
            for (const n of refs) if (n) tr = tr.replaceSelectionWith(N.ref.create({ n })).insertText(' ');
            v2.dispatch(tr);
          }
          return true;
        }
        const files = (e as DragEvent).dataTransfer?.files;
        if (!files?.length) return false;
        const at = v2.posAtCoords({ left: (e as DragEvent).clientX, top: (e as DragEvent).clientY })?.pos;
        void insertImages(files, at);
        return true;
      },
    });
    view.current = v;
    // Somebody clicked into the text before it had arrived: the caret stays where it was.
    if (caret.current !== null) {
      const at = Math.min(caret.current, v.state.doc.content.size);
      v.dispatch(v.state.tr.setSelection(TextSelection.near(v.state.doc.resolve(at))));
      v.focus();
      caret.current = null;
    }
    return () => {
      window.clearTimeout(timer.current);
      if (together) {
        if (v.hasFocus()) caret.current = v.state.selection.head;
        v.destroy();
        view.current = null;
        return;
      }
      const md = serializeMarkdown(v.state.doc);
      const rest = (): void => {
        if (md !== saved.current) void patch(page.kind, page.id, { desc: md });
      };
      // A save under way brings the version that the last one needs.
      if (sending.current) void sending.current.then(rest);
      else rest();
      v.destroy();
      view.current = null;
    };
    // Ein Editor je Abschnitt; was sich am Abschnitt ändert, kommt über die Effekte darunter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id, together, live?.doc]);

  const menuRef = useRef(menu);
  menuRef.current = menu;
  const activeRef = useRef(active);
  activeRef.current = active;
  const takeRef = useRef(takeMenu);
  takeRef.current = takeMenu;
  const onJumpRef = useRef(onJump);
  onJumpRef.current = onJump;
  const hostBox = useRef<HTMLDivElement>(null);

  // Woanders geändert (anderer Tab, MCP, Rückgängig): übernehmen, auch während hier jemand schreibt.
  useEffect(() => {
    absorb();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.desc, page.version]);

  // Glossar oder Verweise geändert: Markierungen und Chips neu zeichnen.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    v.dispatch(refreshDecorations(v.state.tr));
    v.dom.querySelectorAll<HTMLElement>('span[data-ref]').forEach((s) => {
      const l = look(Number(s.dataset['ref']));
      s.className = l.className;
      s.textContent = l.label;
      s.title = l.title;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.terms, ws, notes, page.title]);

  useLayoutEffect(() => {
    const v = view.current;
    if (!menu || !v) {
      setMenuPos(null);
      return;
    }
    const c = v.coordsAtPos(menu.from);
    // Below the line, or above it where there is more room.
    const above = c.top > window.innerHeight - c.bottom && window.innerHeight - c.bottom < 340;
    setMenuPos({ left: Math.max(8, Math.min(c.left, window.innerWidth - 336)), ...(above ? { bottom: window.innerHeight - c.top + 4 } : { top: c.bottom + 4 }) });
  }, [menu]);

  const run = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    runCommand(id);
  };
  /** Zeilen und Spalten der Tabelle unter der Schreibmarke. */
  const table = (cmd: Command) => (e: React.MouseEvent) => {
    e.preventDefault();
    const v = view.current;
    if (v) cmd(v.state, v.dispatch);
  };
  const mark = (m: (typeof M)[keyof typeof M]) => (e: React.MouseEvent) => {
    e.preventDefault();
    const v = view.current;
    if (v) toggleMark(m)(v.state, v.dispatch);
  };
  const short = bubble ? bubble.text.split(/\s+/).length <= 3 && bubble.text.length <= 30 : false;
  const catalogs = book.catalogs;

  const renameCatalog = (from: string, to: string): void => {
    // Hier gleich im Text, in den übrigen Abschnitten über den gespeicherten Text.
    const v = view.current;
    if (v) {
      const tr = v.state.tr;
      v.state.doc.descendants((n, pos) => {
        if (n.type === N.embed && n.attrs['kind'] === 'katalog' && n.attrs['name'] === from) tr.setNodeMarkup(pos, null, { ...n.attrs, name: to });
      });
      if (tr.docChanged) v.dispatch(tr);
      flush();
    }
    const token = `![[katalog:${from}]]`;
    for (const s of latest.current.book.sections) {
      if (s.id === page.id || !s.task.desc.includes(token)) continue;
      void patch('task', s.id, { desc: s.task.desc.split(token).join(`![[katalog:${to}]]`) });
    }
  };

  return (
    <div className={`sec-edit${focused ? ' focused' : ''}`} ref={hostBox}>
      {!reading && !locked && (
        <div className="sec-tools" role="toolbar" aria-label={tx('sectionEditor.insert')}>
          {dictation.supported && (
            <button type="button" className={dictation.active ? 'on' : ''} title={tx('sectionEditor.dictate')} {...dictation.press}>
              {TOOL_ICON.mic}
            </button>
          )}
          <button type="button" title={tx('sectionEditor.bulletedList')} onMouseDown={run('list')}>
            {TOOL_ICON.list}
          </button>
          <button type="button" title={tx('sectionEditor.numberedList')} onMouseDown={run('olist')}>
            {TOOL_ICON.olist}
          </button>
          <button type="button" title={tx('sectionEditor.checklist')} onMouseDown={run('todo')}>
            {TOOL_ICON.todo}
          </button>
          <button type="button" title={tx('sectionEditor.questionStartALineWith')} onMouseDown={run('question')}>
            {TOOL_ICON.question}
          </button>
          <button type="button" title={tx('sectionEditor.decision')} onMouseDown={run('decision')}>
            {TOOL_ICON.decision}
          </button>
          <button type="button" title={tx('sectionEditor.table')} onMouseDown={run('table')}>
            {TOOL_ICON.table}
          </button>
          {page.kind === 'task' && (
            <>
              <button type="button" title={tx('sectionEditor.catalog')} onMouseDown={run('catalog')}>
                {TOOL_ICON.catalog}
              </button>
              <button type="button" title={tx('sectionEditor.drawing')} onMouseDown={run('draw')} disabled={drawings.busy}>
                {TOOL_ICON.draw}
              </button>
            </>
          )}
          <button type="button" title={tx('sectionEditor.image')} onMouseDown={run('image')} disabled={uploader.busy || !canUpload}>
            {TOOL_ICON.image}
          </button>
          <button type="button" title={tx('sectionEditor.linkToTask')} onMouseDown={run('ref')}>
            {TOOL_ICON.ref}
          </button>
          <button type="button" title={tx('sectionEditor.linkToSection')} onMouseDown={run('section')}>
            {TOOL_ICON.section}
          </button>
          {inTable && (
            <>
              <span className="sep" />
              <button type="button" title={tx('sectionEditor.rowBelow')} onMouseDown={table(addRowAfter)}>
                {TOOL_ICON.rowAdd}
              </button>
              <button type="button" title={tx('sectionEditor.columnRight')} onMouseDown={table(addColumnAfter)}>
                {TOOL_ICON.colAdd}
              </button>
              <button type="button" title={tx('sectionEditor.deleteRow')} onMouseDown={table(deleteRow)}>
                {TOOL_ICON.rowDel}
              </button>
              <button type="button" title={tx('sectionEditor.deleteColumn')} onMouseDown={table(deleteColumn)}>
                {TOOL_ICON.colDel}
              </button>
            </>
          )}
        </div>
      )}
      <div ref={host} className="body" />
      {dictation.active && dictation.interim && <div className="interim">{dictation.interim}</div>}
      <input
        ref={file}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          void insertImages(e.target.files);
          e.target.value = '';
        }}
      />
      {slots.map((s, i) =>
        createPortal(
          page.kind === 'note' ? (
            <div className="fig">{tx('sectionEditor.onlyInDesignBook', s.name)}</div>
          ) : s.kind === 'katalog' ? (
            <CatalogBlock
              name={s.name}
              catalog={catalogs.find((c) => c.name.toLowerCase() === s.name.toLowerCase())}
              projectId={page.projectId}
              sectionId={page.id}
              sectionNum={page.num}
              onRename={renameCatalog}
              onCreate={() =>
                void createDesign<Catalog>('catalog', { projectId: page.projectId, name: s.name, columns: NEW_CATALOG_COLUMNS(), rows: [] })
              }
            />
          ) : (
            <DrawingSlot name={s.name} pageId={page.id} list={drawings.list} open={drawings.open} />
          ),
          s.dom,
          `${s.kind}:${s.name}:${i}`,
        ),
      )}
      {drawings.editor}
      {menu && menuPos &&
        createPortal(
          <div className="ref-pick" role="listbox" style={menuPos}>
            {menu.kind === 'slash'
              ? menu.items.map((c, i) => (
                  <Fragment key={c.id}>
                  {c.group !== menu.items[i - 1]?.group && <div className="ref-pick-h">{GROUP[c.group]}</div>}
                  <button
                    ref={i === active ? showActive : null}
                    type="button"
                    role="option"
                    aria-selected={i === active}
                    className={`ref-pick-i${i === active ? ' on' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      takeMenu(c);
                    }}
                  >
                    <span className="lab">{c.label}</span>
                    <span className="no">{c.hint}</span>
                  </button>
                  </Fragment>
                ))
              : menu.kind === 'page'
              ? menu.items.map((p, i) => (
                  <button
                    key={p.id ?? 'new'}
                    ref={i === active ? showActive : null}
                    type="button"
                    role="option"
                    aria-selected={i === active}
                    className={`ref-pick-i${i === active ? ' on' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      takeMenu(p);
                    }}
                  >
                    <span className="lab">{p.label}</span>
                    <span className="no">{p.where}</span>
                  </button>
                ))
              : menu.items.map((t, i) => (
                  <button
                    key={t.id}
                    type="button"
                    role="option"
                    aria-selected={i === active}
                    className={`ref-pick-i${i === active ? ' on' : ''}${t.done ? ' done' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      takeMenu(t);
                    }}
                  >
                    <span className="lab">{refLabel(t)}</span>
                    <span className="no">${t.ref}</span>
                  </button>
                ))}
          </div>,
          document.body,
        )}
      {bubble &&
        createPortal(
          <div
            className="selpop"
            style={{ left: bubble.left, top: bubble.top - 40 }}
            onMouseDown={(e) => {
              if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
            }}
          >
            {bubble.link ? (
              <form
                className="selpop-link"
                onSubmit={(e) => {
                  e.preventDefault();
                  applyLink();
                }}
              >
                <input
                  autoFocus
                  value={href}
                  placeholder={tx('sectionEditor.https')}
                  aria-label={tx('sectionEditor.linkAddress')}
                  onChange={(e) => setHref(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setBubble(null);
                      view.current?.focus();
                    }
                  }}
                />
                <button type="submit">{tx('sectionEditor.ok')}</button>
              </form>
            ) : (
              <>
                <button type="button" title={tx('sectionEditor.boldCtrlB')} onMouseDown={mark(M.strong)}>
                  <b>B</b>
                </button>
                <button type="button" title={tx('sectionEditor.italicCtrlI')} onMouseDown={mark(M.em)}>
                  <i>I</i>
                </button>
                <button type="button" title={tx('sectionEditor.strikethroughCtrlShiftX')} onMouseDown={mark(M.strike)}>
                  <s>S</s>
                </button>
                <button type="button" title={tx('sectionEditor.codeCtrlE')} onMouseDown={mark(M.code)}>
                  <code>{'<>'}</code>
                </button>
                <button
                  type="button"
                  title={tx('sectionEditor.linkCtrlK')}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    env.onLink();
                  }}
                >
                  🔗
                </button>
                <button type="button" onMouseDown={(e) => (e.preventDefault(), void makeTask())}>
                  {tx('sectionEditor.makeItATask')}
                </button>
                {short && onAddTerm && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setBubble(null);
                      onAddTerm(bubble.text);
                    }}
                  >
                    {tx('sectionEditor.addToGlossary')}
                  </button>
                )}
              </>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

/** Eine eingebettete Zeichnung – die Szene holt `useDrawings`. */
function DrawingSlot({
  name,
  pageId,
  list,
  open,
}: {
  name: string;
  pageId: string;
  list: ReturnType<typeof useDrawings>['list'];
  open: ReturnType<typeof useDrawings>['open'];
}) {
  const d = list.find((x) => x.name === name.trim());
  const known = useStore((s) => s.boot?.drawings?.some((x) => x.taskId === pageId && x.name === name.trim()));
  if (d) return <DrawingEmbed drawing={d} onOpen={() => open(d)} />;
  return <div className="fig">{known ? tx('sectionEditor.loadingDrawing') : tx('sectionEditor.drawingDoesNotExistAnymore', name)}</div>;
}

