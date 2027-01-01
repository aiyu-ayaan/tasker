import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PAPERS, paperId, SHAPES, type CanvasItem } from '@shared/canvas.js';
import { moved } from '@shared/ink.js';
import type { Note } from '@shared/model.js';
import type { Pt } from '@shared/ink.js';
import { refsIn } from '@shared/refs.js';
import { tx } from '@shared/i18n/index.js';
import { imageUrl } from '../api.js';
import { nameOf, type LiveDoc } from '../liveSocket.js';
import { useStore } from '../store.js';
import { tagHue } from '../ui/colors.js';
import { useUpload } from '../ui/imageDrop.js';
import { useMenu, type MenuItem } from '../ui/Menu.js';
import { noteTitle } from '../ui/NotesNav.js';
import { refLabel, useRefResolver } from '../ui/refs.js';
import { CARD_ICON, CV_ICON, SHAPE_ICON } from './icons.js';
import { CanvasDoc, itemId, type Edit } from './doc.js';
import { Others } from './others.js';
import { activeTool, BARS, isSpacePanTarget, MAX_ZOOM, MIN_ZOOM, onRing, RING, ringAt, ringScale, RULER_HALF, START, Surface, type InkTool, type Settings, type Tool, type View } from './surface.js';
import './canvas.css';

const SETTINGS_KEY = 'tasker.canvasTools';
const COLORS = ['', '#e03131', '#f08c00', '#2f9e44', '#1971c2', '#7048e8', '#c2255c', '#868e96'];
const MARKERS = ['#ffd43b', '#8ce99a', '#74c0fc', '#faa2c1', '#ffa94d', '#b197fc'];
const STICKIES = ['#ffe08a', '#b2f2bb', '#a5d8ff', '#fcc2d7', '#ffd8a8', '#d0bfff'];
const SIZES: Record<InkTool | 'shape', number[]> = { pen: [1.5, 3, 5, 9], pencil: [2, 4, 7, 12], marker: [10, 18, 28, 44], shape: [1.5, 3, 5, 9] };
const RUBBERS = [8, 16, 32, 64];
const MAX_CARDS = 300;
/** How each canvas was last seen, until the app is closed. */
const views = new Map<string, View>();
/** The same on every canvas of this window, so that it can be put onto another one. */
let copied: CanvasItem[] = [];

const readSettings = (): Settings => {
  try {
    const kept = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>;
    return { ...START, ...kept, styles: { ...START.styles, ...kept.styles }, ruler: false };
  } catch {
    return START;
  }
};

const TOOLS: { tool: Tool; key: string }[] = [
  { tool: 'select', key: 'V' },
  { tool: 'hand', key: 'H' },
  { tool: 'pen', key: 'P' },
  { tool: 'pencil', key: 'B' },
  { tool: 'marker', key: 'M' },
  { tool: 'eraser', key: 'E' },
  { tool: 'shape', key: 'S' },
  { tool: 'text', key: 'T' },
  { tool: 'sticky', key: 'N' },
];

type Writing = { id: string | null; item: Extract<CanvasItem, { t: 'text' | 'sticky' }> };

/** `live`: its room on the live server, if there is one. */
export function Canvas({ note, canWrite, live }: { note: Note; canWrite: boolean; live: LiveDoc | null }) {
  const [doc, setDoc] = useState<CanvasDoc | null>(null);
  useEffect(() => {
    const d = CanvasDoc.join(note.id);
    setDoc(d);
    return () => {
      setDoc(null);
      d.leave();
    };
  }, [note.id]);
  return doc ? <Board key={note.id} doc={doc} note={note} canWrite={canWrite} live={live} /> : <div className="cv" />;
}

function Board({ doc, note, canWrite, live: page }: { doc: CanvasDoc; note: Note; canWrite: boolean; live: LiveDoc | null }) {
  useSyncExternalStore(doc.subscribe, () => doc.version);
  const box = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const live = useRef<HTMLCanvasElement>(null);
  const below = useRef<HTMLDivElement>(null);
  const above = useRef<HTMLDivElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const surface = useRef<Surface | null>(null);
  const others = useRef<Others | null>(null);
  const [where, setWhere] = useState<ReadonlyMap<number, Pt>>(new Map());
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [settings, setSettings] = useState(readSettings);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [writing, setWriting] = useState<Writing | null>(null);
  const [ring, setRing] = useState<Pt | null>(null);
  /** The ring that is on the screen: stays until it has closed. */
  const [ringShown, setRingShown] = useState<Pt | null>(null);
  if (ring && ring !== ringShown) setRingShown(ring);
  const [percent, setPercent] = useState(100);
  const [panning, setPanning] = useState(false);
  const [space, setSpace] = useState(false);
  const [readOnly, setReadOnly] = useState(true);
  const theme = useStore((s) => s.settings.theme);
  const menu = useMenu();
  const { upload, busy } = useUpload(note.projectId);
  const canEdit = canWrite && doc.state === 'ready';
  const may = canEdit && !readOnly;
  const toggleReadOnly = (): void => {
    setReadOnly((was) => {
      const next = !was;
      if (next) {
        surface.current?.select([]);
        setWriting(null);
        setRing(null);
        setRingShown(null);
      }
      return next;
    });
  };

  const change = (to: Partial<Settings>): void =>
    setSettings((was) => {
      const now = { ...was, ...to };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(now));
      return now;
    });
  const pick = (tool: Tool): void => {
    if (tool !== 'select') surface.current?.select([]);
    change({ tool });
  };

  const paper = doc.list.findLast(([, i]) => i.t === 'paper');
  const kind = paper?.[1].t === 'paper' ? paper[1].kind : 'dots';
  const kindNow = useRef(kind);
  kindNow.current = kind;
  const placePaper = (v: View): void => {
    const el = box.current;
    if (!el) return;
    // The pattern gets coarser before it turns into a grey area.
    let step = 32 * v.k;
    while (step < 14) step *= 4;
    el.style.backgroundSize = `${step}px ${step}px`;
    el.style.backgroundPosition = `${-v.x * v.k}px ${-v.y * v.k}px`;
  };

  const writeAt = (at: { x: number; y: number }, id: string | null): void => {
    if (!may) return;
    const there = id && doc.items.get(id);
    if (there && (there.t === 'text' || there.t === 'sticky')) return setWriting({ id, item: there });
    const s = surface.current!.settings;
    const z = doc.top;
    setWriting({
      id: null,
      item: s.tool === 'sticky' ? { t: 'sticky', z, x: at.x - 90, y: at.y - 90, w: 180, h: 180, text: '', color: s.sticky } : { t: 'text', z, x: at.x, y: at.y - 14, w: 280, h: 28, text: '', color: '', size: 18 },
    });
  };
  const openCard = (id: string): void => {
    const item = doc.items.get(id);
    if (item?.t !== 'card') return;
    const s = useStore.getState();
    if (item.to.startsWith('/s/')) return s.reveal(item.to.slice(3));
    const n = Number(item.to.slice(1));
    const at = s.ws?.tasks.find((t) => t.ref === n) ?? s.ws?.milestones.find((m) => m.ref === n);
    if (at) s.follow(at.id);
  };
  const tell = useRef({ writeAt, openCard, change });
  tell.current = { writeAt, openCard, change };

  useLayoutEffect(() => {
    const s = new Surface(box.current!, base.current!, live.current!, doc, {
      view: (v) => {
        views.set(doc.id, v);
        if (others.current?.at.size) setView(v);
        const t = `scale(${v.k}) translate(${-v.x}px, ${-v.y}px)`;
        for (const el of [below.current, above.current]) if (el) el.style.transform = t;
        placePaper(v);
        setPercent(Math.round(v.k * 100));
      },
      selected: setSelected,
      write: (at, id) => tell.current.writeAt(at, id),
      open: (id) => tell.current.openCard(id),
      penSeen: () => tell.current.change({ penSeen: true }),
      ring: setRing,
      tell: (sign) => others.current?.tell(sign),
      panning: setPanning,
    });
    surface.current = s;
    const seen = views.get(doc.id);
    if (seen) s.setView(seen);
    else s.showAll();
    return () => s.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc]);
  useEffect(() => {
    const s = surface.current;
    if (!page || !s) return;
    const o = new Others(doc.id, page, (id) => doc.items.has(id), () => {
      setWhere(new Map(o.at));
      setView(s.view);
      s.look('live');
    });
    others.current = o;
    s.drawing = () => o.drawing;
    page.jumpTo = (cursor) => void o.read(cursor).then((sign) => sign?.at && s.goTo(sign.at));
    return () => {
      page.jumpTo = null;
      s.drawing = () => [];
      others.current = null;
      o.stop();
      setWhere(new Map());
    };
  }, [page, doc]);
  // What was there arrives a moment later.
  const shown = useRef(views.has(doc.id));
  useEffect(() => {
    if (doc.state !== 'ready' || shown.current) return;
    shown.current = true;
    surface.current?.showAll();
  }, [doc.state]);
  useLayoutEffect(() => {
    const s = surface.current!;
    s.settings = settings;
    s.mayWrite = may;
    s.look();
  }, [settings, may]);
  useEffect(() => surface.current?.themed(), [theme]);
  useEffect(() => {
    const set = (on: boolean): void => {
      if (surface.current) surface.current.space = on;
      setSpace(on);
    };
    const down = (e: KeyboardEvent): void => {
      if ((e.key !== ' ' && e.code !== 'Space') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!isSpacePanTarget(e.target, box.current)) return;
      e.preventDefault();
      if (!e.repeat) set(true);
    };
    const up = (e: KeyboardEvent): void => {
      if (e.key !== ' ' && e.code !== 'Space') return;
      if (!surface.current?.space) return;
      e.preventDefault();
      set(false);
    };
    const clear = (): void => {
      if (surface.current?.space) set(false);
    };
    const vis = (): void => {
      if (document.hidden) clear();
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', vis);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', vis);
    };
  }, []);
  // What somebody else has deleted is not selected any more.
  useEffect(() => {
    if ([...selected].some((id) => !doc.items.has(id))) surface.current?.select([...selected].filter((id) => doc.items.has(id)));
  });

  /* ---------------------------------------------------------- Selected */

  const chosen = (): [string, CanvasItem][] => doc.list.filter(([id]) => selected.has(id));
  const remove = (): void => {
    if (!may) return;
    doc.edit(new Map([...selected].map((id) => [id, null])));
    surface.current?.select([]);
  };
  const paste = (items: CanvasItem[], off = 24): void => {
    if (!may) return;
    let z = doc.top;
    const edit: Edit = new Map(items.map((i) => [itemId(), { ...moved(i, off, off), z: z++ }]));
    doc.edit(edit);
    change({ tool: 'select' });
    surface.current?.select(edit.keys());
  };
  const recolor = (color: string): void => {
    if (!may) return;
    doc.edit(new Map(chosen().flatMap(([id, i]) => ('color' in i && !(i.t === 'sticky' && !color) ? [[id, { ...i, color }] as const] : []))));
  };
  const lay = (front: boolean): void => {
    if (!may) return;
    const all = chosen();
    const lowest = Math.min(0, ...doc.list.map(([, i]) => i.z));
    doc.edit(new Map(all.map(([id, i], n) => [id, { ...i, z: front ? doc.top + n : lowest - all.length + n }])));
  };

  /* ------------------------------------------------------- What is added */

  /** Back to the canvas, unless something else was chosen: the keys work there. */
  const focus = (): void => void requestAnimationFrame(() => document.activeElement === document.body && box.current?.focus({ preventScroll: true }));

  const addImages = async (list: FileList | File[] | null, at = surface.current!.middle): Promise<void> => {
    if (!may) return;
    const done = await upload(list);
    if (!done.length || !surface.current?.mayWrite) return;
    let [z, x, y] = [doc.top, at.x, at.y];
    // Not exactly onto the last one, which would be hidden then.
    while (doc.list.some(([, i]) => i.t === 'image' && Math.abs(i.x + i.w / 2 - x) < 12 && Math.abs(i.y + i.h / 2 - y) < 12)) [x, y] = [x + 24, y + 24];
    const edit: Edit = new Map();
    for (const m of done) {
      const k = Math.min(1, 480 / m.width);
      const [w, h] = [m.width * k, m.height * k];
      edit.set(itemId(), { t: 'image', z: z++, x: x - w / 2, y: y - h / 2, w, h, src: `/api/bilder/${m.id}` });
      x += w + 20;
    }
    doc.edit(edit);
  };
  const addCard = (to: string): void => {
    if (!may) return;
    const { x, y } = surface.current!.middle;
    const id = itemId();
    doc.edit(new Map([[id, { t: 'card', z: doc.top, x: x - 130, y: y - 28, w: 260, h: 56, to }]]));
    change({ tool: 'select' });
    surface.current!.select([id]);
    focus();
  };
  const cardMenu = (): MenuItem[] => {
    const { boot } = useStore.getState();
    const mine = <T extends { projectId: string }>(all: T[]): T[] => all.filter((x) => x.projectId === note.projectId);
    // shortcut: only the first 300 tasks; the menu has to search on its own once projects with more need it.
    const tasks = mine(boot?.tasks ?? []).filter((t) => t.ref && !t.doc && t.status !== 'done').slice(0, MAX_CARDS);
    const all: MenuItem[] = [
      ...mine(boot?.notes ?? []).filter((n) => n.id !== note.id).map((n) => ({ label: `${n.icon || '📄'} ${noteTitle(n)}`, onSelect: () => addCard(`/s/${n.id}`) })),
      ...tasks.map((t) => ({ label: `$${t.ref} ${t.title}`, onSelect: () => addCard(`$${t.ref}`) })),
    ];
    return all.length ? [{ filter: tx('canvas.findCard') }, ...all] : [{ head: tx('canvas.noCards') }];
  };
  const pasted = (e: React.ClipboardEvent): void => {
    if (!may || (e.target as Element).closest('textarea, input')) return;
    e.preventDefault();
    if ([...e.clipboardData.files].some((f) => f.type.startsWith('image/'))) return void addImages(e.clipboardData.files);
    const text = e.clipboardData.getData('text/plain').trim();
    if (text === COPIED && copied.length) return paste(copied);
    if (!text) return;
    if (/^\$\d+$/.test(text) && refsIn(text).length) return addCard(text);
    const at = surface.current!.middle;
    doc.edit(new Map([[itemId(), { t: 'text', z: doc.top, x: at.x - 160, y: at.y, w: 320, h: 24 * text.split('\n').length, text: text.slice(0, 20_000), color: '', size: 18 }]]));
  };

  const keys = (e: React.KeyboardEvent): void => {
    if ((e.target as Element).closest('textarea, input')) return;
    const s = surface.current!;
    const k = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    const done = (): void => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (mod && (k === '=' || k === '+' || k === '-' || k === '0')) {
      s.zoom(k === '0' ? 1 : s.view.k * (k === '-' ? 0.8 : 1.25));
      return done();
    }
    if (e.key.startsWith('Arrow') && e.target === box.current) {
      const [dx, dy] = [(k === 'arrowright' ? 1 : 0) - (k === 'arrowleft' ? 1 : 0), (k === 'arrowdown' ? 1 : 0) - (k === 'arrowup' ? 1 : 0)];
      if (selected.size && may) doc.edit(new Map(chosen().map(([id, i]) => [id, moved(i, dx * (e.shiftKey ? 32 : 4), dy * (e.shiftKey ? 32 : 4))])));
      else s.setView({ ...s.view, x: s.view.x + (dx * 80) / s.view.k, y: s.view.y + (dy * 80) / s.view.k });
      return done();
    }
    if (!may) return;
    if (mod && k === 'z') {
      if (e.shiftKey) doc.redo();
      else doc.undo();
      return done();
    }
    if (mod && k === 'y') {
      doc.redo();
      return done();
    }
    if (mod && k === 'a') {
      change({ tool: 'select' });
      s.select(doc.list.filter(([, i]) => i.t !== 'paper').map(([id]) => id));
      return done();
    }
    if (selected.size && mod && k === 'd') {
      paste(chosen().map(([, i]) => i));
      return done();
    }
    if (selected.size && (e.key === 'Delete' || e.key === 'Backspace')) {
      remove();
      return done();
    }
    if (ring && e.key === 'Escape') {
      setRing(null);
      return done();
    }
    if (selected.size && e.key === 'Escape') {
      s.select([]);
      return done();
    }
    if (mod || e.altKey) return;
    const tool = TOOLS.find((t) => t.key.toLowerCase() === k);
    if (tool) {
      pick(tool.tool);
      done();
    }
  };
  const copy = (cut: boolean) => (e: React.ClipboardEvent): void => {
    if (!selected.size || (e.target as Element).closest('textarea, input')) return;
    copied = chosen().map(([, i]) => i);
    e.clipboardData.setData('text/plain', COPIED);
    e.preventDefault();
    if (cut && may) remove();
  };

  /** The hand that holds the pen may lie on the tools: nothing it does there counts. A click by key has no `detail`. */
  const palm = useRef(false);
  const guard = {
    onPointerDownCapture: (e: React.PointerEvent): void => void (palm.current = !!surface.current?.palm(e.nativeEvent)),
    onClickCapture: (e: React.MouseEvent): void => {
      if (!palm.current || !e.detail) return;
      e.preventDefault();
      e.stopPropagation();
    },
  };

  const finish = (text: string, h: number): void => {
    if (!writing || !may) return;
    focus();
    const { id, item } = writing;
    setWriting(null);
    const now = text.trimEnd();
    if (!now) return doc.edit(id ? new Map([[id, null]]) : new Map());
    const next = { ...item, text: now.slice(0, 20_000), h: item.t === 'sticky' ? Math.max(item.w, h) : h };
    if (!id || now !== item.text) doc.edit(new Map([[id ?? itemId(), next]]));
  };

  const say = doc.state === 'loading' ? tx('canvas.loading') : doc.state === 'failed' ? tx('canvas.failed') : doc.state === 'locked' ? tx('canvas.locked') : null;
  const shownTool = activeTool(settings.tool, may, space);

  return (
    <div
      className={`cv paper-${kind} tool-${shownTool} bar-${settings.bar}${panning ? ' panning' : ''}${!may ? ' read-only' : ''}`}
      ref={box}
      tabIndex={0}
      role="application"
      aria-label={tx('canvas.surface')}
      onKeyDown={keys}
      onPaste={pasted}
      onCopy={copy(false)}
      onCut={copy(true)}
      onDragOver={(e) => may && e.preventDefault()}
      onDrop={(e) => {
        if (!may || !e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        const r = box.current!.getBoundingClientRect();
        void addImages(e.dataTransfer.files, surface.current!.world({ x: e.clientX - r.left, y: e.clientY - r.top }));
      }}
    >
      <div className="cv-below" ref={below}>
        {doc.list.map(([id, item]) => (id === writing?.id ? null : <Thing key={id} item={item} open={() => openCard(id)} />))}
      </div>
      <canvas className="cv-ink" ref={base} />
      <canvas className="cv-ink cv-live" ref={live} />
      <div className="cv-above" ref={above}>
        {writing && may && <Writer key={writing.id ?? 'new'} item={writing.item} done={finish} />}
      </div>
      {page?.others.map((p) => {
        const at = where.get(p.id);
        return (
          at && (
            <div key={p.id} className="cv-other" aria-hidden="true" style={{ transform: `translate(${(at.x - view.x) * view.k}px, ${(at.y - view.y) * view.k}px)`, '--h': tagHue(nameOf(p)) } as React.CSSProperties}>
              <svg width="16" height="16" viewBox="0 0 16 16">
                <path d="M1 1l13 5-5.500 2.500L6 14z" />
              </svg>
              <span>{nameOf(p)}</span>
            </div>
          )
        );
      })}
      {say && <p className="cv-say">{say}</p>}
      {settings.ruler && may && <Ruler surface={surface.current} />}
      {doc.state === 'ready' && (
        <div className="cv-bar" role="toolbar" aria-label={tx('canvas.tools')} aria-orientation={settings.bar === 'bottom' ? 'horizontal' : 'vertical'} {...guard}>
          {may ? (
            <>
              <Options
                settings={settings}
                change={change}
                some={selected.size}
                recolor={recolor}
                colored={chosen().some(([, i]) => 'color' in i)}
                stickies={chosen().every(([, i]) => i.t === 'sticky')}
                actions={[
                  { icon: CV_ICON.copy, label: tx('canvas.duplicate'), run: () => paste(chosen().map(([, i]) => i)) },
                  { icon: CV_ICON.front, label: tx('canvas.front'), run: () => lay(true) },
                  { icon: CV_ICON.back, label: tx('canvas.back'), run: () => lay(false) },
                  { icon: CV_ICON.trash, label: tx('canvas.delete'), run: remove },
                ]}
              />
              <div className="cv-tools">
                {TOOLS.map((t) => (
                  <Button key={t.tool} on={shownTool === t.tool} label={`${tx(`canvas.${t.tool}`)} (${t.key})`} onClick={() => pick(t.tool)}>
                    {CV_ICON[t.tool]}
                  </Button>
                ))}
                <Button label={tx('canvas.image')} disabled={busy} onClick={() => files.current?.click()}>
                  {CV_ICON.image}
                </Button>
                <Button label={tx('canvas.card')} menu onClick={(e) => menu.openAt(e.currentTarget, cardMenu())}>
                  {CARD_ICON}
                </Button>
                <i />
                <Button on={settings.ruler} label={tx('canvas.ruler')} onClick={() => change({ ruler: !settings.ruler })}>
                  {CV_ICON.ruler}
                </Button>
                <Button on={settings.inkToShape} label={tx('canvas.inkToShape')} onClick={() => change({ inkToShape: !settings.inkToShape })}>
                  {CV_ICON.magic}
                </Button>
                <Button on={settings.touchDraws ?? !settings.penSeen} label={tx('canvas.touchDraws')} onClick={() => change({ touchDraws: !(settings.touchDraws ?? !settings.penSeen) })}>
                  {CV_ICON.finger}
                </Button>
                <Button
                  label={tx('canvas.paper')}
                  menu
                  onClick={(e) =>
                    menu.openAt(e.currentTarget, PAPERS.map((p) => ({ label: tx(`canvas.paper.${p}`), check: p === kind, onSelect: () => doc.edit(new Map([[paper?.[0] ?? paperId(note.id), { t: 'paper', z: 0, kind: p }]])) })))
                  }
                >
                  {CV_ICON.paper}
                </Button>
                <Button label={tx('canvas.bar')} menu onClick={(e) => menu.openAt(e.currentTarget, BARS.map((bar) => ({ label: tx(`canvas.bar.${bar}`), check: bar === settings.bar, onSelect: () => change({ bar }) })))}>
                  {CV_ICON.bar}
                </Button>
                <i />
                <Button label={tx('canvas.undo')} disabled={!doc.canUndo} onClick={() => doc.undo()}>
                  {CV_ICON.undo}
                </Button>
                <Button label={tx('canvas.redo')} disabled={!doc.canRedo} onClick={() => doc.redo()}>
                  {CV_ICON.redo}
                </Button>
              </div>
            </>
          ) : (
            <div className="cv-tools">
              <Button on label={tx('canvas.hand')} onClick={() => box.current?.focus({ preventScroll: true })}>
                {CV_ICON.hand}
              </Button>
            </div>
          )}
        </div>
      )}
      {ringShown && may && <Ring key={`${ringShown.x} ${ringShown.y}`} pen={ringShown} closing={!ring} closed={() => setRingShown(null)} at={ringAt(ringShown, box.current!.clientWidth, box.current!.clientHeight)} scale={ringScale(box.current!.clientWidth, box.current!.clientHeight)} settings={settings} change={change} pick={pick} doc={doc} close={() => (setRing(null), box.current!.focus({ preventScroll: true }))} guard={guard} />}
      <div className="cv-top" {...guard}>
        {doc.state === 'ready' &&
          (canEdit ? (
            <button
              className={`cv-lock ${readOnly ? 'on' : ''}`}
              title={tx(readOnly ? 'canvas.editMode' : 'canvas.readOnly')}
              aria-label={tx(readOnly ? 'canvas.editMode' : 'canvas.readOnly')}
              aria-pressed={readOnly}
              onClick={toggleReadOnly}
            >
              {readOnly ? CV_ICON.lock : CV_ICON.unlock}
              <span>{tx(readOnly ? 'canvas.readOnlyShort' : 'canvas.lock')}</span>
            </button>
          ) : (
            <span className="cv-lock on readonly-badge" aria-label={tx('canvas.readOnly')}>
              {CV_ICON.lock}
              <span>{tx('canvas.readOnlyShort')}</span>
            </span>
          ))}
        <div className="cv-zoom">
          <Button label={tx('canvas.zoomOut')} disabled={percent <= MIN_ZOOM * 100} onClick={() => surface.current?.zoom(surface.current.view.k * 0.8)}>
            −
          </Button>
          <button className="cv-percent" title={tx('canvas.zoomReset')} aria-label={tx('canvas.zoomReset')} onClick={() => surface.current?.zoom(1)}>
            {percent} %
          </button>
          <Button label={tx('canvas.zoomIn')} disabled={percent >= MAX_ZOOM * 100} onClick={() => surface.current?.zoom(surface.current.view.k * 1.25)}>
            +
          </Button>
          <Button label={tx('canvas.zoomAll')} onClick={() => surface.current?.showAll()}>
            {CV_ICON.all}
          </Button>
        </div>
      </div>
      <input
        ref={files}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          void addImages([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      {menu.node}
    </div>
  );
}
/** Stands in the clipboard of the system for what was copied on a canvas. */
const COPIED = '[Tasker canvas]';

function Button({ on, label, menu, children, ...rest }: { on?: boolean; label: string; menu?: boolean; children: React.ReactNode; disabled?: boolean; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button className={`cv-btn ${on ? 'on' : ''}`} title={label} aria-label={label} {...(on === undefined ? {} : { 'aria-pressed': on })} {...(menu ? { 'aria-haspopup': 'menu' as const } : {})} {...rest}>
      {children}
    </button>
  );
}

function Colors({ colors, now, pick, own }: { colors: string[]; now: string | null; pick: (c: string) => void; own?: boolean }) {
  return (
    <>
      {colors.map((c) => (
        <button key={c} className={`cv-color ${now === c ? 'on' : ''}`} style={{ '--c': c || 'var(--ink)' } as React.CSSProperties} aria-pressed={now === c} title={c ? tx('canvas.color', c) : tx('canvas.color.ink')} aria-label={c ? tx('canvas.color', c) : tx('canvas.color.ink')} onClick={() => pick(c)} />
      ))}
      {own && (
        <label className={`cv-color own ${now && !colors.includes(now) ? 'on' : ''}`} title={tx('canvas.ownColor')}>
          <input type="color" aria-label={tx('canvas.ownColor')} value={now || '#888888'} onChange={(e) => pick(e.target.value)} />
        </label>
      )}
    </>
  );
}

/** The row above the tools: what the tool in hand can be set to, or what can be done with what is selected. */
function Options({ settings, change, some, recolor, colored, stickies, actions }: { settings: Settings; change: (to: Partial<Settings>) => void; some: number; recolor: (c: string) => void; colored: boolean; stickies: boolean; actions: { icon: React.ReactNode; label: string; run: () => void }[] }) {
  const { tool, styles, eraser, shape } = settings;
  if (tool === 'select' || some)
    return some ? (
      <div className="cv-opts">
        <small>{tx('canvas.selected', some)}</small>
        {colored && (
          <>
            <Colors colors={stickies ? STICKIES : COLORS} now={null} pick={recolor} />
            <i />
          </>
        )}
        {actions.map((a) => (
          <Button key={a.label} label={a.label} onClick={a.run}>
            {a.icon}
          </Button>
        ))}
      </div>
    ) : null;
  if (tool === 'sticky')
    return (
      <div className="cv-opts">
        <Colors colors={STICKIES} now={settings.sticky} pick={(sticky) => change({ sticky })} />
      </div>
    );
  if (tool === 'eraser')
    return (
      <div className="cv-opts">
        {[false, true].map((part) => (
          <button key={String(part)} className={`cv-word ${eraser.part === part ? 'on' : ''}`} aria-pressed={eraser.part === part} onClick={() => change({ eraser: { ...eraser, part } })}>
            {tx(part ? 'canvas.erasePart' : 'canvas.eraseStroke')}
          </button>
        ))}
        <i />
        <Sizes sizes={RUBBERS} most={RUBBERS.at(-1)!} now={eraser.size} pick={(size) => change({ eraser: { ...eraser, size } })} />
      </div>
    );
  if (tool === 'hand' || tool === 'text') return null;
  const style = styles[tool];
  const set = (to: Partial<typeof style>): void => change({ styles: { ...styles, [tool]: { ...style, ...to } } });
  return (
    <div className="cv-opts">
      {tool === 'shape' && (
        <>
          {SHAPES.map((k) => (
            <Button key={k} on={shape.kind === k} label={tx(`canvas.shape.${k}`)} onClick={() => change({ shape: { ...shape, kind: k } })}>
              {SHAPE_ICON[k]}
            </Button>
          ))}
          <button className={`cv-word ${shape.fill ? 'on' : ''}`} aria-pressed={shape.fill} onClick={() => change({ shape: { ...shape, fill: !shape.fill } })}>
            {tx('canvas.fill')}
          </button>
          <i />
        </>
      )}
      <Colors colors={tool === 'marker' ? MARKERS : COLORS} now={style.color} pick={(color) => set({ color })} own />
      <i />
      <Sizes sizes={SIZES[tool]} most={SIZES[tool].at(-1)!} now={style.size} pick={(size) => set({ size })} />
    </div>
  );
}

/** Around the pen: outside the tools, inside what the one in hand can be set to. A colour or a width closes it, as one goes on writing then. */
function Ring({ pen, closing, closed, at, scale, settings, change, pick, doc, close, guard }: { pen: Pt; closing: boolean; closed: () => void; at: Pt; scale: number; settings: Settings; change: (to: Partial<Settings>) => void; pick: (t: Tool) => void; doc: CanvasDoc; close: () => void; guard: React.DOMAttributes<HTMLElement> }) {
  const { tool, styles, eraser } = settings;
  const style = tool in styles ? styles[tool as InkTool | 'shape'] : null;
  const set = (to: Partial<Settings>): void => {
    change(to);
    close();
  };
  const restyle = (to: Partial<NonNullable<typeof style>>): void => set({ styles: { ...styles, [tool]: { ...style, ...to } } });
  const colors = style ? (tool === 'marker' ? MARKERS : COLORS) : tool === 'sticky' ? STICKIES : [];
  const sizes = style ? SIZES[tool as InkTool | 'shape'] : tool === 'eraser' ? RUBBERS : [];
  const inner = [
    ...colors.map((c) => <Colors key={c} colors={[c]} now={style ? style.color : settings.sticky} pick={(color) => (style ? restyle({ color }) : set({ sticky: color }))} />),
    ...sizes.map((n) => <Sizes key={n} sizes={[n]} most={sizes.at(-1)!} now={style ? style.size : eraser.size} pick={(size) => (style ? restyle({ size }) : set({ eraser: { ...eraser, size } }))} />),
  ];
  const outer = [
    ...TOOLS.map((t) => (
      <Button
        key={t.tool}
        on={tool === t.tool}
        label={tx(`canvas.${t.tool}`)}
        onClick={() => {
          pick(t.tool);
          if (t.tool === 'select' || t.tool === 'hand' || t.tool === 'text') close();
        }}
      >
        {CV_ICON[t.tool]}
      </Button>
    )),
    <Button key="undo" label={tx('canvas.undo')} disabled={!doc.canUndo} onClick={() => doc.undo()}>
      {CV_ICON.undo}
    </Button>,
    <Button key="redo" label={tx('canvas.redo')} disabled={!doc.canRedo} onClick={() => doc.redo()}>
      {CV_ICON.redo}
    </Button>,
  ];
  const place = (all: React.ReactNode[], r: number): React.ReactNode =>
    all.map((node, i) => {
      const p = onRing(i, all.length, r);
      return (
        <span key={i} style={{ left: RING.size + p.x, top: RING.size + p.y }}>
          {node}
        </span>
      );
    });
  return (
    <div className={`cv-ring ${closing ? 'closing' : ''}`} onAnimationEnd={(e) => closing && e.target === e.currentTarget && closed()} role="group" aria-label={tx('canvas.tools')} style={{ left: at.x - RING.size, top: at.y - RING.size, width: 2 * RING.size, height: 2 * RING.size, transform: `scale(${scale})`, '--pen': `${pen.x - at.x}px ${pen.y - at.y}px` } as React.CSSProperties} onContextMenu={(e) => e.preventDefault()} {...guard}>
      {place(outer, RING.tools)}
      {place(inner, RING.options)}
      <span style={{ left: RING.size, top: RING.size }}>
        <Button label={tx('canvas.closeRing')} onClick={close}>
          ×
        </Button>
      </span>
    </div>
  );
}

function Sizes({ sizes, most, now, pick }: { sizes: number[]; most: number; now: number; pick: (n: number) => void }) {
  return sizes.map((n) => (
    <Button key={n} on={now === n} label={tx('canvas.size', n)} onClick={() => pick(n)}>
      <span className="cv-dot" style={{ width: 4 + (n / most) * 14, height: 4 + (n / most) * 14 }} />
    </Button>
  ));
}

const at = (i: { x: number; y: number; w: number; h: number }): React.CSSProperties => ({ left: i.x, top: i.y, width: i.w });

/** What lies below the ink. */
function Thing({ item, open }: { item: CanvasItem; open: () => void }) {
  switch (item.t) {
    case 'text':
      return (
        <div className="cv-text" style={{ ...at(item), fontSize: item.size, color: item.color || undefined }}>
          {item.text}
        </div>
      );
    case 'sticky':
      return (
        <div className="cv-sticky" style={{ ...at(item), minHeight: item.h, fontSize: item.w / 11, background: item.color || STICKIES[0] }}>
          {item.text}
        </div>
      );
    case 'image':
      return <img className="cv-image" src={imageUrl(item.src.slice('/api/bilder/'.length))} alt="" draggable={false} loading="lazy" style={{ ...at(item), height: item.h }} />;
    case 'card':
      return <Card item={item} open={open} />;
    default:
      return null;
  }
}

function Card({ item, open }: { item: Extract<CanvasItem, { t: 'card' }>; open: () => void }) {
  const resolve = useRefResolver();
  const page = useStore((s) => s.boot?.notes.find((n) => `/s/${n.id}` === item.to));
  const found = item.to.startsWith('$') ? resolve?.(Number(item.to.slice(1))) : null;
  return (
    <button className={`cv-card ${found?.done ? 'done' : ''}`} style={{ ...at(item), height: item.h, fontSize: item.h / 4 }} onClick={open}>
      <span>{page ? page.icon || '📄' : found?.done ? '✓' : '○'}</span>
      <b>{page ? noteTitle(page) : found ? refLabel(found) : item.to.startsWith('$') ? item.to : tx('refs.untitled')}</b>
    </button>
  );
}

function Writer({ item, done }: { item: Writing['item']; done: (text: string, height: number) => void }) {
  const el = useRef<HTMLTextAreaElement>(null);
  const grow = (): void => {
    const t = el.current!;
    t.style.height = '0';
    t.style.height = `${Math.max(item.t === 'sticky' ? item.h : 0, t.scrollHeight)}px`;
  };
  useLayoutEffect(() => {
    grow();
    el.current!.focus({ preventScroll: true });
    el.current!.setSelectionRange(item.text.length, item.text.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const sticky = item.t === 'sticky';
  return (
    <textarea
      ref={el}
      className={sticky ? 'cv-sticky' : 'cv-text'}
      style={{ ...at(item), fontSize: sticky ? item.w / 11 : item.size, ...(sticky ? { background: item.color } : { color: item.color || undefined }) }}
      defaultValue={item.text}
      maxLength={20_000}
      placeholder={tx('canvas.writeHere')}
      aria-label={tx('canvas.writeHere')}
      onInput={grow}
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.currentTarget.blur();
        e.stopPropagation();
      }}
      onBlur={(e) => done(e.currentTarget.value, e.currentTarget.offsetHeight)}
    />
  );
}

/** Lies on the window, not on the canvas, so that it stays when the view moves. Ink that begins next to it follows its edge. */
function Ruler({ surface }: { surface: Surface | null }) {
  const [r, setR] = useState(() => ({ x: 0, y: 0, angle: -0.2 }));
  const el = useRef<HTMLDivElement>(null);
  const contacts = useRef(new Map<number, { x: number; y: number }>());
  const now = useRef(r);
  const set = (to: typeof r): void => {
    now.current = to;
    setR(to);
  };
  useLayoutEffect(() => {
    if (!surface) return;
    const place = (): void => {
      const box = el.current!.parentElement!.getBoundingClientRect();
      const { x, y, angle } = now.current;
      const w = surface.world({ x: box.width / 2 + x, y: box.height / 2 + y });
      surface.ruler = { ...w, angle };
    };
    place();
    // The view may have moved below it by the time somebody draws.
    const box = el.current!.parentElement!;
    box.addEventListener('pointerdown', place, true);
    return () => {
      box.removeEventListener('pointerdown', place, true);
      surface.ruler = null;
    };
  }, [surface, r]);
  useEffect(() => {
    const wheel = (e: WheelEvent): void => {
      e.preventDefault();
      set({ ...now.current, angle: now.current.angle + Math.sign(e.deltaY) * (Math.PI / 180) });
    };
    const node = el.current!;
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, []);
  const degrees = Math.round((((r.angle * 180) / Math.PI) % 180 + 180) % 180);
  return (
    <div
      ref={el}
      className="cv-ruler"
      role="slider"
      tabIndex={0}
      aria-label={tx('canvas.rulerHelp')}
      title={tx('canvas.rulerHelp')}
      aria-valuemin={0}
      aria-valuemax={179}
      aria-valuenow={degrees}
      style={{ height: RULER_HALF * 2, transform: `translate(-50%, -50%) translate(${r.x}px, ${r.y}px) rotate(${r.angle}rad)` }}
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        contacts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }}
      onPointerMove={(e) => {
        const was = contacts.current.get(e.pointerId);
        if (!was) return;
        const to = { x: e.clientX, y: e.clientY };
        const other = [...contacts.current].find(([id]) => id !== e.pointerId)?.[1];
        contacts.current.set(e.pointerId, to);
        const share = other ? 0.5 : 1;
        // Two fingers turn it.
        const turn = other ? Math.atan2(to.y - other.y, to.x - other.x) - Math.atan2(was.y - other.y, was.x - other.x) : 0;
        const { x, y, angle } = now.current;
        set({ x: x + (to.x - was.x) * share, y: y + (to.y - was.y) * share, angle: angle + turn });
      }}
      onPointerUp={(e) => contacts.current.delete(e.pointerId)}
      onPointerCancel={(e) => contacts.current.delete(e.pointerId)}
      onKeyDown={(e) => {
        const by = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : 0;
        if (!by) return;
        e.preventDefault();
        e.stopPropagation();
        set({ ...now.current, angle: now.current.angle + by * (e.shiftKey ? 15 : 1) * (Math.PI / 180) });
      }}
    >
      <span>{degrees}°</span>
    </div>
  );
}
