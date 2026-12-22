import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { toggleMark } from 'prosemirror-commands';
import { EditorState, TextSelection, type Command, type Transaction } from 'prosemirror-state';
import { addColumnAfter, addRowAfter, deleteColumn, deleteRow, isInTable } from 'prosemirror-tables';
import { EditorView } from 'prosemirror-view';
import { guideQuestion } from '@shared/design.js';
import type { SectionInfo } from '@shared/designStats.js';
import type { Catalog, Task } from '@shared/model.js';
import { useStore } from '../store.js';
import { useDictation } from '../ui/dictation.js';
import { DrawingEmbed, useDrawings } from '../ui/Drawings.js';
import { TOOL_ICON } from '../ui/icons.js';
import { useUpload } from '../ui/imageDrop.js';
import { refLabel, refResolver, searchRefs, type RefTarget } from '../ui/refs.js';
import { imageUrl } from '../api.js';
import { CatalogBlock, NEW_CATALOG_COLUMNS } from './Catalog.js';
import { createDesign, type Book } from './data.js';
import { parseMarkdown, serializeMarkdown } from './editor/markdown.js';
import {
  designPlugins,
  insertBlock,
  newDecision,
  newTable,
  refreshDecorations,
  toggleList,
  toggleQuestion,
  withTrailingLine,
  type EditorEnv,
} from './editor/plugins.js';
import { schema } from './editor/schema.js';
import { DecisionView, EmbedRegistry, EmbedView, QuestionView, RefView, type RefLook } from './editor/views.js';
import { tx } from '../../shared/i18n/index.js';

const N = schema.nodes;
const M = schema.marks;

/** Wie lange nach dem letzten Tastendruck gespeichert wird. */
const SAVE_MS = 700;

/** Neu angelegte Aufgaben blinken kurz in der Liste (U5). */
export const freshTasks = new Map<string, number>();

/** Die Befehle im `/`-Menü (W9): wie in Beschreibungen, dazu Entscheidung, Katalog, Zeichnung. */
type Slash = { id: string; label: string; hint: string; keywords: string[] };
const SLASH: Slash[] = [
  { id: 'todo', label: tx('sectionEditor.todolist'), hint: '[ ]', keywords: ['todo', 'checklist', 'checkbox', 'tasks'] },
  { id: 'question', label: tx('sectionEditor.openQuestion'), hint: '?', keywords: ['unclear', 'open', 'question'] },
  { id: 'list', label: tx('sectionEditor.list'), hint: '-', keywords: ['list', tx('sectionEditor.bulleted'), 'points', 'list'] },
  { id: 'table', label: tx('sectionEditor.table'), hint: '', keywords: ['table', 'table', 'spalten', 'zeilen'] },
  { id: 'decision', label: tx('sectionEditor.decision'), hint: '', keywords: ['decision', 'beschluss', 'decision'] },
  { id: 'catalog', label: tx('sectionEditor.catalog'), hint: '', keywords: ['catalog', 'table', 'enemies', 'list'] },
  { id: 'draw', label: tx('sectionEditor.drawing'), hint: '', keywords: ['drawing', 'skizze', 'excalidraw', 'draw'] },
];

type Menu =
  | { kind: 'slash'; from: number; to: number; items: Slash[] }
  | { kind: 'ref' | 'sec'; from: number; to: number; items: RefTarget[] };

type Bubble = { left: number; top: number; text: string; link: boolean };

/** Ein Katalogname, der im Projekt noch frei ist. */
const freeName = (catalogs: Catalog[], base = tx('sectionEditor.catalog')): string => {
  const taken = new Set(catalogs.map((c) => c.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
};

export function SectionEditor({
  section,
  book,
  reading,
  onJump,
  onAddTerm,
}: {
  section: SectionInfo;
  book: Book;
  reading: boolean;
  /** Zu einem Abschnitt im Designbuch springen. */
  onJump: (id: string) => void;
  /** „Ins Glossar“ aus der Markierung (L4). */
  onAddTerm: (text: string) => void;
}) {
  const task = section.task;
  const ws = useStore((s) => s.ws);
  const stubs = useStore((s) => s.boot?.refStubs);
  const patch = useStore((s) => s.patch);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const saved = useRef('');
  const timer = useRef<number | undefined>(undefined);
  const registry = useMemo(() => new EmbedRegistry(), []);
  const slots = useSyncExternalStore(registry.subscribe, registry.get);
  const drawings = useDrawings({ kind: 'task', id: task.id }, task.desc);
  const gddFolder = useStore((s) => s.settings.designImageFolder);
  const uploader = useUpload(task.projectId, { top: gddFolder });
  const file = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [active, setActive] = useState(0);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null);
  const dismissed = useRef<number | null>(null);
  const [bubble, setBubble] = useState<Bubble | null>(null);
  const [href, setHref] = useState('');
  const [focused, setFocused] = useState(false);
  // Steht die Schreibmarke in einer Tabelle, zeigt die Leiste Zeilen und Spalten.
  const [inTable, setInTable] = useState(false);

  // Was die Erweiterungen nachschlagen, immer zum neuesten Stand.
  const latest = useRef({ book, ws, stubs, task, section });
  latest.current = { book, ws, stubs, task, section };

  const resolve = (n: number): RefTarget | null => {
    const l = latest.current;
    return l.ws ? refResolver(l.ws, l.stubs)(n) : null;
  };
  const look: RefLook = (n) => {
    const t = resolve(n);
    if (!t) return { label: `$${n}`, className: 'ref missing', title: tx('sectionEditor.doesNotExistAnymoreDeleted', n) };
    const cls = `ref${t.section ? ' sec-ref' : ''}${t.done ? ' done' : ''}${t.archived || t.dropped ? ' gone' : ''}`;
    return {
      label: refLabel(t),
      className: cls,
      title: tx('sectionEditor.clickToOpen', n, t.archived ? tx('common.suffixArchived') : '', t.dropped ? tx('common.suffixDiscarded') : '', t.done ? tx('common.suffixDone') : ''),
    };
  };

  const env: EditorEnv = {
    terms: () => latest.current.book.terms.filter((t) => t.term.trim()).map((t) => ({ term: t.term, defined: !!t.desc.trim() })),
    sectionRef: (num) => latest.current.book.sections.find((s) => s.num === num)?.task.ref ?? null,
    guide: () => guideQuestion(latest.current.task.title),
    onLink: () => {
      setHref('');
      setBubble((b) => (b ? { ...b, link: true } : b));
    },
  };

  /* ------------------------------------------------------------ Speichern */

  const flush = (): void => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const v = view.current;
    if (!v) return;
    const md = serializeMarkdown(v.state.doc);
    if (md === saved.current) return;
    saved.current = md;
    void patch('task', latest.current.task.id, { desc: md });
  };

  /* -------------------------------------------------------- Menüs am Cursor */

  const readMenu = (state: EditorState): void => {
    const { $from, empty } = state.selection;
    if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code) {
      setMenu(null);
      return;
    }
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
    const base = $from.pos - $from.parentOffset;
    let next: Menu | null = null;
    const slash = /^\/([\p{L}]{0,20})$/u.exec(before);
    const dollar = /(^|[^\w$])\$([^\s$￼]{0,40})$/.exec(before);
    const para = /(^|[^\w§])§([^\s§￼]{0,40})$/.exec(before);
    const l = latest.current;
    if (slash) {
      const q = (slash[1] ?? '').toLowerCase();
      const items = SLASH.filter((c) => !q || c.label.toLowerCase().includes(q) || c.keywords.some((k) => k.startsWith(q)));
      next = { kind: 'slash', from: base, to: $from.pos, items };
    } else if (dollar && l.ws) {
      const q = dollar[2] ?? '';
      next = { kind: 'ref', from: $from.pos - q.length - 1, to: $from.pos, items: searchRefs(l.ws, q, l.task.projectId, l.task.id) };
    } else if (para && l.ws) {
      const q = para[2] ?? '';
      next = { kind: 'sec', from: $from.pos - q.length - 1, to: $from.pos, items: searchRefs(l.ws, q, l.task.projectId, l.task.id, true) };
    }
    if (next && dismissed.current === next.from) next = null;
    if (!next || next.from !== dismissed.current) dismissed.current = null;
    if (next && !next.items.length) next = null;
    setMenu((m) => {
      if (m?.from !== next?.from || m?.to !== next?.to) setActive(0);
      return next;
    });
  };

  const takeMenu = (item: Slash | RefTarget): void => {
    const v = view.current;
    if (!v || !menu) return;
    const tr = v.state.tr.delete(menu.from, menu.to);
    v.dispatch(tr);
    if (menu.kind === 'slash') runCommand((item as Slash).id);
    else v.dispatch(v.state.tr.replaceSelectionWith(N.ref.create({ n: (item as RefTarget).ref })).insertText(' '));
    setMenu(null);
    v.focus();
  };

  /* -------------------------------------------------------------- Befehle */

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
      projectId: latest.current.task.projectId,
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
      if (cur) insertBlock(N.embed.create({ kind: 'drawing', name }))(cur.state, cur.dispatch);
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
    if (!v) return;
    const { state, dispatch } = v;
    if (id === 'list') toggleList(N.bullet_list)(state, dispatch);
    else if (id === 'olist') toggleList(N.ordered_list)(state, dispatch);
    else if (id === 'todo') toggleList(N.bullet_list, false)(state, dispatch);
    else if (id === 'question') toggleQuestion(state, dispatch);
    else if (id === 'decision') insertBlock(newDecision(), 'inside')(state, dispatch);
    else if (id === 'table') insertBlock(newTable(), 'inside')(state, dispatch);
    else if (id === 'ref' || id === 'section') v.dispatch(state.tr.insertText(id === 'ref' ? '$' : '§'));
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
    const id = await useStore.getState().addTask({ projectId: task.projectId, title, sectionId: task.id });
    const t = id ? useStore.getState().ws?.task(id) : null;
    const cur = view.current;
    if (!t || !cur) return;
    freshTasks.set(t.id, Date.now());
    // Die Stelle bleibt markiert und bekommt die Nummer der Aufgabe (U1).
    const map = cur.state.doc.eq(docBefore) ? { from, to } : null;
    if (map) cur.dispatch(cur.state.tr.addMark(map.from, map.to, M.linked.create({ ref: t.ref })));
    flush();
    useStore.getState().say(tx('sectionEditor.createdAttachedToTheSpot', t.ref, latest.current.section.num));
  };

  const applyLink = (): void => {
    const v = view.current;
    if (!v) return;
    const { from, to } = v.state.selection;
    const url = href.trim();
    const tr = v.state.tr.removeMark(from, to, M.link);
    if (url) tr.addMark(from, to, M.link.create({ href: /^[a-z]+:|^\/|^#/i.test(url) ? url : `https://${url}` }));
    v.dispatch(tr);
    setBubble(null);
    v.focus();
  };

  /* ------------------------------------------------------ Editor anlegen */

  useEffect(() => {
    if (!host.current) return;
    const doc = withTrailingLine(parseMarkdown(task.desc));
    saved.current = serializeMarkdown(doc);
    const state = EditorState.create({ doc, plugins: designPlugins(env) });
    const v = new EditorView(host.current, {
      state,
      attributes: { class: 'pm body-text', spellcheck: 'false', 'aria-label': tx('sectionEditor.textOf', section.num, task.title) },
      nodeViews: {
        question: (node, view, getPos) => new QuestionView(node, view, getPos),
        decision: (node) => new DecisionView(node),
        embed: (node) => new EmbedView(node, registry),
        ref: (node) => new RefView(node, () => look),
      },
      dispatchTransaction(tr: Transaction) {
        const next = v.state.apply(tr);
        v.updateState(next);
        if (tr.docChanged) {
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(flush, SAVE_MS);
        }
        readMenu(next);
        readBubble(v);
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
          else useStore.getState().reveal(t.id);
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
          if (t) useStore.getState().reveal(t.id);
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
        const files = (e as DragEvent).dataTransfer?.files;
        if (!files?.length) return false;
        const at = v2.posAtCoords({ left: (e as DragEvent).clientX, top: (e as DragEvent).clientY })?.pos;
        void insertImages(files, at);
        return true;
      },
    });
    view.current = v;
    return () => {
      flush();
      v.destroy();
      view.current = null;
    };
    // Ein Editor je Abschnitt; was sich am Abschnitt ändert, kommt über die Effekte darunter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.id]);

  const menuRef = useRef(menu);
  menuRef.current = menu;
  const activeRef = useRef(active);
  activeRef.current = active;
  const takeRef = useRef(takeMenu);
  takeRef.current = takeMenu;
  const onJumpRef = useRef(onJump);
  onJumpRef.current = onJump;
  const hostBox = useRef<HTMLDivElement>(null);

  // Woanders geändert (anderer Tab, MCP, Rückgängig): neu laden, solange hier niemand schreibt.
  useEffect(() => {
    const v = view.current;
    if (!v || v.hasFocus()) return;
    const doc = withTrailingLine(parseMarkdown(task.desc));
    const md = serializeMarkdown(doc);
    if (md === saved.current) return;
    saved.current = md;
    v.updateState(EditorState.create({ doc, plugins: v.state.plugins }));
  }, [task.desc]);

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
  }, [book.terms, ws, task.title]);

  useLayoutEffect(() => {
    const v = view.current;
    if (!menu || !v) {
      setMenuPos(null);
      return;
    }
    const c = v.coordsAtPos(menu.from);
    setMenuPos({ left: c.left, top: c.bottom + 4 });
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
      if (s.id === task.id || !s.task.desc.includes(token)) continue;
      void patch('task', s.id, { desc: s.task.desc.split(token).join(`![[katalog:${to}]]`) });
    }
  };

  return (
    <div className={`sec-edit${focused ? ' focused' : ''}`} ref={hostBox}>
      {!reading && (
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
          <button type="button" title={tx('sectionEditor.catalog')} onMouseDown={run('catalog')}>
            {TOOL_ICON.catalog}
          </button>
          <button type="button" title={tx('sectionEditor.drawing')} onMouseDown={run('draw')} disabled={drawings.busy}>
            {TOOL_ICON.draw}
          </button>
          <button type="button" title={tx('sectionEditor.image')} onMouseDown={run('image')} disabled={uploader.busy}>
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
          s.kind === 'katalog' ? (
            <CatalogBlock
              name={s.name}
              catalog={catalogs.find((c) => c.name.toLowerCase() === s.name.toLowerCase())}
              projectId={task.projectId}
              sectionId={task.id}
              sectionNum={section.num}
              onRename={renameCatalog}
              onCreate={() =>
                void createDesign<Catalog>('catalog', { projectId: task.projectId, name: s.name, columns: NEW_CATALOG_COLUMNS(), rows: [] })
              }
            />
          ) : (
            <DrawingSlot name={s.name} task={task} list={drawings.list} open={drawings.open} />
          ),
          s.dom,
          `${s.kind}:${s.name}:${i}`,
        ),
      )}
      {drawings.editor}
      {menu && menuPos &&
        createPortal(
          <div className="ref-pick" role="listbox" style={{ left: menuPos.left, top: menuPos.top }}>
            {menu.kind === 'slash'
              ? menu.items.map((c, i) => (
                  <button
                    key={c.id}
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
                {short && (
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
  task,
  list,
  open,
}: {
  name: string;
  task: Task;
  list: ReturnType<typeof useDrawings>['list'];
  open: ReturnType<typeof useDrawings>['open'];
}) {
  const d = list.find((x) => x.name === name.trim());
  const known = useStore((s) => s.boot?.drawings?.some((x) => x.taskId === task.id && x.name === name.trim()));
  if (d) return <DrawingEmbed drawing={d} onOpen={() => open(d)} />;
  return <div className="fig">{known ? tx('sectionEditor.loadingDrawing') : tx('sectionEditor.drawingDoesNotExistAnymore', name)}</div>;
}

