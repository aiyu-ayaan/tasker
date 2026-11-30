import { useState } from 'react';
import { blockers, isBlocked } from '@shared/blocking.js';
import {
  BOARD_COLUMNS,
  boardLayout,
  boardMove,
  clusterByParent,
  columnOf,
  DONE_SHOWN,
  snapSlot,
  type BoardColumn,
} from '@shared/board.js';
import type { Milestone, Task } from '@shared/model.js';
import { activeRelease, releaseLabel, taskRelease } from '@shared/release.js';
import { activeMilestones, isLocked, notReady, sidequestRoots } from '@shared/tisch.js';
import type { Workspace } from '@shared/workspace.js';
import { useStore } from '../store.js';
import { CardFace } from './Cards.js';
import { startTilt } from './cardTilt.js';
import { dragSource, dragTasks, useDraggedTask, useDrag, useDragging } from './dnd.js';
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

/** Stärkste Neigung der gezogenen Karte in Grad (sonst 22). */
const BOARD_TILT = 7;

/** Ein Schalter, den dieses Gerät sich merkt. */
function useFlag(key: string): [boolean, () => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  });
  const toggle = (): void => {
    setOn(!on);
    try {
      localStorage.setItem(key, on ? '' : '1');
    } catch {
      // Privates Fenster – dann eben nur für diese Sitzung.
    }
  };
  return [on, toggle];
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
  const [hideBlocked, toggleHide] = useFlag('tasker.boardHideBlocked');
  // „Offen“ ist meistens leer und fehlt deshalb – per Schalter in der Leiste da.
  // Sie erscheint nicht von selbst, sonst springt beim Ziehen alles.
  const [showOpen, toggleOpen] = useFlag('tasker.boardShowOpen');
  // Die Vorgabe ist das aktive Release (Wunsch des Nutzers) statt „Alle“: was in einem
  // Milestone dieses Releases liegt oder dafür gestempelt ist. Ohne Release gilt „Alle“.
  const scope = useStore((s) => s.scope);
  const release = activeRelease(ws, ms[0]?.projectId ?? scope);
  const onlyRelease = only === null && !!release;

  const full = boardLayout(ws, shownMs, shownSide);
  // Blockierte lassen sich ausblenden (Wunsch des Nutzers). Sortiert wird dann nur, was zu sehen ist.
  const blockedHidden = (t: Task): boolean =>
    hideBlocked && columnOf(t) !== 'prog' && columnOf(t) !== 'done' && isBlocked(ws, t);
  const keep = (t: Task): boolean =>
    !blockedHidden(t) && !(onlyRelease && release && taskRelease(ws, t) !== release.id);
  const hiddenCount = [...full.open, ...full.ready].filter(blockedHidden).length;
  const layout = {
    open: full.open.filter(keep),
    ready: full.ready.filter(keep),
    prog: full.prog.filter(keep),
    done: full.done.filter(keep),
  };
  const doneTotal = layout.done.length;
  const sideIds = new Set(side.map((r) => r.id));

  const [over, setOver] = useState<{ col: BoardColumn; at: number } | null>(null);
  const drag = useDrag((s) => s.drag);
  // Die gezogenen Karten treten erst einen Augenblick nach dem Start zur Seite –
  // ändert sich die Seite noch im `dragstart`, bricht der Browser das Ziehen ab.
  const lifted = useDraggedTask();
  const gone = new Set(lifted?.ids ?? []);
  const columns = BOARD_COLUMNS.filter((c) => c !== 'open' || showOpen);

  // Milestones außerhalb des Releases stehen sonst nirgends – sie bekommen dann ihren eigenen Chip.
  const strays = !!release && ms.some((m) => m.releaseId !== release.id);
  const chips: { id: string | null; label: string; title?: string }[] = [
    release
      ? { id: null, label: release.name || release.title || 'Release', title: `Aktives Release: ${releaseLabel(release)}` }
      : { id: null, label: 'Alle' },
    ...(ms.length > 1 || strays ? ms.map((m) => ({ id: m.id, label: m.title || 'Ohne Titel' })) : []),
    ...(side.length ? [{ id: SIDE, label: '★ Nebenquests' }] : []),
  ];

  const place = (col: BoardColumn, e: React.DragEvent<HTMLElement>): number => {
    const dragged = new Set(drag?.ids ?? []);
    const cells = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-bcell]')].filter(
      (el) => !dragged.has(el.dataset.bcell ?? ''),
    );
    let raw = cells.length;
    for (let i = 0; i < cells.length; i++) {
      const r = (cells[i] as HTMLElement).getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) {
        raw = i;
        break;
      }
    }
    // Es wird nur sortiert, nie neu zugeordnet: mitten in einer fremden Gruppe gibt es keinen Platz.
    const tasks = (drag?.ids ?? []).map((id) => ws.task(id)).filter((t): t is Task => !!t);
    return snapSlot(ws, layout[col], tasks, raw);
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
        {(chips.length > 1 || release) && (
          <div className="seg" role="group" aria-label="Anzeigen">
            {chips.map((c) => (
              <button
                key={c.id ?? 'all'}
                className={only === c.id ? 'on' : ''}
                title={c.title}
                onClick={() => setOnly(c.id)}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}
        <div className="seg" role="group" aria-label="Spalte Offen">
          <button
            className={showOpen ? 'on' : ''}
            aria-pressed={showOpen}
            title="Die Spalte „Offen“ zeigen – Karten, die noch nicht fertig geplant sind"
            onClick={toggleOpen}
          >
            Offen ({layout.open.length})
          </button>
        </div>
        <div className="seg" role="group" aria-label="Blockierte">
          <button
            className={hideBlocked ? 'on' : ''}
            aria-pressed={hideBlocked}
            title="Karten ausblenden, die noch angekettet oder als Blockiert markiert sind"
            onClick={toggleHide}
          >
            Blockierte ausblenden{hideBlocked && hiddenCount > 0 ? ` (${hiddenCount})` : ''}
          </button>
        </div>
      </div>
      {empty && (
        <p className="muted board-none">
          Noch keine Karten – setz einen Milestone im Plan auf In Progress oder leg Nebenquests auf Bereit.
        </p>
      )}
      <div className="board-cols" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(190px, 1fr))` }}>
        {columns.map((col) => {
          const list = col === 'done' ? clusterByParent(ws, layout.done.slice(0, DONE_SHOWN)) : layout[col];
          const here = over?.col === col ? over.at : -1;
          // Die Lücke öffnet sich nur in Spalten mit Reihenfolge. Gezählt wird ohne die gezogenen Karten – so wie beim Ablegen.
          const gapOn = here >= 0 && col !== 'open' && col !== 'done';
          const rank = new Map<string, number>();
          list.forEach((t) => {
            if (!gone.has(t.id)) rank.set(t.id, rank.size);
          });
          return (
            <section
              key={col}
              className={`board-col board-col-${col} ${here >= 0 && !gapOn ? 'over' : ''}`}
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
              <div className={`board-cards ${gapOn && here >= rank.size ? 'gap-end' : ''}`}>
                {sectionsOf(ws, list).map((sec) => {
                  const live = sec.items.filter(({ t }) => !gone.has(t.id));
                  const first = live[0]?.t.id;
                  return (
                    <div
                      key={sec.key}
                      className={`board-top ${live.length ? '' : 'lifted'} ${gapOn && first && rank.get(first) === here ? 'gap-before' : ''}`}
                    >
                      {branch(
                        sec.path,
                        <>
                          {sec.path.length > 0 && (
                            <button
                              className="board-branch-head"
                              title="Ziehen verschiebt alle Karten dieses Elternteils – ein Klick öffnet ihn"
                              onClick={() => useStore.getState().select((sec.path.at(-1) as Task).id)}
                              {...dragTasks(sec.items.map(({ t }) => t.id))}
                              onDragStart={(e) => {
                                dragTasks(sec.items.map(({ t }) => t.id)).onDragStart(e);
                                const frame = e.currentTarget.closest<HTMLElement>('.board-top');
                                if (frame) {
                                  setDragHeight(e.currentTarget, frame.offsetHeight);
                                  e.dataTransfer.setDragImage(frame, 14, 14);
                                }
                              }}
                            >
                              {sideIds.has((sec.path[0] as Task).id) ? '★ ' : ''}
                              {sec.path.map((a) => a.title || 'Ohne Titel').join(' › ')}
                            </button>
                          )}
                          {sec.items.map(({ t }) => (
                            <div
                              key={t.id}
                              className={`board-slot ${gone.has(t.id) ? 'lifted' : ''} ${gapOn && t.id !== first && rank.get(t.id) === here ? 'gap-before' : ''}`}
                            >
                              <BoardCard ws={ws} task={t} menu={menu} />
                            </div>
                          ))}
                        </>,
                        sec.key,
                      )}
                    </div>
                  );
                })}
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
type Section = { key: string; /** Die Eltern-Tasks als Schlüssel – gleiche folgen aufeinander. */ parents: string; path: Task[]; items: { t: Task; i: number }[] };

function sectionsOf(ws: Workspace, list: Task[]): Section[] {
  const out: Section[] = [];
  list.forEach((t, i) => {
    const path = ws.ancestors(t);
    const key = path.map((a) => a.id).join('/');
    const last = out.at(-1);
    if (last && last.parents === key) last.items.push({ t, i });
    // Im Schlüssel steckt die erste Karte – getrennte Abschnitte desselben Elternteils bleiben unterscheidbar.
    else out.push({ key: `${key}#${t.id}`, parents: key, path, items: [{ t, i }] });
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

/** So hoch ist die Lücke, die sich beim Ziehen öffnet: die der gezogenen Karte oder Gruppe. */
function setDragHeight(from: HTMLElement, px: number): void {
  from.closest<HTMLElement>('.board')?.style.setProperty('--board-drag-h', `${Math.round(px)}px`);
}

function BoardCard({ ws, task, menu }: { ws: Workspace; task: Task; menu: Menu }) {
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
          selected === task.id ? 'sel' : '',
          multi.has(task.id) ? 'multi' : '',
          col === 'done' ? 'done' : '',
          dragging ? 'dragging' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        data-tcard={task.id}
        // Gesperrte sind schon ausgegraut – das Schloss erübrigt sich, der Grund steht im Hinweis.
        title={locked ? lockTitle(ws, task) : undefined}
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
          // Weniger Neigung als bei den Karten sonst: hier sind sie breit und liegen dicht beieinander.
          startTilt(e, BOARD_TILT);
          const slot = e.currentTarget.closest<HTMLElement>('.board-slot');
          setDragHeight(e.currentTarget, slot?.offsetHeight ?? e.currentTarget.offsetHeight);
        }}
      >
        <CardFace ws={ws} task={task} />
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
