import { blockers, isBlocked } from './blocking.js';
import { impliedEdges } from './graphLayout.js';
import { isArchived, isDone, type Milestone, type Status, type Task } from './model.js';
import { implicitStatus } from './parentStatus.js';
import { activeMilestones, doneRefusal } from './play.js';
import { milestoneDone } from './progress.js';
import type { Workspace } from './workspace.js';

/**
 * Der Skill Tree (Wunsch des Nutzers): die Arbeit der aktiven Milestones als Baum, der
 * mit den Aufgaben ohne Abhängigkeiten beginnt. Was erledigt ist, schaltet frei, was
 * darauf wartet; was noch wartet, ist gesperrt. Hier steht, was dazugehört und in
 * welchem Zustand es ist – gezeichnet wird in `SkillTree.tsx`.
 */

export type SkillItem = Task | Milestone;

/** Gesperrt, frei, in Arbeit oder erledigt. */
export type SkillState = 'locked' | 'open' | 'progress' | 'done';

/**
 * Ein Pfeil von `source` nach `target` heißt „`target` benötigt `source`“ (`deps`).
 * `implied`: keine Abhängigkeit, sondern Task → Unteraufgabe bzw. Milestone → Task,
 * wie die gepunkteten Linien im Abhängigkeits-Graph.
 */
export type SkillLink = { source: string; target: string; implied?: true };

/**
 * Wie weit die Energie in einer Verbindung ist: `idle` – der Vorgänger fehlt noch;
 * `lit` – er ist da, das Ziel wartet aber noch auf anderes; `flow` – das Ziel ist frei;
 * `charged` – auch das Ziel ist erledigt.
 */
export type LinkState = 'idle' | 'lit' | 'flow' | 'charged';

export type SkillTree = {
  /** In Baum-Reihenfolge: je Milestone er selbst, dann seine Aufgaben samt Unteraufgaben. */
  items: SkillItem[];
  links: SkillLink[];
  state: Map<string, SkillState>;
  /** Was nicht zu den aktiven Milestones gehört, aber worauf dort etwas wartet. */
  outside: Set<string>;
};

export const isSkillMilestone = (x: SkillItem): x is Milestone => 'planned' in x;

/** Ein Milestone wartet auf Milestones, die weder erledigt noch weggeräumt sind. */
function msLocked(ws: Workspace, m: Milestone): boolean {
  return m.deps.some((id) => {
    const d = ws.milestone(id);
    return !!d && !isArchived(d) && !milestoneDone(ws, d);
  });
}

/** Der Milestone, zu dem eine Aufgabe gehört (über ihre oberste Aufgabe). */
const milestoneOfTask = (ws: Workspace, t: Task): Milestone | null => ws.milestone(ws.root(t).milestoneId);

export function skillState(ws: Workspace, x: SkillItem): SkillState {
  if (isSkillMilestone(x)) {
    if (milestoneDone(ws, x)) return 'done';
    if (msLocked(ws, x)) return 'locked';
    return x.status === 'progress' ? 'progress' : 'open';
  }
  if (isDone(x)) return 'done';
  if (isBlocked(ws, x)) return 'locked';
  // Die Aufgaben eines Milestones warten mit auf das, worauf er wartet.
  const m = milestoneOfTask(ws, x);
  if (m && msLocked(ws, m)) return 'locked';
  return x.status === 'progress' || implicitStatus(ws, x) === 'progress' ? 'progress' : 'open';
}

const shown = (ws: Workspace, x: SkillItem): boolean =>
  isSkillMilestone(x) ? !isArchived(x) : ws.isActive(x) && !ws.isDoc(x);

export function skillTree(ws: Workspace, projectId: string): SkillTree {
  const items = new Map<string, SkillItem>();
  for (const m of activeMilestones(ws, projectId)) {
    items.set(m.id, m);
    for (const r of ws.msRoots(m)) {
      for (const t of [r, ...ws.desc(r)]) if (shown(ws, t)) items.set(t.id, t);
    }
  }

  // Wartet etwas auf eine Aufgabe oder einen Milestone von woanders, steht das mit im
  // Baum – sonst sähe man nicht, warum es gesperrt ist.
  const outside = new Set<string>();
  for (const x of [...items.values()]) {
    for (const id of x.deps) {
      if (items.has(id)) continue;
      const d = ws.task(id) ?? ws.milestone(id);
      if (!d || !shown(ws, d)) continue;
      items.set(d.id, d);
      outside.add(d.id);
    }
  }

  const deps: SkillLink[] = [];
  const pairs: { source: string; target: string }[] = [];
  for (const x of items.values()) {
    for (const id of x.deps) if (items.has(id)) deps.push({ source: id, target: x.id });
    if (isSkillMilestone(x)) continue;
    const owner = x.parentId ?? x.milestoneId;
    if (owner && items.has(owner)) pairs.push({ source: owner, target: x.id });
  }
  const implied = impliedEdges(pairs, deps).map((l): SkillLink => ({ ...l, implied: true }));

  const state = new Map([...items.values()].map((x) => [x.id, skillState(ws, x)]));
  return { items: [...items.values()], links: [...deps, ...implied], state, outside };
}

export function linkState(link: SkillLink, state: Map<string, SkillState>): LinkState {
  const s = state.get(link.source);
  const t = state.get(link.target);
  if (t === 'done') return 'charged';
  // „Gehört zu“: frei ist die Unteraufgabe, sobald es ihr Task ist.
  if (link.implied) return s === 'locked' || t === 'locked' ? 'idle' : 'flow';
  if (s !== 'done') return 'idle';
  return t === 'locked' ? 'lit' : 'flow';
}

/** Die Reihe der Leertaste – wie in der Liste, bei Erledigt ist Schluss. */
const CYCLE: Status[] = ['open', 'ready', 'progress', 'done'];

export type SkillStep = { status: Task['status'] } | { refusal: string } | 'same';

/**
 * Ein Schritt mit der Leertaste (⇧ zurück). Gesperrtes kommt nicht voran, ein Stapel
 * ist erst erledigt, wenn alles darunter erledigt ist – dieselbe Regel wie im Inspektor.
 */
export function skillStep(ws: Workspace, t: Task, dir: 1 | -1): SkillStep {
  // Von Hand blockiert: der Schritt hebt das auf.
  if (t.status === 'blocked') return { status: 'open' };
  if (dir > 0 && skillState(ws, t) === 'locked') return { refusal: lockedWhy(ws, t) };
  if (ws.kids(t.id).length) {
    if (dir < 0) return isDone(t) ? { status: 'open' } : 'same';
    if (isDone(t)) return 'same';
    const why = doneRefusal(ws, t);
    return why ? { refusal: why } : { status: 'done' };
  }
  const at = CYCLE.indexOf(t.status);
  const next = CYCLE[Math.max(0, Math.min(CYCLE.length - 1, at + dir))] as Task['status'];
  return next === t.status ? 'same' : { status: next };
}

/** Warum eine Aufgabe gesperrt ist – mit dem ersten Vorgänger, der noch fehlt. */
export function lockedWhy(ws: Workspace, t: Task): string {
  const first = blockers(ws, t)[0] ?? milestoneOfTask(ws, t)?.deps.map((id) => ws.milestone(id)).find(
    (m): m is Milestone => !!m && !isArchived(m) && !milestoneDone(ws, m),
  );
  return first ? `Noch gesperrt – erst „${first.title || 'Ohne Titel'}“ erledigen` : 'Noch gesperrt';
}
