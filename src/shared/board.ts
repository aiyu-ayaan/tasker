import type { Step } from './api.js';
import { isArchived, isDone, type Milestone, type Status, type Task } from './model.js';
import { doneRefusal, inCurrentRelease, playRefusal, stackReady } from './tisch.js';
import type { Workspace } from './workspace.js';

/**
 * Das Board (Wunsch des Nutzers): dieselbe Arbeit wie auf dem Tisch, als Kanban
 * mit den Status-Schritten als Spalten. Gezeigt werden die Aufgaben, an denen
 * wirklich gearbeitet wird – also die ohne Unteraufgaben – aus den aktiven
 * Milestones und den bereiten Nebenquests.
 *
 * - **Offen:** Offen, Unklar und Blockiert.
 * - **Bereit:** die Reihenfolge ist die Planung, oben kommt zuerst.
 * - **In Progress:** neu Gestartetes oben (`playOrder`, wie im Spiel auf dem Tisch).
 * - **Erledigt:** zuletzt Erledigtes oben.
 *
 * Die Reihenfolge in „Bereit“ und „In Progress“ steht in `playOrder` – sie
 * ändert keinen Status, das Feld wird von beiden Spalten getrennt gezählt.
 */

export type BoardColumn = 'open' | 'ready' | 'prog' | 'done';

export const BOARD_COLUMNS: BoardColumn[] = ['open', 'ready', 'prog', 'done'];

/** Der Status, den das Ablegen in einer Spalte setzt. */
export const COLUMN_STATUS: Record<BoardColumn, Status> = {
  open: 'open',
  ready: 'ready',
  prog: 'progress',
  done: 'done',
};

export const columnOf = (t: Task): BoardColumn =>
  t.status === 'done' ? 'done' : t.status === 'progress' ? 'prog' : t.status === 'ready' ? 'ready' : 'open';

export type BoardLayout = Record<BoardColumn, Task[]>;

/** So viele erledigte Karten liegen in der letzten Spalte, der Rest steht im Zähler. */
export const DONE_SHOWN = 8;

/**
 * Was die Spalte „Erledigt“ zeigt: die zuletzt erledigten Karten – dazu alle, unter deren
 * Stapel jetzt alles erledigt ist, auch wenn sie schon länger zurückliegen. Der Stapel selbst
 * wird nicht von selbst erledigt; solange er das nicht ist, braucht er seine Überschrift mit
 * dem Knopf zum Abschließen (`closable`) und darf nicht aus der Spalte herausfallen.
 */
export function doneColumn(ws: Workspace, done: Task[]): Task[] {
  const recent = done.slice(0, DONE_SHOWN);
  const owed = done.slice(DONE_SHOWN).filter((t) => finishing(ws, ws.ancestors(t)) !== null);
  return clusterByParent(ws, [...recent, ...owed]);
}

/**
 * Der Stapel über einer Gruppe, unter dem alles erledigt ist und der es selbst noch nicht ist
 * (der tiefste in `path`). Offene Acceptance Criteria stehen dem nicht im Weg – dann ist er
 * zwar fertig geplant, aber noch nicht abschließbar (`closable`); der Nutzer muss sie erst abhaken.
 */
export function finishing(ws: Workspace, path: Task[]): Task | null {
  return (
    [...path].reverse().find((a) => !isDone(a) && ws.kids(a.id).length > 0 && ws.kids(a.id).every(isDone)) ?? null
  );
}

/**
 * Der Stapel über einer Gruppe, der jetzt abgeschlossen werden kann: der tiefste Elternteil in
 * `path`, unter dem alles erledigt ist, der es selbst aber noch nicht ist. `null`: keiner.
 */
export function closable(ws: Workspace, path: Task[]): Task | null {
  return [...path].reverse().find((a) => stackReady(ws, a)) ?? null;
}

/** Ohne Reihenfolge (0) kommt in „Bereit“ nach allem, was einen Platz hat. */
const readyKey = (t: Task): number => (t.playOrder > 0 ? t.playOrder : Number.MAX_SAFE_INTEGER);

export function boardLayout(ws: Workspace, ms: Milestone[], side: Task[]): BoardLayout {
  const out: BoardLayout = { open: [], ready: [], prog: [], done: [] };
  const seen = new Set<string>();
  const take = (root: Task, own: boolean): void => {
    if (ws.isDoc(root)) return;
    for (const t of [root, ...ws.desc(root)]) {
      if (seen.has(t.id) || ws.kids(t.id).length || ws.isDoc(t) || isArchived(t)) continue;
      // Nebenquests: nur bereit, in Arbeit oder im laufenden Release erledigt – der Rest bleibt im Backlog.
      if (!own) {
        const fine = t.status === 'ready' || t.status === 'progress' || (isDone(t) && inCurrentRelease(ws, t));
        if (!fine) continue;
      }
      seen.add(t.id);
      out[columnOf(t)].push(t);
    }
  };
  for (const root of ms.flatMap((m) => ws.msRoots(m))) take(root, true);
  for (const root of side) take(root, false);

  out.ready.sort((a, b) => readyKey(a) - readyKey(b));
  out.prog.sort((a, b) => a.playOrder - b.playOrder);
  // Karten eines Elternteils liegen zusammen: so steht seine Überschrift nur einmal da.
  out.open = clusterByParent(ws, out.open);
  out.ready = clusterByParent(ws, out.ready);
  out.prog = clusterByParent(ws, out.prog);
  // Ohne Zeitpunkt ist es gerade eben erledigt worden – das gehört obenauf.
  const at = (t: Task): string => t.doneAt ?? '￿';
  out.done.sort((a, b) => at(b).localeCompare(at(a)));
  return out;
}

/**
 * Rückt Karten mit denselben Eltern-Tasks zusammen. Die Gruppen stehen dort, wo
 * ihre erste Karte stand, und innerhalb einer Gruppe bleibt die Reihenfolge.
 */
export function clusterByParent(ws: Workspace, tasks: Task[]): Task[] {
  const groups = new Map<string, Task[]>();
  for (const t of tasks) {
    const key = ws.ancestors(t).map((a) => a.id).join('/');
    const list = groups.get(key);
    if (list) list.push(t);
    else groups.set(key, [t]);
  }
  return [...groups.values()].flat();
}

/**
 * Wohin in der Reihe gelegt werden darf (Wunsch des Nutzers): sortiert wird, neu
 * zugeordnet nie. Mitten zwischen den Karten eines fremden Elternteils gibt es
 * deshalb keinen Platz – er rückt an den nächsten Rand dieser Gruppe, bei
 * Gleichstand davor. `at` zählt ohne die gezogenen Karten, wie in `boardMove`.
 */
export function snapSlot(ws: Workspace, list: Task[], dragged: Task[], at: number): number {
  const gone = new Set(dragged.map((t) => t.id));
  const keyOf = (t: Task): string => ws.ancestors(t).map((a) => a.id).join('/');
  const own = dragged[0] ? keyOf(dragged[0]) : '';
  const rest = list.filter((t) => !gone.has(t.id));
  let i = 0;
  while (i < rest.length) {
    const key = keyOf(rest[i] as Task);
    let j = i;
    while (j < rest.length && keyOf(rest[j] as Task) === key) j++;
    // Strikt zwischen der ersten und der letzten Karte der Gruppe.
    if (key !== own && at > i && at < j) return at - i <= j - at ? i : j;
    i = j;
  }
  return at;
}

/** Warum eine Karte nicht in diese Spalte darf – `null` heißt: sie darf. */
export function boardRefusal(ws: Workspace, t: Task, to: BoardColumn): string | null {
  if (to === 'prog') return columnOf(t) === 'prog' ? null : playRefusal(ws, t);
  if (to === 'done') return columnOf(t) === 'done' ? null : doneRefusal(ws, t);
  return null;
}

/**
 * Was das Ablegen in einer Spalte tut. `at` ist der Platz zwischen den
 * Karten der Spalte, `null` heißt: einfach in die Spalte – dann legt „In
 * Progress“ und „Erledigt“ obenauf, „Bereit“ hängt hinten an.
 *
 * `same`: nichts ändert sich. `refusal`: die Karte darf nicht dorthin. Bei mehreren Karten
 * (eine Gruppe) wandern die, die dürfen; die anderen bleiben liegen (`left`) – erst wenn keine
 * darf, gibt es `refusal`.
 */
export type BoardMove = { steps: Step[]; left?: { n: number; why: string } } | { refusal: string } | 'same';

export function boardMove(ws: Workspace, layout: BoardLayout, all: Task[], to: BoardColumn, at: number | null): BoardMove {
  const checked = all.map((t) => ({ t, why: boardRefusal(ws, t, to) }));
  const tasks = checked.filter((x) => !x.why).map((x) => x.t);
  const first = checked.find((x) => x.why);
  if (!tasks.length) return { refusal: first?.why ?? '' };
  const left = first && all.length > 1 ? { n: all.length - tasks.length, why: first.why as string } : undefined;
  const status = COLUMN_STATUS[to];
  const patch = (t: Task, changes: Record<string, unknown>): Step => ({
    op: 'patch',
    kind: 'task',
    id: t.id,
    version: t.version,
    changes,
  });

  // Offen und Erledigt haben keine eigene Reihenfolge: nur der Status wechselt.
  if (to === 'open' || to === 'done') {
    const steps = tasks.filter((t) => t.status !== status && !(to === 'open' && columnOf(t) === 'open')).map((t) => patch(t, { status }));
    return steps.length ? { steps, left } : 'same';
  }

  // Bereit und In Progress zählen ihre Reihe durch; wer neu hineinkommt, bekommt den Status gleich mit.
  const dragged = new Set(tasks.map((t) => t.id));
  const row = layout[to].filter((t) => !dragged.has(t.id));
  const index = at === null ? (to === 'prog' ? 0 : row.length) : Math.min(Math.max(at, 0), row.length);
  row.splice(index, 0, ...tasks);
  const before = layout[to];
  if (row.length === before.length && row.every((t, i) => t.id === before[i]?.id) && tasks.every((t) => columnOf(t) === to)) {
    return 'same';
  }
  const steps = row.flatMap((t, i) => {
    const enters = columnOf(t) !== to;
    if (!enters && t.playOrder === i + 1) return [];
    return [patch(t, { ...(enters ? { status } : {}), playOrder: i + 1 })];
  });
  return steps.length ? { steps, left } : 'same';
}
