import { isBlocked } from './blocking.js';
import { checklist } from './checklist.js';
import { isArchived, isDone, type Milestone, type Task } from './model.js';
import { groupTasks, sidequestsOf } from './outline.js';
import { implicitStatus } from './parentStatus.js';
import type { Workspace } from './workspace.js';
import { tx } from './i18n/index.js';

/**
 * Welche Arbeit gerade dran ist (die aktiven Milestones und die Nebenquests) und
 * wann eine Aufgabe in Arbeit oder auf Erledigt darf – die Regeln des Boards.
 */

/**
 * Noch nicht fertig geplant (Wunsch des Nutzers): eine offene Aufgabe – oder
 * eine bereite, unter der noch etwas offen ist. Sie darf noch nicht in Arbeit.
 */
export const notReady = (ws: Workspace, t: Task): boolean =>
  t.status === 'open' || (t.status === 'ready' && implicitStatus(ws, t) === 'open');

/**
 * Die Milestones eines Projekts auf „In Progress“, eingeplante zuerst in
 * Plan-Reihenfolge. Seit den Releases dürfen es je Projekt mehrere sein.
 */
export function activeMilestones(ws: Workspace, projectId: string): Milestone[] {
  return ws.milestones
    .filter((m) => m.projectId === projectId && m.status === 'progress' && !isArchived(m))
    .sort((a, b) => Number(b.planned) - Number(a.planned) || (a.planned ? a.qorder - b.qorder : a.order - b.order));
}

/**
 * Die Wurzelaufgaben der Nebenquests eines Projekts – sie stehen neben den aktiven
 * Milestones, gehören aber zu keinem.
 */
export function sidequestRoots(ws: Workspace, projectId: string): Task[] {
  const g = sidequestsOf(ws, projectId);
  return g ? groupTasks(ws, g.id).filter((t) => !t.doc && !isArchived(t)) : [];
}

/** Warum eine Aufgabe nicht in Arbeit darf – `null` heißt: sie darf. */
export function playRefusal(ws: Workspace, t: Task): string | null {
  if (isDone(t)) return null;
  if (ws.kids(t.id).length) return tx('play.aStackDoesNotGo');
  if (isBlocked(ws, t)) return tx('play.theCardIsStillChained');
  if (notReady(ws, t)) return tx('play.theCardIsNotReady');
  return null;
}

/** Warum eine Aufgabe nicht auf Erledigt darf – dieselbe Regel wie im Inspektor. */
export function doneRefusal(ws: Workspace, t: Task): string | null {
  const cl = checklist(t.desc);
  const open = ws.kids(t.id).filter((k) => !isDone(k)).length + cl.total - cl.done;
  return open ? tx('play.onlyDoneOnceEverythingBelow', open) : null;
}

/** For the overview: what is being worked on, and what can be started next, in the order of the plan. */
export function workNow(ws: Workspace, projectIds: string[], max: number): { now: Task[]; next: Task[] } {
  const inScope = new Set(projectIds);
  const plan = ws.plannedMilestones().sort((a, b) => Number(b.status === 'progress') - Number(a.status === 'progress'));
  const place = new Map(plan.map((m, i) => [m.id, i]));
  const single = ws.tasks.filter(
    (t) => inScope.has(t.projectId) && !isDone(t) && ws.isActive(t) && !ws.isDoc(t) && !ws.kids(t.id).length,
  );
  const key = new Map(single.map((t) => [t.id, [t.status === 'ready' ? 0 : 1, place.get(ws.milestoneOf(t)?.id ?? '') ?? plan.length, t.prio || 4]]));
  const compare = (a: Task, b: Task): number => {
    const [x, y] = [key.get(a.id) as number[], key.get(b.id) as number[]];
    return (x[0]! - y[0]!) || (x[1]! - y[1]!) || (x[2]! - y[2]!);
  };
  const next: Task[] = [];
  // Whether something is blocked is the costly question, so it is asked only until there are enough.
  for (const t of single.filter((x) => x.status !== 'progress').sort(compare)) {
    if (next.length === max) break;
    if (!isBlocked(ws, t) && implicitStatus(ws, t) !== 'unclear') next.push(t);
  }
  return { now: single.filter((t) => t.status === 'progress').sort(compare), next };
}
