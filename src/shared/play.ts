import { isBlocked } from './blocking.js';
import { checklist } from './checklist.js';
import { isArchived, isDone, type Milestone, type Task } from './model.js';
import { groupTasks, sidequestsOf } from './outline.js';
import { implicitStatus } from './parentStatus.js';
import type { Workspace } from './workspace.js';

/**
 * Was Spur und Board teilen: welche Arbeit gerade dran ist (die aktiven Milestones
 * und die Nebenquests) und wann eine Aufgabe in Arbeit oder auf Erledigt darf.
 */

/**
 * Noch nicht fertig geplant (Wunsch des Nutzers): eine offene Aufgabe – oder
 * eine bereite, unter der noch etwas offen ist. Sie liegt gesperrt.
 */
export const notReady = (ws: Workspace, t: Task): boolean =>
  t.status === 'open' || (t.status === 'ready' && implicitStatus(ws, t) === 'open');

/** Gesperrt: angekettet, blockiert oder noch nicht bereit. */
export const isLocked = (ws: Workspace, t: Task): boolean => isBlocked(ws, t) || notReady(ws, t);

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

/**
 * Eine erledigte Nebenquest zählt nur, solange ihr Release noch nicht veröffentlicht
 * ist – sonst wüchse „Erledigt“ mit jeder Nebenquest, bis sie archiviert ist.
 * Ungestempelt (von vor den Nebenquests) zählt sie nicht.
 */
export function inCurrentRelease(ws: Workspace, t: Task): boolean {
  if (!t.releasedIn) return false;
  const stages = ws.releaseStages(t.releasedIn);
  return !(stages.length && stages.every((x) => x.doneAt));
}

/** Warum eine Aufgabe nicht in Arbeit darf – `null` heißt: sie darf. */
export function playRefusal(ws: Workspace, t: Task): string | null {
  if (isDone(t)) return null;
  if (ws.kids(t.id).length) return 'Ein Stapel kommt nicht ins Spiel – spiel seine Unteraufgaben aus';
  if (isBlocked(ws, t)) return 'Die Karte ist noch angekettet';
  if (notReady(ws, t)) return 'Die Karte ist noch nicht bereit';
  return null;
}

/** Warum eine Aufgabe nicht auf Erledigt darf – dieselbe Regel wie im Inspektor. */
export function doneRefusal(ws: Workspace, t: Task): string | null {
  const cl = checklist(t.desc);
  const open = ws.kids(t.id).filter((k) => !isDone(k)).length + cl.total - cl.done;
  return open ? `Erst erledigt, wenn alles darunter erledigt ist – noch ${open} offen` : null;
}

/** Ein Stapel, dessen Unteraufgaben alle erledigt sind – er wartet aufs Abschließen. */
export const stackReady = (ws: Workspace, t: Task): boolean =>
  !isDone(t) && ws.kids(t.id).length > 0 && doneRefusal(ws, t) === null;
