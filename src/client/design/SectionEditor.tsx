import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { toggleMark } from 'prosemirror-commands';
import { closeHistory } from 'prosemirror-history';
import { addLinks } from '@shared/pageJobs.js';
import { EditorState, Selection, TextSelection, type Command, type Transaction } from 'prosemirror-state';
import { addColumnAfter, addRowAfter, deleteColumn, deleteRow, isInTable } from 'prosemirror-tables';
import { EditorView } from 'prosemirror-view';
import { guideQuestion } from '@shared/design.js';
import { implicitStatus } from '@shared/parentStatus.js';
import { BUTTON_ACTIONS, COLORS, SYNCED, TOC, buttonHref, buttonOf, linkText, personHref, searchPages, toneOf, type ButtonAction } from '@shared/pageBlocks.js';
import { todayStamp } from '@shared/designStats.js';
import { mergeText } from '@shared/mergeText.js';
import type { Catalog } from '@shared/model.js';
import { mayEdit, pageAlone, showsPreviews, useStore } from '../store.js';
import { useDrag } from '../ui/dnd.js';
import { useDictation } from '../ui/dictation.js';
import { DrawingEmbed, useDrawings } from '../ui/Drawings.js';
import { named } from '@shared/notes.js';
import { noteTitle } from '../ui/NotesNav.js';
import { AI_ICON, TOOL_ICON } from '../ui/icons.js';
import { uploadFiles, useUpload } from '../ui/imageDrop.js';
import { imagesIn } from '../ui/imageFile.js';
import { refLabel, refResolver, searchRefs, type RefTarget } from '../ui/refs.js';
import { imageUrl } from '../api.js';
import { usePeople } from '../people.js';
import { renameInNotes } from '../live.js';
import { sealer } from '../sealer.js';
import { AskAi } from './AskAi.js';
import { insertAnswer, modeOf, moved, pageText, replaceWith, spotOf, type Spot } from './editor/aiText.js';
import { CatalogBlock, NEW_CATALOG_COLUMNS } from './Catalog.js';
import { SyncedPage } from './SyncedPage.js';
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
import { useMenu, type MenuItem } from '../ui/Menu.js';
import { fenceOf } from './editor/codeBlocks.js';
import { CODE_LANGUAGES, fenceName } from '@shared/codeLanguage.js';
import {
  belowColumnTitle,
  deleteBlock,
  duplicateBlock,
  hrefOf,
  insertBelow,
  insertEquation,
  insertLink,
  insertLoneLink,
  insertPageLink,
  insertSynced,
  makeCallout,
  makeColumns,
  makeToggle,
  newTodo,
  setColor,
  turnInto,
} from './editor/blocks.js';
import { schema } from './editor/schema.js';
import { initProseMirrorDoc, ySyncPluginKey } from 'y-prosemirror';
import { DIAGRAM } from '@shared/diagrams.js';
import { loneAddress } from '@shared/links.js';
import { LIVE_FIELD } from '@shared/live.js';
import type { LivePage } from '../live.js';
import { DecisionView, EmbedRegistry, EmbedView, QuestionView, RefView, type RefLook } from './editor/views.js';
import { cardBelow } from '../ui/LinkCard.js';
import { tx } from '../../shared/i18n/index.js';

const N = schema.nodes;
const M = schema.marks;

/** Wie lange nach dem letzten Tastendruck gespeichert wird. */
const SAVE_MS = 700;
/** How long after the last letter others here get the text. */
const TELL_MS = 400;

/** Neu angelegte Aufgaben blinken kurz in der Liste (U5). */
export const freshTasks = new Map<string, number>();

/** Die Befehle im `/`-Menü (W9): wie in Beschreibungen, dazu Entscheidung, Katalog, Zeichnung. */
type Slash = {
  id: string;
  group: 'ai' | 'blocks' | 'insert' | 'color' | 'line';
  label: string;
  hint: string;
  keywords: string[];
  inline?: boolean;
  /** Only shown when searched for. */
  quiet?: boolean;
};
/** The colours of the menu and the bar; `null` takes the colour away. */
const COLOR_PICKS: { href: string | null; label: string }[] = [
  { href: null, label: tx('sectionEditor.colourDefault') },
  ...COLORS.map((c) => ({ href: `color:${c}`, label: tx(`sectionEditor.${c}`) })),
  ...COLORS.map((c) => ({ href: `color:${c}-bg`, label: tx('sectionEditor.background', tx(`sectionEditor.${c}`)) })),
];
const ACTION_LABEL: Record<ButtonAction, string> = {
  task: tx('sectionEditor.buttonTask'),
  page: tx('sectionEditor.buttonPage'),
  todo: tx('sectionEditor.buttonTodo'),
};
const MEDIA_ACCEPT: Record<string, string> = { file: '', video: '.mp4,.webm,.mov', audio: '.mp3,.m4a,.ogg,.wav' };
const SLASH: Slash[] = [
  { id: 'ai', group: 'ai', label: tx('ai.ask'), hint: '✨', keywords: ['ai', 'ask', 'write', 'continue', 'summarize', 'outline'] },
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
  { id: 'math', group: 'blocks', label: tx('sectionEditor.equation'), hint: '', keywords: ['equation', 'math', 'formula', 'tex', 'latex', 'katex'] },
  { id: 'diagram', group: 'blocks', label: tx('diagrams.one'), hint: '', keywords: ['diagram', 'chart', 'mermaid', 'architecture', 'flow', 'graph', 'sequence'] },
  { id: 'question', group: 'blocks', label: tx('sectionEditor.openQuestion'), hint: '?', keywords: ['unclear', 'open', 'question'] },
  { id: 'pagelink', group: 'insert', label: tx('sectionEditor.linkToPage'), hint: '[[', keywords: ['page', 'link', 'mention'], inline: true },
  { id: 'page', group: 'insert', label: tx('sectionEditor.subpage'), hint: '', keywords: ['page', 'subpage', 'note', 'new'], inline: true },
  { id: 'ref', group: 'insert', label: tx('sectionEditor.taskLink'), hint: '$', keywords: ['task', 'link', 'mention', 'reference'], inline: true },
  { id: 'section', group: 'insert', label: tx('sectionEditor.sectionLink'), hint: '§', keywords: ['section', 'link', 'reference'], inline: true },
  { id: 'link', group: 'insert', label: tx('sectionEditor.webLink'), hint: '', keywords: ['link', 'url', 'web', 'bookmark', 'embed'], inline: true },
  { id: 'date', group: 'insert', label: tx('sectionEditor.todaysDate'), hint: '', keywords: ['date', 'today', 'now'], inline: true },
  { id: 'person', group: 'insert', label: tx('sectionEditor.person'), hint: '@', keywords: ['person', 'people', 'mention', 'user'], inline: true },
  { id: 'inlinemath', group: 'insert', label: tx('sectionEditor.inlineEquation'), hint: '$`x`$', keywords: ['equation', 'math', 'formula', 'inline', 'tex', 'latex'], inline: true },
  { id: 'button', group: 'insert', label: tx('sectionEditor.button'), hint: '', keywords: ['button', 'action', 'template'], inline: true },
  { id: 'synced', group: 'insert', label: tx('sectionEditor.syncedBlock'), hint: '⟳', keywords: ['synced', 'sync', 'page', 'transclude', 'embed'] },
  ...[2, 3, 4].map((n): Slash => ({ id: `columns${n}`, group: 'insert', label: tx('sectionEditor.columns', n), hint: '', keywords: ['columns', 'layout', 'side'] })),
  { id: 'image', group: 'insert', label: tx('sectionEditor.image'), hint: '', keywords: ['image', 'picture', 'photo', 'upload', 'media'] },
  { id: 'file', group: 'insert', label: tx('sectionEditor.file'), hint: '', keywords: ['file', 'upload', 'attachment', 'pdf', 'document'] },
  { id: 'video', group: 'insert', label: tx('sectionEditor.video'), hint: '', keywords: ['video', 'movie', 'film', 'upload', 'media', 'mp4'] },
  { id: 'audio', group: 'insert', label: tx('sectionEditor.audio'), hint: '', keywords: ['audio', 'sound', 'music', 'upload', 'media', 'mp3'] },
  { id: 'table', group: 'insert', label: tx('sectionEditor.table'), hint: '', keywords: ['table', 'columns', 'rows'] },
  { id: 'divider', group: 'insert', label: tx('sectionEditor.divider'), hint: '---', keywords: ['divider', 'line', 'separator', 'rule', 'hr'] },
  { id: 'toc', group: 'insert', label: tx('sectionEditor.toc'), hint: '', keywords: ['toc', 'contents', 'outline'] },
  { id: 'decision', group: 'insert', label: tx('sectionEditor.decision'), hint: '', keywords: ['decision', 'resolution'] },
  { id: 'catalog', group: 'insert', label: tx('sectionEditor.catalog'), hint: '', keywords: ['catalog', 'database', 'table', 'enemies', 'list'] },
  { id: 'draw', group: 'insert', label: tx('sectionEditor.drawing'), hint: '', keywords: ['drawing', 'sketch', 'excalidraw', 'draw'] },
  { id: 'color', group: 'color', label: tx('sectionEditor.colour'), hint: '', keywords: ['colour', 'color', 'highlight', 'background'], inline: true },
  ...COLOR_PICKS.map((c): Slash => ({ id: `color ${c.href ?? ''}`, group: 'color', label: c.label, hint: '', keywords: [], inline: true, quiet: true })),
  { id: 'task', group: 'line', label: tx('sectionEditor.lineToTask'), hint: '', keywords: ['task', 'create', 'turn'] },
  { id: 'duplicate', group: 'line', label: tx('sectionEditor.duplicate'), hint: '', keywords: ['duplicate', 'copy'] },
  { id: 'up', group: 'line', label: tx('sectionEditor.moveUp'), hint: 'Alt ↑', keywords: ['move', 'up'] },
  { id: 'down', group: 'line', label: tx('sectionEditor.moveDown'), hint: 'Alt ↓', keywords: ['move', 'down'] },
  { id: 'delete', group: 'line', label: tx('sectionEditor.deleteBlock'), hint: '', keywords: ['delete', 'remove'] },
];
const GROUP = { ai: tx('settings.ai'), blocks: tx('sectionEditor.groupBlocks'), insert: tx('sectionEditor.insert'), color: tx('sectionEditor.colour'), line: tx('sectionEditor.groupLine') };
/** Drawings hang on a section; subpages exist only in notes. */
const HIDDEN = { task: ['page'], milestone: ['page'], release: ['page', 'draw'], note: ['draw'] };
/** What opens the menu for these, as if it had been typed. */
const OPENS: Record<string, string> = { ref: '$', section: '§', pagelink: '[[', person: '@', synced: `${SYNCED}[[` };
/** In a cell or a decision stands one line, so only what fits into a line is offered there. */
const ONE_LINE = new Set([N.table_cell, N.table_header, N.decision_title, N.decision_why]);

/** An entry of the page picker; without `id` the page is still to be created. */
type PagePick = { id: string | null; title: string; label: string; where: string };
/** An entry of a menu that says itself what it does. */
type Pick = { key: string; label: string; where?: string; cls?: string; take: (v: EditorView) => void };

/** What is being written: a section of the design book, a page of the notes, or a description. */
export type EditorPage = {
  kind: 'task' | 'note' | 'milestone' | 'release';
  id: string;
  projectId: string;
  title: string;
  desc: string;
  version: number;
  /** The number in the outline of the design book; everything else has none. */
  num: string;
};

type Menu =
  | { kind: 'slash'; from: number; to: number; items: Slash[] }
  | { kind: 'page'; from: number; to: number; items: PagePick[] }
  | { kind: 'synced'; from: number; to: number; items: PagePick[] }
  | { kind: 'pick'; from: number; to: number; items: Pick[] }
  | { kind: 'ref' | 'sec'; from: number; to: number; items: RefTarget[] };

type Bubble = { left: number; top: number; text: string; form: 'link' | 'color' | 'button' | null };

/** Above the text. What has more than one line grows upwards, or stands below where there is no room. */
const bubblePlace = (b: Bubble): React.CSSProperties => {
  if (b.form !== 'button' && b.form !== 'color') return { left: b.left, top: b.top - 40 };
  const half = Math.min(214, window.innerWidth / 2);
  const left = Math.min(Math.max(b.left, half), window.innerWidth - half);
  return b.top < 120 ? { left, top: b.top + 28 } : { left, bottom: window.innerHeight - b.top + 6 };
};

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
  emptyRef,
  beginRef,
  editRef,
  onText,
  savesLinks = false,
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
  /** With a live server: the text as others write in it too. Without `doc` its text is still on the way. */
  live?: LivePage | null;
  /** Filled in here: puts a link to a task at the end of the text. */
  addRef?: React.RefObject<((ref: number) => void) | null>;
  /** Filled in here: begins a question or a blocked line at the end of the text, the caret in it. */
  /** Gets a question whether nothing is written here. */
  emptyRef?: React.MutableRefObject<(() => boolean) | null>;
  beginRef?: React.RefObject<((start: string) => void) | null>;
  /** Filled in here: changes the text as Markdown, in one step to undo. */
  editRef?: React.RefObject<((change: (md: string) => string) => void) | null>;
  /** Gets the text as Markdown, a moment after it changed. */
  onText?: (md: string) => void;
  /** Addresses that are pasted become entries of the list of links. */
  savesLinks?: boolean;
}) {
  const ws = useStore((s) => s.ws);
  const notes = useStore((s) => s.boot?.notes);
  const stubs = useStore((s) => s.boot?.refStubs);
  const patch = useStore((s) => s.patch);
  /** The live server takes care of saving and merging. */
  const together = useStore((s) => !!s.boot?.live);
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
  const drawings = useDrawings({ kind: page.kind === 'milestone' ? 'milestone' : 'task', id: page.id }, page.desc);
  const gddFolder = useStore((s) => s.settings.designImageFolder);
  const uploader = useUpload(page.projectId, { top: gddFolder });
  const file = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const languages = useMenu();
  const [active, setActive] = useState(0);
  const [menuPos, setMenuPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  /** What the file dialog was opened for. */
  const media = useRef<HTMLInputElement>(null);
  const people = usePeople(page.projectId);
  const dismissed = useRef<number | null>(null);
  const [bubble, setBubble] = useState<Bubble | null>(null);
  /** The panel of the AI, and the place in the text it is about. */
  const [ai, setAi] = useState<{ mode: ReturnType<typeof modeOf>; place: { left: number; top: number; bottom: number } } | null>(null);
  const aiSpot = useRef<Spot | null>(null);
  // Not in encrypted projects: their texts are not given to a provider.
  const previews = useStore((s) => showsPreviews(s, page.projectId));
  const canAsk = useStore((s) => !!s.boot?.ai) && !locked && !sealer.isSealed(page.projectId);
  const [href, setHref] = useState('');
  const [focused, setFocused] = useState(false);
  // Steht die Schreibmarke in einer Tabelle, zeigt die Leiste Zeilen und Spalten.
  const [inTable, setInTable] = useState(false);

  // Was die Erweiterungen nachschlagen, immer zum neuesten Stand.
  const latest = useRef({ book, ws, stubs, page, notes, canUpload, onNewPage, people, canAsk, previews });
  latest.current = { book, ws, stubs, page, notes, canUpload, onNewPage, people, canAsk, previews };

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
    guide: () => (!latest.current.page.num ? tx('sectionEditor.noteGuide') : guideQuestion(latest.current.page.title)),
    onLink: () => {
      setHref('');
      setBubble((b) => (b ? { ...b, form: 'link' } : b));
    },
    page: (id) => {
      const n = latest.current.notes?.find((x) => x.id === id);
      return n ? { title: noteTitle(n), label: `${n.icon || '📄'} ${noteTitle(n)}` } : null;
    },
    person: (id) => latest.current.people.find((p) => p.id === id)?.name || null,
    synced: { slots: registry, shows: (id) => id !== latest.current.page.id && !!latest.current.notes?.some((n) => n.id === id) },
    linkCard: () => (latest.current.previews ? cardBelow : null),
    onCodeLanguage: (button, at) => view.current?.editable && languages.openAt(button, () => languageMenu(at)),
  };

  /** The chosen name is the word behind ``` in the Markdown; none of them lets the clients guess. */
  const languageMenu = (at: () => number | undefined): MenuItem[] => {
    const v = view.current;
    const pos = at();
    const node = pos === undefined ? null : v?.state.doc.nodeAt(pos);
    if (!v || node?.type !== N.code_block) return [];
    const now = fenceOf(node.attrs['params'] as string);
    const set = (params: string): void => {
      const to = at();
      if (to === undefined) return;
      v.dispatch(v.state.tr.setNodeMarkup(to, null, { ...node.attrs, params }));
      v.focus();
    };
    const entry = (fence: string, label: string): MenuItem => ({ label, check: now === fence, onSelect: () => set(fence) });
    return [
      { filter: tx('code.find') },
      entry('', tx('code.auto')),
      entry('text', tx('code.plain')),
      { sep: true },
      ...CODE_LANGUAGES.map(([fence, name]) => entry(fence, name)),
      { sep: true },
      { input: tx('code.other'), onSubmit: (typed) => fenceName(typed) && set(fenceName(typed)) },
    ];
  };

  const followRef = (n: number): void => {
    const t = resolve(n);
    if (t?.section) onJumpRef.current(t.id);
    else if (t) useStore.getState().follow(t.id);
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

  const pagePicks = (q: string): PagePick[] => {
    const l = latest.current;
    return searchPages(named(l.notes ?? [], useStore.getState().settings.headingTitles), q, l.page.projectId, l.page.id).map((n) => ({
      id: n.id,
      title: noteTitle(n),
      label: `${n.icon || '📄'} ${noteTitle(n)}`,
      where: n.projectId === l.page.projectId ? '' : (l.ws?.project(n.projectId)?.name ?? ''),
    }));
  };

  const readMenu = (state: EditorState): void => {
    const { $from, empty } = state.selection;
    if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code || M.code.isInSet($from.marks())) {
      setMenu(null);
      return;
    }
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
    let next: Menu | null = null;
    const slash = /(?:^|\s)\/((?:[\p{L}\d][\p{L}\d -]{0,20})?)$/u.exec(before);
    const bracket = /(?:^|[^!])\[\[([^\[\]\n￼]{0,60})$/.exec(before);
    const person = /(?:^|\s)@((?:[\p{L}\d][^\n￼@]{0,30})?)$/u.exec(before);
    const dollar = /(^|[^\w$])\$([^\s$￼]{0,40})$/.exec(before);
    const para = /(^|[^\w§])§([^\s§￼]{0,40})$/.exec(before);
    const l = latest.current;
    if (slash) {
      const q = (slash[1] ?? '').toLowerCase();
      const away = new Set([
        ...HIDDEN[l.page.kind],
        ...(l.onNewPage ? [] : ['page']),
        ...(l.canAsk ? [] : ['ai']),
        ...(l.canUpload ? [] : ['image', 'file', 'video', 'audio', 'catalog']),
        // There has to be something to make a task of.
        ...($from.parent.textContent.trim() === `/${slash[1]}`.trim() ? ['task'] : []),
      ]);
      const items = SLASH.filter((c) => !away.has(c.id) && (c.inline || !ONE_LINE.has($from.parent.type))).filter((c) => {
        // From the start of a word: "red" is not the numbered list.
        const named = ` ${c.label.toLowerCase()}`.includes(` ${q}`);
        return c.quiet ? q.length > 1 && named : !q || named || c.keywords.some((k) => k.startsWith(q));
      });
      next = { kind: 'slash', from: $from.pos - q.length - 1, to: $from.pos, items };
    } else if (bracket) {
      const q = bracket[1] ?? '';
      const items = pagePicks(q);
      // `/synced` has put its sign in front.
      const synced = before[$from.parentOffset - q.length - 3] === SYNCED;
      if (synced) next = { kind: 'synced', from: $from.pos - q.length - 3, to: $from.pos, items };
      else if (q.trim() && l.onNewPage) items.push({ id: null, title: q.trim(), label: tx('sectionEditor.newPage', q.trim()), where: '' });
      next ??= { kind: 'page', from: $from.pos - q.length - 2, to: $from.pos, items };
    } else if (person) {
      const q = person[1] ?? '';
      const has = (s: string): boolean => s.toLowerCase().includes(q.trim().toLowerCase());
      const day = (label: string, ahead: number): Pick => {
        const d = new Date();
        d.setDate(d.getDate() + ahead);
        return { key: label, label, where: todayStamp(d), take: (v) => v.dispatch(v.state.tr.insertText(`${todayStamp(d)} `)) };
      };
      const items: Pick[] = [
        ...l.people
          .filter((p) => p.name && has(p.name))
          .slice(0, 8)
          .map((p) => ({ key: p.id, label: `@${p.name}`, take: (v: EditorView) => void insertLink(`@${p.name}`, personHref(p.id))(v.state, v.dispatch) })),
        ...[day(tx('sectionEditor.today'), 0), day(tx('sectionEditor.tomorrow'), 1)].filter((d) => has(d.label)),
        ...pagePicks(q).map((p) => ({ key: p.id!, label: p.label, where: p.where, take: () => void linkPage(p) })),
      ];
      next = { kind: 'pick', from: $from.pos - q.length - 1, to: $from.pos, items };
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

  const takeMenu = (item: Slash | RefTarget | PagePick | Pick): void => {
    const v = view.current;
    if (!v || !menu) return;
    const tr = v.state.tr.delete(menu.from, menu.to);
    v.dispatch(tr);
    if (menu.kind === 'slash') runCommand((item as Slash).id);
    else if (menu.kind === 'page') void linkPage(item as PagePick);
    else if (menu.kind === 'synced') insertSynced((item as PagePick).id!, (item as PagePick).title)(v.state, v.dispatch);
    else if (menu.kind === 'pick') (item as Pick).take(v);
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
    const created = await createDesign('catalog', {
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

  /** Each file gets a line of its own: a player, or a card to download it. */
  const insertFiles = async (files: FileList | File[] | null | undefined, at?: number): Promise<void> => {
    const added = await uploadFiles(files, page.projectId);
    const v = view.current;
    if (!v || !added.length) return;
    if (at !== undefined) v.dispatch(v.state.tr.setSelection(TextSelection.near(v.state.doc.resolve(Math.min(at, v.state.doc.content.size)))));
    for (const f of added) insertLoneLink(f.name, f.url)(v.state, v.dispatch);
    v.focus();
  };
  const takeFiles = async (files: FileList, at?: number): Promise<void> => {
    const images = imagesIn(files);
    const others = [...files].filter((f) => !images.includes(f));
    if (images.length) await insertImages(images, at);
    if (others.length) await insertFiles(others, at);
  };

  /** A press on a button in the text. */
  const pressButton = async (v: EditorView, el: HTMLElement): Promise<void> => {
    const href = el.dataset['href'] ?? '';
    const button = buttonOf(href);
    if (!button || lockedNow.current) return;
    const { title } = button;
    if (button.action === 'page') {
      flush();
      return void (await useStore.getState().addNote({ projectId: page.projectId, parentId: page.kind === 'note' ? page.id : null, title }));
    }
    const was = v.posAtDOM(el, 0);
    if (button.action === 'todo') return v.dispatch(insertBelow(v.state, was, newTodo(title)).scrollIntoView());
    const id = await useStore.getState().addTask({ projectId: page.projectId, title, ...(page.kind === 'task' ? { sectionId: page.id } : {}) });
    const t = await useStore.getState().numbered(id);
    const cur = view.current;
    if (!t || !cur) return;
    freshTasks.set(t.id, Date.now());
    // Somebody may have written above it in the meantime.
    let at = -1;
    cur.state.doc.descendants((n, pos) => {
      if (n.isText && hrefOf(n) === href && (at < 0 || Math.abs(pos - was) < Math.abs(at - was))) at = pos;
    });
    if (at >= 0) cur.dispatch(insertBelow(cur.state, at, N.paragraph.create(null, N.ref.create({ n: t.ref }))).scrollIntoView());
    flush();
  };

  const colorMenu = (v: EditorView): void => {
    const at = v.state.selection.from;
    setActive(0);
    setMenu({
      kind: 'pick',
      from: at,
      to: at,
      items: COLOR_PICKS.map((c) => ({
        key: c.href ?? 'none',
        label: c.label,
        ...(c.href ? { cls: toneOf(c.href)! } : {}),
        take: (now) => setColor(c.href)(now.state, now.dispatch),
      })),
    });
  };

  const openForm = (v: EditorView, form: 'link' | 'button'): void => {
    const at = v.coordsAtPos(v.state.selection.from);
    setHref('');
    setBubble({ left: at.left, top: at.top, text: '', form });
  };

  const openAi = (v: EditorView): void => {
    const { from, to } = v.state.selection;
    const [a, b] = [v.coordsAtPos(from), v.coordsAtPos(to)];
    aiSpot.current = spotOf(v.state);
    setBubble(null);
    setAi({ mode: modeOf(v.state), place: { left: Math.min(a.left, b.left), top: a.top, bottom: b.bottom } });
  };
  const closeAi = useCallback((): void => {
    aiSpot.current = null;
    setAi(null);
    view.current?.focus();
  }, []);
  /** `false` if the answer has no place any more. It is one step to undo. */
  const takeAnswer = (change: (state: EditorState, spot: Spot) => Transaction | null): boolean => {
    const v = view.current;
    const tr = v && aiSpot.current && change(v.state, aiSpot.current);
    if (!v || !tr) return false;
    v.dispatch(closeHistory(tr));
    closeAi();
    return true;
  };

  const runCommand = (id: string): void => {
    const v = id === 'catalog' || id === 'draw' ? null : ensureCaret();
    if (id === 'catalog') return void addCatalog();
    if (id === 'draw') return addDrawing();
    if (id === 'image') return file.current?.click();
    if (id in MEDIA_ACCEPT && media.current) {
      media.current.accept = MEDIA_ACCEPT[id]!;
      return media.current.click();
    }
    if (id === 'page') return void linkPage({ id: null, title: '', label: '', where: '' }, true);
    if (!v) return;
    if (id === 'color') return colorMenu(v);
    if (id === 'ai') return openAi(v);
    // In a column the title stays; what is turned into something is the line below it.
    if (SLASH.find((c) => c.id === id)?.group === 'blocks') belowColumnTitle(v.state, v.dispatch);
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
    else if (id === 'math') turnInto(N.code_block, { params: 'math' })(state, dispatch);
    else if (id === 'diagram') {
      turnInto(N.code_block, { params: DIAGRAM })(state, dispatch);
      const { $from } = v.state.selection;
      if (!$from.parent.textContent) v.dispatch(v.state.tr.insertText(tx('diagrams.start.flow')));
    } else if (id === 'inlinemath') insertEquation(state, dispatch);
    else if (id.startsWith('columns')) makeColumns(Number(id.slice(7)))(state, dispatch);
    else if (id.startsWith('color ')) setColor(id.slice(6) || null)(state, dispatch);
    else if (id === 'button') return openForm(v, 'button');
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
      return openForm(v, 'link');
    } else if (id in OPENS) dispatch(state.tr.insertText(OPENS[id]!));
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

  if (editRef) {
    editRef.current = (change) => {
      const v = view.current;
      if (!v || lockedNow.current) return;
      const md = serializeMarkdown(v.state.doc);
      const next = change(md);
      if (next === md) return;
      // A button of the bar is gone after this: without the caret in the text, Ctrl+Z would miss the change.
      const at = document.activeElement;
      if (at === document.body || at?.closest('.job-bar')) v.focus();
      applyDoc(v, withTrailingLine(parseMarkdown(next)), true);
      flush();
    };
  }
  const tellTimer = useRef<number | undefined>(undefined);
  const tellRef = useRef(onText);
  tellRef.current = onText;
  const savesRef = useRef(savesLinks);
  savesRef.current = savesLinks;
  const tell = (wait: number): void => {
    window.clearTimeout(tellTimer.current);
    if (tellRef.current) tellTimer.current = window.setTimeout(() => view.current && tellRef.current?.(serializeMarkdown(view.current.state.doc)), wait);
  };

  if (emptyRef) {
    emptyRef.current = () => !!view.current && !serializeMarkdown(view.current.state.doc).trim();
  }

  if (beginRef) {
    beginRef.current = (start) => {
      const v = view.current;
      if (!v) return;
      const { doc, tr } = v.state;
      const last = doc.lastChild;
      if (last?.type !== N.paragraph || last.content.size) tr.insert(doc.content.size, N.paragraph.create());
      v.dispatch(tr.setSelection(Selection.atEnd(tr.doc)));
      v.focus();
      // As the slash menu makes a question. A blocked line is plain text, put in as typed: the browser drops a bare space at the end.
      if (start === '- ? ') toggleQuestion(v.state, v.dispatch);
      else document.execCommand('insertText', false, start);
      // The empty line behind it comes from `trailingLine`.
    };
  }

  /* -------------------------------------------------- Schwebende Leiste */

  const readBubble = (v: EditorView): void => {
    const sel = v.state.selection;
    if (sel.empty || !(sel instanceof TextSelection) || !v.hasFocus()) {
      setBubble((b) => (b?.form && b.form !== 'color' ? b : null));
      return;
    }
    const text = v.state.doc.textBetween(sel.from, sel.to, ' ', ' ').trim();
    if (!text) {
      setBubble(null);
      return;
    }
    const a = v.coordsAtPos(sel.from);
    const b = v.coordsAtPos(sel.to);
    setBubble((old) => ({ left: (a.left + b.left) / 2, top: Math.min(a.top, b.top), text, form: old?.form ?? null }));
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
    const t = await useStore.getState().numbered(id);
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
        if (aiSpot.current && tr.docChanged) aiSpot.current = moved(aiSpot.current, tr);
        if (tr.docChanged) {
          schedule();
          tell(TELL_MS);
        }
        readMenu(next);
        if (!theirs) readBubble(v);
        setInTable(isInTable(next));
      },
      handleKeyDown(_v, e) {
        // Where done entries stand last or are hidden, Backspace must not join a line to one that is not above it on screen.
        const { empty, $from } = _v.state.selection;
        if (e.key === 'Backspace' && empty && !$from.parentOffset && $from.parent.content.size && _v.dom.closest('.job-sorts')) {
          const above = Selection.findFrom(_v.state.doc.resolve($from.before()), -1, true);
          const done = (pos: number): boolean => !!(_v.nodeDOM(pos) as Element | null)?.closest('li.todo.on');
          if (above && done(above.$from.before()) !== done($from.before())) return true;
        }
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
          followRef(node.attrs['n'] as number);
          event.preventDefault();
          return true;
        }
        return false;
      },
      handleDOMEvents: {
        click: (_v, e) => {
          const button = (e.target as HTMLElement).closest<HTMLElement>('.page-btn');
          if (button) {
            void pressRef.current(v, button);
            return true;
          }
          const sup = (e.target as HTMLElement).closest<HTMLElement>('sup.linked-ref');
          if (!sup) return false;
          const t = resolve(Number(sup.dataset['ref']));
          if (t) useStore.getState().follow(t.id);
          return true;
        },
        // The caret stays where it is when a button in the text is pressed.
        mousedown: (_v, e) => {
          if (!(e.target as HTMLElement).closest('.page-btn')) return false;
          e.preventDefault();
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
        if (files?.length) {
          void takeFiles(files);
          return true;
        }
        const pasted = e.clipboardData?.getData('text/plain') ?? '';
        const { from, to, empty, $from, $to } = v.state.selection;
        const all = pasted.trim().split(/\s+/).map(loneAddress);
        // Not into a line that has words already: there the address belongs to them. The end of a saved link is where
        // the caret stays after one, so the next one counts too.
        const line = $from.parent;
        const afterLink = $from.parentOffset === line.content.size && line.childCount === 1 && line.firstChild!.marks.some((m) => m.type.name === 'link');
        if (savesRef.current && empty && (!line.textContent.trim() || afterLink) && !line.type.spec.code && all.every((u) => u && /^https?:/i.test(u))) {
          const md = serializeMarkdown(v.state.doc);
          const next = addLinks(md, all.map((u) => ({ url: u! })));
          if (next !== md) applyDoc(v, withTrailingLine(parseMarkdown(next)), true);
          return true;
        }
        // An address pasted over a text links that text.
        const url = loneAddress(pasted);
        if (!url || empty || !$from.sameParent($to) || $from.parent.type.spec.code || loneAddress(v.state.doc.textBetween(from, to, ' '))) return false;
        v.dispatch(v.state.tr.removeMark(from, to, M.link).addMark(from, to, M.link.create({ href: url })));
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
        void takeFiles(files, at);
        return true;
      },
    });
    view.current = v;
    tell(0);
    // Somebody clicked into the text before it had arrived: the caret stays where it was.
    if (caret.current !== null) {
      const at = Math.min(caret.current, v.state.doc.content.size);
      v.dispatch(v.state.tr.setSelection(TextSelection.near(v.state.doc.resolve(at))));
      v.focus();
      caret.current = null;
    }
    return () => {
      window.clearTimeout(timer.current);
      window.clearTimeout(tellTimer.current);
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
  const pressRef = useRef(pressButton);
  pressRef.current = pressButton;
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
  }, [book.terms, ws, notes, people, page.title, previews]);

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
  const catalogOf = (name: string): Catalog | undefined => book.catalogs.find((c) => c.name.toLowerCase() === name.toLowerCase());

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
    renameInNotes((latest.current.notes ?? []).filter((n) => n.projectId === page.projectId && n.id !== page.id && n.desc.includes(token)), from, to);
  };

  return (
    <div className={`sec-edit${focused ? ' focused' : ''}`} ref={hostBox} data-previews={previews ? '' : undefined}>
      {!reading && !locked && (
        <div className="sec-tools" role="toolbar" aria-label={tx('sectionEditor.insert')}>
          {canAsk && (
            <button type="button" title={tx('ai.ask')} aria-label={tx('ai.ask')} onMouseDown={run('ai')}>
              {AI_ICON}
            </button>
          )}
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
          {canUpload && (
            <button type="button" title={tx('sectionEditor.catalog')} onMouseDown={run('catalog')}>
              {TOOL_ICON.catalog}
            </button>
          )}
          {page.kind === 'task' && (
            <button type="button" title={tx('sectionEditor.drawing')} onMouseDown={run('draw')} disabled={drawings.busy}>
              {TOOL_ICON.draw}
            </button>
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
      <input
        ref={media}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          // Emptying the field empties its list as well.
          void insertFiles([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      {slots.map((s, i) =>
        createPortal(
          s.kind === 'synced' ? (
            <SyncedPage id={s.name} env={env} look={look} onRef={followRef} />
          ) : page.kind === 'note' && (s.kind !== 'katalog' || (!canUpload && !catalogOf(s.name))) ? (
            <div className="fig">{tx('sectionEditor.onlyInDesignBook', s.name)}</div>
          ) : s.kind === 'katalog' ? (
            <CatalogBlock
              name={s.name}
              catalog={catalogOf(s.name)}
              projectId={page.projectId}
              sectionId={page.kind === 'task' ? page.id : null}
              sectionNum={page.num}
              onRename={renameCatalog}
              onCreate={() =>
                void createDesign('catalog', { projectId: page.projectId, name: s.name, columns: NEW_CATALOG_COLUMNS(), rows: [] })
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
      {languages.node}
      {ai && canAsk && (
        <AskAi
          id={page.id}
          mode={ai.mode}
          place={ai.place}
          look={look}
          textFor={(action) => {
            const [v, spot] = [view.current, aiSpot.current];
            if (!v || !spot) return '';
            return ai.mode === 'page' ? pageText(v.state, spot, action === 'continue') : spot.markdown;
          }}
          onReplace={(md) => takeAnswer((s, spot) => replaceWith(s, spot, md))}
          onInsert={(md) => void takeAnswer((s, spot) => insertAnswer(s, spot, md))}
          onClose={closeAi}
        />
      )}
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
                    <span className={`lab ${toneOf(c.id.slice(6)) ?? ''}`}>{c.label}</span>
                    <span className="no">{c.hint}</span>
                  </button>
                  </Fragment>
                ))
              : menu.kind === 'page' || menu.kind === 'synced' || menu.kind === 'pick'
              ? menu.items.map((p, i) => (
                  <button
                    key={('key' in p ? p.key : p.id) ?? 'new'}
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
                    <span className={`lab ${('cls' in p && p.cls) || ''}`}>{p.label}</span>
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
            style={bubblePlace(bubble)}
            onMouseDown={(e) => {
              if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) e.preventDefault();
            }}
          >
            {bubble.form === 'button' ? (
              <ButtonForm
                onDone={(label, action, title) => {
                  const v = view.current;
                  setBubble(null);
                  if (!v) return;
                  if (label) insertLink(label, buttonHref(action, title))(v.state, v.dispatch);
                  v.focus();
                }}
              />
            ) : bubble.form === 'color' ? (
              <div className="selpop-tones">
                {COLOR_PICKS.map((c) => (
                  <button
                    key={c.href ?? 'none'}
                    type="button"
                    title={c.label}
                    aria-label={c.label}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      const v = view.current;
                      if (v) setColor(c.href)(v.state, v.dispatch);
                      setBubble((b) => b && { ...b, form: null });
                    }}
                  >
                    <span className={(c.href && toneOf(c.href)) || ''}>{c.href ? 'A' : '✕'}</span>
                  </button>
                ))}
              </div>
            ) : bubble.form === 'link' ? (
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
                {canAsk && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      if (view.current) openAi(view.current);
                    }}
                  >
                    ✨ {tx('ai.ask')}
                  </button>
                )}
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
                <button
                  type="button"
                  title={tx('sectionEditor.colour')}
                  aria-label={tx('sectionEditor.colour')}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setBubble({ ...bubble, form: 'color' });
                  }}
                >
                  <span className="selpop-a">A</span>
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

/** Asks what a new button says and does; an empty label means it was cancelled. */
function ButtonForm({ onDone }: { onDone: (label: string, action: ButtonAction, title: string) => void }) {
  const [label, setLabel] = useState('');
  const [action, setAction] = useState<ButtonAction>('task');
  const [title, setTitle] = useState('');
  return (
    <form
      className="selpop-link selpop-btn"
      onSubmit={(e) => {
        e.preventDefault();
        onDone(linkText(label), action, title.trim());
      }}
      onKeyDown={(e) => e.key === 'Escape' && onDone('', action, '')}
    >
      <input autoFocus required value={label} placeholder={tx('sectionEditor.buttonLabel')} aria-label={tx('sectionEditor.buttonLabel')} onChange={(e) => setLabel(e.target.value)} />
      <select value={action} aria-label={tx('sectionEditor.buttonAction')} onChange={(e) => setAction(e.target.value as ButtonAction)}>
        {BUTTON_ACTIONS.map((a) => (
          <option key={a} value={a}>
            {ACTION_LABEL[a]}
          </option>
        ))}
      </select>
      <input required value={title} placeholder={tx('sectionEditor.buttonTitle')} aria-label={tx('sectionEditor.buttonTitle')} onChange={(e) => setTitle(e.target.value)} />
      <button type="submit">{tx('sectionEditor.ok')}</button>
    </form>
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

