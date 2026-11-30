import { isBlocked } from './blocking.js';
import { checklist } from './checklist.js';
import { isArchived, isDone, type Milestone, type Task } from './model.js';
import { groupTasks, sidequestsOf } from './outline.js';
import { implicitStatus } from './parentStatus.js';
import type { Workspace } from './workspace.js';

/**
 * Noch nicht fertig geplant (Wunsch des Nutzers): eine offene Aufgabe – oder
 * eine bereite, unter der noch etwas offen ist. Auf dem Tisch liegt sie gesperrt.
 */
export const notReady = (ws: Workspace, t: Task): boolean =>
  t.status === 'open' || (t.status === 'ready' && implicitStatus(ws, t) === 'open');

/** Gesperrt: angekettet, blockiert oder noch nicht bereit. */
export const isLocked = (ws: Workspace, t: Task): boolean => isBlocked(ws, t) || notReady(ws, t);

/**
 * Der „Tisch“ (Wunsch des Nutzers): die Arbeit an den aktiven Milestones als
 * Kartenspiel. Aktiv ist ein Milestone mit Status „In Progress“ – seit den
 * Releases dürfen es je Projekt mehrere sein, ihre Karten liegen gemeinsam auf
 * dem Tisch. Die Zonen ergeben sich aus Status und Abhängigkeiten, nichts
 * davon wird eigens gespeichert.
 */

/**
 * Die Milestones eines Projekts auf „In Progress“, eingeplante zuerst in
 * Plan-Reihenfolge.
 */
export function activeMilestones(ws: Workspace, projectId: string): Milestone[] {
  return ws.milestones
    .filter((m) => m.projectId === projectId && m.status === 'progress' && !isArchived(m))
    .sort((a, b) => Number(b.planned) - Number(a.planned) || (a.planned ? a.qorder - b.qorder : a.order - b.order));
}

const listOf = (m: Milestone | Milestone[]): Milestone[] => (Array.isArray(m) ? m : [m]);

export type TischLayout = {
  /**
   * Wurzelaufgaben mit offenen Voraussetzungen, Status „Blockiert“ oder noch
   * nicht bereit – Stapel wie einzelne.
   */
  locked: Task[];
  /** Bereite und unklare Wurzelaufgaben, dazu alle übrigen nicht erledigten Stapel. */
  open: Task[];
  /** In Arbeit: Wurzeln und Unteraufgaben ohne eigene Unteraufgaben, von Hand sortiert. */
  play: Task[];
  /** Erledigtes jeder Ebene, das zuletzt Erledigte zuerst. */
  pile: Task[];
  /**
   * Die Nebenquests als zweiter Stapel (Wunsch des Nutzers): ihre bereiten
   * Wurzelaufgaben. Was noch nicht bereit ist, bleibt im Backlog.
   */
  side: Task[];
};

/**
 * Die Wurzelaufgaben der Nebenquests eines Projekts – sie liegen auf dem Tisch
 * neben den aktiven Milestones, gehören aber zu keinem.
 */
export function sidequestRoots(ws: Workspace, projectId: string): Task[] {
  const g = sidequestsOf(ws, projectId);
  return g ? groupTasks(ws, g.id).filter((t) => !t.doc && !isArchived(t)) : [];
}

/**
 * Eine erledigte Nebenquest liegt nur auf dem Stapel, solange ihr Release noch
 * nicht veröffentlicht ist – sonst wüchse er mit jeder Nebenquest, bis sie
 * archiviert ist. Ungestempelt (von vor den Nebenquests) liegt sie nicht dort.
 */
export function inCurrentRelease(ws: Workspace, t: Task): boolean {
  if (!t.releasedIn) return false;
  const stages = ws.releaseStages(t.releasedIn);
  return !(stages.length && stages.every((x) => x.doneAt));
}

/**
 * Wohin jede Karte gehört:
 *
 * - Ein Task mit Unteraufgaben ist ein **Stapel**. Er kommt nie ins Spiel –
 *   dort liegt nur die Arbeit selbst, also Unteraufgaben ohne eigene Kinder.
 *   Gesperrt liegt er oben, sonst in der Mitte, auch wenn darunter schon
 *   gearbeitet wird.
 * - „In Progress“ geht vor „gesperrt“: was schon läuft, liegt im Spiel.
 * - Gesperrte Unteraufgaben bleiben in ihrer Schublade und stehen nicht
 *   zusätzlich oben – das zeigt die Oberfläche.
 *
 * Mehrere Milestones teilen sich die Zonen: in „Offen“ und „Gesperrt“ stehen
 * sie nacheinander, „Im Spiel“ und der Erledigt-Stapel mischen sich.
 */
export function tischLayout(ws: Workspace, m: Milestone | Milestone[], side: Task[] = []): TischLayout {
  const out: TischLayout = { locked: [], open: [], play: [], pile: [], side: [] };
  for (const root of listOf(m).flatMap((x) => ws.msRoots(x))) {
    if (ws.isDoc(root)) continue;
    const all = [root, ...ws.desc(root)];
    for (const t of all) if (isDone(t)) out.pile.push(t);
    // In Arbeit sind nur Blätter, Stapel nie.
    for (const t of all) {
      if (t.status === 'progress' && !ws.kids(t.id).length && !doneAbove(ws, t, root)) out.play.push(t);
    }
    if (isDone(root) || (root.status === 'progress' && !ws.kids(root.id).length)) continue;
    (isLocked(ws, root) ? out.locked : out.open).push(root);
  }
  // Die Nebenquests: im Spiel und auf dem Stapel wie die übrigen, bereit im eigenen Stapel.
  for (const root of side) {
    const all = [root, ...ws.desc(root)];
    for (const t of all) if (isDone(t) && inCurrentRelease(ws, t)) out.pile.push(t);
    for (const t of all) {
      if (t.status === 'progress' && !ws.kids(t.id).length && !doneAbove(ws, t, root)) out.play.push(t);
    }
    if (isDone(root) || (root.status === 'progress' && !ws.kids(root.id).length)) continue;
    if (!isLocked(ws, root)) out.side.push(root);
  }
  // Im Spiel wird von Hand sortiert (`playOrder`); bei Gleichstand bleibt die Baumreihenfolge.
  out.play.sort((a, b) => a.playOrder - b.playOrder);
  // Ohne Zeitpunkt ist es gerade eben erledigt worden (die Oberfläche setzt den
  // Status vor der Antwort des Servers) – das gehört obenauf, nicht ans Ende.
  const at = (t: Task): string => t.doneAt ?? '￿';
  out.pile.sort((a, b) => at(b).localeCompare(at(a)));
  return out;
}

/** Liegt ein erledigter Elternteil darüber? Dann ist die Karte mit ihm abgelegt. */
function doneAbove(ws: Workspace, t: Task, root: Task): boolean {
  if (t.id === root.id) return false;
  return ws.ancestors(t).some(isDone);
}

/** Warum eine Karte nicht ins Spiel darf – `null` heißt: sie darf. */
export function playRefusal(ws: Workspace, t: Task): string | null {
  if (isDone(t)) return null;
  if (ws.kids(t.id).length) return 'Ein Stapel kommt nicht ins Spiel – spiel seine Unteraufgaben aus';
  if (isBlocked(ws, t)) return 'Die Karte ist noch angekettet';
  if (notReady(ws, t)) return 'Die Karte ist noch nicht bereit';
  return null;
}

/** Warum eine Karte nicht auf den Stapel darf – dieselbe Regel wie im Inspektor. */
export function doneRefusal(ws: Workspace, t: Task): string | null {
  const cl = checklist(t.desc);
  const open = ws.kids(t.id).filter((k) => !isDone(k)).length + cl.total - cl.done;
  return open ? `Erst erledigt, wenn alles darunter erledigt ist – noch ${open} offen` : null;
}

/** Ein Stapel, dessen Unteraufgaben alle erledigt sind – er wartet aufs Ablegen. */
export const stackReady = (ws: Workspace, t: Task): boolean =>
  !isDone(t) && ws.kids(t.id).length > 0 && doneRefusal(ws, t) === null;

/* ------------------------------------------------------------ Ablage */

/**
 * Der aufgedeckte Erledigt-Stapel (Wunsch des Nutzers): was in
 * den Milestones auf dem Tisch erledigt wurde, je Woche. Wochen laufen von Montag bis Sonntag in
 * der Zeitzone des Geräts – der Server kennt nur UTC.
 */
export type DoneWeek = {
  /** Der Montag der Woche, `YYYY-MM-DD`. */
  start: string;
  /** Erledigtes jeder Ebene, das zuletzt Erledigte zuerst – auch schon Archiviertes. */
  cards: Task[];
  /** Was fürs Wochenziel zählt: nur Karten ohne Unteraufgaben, wie beim Fortschritt. */
  count: number;
  current: boolean;
  /** Die Woche mit den meisten Karten – erst ab zwei Wochen, bei Gleichstand die jüngere. */
  best: boolean;
};

export type DoneShelf = {
  /** Die jüngste Woche zuerst; Wochen ohne Erledigtes fehlen. */
  weeks: DoneWeek[];
  /** Wochen in Folge mit mindestens einer Karte. Die laufende Woche bricht die Serie nicht, solange sie läuft. */
  streak: number;
  /** Karten fürs Wochenziel in der laufenden Woche. */
  thisWeek: number;
};

const day = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Der Montag der Woche, in der `d` liegt – in der Zeitzone des Geräts. */
export const weekStart = (d: Date): string =>
  day(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)));

/** Der Montag `weeks` Wochen vor diesem Montag. */
function weeksBefore(start: string, weeks: number): string {
  const [y, m, d] = start.split('-').map(Number) as [number, number, number];
  return day(new Date(y, m - 1, d - 7 * weeks));
}

/** `side`: die Nebenquests – ihr Erledigtes zählt voll mit, soweit es gestempelt ist. */
export function doneShelf(ws: Workspace, m: Milestone | Milestone[], now: Date = new Date(), side: Task[] = []): DoneShelf {
  // Erledigt Archiviertes bleibt liegen – sonst schrumpften alte Wochen beim Aufräumen.
  const done: Task[] = [];
  const walk = (t: Task): void => {
    if (isDone(t)) done.push(t);
    for (const k of ws.countedKids(t.id)) walk(k);
  };
  for (const root of listOf(m).flatMap((x) => ws.msCounted(x))) if (!root.doc) walk(root);
  const stamped = (t: Task): void => {
    if (isDone(t) && t.releasedIn) done.push(t);
    for (const k of ws.countedKids(t.id)) stamped(k);
  };
  for (const root of side) stamped(root);

  // Ohne Zeitpunkt ist es gerade eben erledigt worden – siehe `tischLayout`.
  const at = (t: Task): number => (t.doneAt ? new Date(t.doneAt).getTime() : now.getTime());
  done.sort((a, b) => at(b) - at(a));

  const thisStart = weekStart(now);
  const byStart = new Map<string, DoneWeek>();
  for (const t of done) {
    const start = weekStart(new Date(at(t)));
    let week = byStart.get(start);
    if (!week) byStart.set(start, (week = { start, cards: [], count: 0, current: start === thisStart, best: false }));
    week.cards.push(t);
    if (!ws.countedKids(t.id).length) week.count++;
  }
  const weeks = [...byStart.values()].sort((a, b) => b.start.localeCompare(a.start));

  const most = Math.max(0, ...weeks.map((w) => w.count));
  const best = weeks.length > 1 && most > 0 ? weeks.find((w) => w.count === most) : undefined;
  if (best) best.best = true;

  const counts = (start: string): number => byStart.get(start)?.count ?? 0;
  let from = counts(thisStart) ? 0 : 1;
  let streak = 0;
  while (counts(weeksBefore(thisStart, from++))) streak++;

  return { weeks, streak, thisWeek: counts(thisStart) };
}
