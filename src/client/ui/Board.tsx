import { useState } from 'react';
import { blockers, isBlocked } from '@shared/blocking.js';
import {
  BOARD_COLUMNS,
  boardLayout,
  boardMove,
  columnOf,
  DONE_SHOWN,
  type BoardColumn,
} from '@shared/board.js';
import type { Milestone, Task } from '@shared/model.js';
import { activeMilestones, isLocked, notReady, sidequestRoots } from '@shared/tisch.js';
import type { Workspace } from '@shared/workspace.js';
import { useStore } from '../store.js';
import { CardFace } from './Cards.js';
import { startTilt } from './cardTilt.js';
import { dragSource, useDrag, useDraggedTask, useDragging } from './dnd.js';
import { LOCK_ICON } from './icons.js';
import { useMenu, type Menu } from './Menu.js';
import { rowMenu } from './rowMenu.js';
import './board.css';

/**
 * Das Board (Wunsch des Nutzers): die Arbeit der aktiven Milestones und der
 * bereiten Nebenquests als Kanban – Offen, Bereit, In Progress, Erledigt. Die
 * Karten sehen aus wie überall; Ziehen in eine Spalte setzt den Status, Ziehen
 * zwischen zwei Karten sortiert. Was gilt, steht in `@shared/board.ts`.
 */

const SIDE = 'side';

/** Wie hoch das Titelbild auf den Karten liegt – nur eine Vorliebe dieses Geräts. */
type Img = 'lg' | 'sm' | 'off';
const IMG_SIZES: [Img, string][] = [
  ['lg', 'groß'],
  ['sm', 'klein'],
  ['off', 'aus'],
];
const IMG_KEY = 'tasker.boardImg';

function readImg(): Img {
  try {
    const v = localStorage.getItem(IMG_KEY);
    return v === 'sm' || v === 'off' ? v : 'lg';
  } catch {
    return 'lg';
  }
}

const COLUMN: Record<BoardColumn, { title: string; hint: string }> = {
  open: { title: 'Offen', hint: 'noch nicht fertig geplant' },
  ready: { title: 'Bereit', hint: 'oben kommt zuerst' },
  prog: { title: 'In Progress', hint: 'neu Gestartetes oben' },
  done: { title: 'Erledigt', hint: 'zuletzt Erledigtes oben' },
};

export function Board({ ws }: { ws: Workspace }) {
  const scope = useStore((s) => s.scope);
  const menu = useMenu();

  if (scope === 'all') {
    return (
      <div className="board board-empty">
        <p className="board-empty-title">Das Board gehört zu einem Projekt</p>
        <p className="muted">Wähl links ein Projekt aus – dann liegen hier die Aufgaben seiner aktiven Milestones.</p>
      </div>
    );
  }
  const ms = activeMilestones(ws, scope);
  const side = sidequestRoots(ws, scope);
  return (
    <>
      <Columns ws={ws} ms={ms} side={side} menu={menu} />
      {menu.node}
    </>
  );
}

function Columns({ ws, ms, side, menu }: { ws: Workspace; ms: Milestone[]; side: Task[]; menu: Menu }) {
  // Der Filter schränkt auf einen Milestone oder die Nebenquests ein.
  const [only, setOnly] = useState<string | null>(null);
  const picked = only === SIDE ? [] : ms.filter((m) => m.id === only);
  const shownMs = only === SIDE ? [] : picked.length ? picked : ms;
  const shownSide = only && only !== SIDE && picked.length ? [] : side;
  const layout = boardLayout(ws, shownMs, shownSide);
  const doneTotal = layout.done.length;

  const [img, setImg] = useState<Img>(readImg);
  const pickImg = (v: Img): void => {
    setImg(v);
    try {
      localStorage.setItem(IMG_KEY, v);
    } catch {
      // Privates Fenster – dann eben nur für diese Sitzung.
    }
  };

  const [over, setOver] = useState<{ col: BoardColumn; at: number } | null>(null);
  const drag = useDrag((s) => s.drag);
  // „Offen“ ist meistens leer und fehlt dann. Beim Ziehen kommt sie dazu, damit man
  // dort ablegen kann – erst nach dem Start des Ziehens (`useDraggedTask`), sonst
  // bricht der Browser es ab, wenn sich die Seite ändert.
  const dragging = useDraggedTask();
  const columns = BOARD_COLUMNS.filter((c) => c !== 'open' || layout.open.length > 0 || !!dragging);

  const chips: { id: string | null; label: string }[] = [
    { id: null, label: 'Alle' },
    ...(ms.length > 1 ? ms.map((m) => ({ id: m.id, label: m.title || 'Ohne Titel' })) : []),
    ...(side.length ? [{ id: SIDE, label: '★ Nebenquests' }] : []),
  ];

  const place = (col: BoardColumn, e: React.DragEvent<HTMLElement>): number => {
    const dragged = new Set(drag?.ids ?? []);
    const cells = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-bcell]')].filter(
      (el) => !dragged.has(el.dataset.bcell ?? ''),
    );
    for (let i = 0; i < cells.length; i++) {
      const r = (cells[i] as HTMLElement).getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) return i;
    }
    return cells.length;
  };

  const drop = async (col: BoardColumn, e: React.DragEvent<HTMLElement>): Promise<void> => {
    const store = useStore.getState();
    const d = useDrag.getState().drag;
    setOver(null);
    if (d?.kind !== 'task' || !store.ws) return;
    e.preventDefault();
    e.stopPropagation();
    const at = col === 'open' || col === 'done' ? null : place(col, e);
    useDrag.setState({ drag: null, over: null });
    const tasks = d.ids.map((id) => store.ws?.task(id)).filter((t): t is Task => !!t);
    if (!tasks.length) return;
    const r = boardMove(store.ws, layout, tasks, col, at);
    if (r === 'same') return;
    if ('refusal' in r) return store.say(r.refusal);
    const name = `„${tasks[0]?.title || 'Ohne Titel'}“`;
    await store.runSteps(
      r.steps,
      col === 'done' ? (n) => (n === 1 ? `${name} erledigt` : `${n} Tasks erledigt`) : null,
    );
  };

  const empty = BOARD_COLUMNS.every((c) => !layout[c].length);

  return (
    <div className="board">
      <div className="board-bar">
        {chips.length > 1 && (
          <div className="seg" role="group" aria-label="Anzeigen">
            {chips.map((c) => (
              <button key={c.id ?? 'all'} className={only === c.id ? 'on' : ''} onClick={() => setOnly(c.id)}>
                {c.label}
              </button>
            ))}
          </div>
        )}
        <label className="board-img">
          Bilder
          <span className="seg" role="group" aria-label="Größe der Titelbilder">
            {IMG_SIZES.map(([v, label]) => (
              <button key={v} className={img === v ? 'on' : ''} onClick={() => pickImg(v)}>
                {label}
              </button>
            ))}
          </span>
        </label>
      </div>
      {empty && (
        <p className="muted board-none">
          Noch keine Karten – setz einen Milestone im Plan auf In Progress oder leg Nebenquests auf Bereit.
        </p>
      )}
      <div className="board-cols" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(190px, 1fr))` }}>
        {columns.map((col) => {
          const list = col === 'done' ? layout.done.slice(0, DONE_SHOWN) : layout[col];
          const here = over?.col === col ? over.at : -1;
          return (
            <section
              key={col}
              className={`board-col board-col-${col} ${drag?.kind === 'task' ? 'live' : ''} ${here >= 0 ? 'over' : ''}`}
              onDragOver={(e) => {
                if (useDrag.getState().drag?.kind !== 'task') return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                const at = col === 'open' || col === 'done' ? 0 : place(col, e);
                if (over?.col !== col || over.at !== at) setOver({ col, at });
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
              }}
              onDrop={(e) => void drop(col, e)}
            >
              <h2 className="board-head">
                {COLUMN[col].title}{' '}
                <span className="board-n">
                  {col === 'done' && doneTotal > list.length ? `${list.length} von ${doneTotal}` : list.length}
                </span>
              </h2>
              <p className="board-hint">{COLUMN[col].hint}</p>
              <div className="board-cards">
                {sectionsOf(ws, list).map((sec) =>
                  branch(
                    sec.path,
                    <>
                      {sec.path.length > 0 && (
                        <button
                          className="board-branch-head"
                          title="Details des Elternteils öffnen"
                          onClick={() => useStore.getState().select((sec.path.at(-1) as Task).id)}
                        >
                          {sec.path.map((a) => a.title || 'Ohne Titel').join(' › ')}
                        </button>
                      )}
                      {sec.items.map(({ t, i }) => (
                        <div key={t.id} className="board-slot">
                          {here === i && col !== 'open' && col !== 'done' && <div className="board-gap" />}
                          <BoardCard ws={ws} task={t} menu={menu} img={img} />
                        </div>
                      ))}
                    </>,
                    sec.key,
                  ),
                )}
                {here >= list.length && col !== 'open' && col !== 'done' && <div className="board-gap" />}
                {!list.length && <p className="board-none muted">leer</p>}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Aufeinanderfolgende Karten mit denselben Eltern-Tasks stehen zusammen unter
 * einer Überschrift. Die Reihenfolge bleibt die der Spalte – folgen die Karten
 * eines Elternteils nicht aufeinander, steht die Überschrift noch einmal da.
 */
type Section = { key: string; path: Task[]; items: { t: Task; i: number }[] };

function sectionsOf(ws: Workspace, list: Task[]): Section[] {
  const out: Section[] = [];
  list.forEach((t, i) => {
    const path = ws.ancestors(t);
    const key = path.map((a) => a.id).join('/');
    const last = out.at(-1);
    if (last && last.key === key) last.items.push({ t, i });
    // Im Schlüssel steckt die erste Karte – getrennte Abschnitte desselben Elternteils bleiben unterscheidbar.
    else out.push({ key: `${key}#${t.id}`, path, items: [{ t, i }] });
  });
  return out;
}

/** Je Ebene eine feine Linie am Rand – so sieht man, wessen Unteraufgabe eine Karte ist. */
function branch(path: Task[], children: React.ReactNode, key: string): React.ReactNode {
  return path.reduceRight<React.ReactNode>(
    (inner, a) => (
      <div key={`${key}/${a.id}`} className="board-branch">
        {inner}
      </div>
    ),
    <div key={key} className="board-leaf">
      {children}
    </div>,
  );
}

function BoardCard({ ws, task, menu, img }: { ws: Workspace; task: Task; menu: Menu; img: Img }) {
  const selected = useStore((s) => s.selected);
  const multi = useStore((s) => s.multi);
  const dragging = useDragging(task.id);
  const col = columnOf(task);
  const locked = col !== 'done' && col !== 'prog' && isLocked(ws, task);
  const dragSrc = dragSource('task', task.id);

  return (
    <div
      className={`tcell board-cell ${locked ? 'is-locked' : ''} ${col === 'done' ? 'is-done' : ''}`}
      data-bcell={task.id}
    >
      <div
        // Das Aussehen hängt an der Karte selbst: die Kopie, die beim Ziehen
        // mitwandert, liegt außerhalb des Boards und hat sonst das alte Bild.
        className={[
          'tcard',
          'board-card',
          img === 'sm' ? 'bc-sm' : img === 'off' ? 'bc-off' : '',
          selected === task.id ? 'sel' : '',
          multi.has(task.id) ? 'multi' : '',
          col === 'done' ? 'done' : '',
          dragging ? 'dragging' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        data-tcard={task.id}
        onClick={(e) => {
          const s = useStore.getState();
          if (e.ctrlKey || e.metaKey) return s.toggleMulti(task.id);
          s.clearMulti();
          s.select(task.id);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          useStore.getState().clearMulti();
          menu.openAtPoint(e.clientX, e.clientY, rowMenu(ws, { type: 'task', id: task.id, task, depth: 0 }));
        }}
        {...dragSrc}
        onDragStart={(e) => {
          dragSrc.onDragStart(e);
          startTilt(e);
        }}
      >
        <CardFace ws={ws} task={task} />
        {locked && (
          <span className="tchain" title={lockTitle(ws, task)}>
            {LOCK_ICON}
            {blockers(ws, task).length > 1 ? ` ${blockers(ws, task).length}` : ''}
          </span>
        )}
      </div>
    </div>
  );
}

function lockTitle(ws: Workspace, t: Task): string {
  const list = blockers(ws, t);
  if (!list.length && !isBlocked(ws, t) && notReady(ws, t)) return 'Noch nicht bereit';
  if (!list.length) return 'Als Blockiert markiert';
  return `Wartet auf: ${list.map((b) => b.title || 'Ohne Titel').join(', ')}`;
}
