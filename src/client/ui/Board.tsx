import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { blockers, isBlocked } from '@shared/blocking.js';
import {
  BOARD_COLUMNS,
  boardLayout,
  boardMove,
  closable,
  columnOf,
  finishing,
  doneColumn,
  snapSlot,
  type BoardColumn,
} from '@shared/board.js';
import { checklist } from '@shared/checklist.js';
import type { Milestone, Task } from '@shared/model.js';
import { implicitStatus } from '@shared/parentStatus.js';
import { doneCount, statusSegments, total } from '@shared/progress.js';
import { activeRelease, releaseLabel, taskRelease } from '@shared/release.js';
import { activeMilestones, doneRefusal, isLocked, notReady, sidequestRoots } from '@shared/tisch.js';
import type { Workspace } from '@shared/workspace.js';
import { useStore } from '../store.js';
import { coverOf } from './Cards.js';
import { startTilt } from './cardTilt.js';
import { dragSource, dragTasks, useDraggedTask, useDrag, useDragging } from './dnd.js';
import { PrioIcon, SegBar, STATUS_LABEL } from './icons.js';
import { useMenu, type Menu } from './Menu.js';
import { ChecklistBadge, DrawingBadge, StatusDot } from './rows.js';
import { rowMenu } from './rowMenu.js';
import './board.css';

/**
 * Das Board (Wunsch des Nutzers): die Arbeit der aktiven Milestones und der
 * bereiten Nebenquests als Kanban – Offen, Bereit, In Progress, Erledigt. Die
 * Karten liegen quer (`BoardFace`, eine pro Zeile); Ziehen in eine Spalte setzt
 * den Status, Ziehen zwischen zwei Karten sortiert. Was gilt, steht in `@shared/board.ts`.
 */

const SIDE = 'side';

/** Stärkste Neigung der gezogenen Karte in Grad (sonst 22) – die Karten sind hier breit und liegen dicht. */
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

/** Wohin „weiter“ schickt. */
const NEXT: Partial<Record<BoardColumn, BoardColumn>> = { open: 'ready', ready: 'prog', prog: 'done' };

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
  // Nach dem Loslassen bleibt die Karte, wo sie hingelegt wurde, bis der neue Stand da ist – sonst
  // spränge sie erst an ihre alte Stelle zurück und tauschte dann den Platz.
  const [settle, setSettle] = useState<{ col: BoardColumn; at: number; ids: string[] } | null>(null);
  useLayoutEffect(() => setSettle(null), [ws]);
  const gone = new Set([...(lifted?.ids ?? []), ...(settle?.ids ?? [])]);
  const columns = BOARD_COLUMNS.filter((c) => c !== 'open' || showOpen);

  // Karten, die ihren Platz wechseln – beim Ziehen, nach dem Ablegen, beim Filtern –, gleiten
  // von der alten zur neuen Stelle, statt zu springen. Die neue Lage wird aus dem Layout
  // gelesen (`layoutPos`), nicht aus dem Rechteck: das enthielte eine noch laufende Bewegung.
  // Die alte Lage ist die, die man vor der Änderung sah (`markVisual`).
  const colsRef = useRef<HTMLDivElement>(null);
  const was = useRef(new Map<string, Pos>());
  const snap = useRef<Map<string, Cell[]> | null>(null);
  const markVisual = (): void => {
    const root = colsRef.current;
    if (!root) return;
    const base = root.getBoundingClientRect();
    const seen = new Map<string, Pos>();
    for (const el of root.querySelectorAll<HTMLElement>('[data-bcell]')) {
      if (el.offsetWidth === 0 && el.offsetHeight === 0) continue;
      const r = el.getBoundingClientRect();
      seen.set(el.dataset.bcell as string, { x: r.left - base.left + root.scrollLeft, y: r.top - base.top + root.scrollTop });
    }
    was.current = seen;
  };
  useLayoutEffect(() => {
    const root = colsRef.current;
    if (!root) return;
    const motion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const now = new Map<string, Pos>();
    for (const el of root.querySelectorAll<HTMLElement>('[data-bcell]')) {
      // Was gerade aus dem Weg geräumt ist, hat keine Lage.
      if (el.offsetWidth === 0 && el.offsetHeight === 0) continue;
      const pos = layoutPos(el, root);
      const id = el.dataset.bcell as string;
      now.set(id, pos);
      const from = was.current.get(id);
      if (motion && from && (Math.abs(from.x - pos.x) > 1 || Math.abs(from.y - pos.y) > 1)) {
        for (const a of el.getAnimations()) a.cancel();
        el.animate(
          [{ transform: `translate(${from.x - pos.x}px, ${from.y - pos.y}px)` }, { transform: 'none' }],
          { duration: 160, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
        );
      }
    }
    was.current = now;
  });
  // Die Lagen für den Platz beim Ziehen gelten für ein Ziehen – danach werden sie neu genommen.
  useEffect(() => {
    if (!drag) snap.current = null;
  }, [drag]);

  // Milestones außerhalb des Releases stehen sonst nirgends – sie bekommen dann ihren eigenen Chip.
  const strays = !!release && ms.some((m) => m.releaseId !== release.id);
  const chips: { id: string | null; label: string; title?: string }[] = [
    release
      ? { id: null, label: release.name || release.title || 'Release', title: `Aktives Release: ${releaseLabel(release)}` }
      : { id: null, label: 'Alle' },
    ...(ms.length > 1 || strays ? ms.map((m) => ({ id: m.id, label: m.title || 'Ohne Titel' })) : []),
    ...(side.length ? [{ id: SIDE, label: '★ Nebenquests' }] : []),
  ];

  /**
   * Der Platz in der Reihe einer Spalte. Gemessen wird an den Lagen, die die Karten hatten,
   * als die gezogene aus dem Weg war – nicht an den Karten, die gerade für den Platzhalter
   * zur Seite rücken. Sonst verschöbe der Platzhalter die Karte unter dem Zeiger, und der
   * Platz spränge hin und her.
   */
  const place = (col: BoardColumn, e: React.DragEvent<HTMLElement>): number => {
    const tasks = (drag?.ids ?? []).map((id) => ws.task(id)).filter((t): t is Task => !!t);
    const root = colsRef.current;
    let raw = 0;
    if (root) {
      if (!snap.current) snap.current = takeSnapshot(root, new Set(tasks.map((t) => t.id)));
      const cells = snap.current.get(col) ?? [];
      if (cells.length) {
        const base = root.getBoundingClientRect();
        const px = e.clientX - base.left + root.scrollLeft;
        const py = e.clientY - base.top + root.scrollTop;
        // Die nächste Karte: über ihrer Mitte davor, darunter dahinter.
        let best = 0;
        let bestD = Infinity;
        cells.forEach((c, i) => {
          const dx = Math.max(c.x - px, 0, px - (c.x + c.w));
          const dy = Math.max(c.y - py, 0, py - (c.y + c.h));
          if (dx * dx + dy * dy < bestD) {
            bestD = dx * dx + dy * dy;
            best = i;
          }
        });
        const c = cells[best] as Cell;
        const below = py > Math.max(...cells.map((k) => k.y + k.h));
        raw = below ? cells.length : best + (py > c.y + c.h / 2 ? 1 : 0);
      }
    }
    // Es wird nur sortiert, nie neu zugeordnet: mitten in einer fremden Gruppe gibt es keinen Platz.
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
    setSettle({ col, at: at ?? -1, ids: d.ids });
    useDrag.setState({ drag: null, over: null });
    try {
      await perform(col, d.ids, at);
    } finally {
      // Kam kein neuer Stand (nichts geändert, abgelehnt, Fehler), liegt die Karte wieder, wo sie war.
      setSettle(null);
    }
  };

  /** Schickt Karten in eine Spalte – per Ziehen oder mit dem Pfeil an einer Gruppe. */
  const perform = async (col: BoardColumn, ids: string[], at: number | null): Promise<void> => {
    const store = useStore.getState();
    if (!store.ws) return;
    const tasks = ids.map((id) => store.ws?.task(id)).filter((t): t is Task => !!t);
    if (!tasks.length) return;
    const r = boardMove(store.ws, layout, tasks, col, at);
    if (r === 'same') return;
    if ('refusal' in r) return store.say(r.refusal);
    const name = `„${tasks[0]?.title || 'Ohne Titel'}“`;
    const left = r.left;
    await store.runSteps(
      r.steps,
      left
        ? () => `${tasks.length - left.n} verschoben, ${left.n} ${left.n === 1 ? 'bleibt' : 'bleiben'} liegen: ${left.why}`
        : col === 'done'
          ? (n) => (n === 1 ? `${name} erledigt` : `${n} Tasks erledigt`)
          : null,
    );
  };

  /** Schließt einen Stapel ab, unter dem alles erledigt ist – das passiert nicht von selbst, es ist eine eigene Entscheidung. */
  const close = async (parent: Task): Promise<void> => {
    const store = useStore.getState();
    const t = store.ws?.task(parent.id);
    if (!store.ws || !t) return;
    const why = doneRefusal(store.ws, t);
    if (why) return store.say(why);
    await store.runSteps(
      [{ op: 'patch', kind: 'task', id: t.id, version: t.version, changes: { status: 'done' } }],
      () => `„${t.title || 'Ohne Titel'}“ erledigt`,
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
      <div className="board-cols" ref={colsRef} style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(200px, 1fr))` }}>
        {columns.map((col) => {
          const list = col === 'done' ? doneColumn(ws, layout.done) : layout[col];
          const settling = settle?.col === col && settle.at >= 0 ? settle : null;
          const here = over?.col === col ? over.at : (settling?.at ?? -1);
          // Beim Ablegen steht die Karte selbst im Platzhalter – sie ist gleich schon da.
          const dropped = settling && settling.ids.length === 1 ? ws.task(settling.ids[0] as string) : null;
          const slot = dropped ? <BoardCard ws={ws} task={dropped} menu={menu} lifted={false} ghost /> : <Slot />;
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
              data-col={col}
              onDragOver={(e) => {
                if (useDrag.getState().drag?.kind !== 'task') return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                // Erst wenn die gezogenen Karten aus dem Weg sind, stimmen die Plätze.
                if (!lifted) return;
                const at = col === 'open' || col === 'done' ? 0 : place(col, e);
                if (over?.col !== col || over.at !== at) {
                  markVisual();
                  setOver({ col, at });
                }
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
                {(() => {
                  const secs = sectionsOf(ws, list);
                  const lastLive = secs.filter((x) => x.items.some(({ t }) => !gone.has(t.id))).at(-1);
                  const atEnd = gapOn && here >= rank.size;
                  // Am Ende liegt der Platzhalter in der letzten Reihe loser Karten, sonst für sich.
                  const endInside = atEnd && !!lastLive && lastLive.path.length === 0;
                  return (
                    <>
                      {secs.map((sec) => {
                        const live = sec.items.filter(({ t }) => !gone.has(t.id));
                        const first = live[0]?.t.id;
                        const loose = sec.path.length === 0;
                        const ids = sec.items.map(({ t }) => t.id);
                        // Lose Karten haben keinen Rahmen und liegen einzeln im Fluss der Spalte.
                        if (loose) {
                          return (
                            <Fragment key={sec.key}>
                              {sec.items.map(({ t }) => (
                                <Fragment key={t.id}>
                                  {gapOn && !gone.has(t.id) && rank.get(t.id) === here && slot}
                                  <BoardCard ws={ws} task={t} menu={menu} lifted={gone.has(t.id)} />
                                </Fragment>
                              ))}
                              {endInside && sec === lastLive && slot}
                            </Fragment>
                          );
                        }
                        return (
                          <Fragment key={sec.key}>
                            {/* Vor einer ganzen Gruppe liegt der Platzhalter vor ihrem Rahmen. */}
                            {gapOn && !loose && first && rank.get(first) === here && slot}
                            <div className={`board-top ${live.length ? '' : 'lifted'}`}>
                              {branch(
                                sec.path,
                                <>
                                  {sec.path.length > 0 && (
                                    <div className="board-branch-bar">
                                      <button
                                        className="board-branch-head"
                                        title="Ziehen verschiebt alle Karten dieses Elternteils – ein Klick öffnet ihn"
                                        onClick={() => useStore.getState().select((sec.path.at(-1) as Task).id)}
                                        {...dragTasks(ids)}
                                        onDragStart={(e) => {
                                          dragTasks(ids).onDragStart(e);
                                          const frame = e.currentTarget.closest<HTMLElement>('.board-top');
                                          if (frame) {
                                            setDragSize(e.currentTarget, '100%', frame.offsetHeight);
                                            e.dataTransfer.setDragImage(frame, 14, 14);
                                          }
                                        }}
                                      >
                                        <span className="board-grip" aria-hidden>
                                          ⠿
                                        </span>
                                        {sideIds.has((sec.path[0] as Task).id) ? '★ ' : ''}
                                        {sec.path.map((a) => a.title || 'Ohne Titel').join(' › ')}
                                      </button>
                                      {(() => {
                                        // Die Acceptance Criteria stehen im Elternteil – ohne eigene Karte käme man sonst nicht dran.
                                        const parent = sec.path.at(-1) as Task;
                                        const cl = checklist(parent.desc);
                                        if (!cl.total) return null;
                                        const owed = finishing(ws, sec.path)?.id === parent.id && cl.done < cl.total;
                                        return (
                                          <button
                                            className={`board-branch-crit ${owed ? 'attn' : ''}`}
                                            title={`Acceptance Criteria von „${parent.title || 'Ohne Titel'}“: ${cl.done} von ${cl.total} erledigt${owed ? ' – alles darunter ist erledigt, die Kriterien fehlen noch' : ''}. Klicken zum Öffnen.`}
                                            onClick={() => useStore.getState().select(parent.id)}
                                          >
                                            ☑ {cl.done}/{cl.total}
                                          </button>
                                        );
                                      })()}
                                      {(() => {
                                        const done = closable(ws, sec.path);
                                        return (
                                          done && (
                                            <button
                                              className="board-branch-close"
                                              title={`Alles unter „${done.title || 'Ohne Titel'}“ ist erledigt – jetzt selbst erledigen`}
                                              onClick={() => void close(done)}
                                            >
                                              ✓ Abschließen
                                            </button>
                                          )
                                        );
                                      })()}
                                      {NEXT[col] && (
                                        <button
                                          className="board-branch-next"
                                          title={`Alle Karten dieser Gruppe nach „${COLUMN[NEXT[col] as BoardColumn].title}“ schieben`}
                                          aria-label={`Gruppe nach ${COLUMN[NEXT[col] as BoardColumn].title} schieben`}
                                          onClick={() => void perform(NEXT[col] as BoardColumn, ids, null)}
                                        >
                                          →
                                        </button>
                                      )}
                                    </div>
                                  )}
                                  {sec.items.map(({ t }) => (
                                    <Fragment key={t.id}>
                                      {gapOn &&
                                        !gone.has(t.id) &&
                                        rank.get(t.id) === here &&
                                        (loose || t.id !== first) && slot}
                                      <BoardCard ws={ws} task={t} menu={menu} lifted={gone.has(t.id)} />
                                    </Fragment>
                                  ))}
                                  {endInside && sec === lastLive && slot}
                                </>,
                                sec.key,
                              )}
                            </div>
                          </Fragment>
                        );
                      })}
                      {atEnd && !endInside && slot}
                    </>
                  );
                })()}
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

type Pos = { x: number; y: number };
type Cell = Pos & { id: string; w: number; h: number };

/** Die Lage einer Karte im Layout der Spalten – ohne eine noch laufende Bewegung (anders als `getBoundingClientRect`). */
function layoutPos(el: HTMLElement, root: HTMLElement): Pos {
  let x = 0;
  let y = 0;
  let n: HTMLElement | null = el;
  while (n && n !== root) {
    x += n.offsetLeft;
    y += n.offsetTop;
    n = n.offsetParent as HTMLElement | null;
  }
  return { x, y };
}

/** Wo die Karten jeder Spalte liegen – ohne die gezogenen, die aus dem Weg sind. */
function takeSnapshot(root: HTMLElement, dragged: Set<string>): Map<string, Cell[]> {
  const out = new Map<string, Cell[]>();
  for (const col of root.querySelectorAll<HTMLElement>('[data-col]')) {
    const cells: Cell[] = [];
    for (const el of col.querySelectorAll<HTMLElement>('[data-bcell]')) {
      const id = el.dataset.bcell as string;
      if (dragged.has(id) || (el.offsetWidth === 0 && el.offsetHeight === 0)) continue;
      cells.push({ id, ...layoutPos(el, root), w: el.offsetWidth, h: el.offsetHeight });
    }
    out.set(col.dataset.col as string, cells);
  }
  return out;
}

/** Der Platz, den die gezogene Karte (oder Gruppe) beim Ablegen einnähme – gestrichelt, wo sie landet. */
function Slot() {
  return <div className="board-ph" aria-hidden />;
}

/** So groß ist der Platzhalter: die der gezogenen Karte oder Gruppe. Die Karte setzt es beim Start. */
function setDragSize(from: HTMLElement, w: number | string, h: number): void {
  const root = from.closest<HTMLElement>('.board');
  root?.style.setProperty('--board-drag-w', typeof w === 'number' ? `${Math.round(w)}px` : w);
  root?.style.setProperty('--board-drag-h', `${Math.round(h)}px`);
}

function BoardCard({
  ws,
  task,
  menu,
  lifted,
  ghost = false,
}: {
  ws: Workspace;
  task: Task;
  menu: Menu;
  lifted: boolean;
  /** Die Karte im Platzhalter nach dem Ablegen – nur zu sehen, nicht zu greifen. */
  ghost?: boolean;
}) {
  const selected = useStore((s) => s.selected);
  const multi = useStore((s) => s.multi);
  const dragging = useDragging(task.id);
  const col = columnOf(task);
  const locked = col !== 'done' && col !== 'prog' && isLocked(ws, task);
  const dragSrc = dragSource('task', task.id);

  return (
    <div
      className={`tcell board-cell ${locked ? 'is-locked' : ''} ${col === 'done' ? 'is-done' : ''} ${lifted ? 'lifted' : ''}`}
      data-bcell={ghost ? undefined : task.id}
    >
      <div
        // Die Klasse hängt an der Karte selbst: die Kopie, die beim Ziehen mitwandert,
        // liegt außerhalb des Boards und soll dieselben Regeln haben.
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
        {...(ghost ? {} : dragSrc)}
        onDragStart={(e) => {
          dragSrc.onDragStart(e);
          startTilt(e, BOARD_TILT);
          const cell = e.currentTarget.closest<HTMLElement>('.tcell') ?? e.currentTarget;
          setDragSize(e.currentTarget, cell.offsetWidth, cell.offsetHeight);
        }}
      >
        <BoardFace ws={ws} task={task} />
      </div>
    </div>
  );
}

/**
 * Die liegende Karte (Wunsch des Nutzers, aus dem Kanban-Entwurf): oben eine Zeile mit
 * Status, Markierung, Titel, Abzeichen und Priorität, dahinter das Titelbild über die ganze
 * Karte, unten der Fuß in der Farbe des Status, links eine Kante in derselben Farbe. Sie zeigt,
 * was `CardFace` zeigt – nur das Schloss nicht, Gesperrte sind ausgegraut. Aufs Board kommen
 * nur Aufgaben ohne Unteraufgaben und keine Doku-Seiten (`@shared/board.ts`).
 */
function BoardFace({ ws, task }: { ws: Workspace; task: Task }) {
  // Zähler und Balken zählen erledigt Archiviertes mit (siehe `countedKids`).
  const counted = ws.countedKids(task.id).length;
  const mark = ws.mark(task.markId);
  const cover = coverOf(ws, task);
  const cl = checklist(task.desc);
  const implicit = implicitStatus(ws, task);
  const shown = implicit ?? task.status;

  return (
    <>
      {cover && <div className="tcard-cover" style={{ backgroundImage: `url(${cover})` }} />}
      <span className={`bcard-edge st-${shown}`} aria-hidden />
      <div className="bcard-row">
        <StatusDot task={task} implicit={implicit} />
        {/* Der Titel bleibt einzeilig – ganz steht er im Hinweis. */}
        <span className="bcard-title" title={task.title || undefined}>
          {mark && (
            <span className="bcard-mark" title={mark.name}>
              {mark.emoji}
            </span>
          )}
          {task.title || <em>Ohne Titel</em>}
        </span>
        <span className="bcard-badges">
          {/* Mit Unteraufgaben zählt die Checkliste im Zähler mit, wie in `CardFace`. */}
          {!counted && <ChecklistBadge desc={task.desc} />}
          <DrawingBadge ownerId={task.id} />
          {counted > 0 && (
            <span
              className="tcard-count"
              title={
                cl.total
                  ? `${doneCount(ws, task)} von ${total(ws, task)} Aufgaben und ${cl.done} von ${cl.total} Checklisten-Punkten erledigt`
                  : `${doneCount(ws, task)} von ${total(ws, task)} Aufgaben erledigt`
              }
            >
              {doneCount(ws, task) + cl.done}/{total(ws, task) + cl.total}
            </span>
          )}
        </span>
        <PrioIcon prio={task.prio} />
      </div>
      <div className={`bcard-foot st-${shown}`}>
        <span className="bcard-status">{STATUS_LABEL[shown]}</span>
        {(counted > 0 || cl.total > 0) && <SegBar segments={statusSegments(ws, task)} />}
      </div>
    </>
  );
}

function lockTitle(ws: Workspace, t: Task): string {
  const list = blockers(ws, t);
  if (!list.length && !isBlocked(ws, t) && notReady(ws, t)) return 'Noch nicht bereit';
  if (!list.length) return 'Als Blockiert markiert';
  return `Wartet auf: ${list.map((b) => b.title || 'Ohne Titel').join(', ')}`;
}
