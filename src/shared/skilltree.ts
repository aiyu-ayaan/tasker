import { blockers, isBlocked } from './blocking.js';
import { impliedEdges } from './graphLayout.js';
import { isArchived, isDone, type Milestone, type Status, type Task } from './model.js';
import { sidequestsOf } from './outline.js';
import { activeMilestones, doneRefusal, inCurrentRelease, sidequestRoots } from './play.js';
import { milestoneDone } from './progress.js';
import type { Workspace } from './workspace.js';

/**
 * Der Skill Tree (Wunsch des Nutzers): die Arbeit der aktiven Milestones als Baum, der
 * mit den Aufgaben ohne Abhängigkeiten beginnt. Was erledigt ist, schaltet frei, was
 * darauf wartet; was noch wartet, ist gesperrt. Hier steht, was dazugehört und in
 * welchem Zustand es ist – gezeichnet wird in `SkillTree.tsx`.
 */

/**
 * Der Anfang des Nebenquest-Asts (Wunsch des Nutzers): eine Sternkarte, an der die
 * Nebenquests hängen wie die Aufgaben an ihrem Milestone. Es gibt sie nur im Baum.
 */
export type SideHub = { hub: 'sidequests'; id: string; groupId: string; deps: string[] };

export type SkillItem = Task | Milestone | SideHub;

/**
 * Gesperrt, wartet auf die eigenen Unteraufgaben, frei, in Arbeit oder erledigt.
 * `waiting`: nichts mehr davor, aber erst kommen die Unteraufgaben dran – eine
 * Eltern-Aufgabe hat eigene Arbeit, die auf ihnen aufbaut (Wunsch des Nutzers).
 */
export type SkillState = 'locked' | 'waiting' | 'open' | 'progress' | 'done';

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
  /** Die Nebenquests im Baum – sie zählen nicht zum Fortschritt der Milestones. */
  side: Set<string>;
  /** Erledigt Archiviertes – nur mit `archived` im Baum. */
  archived: Set<string>;
};

export const isSideHub = (x: SkillItem): x is SideHub => 'hub' in x;

/** Die Kennung der Sternkarte – keine Aufgabe und kein Milestone hat so eine. */
export const sideHubId = (groupId: string): string => `sidequests:${groupId}`;

export const isSkillMilestone = (x: SkillItem): x is Milestone => 'planned' in x;

/** Eine echte Aufgabe – weder Milestone noch Sternkarte. */
export const isSkillTask = (x: SkillItem): x is Task => !isSkillMilestone(x) && !isSideHub(x);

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
  // Die Sternkarte bekommt ihren Zustand im Baum, aus ihren Nebenquests.
  if (isSideHub(x)) return 'open';
  // Im Baum steht Archiviertes nur, wenn es erledigt ist.
  if (isArchivedTask(ws, x)) return 'done';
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
  // Was von Hand in Arbeit ist, zeigt sich so – auch wenn darunter noch etwas offen ist.
  if (x.status === 'progress') return 'progress';
  return openKids(ws, x) ? 'waiting' : 'open';
}

/** Wie viele direkte Unteraufgaben noch nicht erledigt sind. */
export const openKids = (ws: Workspace, t: Task): number => ws.kids(t.id).filter((k) => !isDone(k)).length;

const shown = (ws: Workspace, x: Task | Milestone): boolean =>
  isSkillMilestone(x) ? !isArchived(x) : ws.isActive(x) && !ws.isDoc(x);

/** Archiviert – selbst oder über einen Elternteil; oft nur mitgeladen (`Data.archivedTasks`). */
const inArchive = (ws: Workspace, t: Task): boolean => !ws.task(t.id) || !ws.isActive(t);

const isArchivedTask = (ws: Workspace, x: SkillItem): boolean => isSkillTask(x) && inArchive(ws, x);

/** Erledigt oder nur noch aus Erledigtem bestehend – so zählt Archiviertes. */
const finished = (ws: Workspace, t: Task): boolean => {
  if (isDone(t)) return true;
  const kids = ws.allKids(t.id);
  return kids.length > 0 && kids.every((k) => finished(ws, k));
};

/**
 * Eine Aufgabe samt allem darunter, soweit es in den Baum gehört. Mit `archived` auch,
 * was erledigt archiviert ist (Wunsch des Nutzers) – Archivieren räumt nur auf.
 */
function subtree(ws: Workspace, t: Task, archived: boolean): Task[] {
  const out: Task[] = [];
  const walk = (x: Task): void => {
    if (shown(ws, x)) out.push(x);
    else if (archived && inArchive(ws, x) && !ws.isDoc(x) && finished(ws, x)) out.push(x);
    else return;
    for (const k of archived ? ws.allKids(x.id) : ws.kids(x.id)) walk(k);
  };
  walk(t);
  return out;
}

/** Eine Nebenquest ist so weit: bereit, läuft oder im laufenden Release erledigt. */
const sideReady = (ws: Workspace, t: Task): boolean =>
  !isArchived(t) &&
  !ws.isDoc(t) &&
  (t.status === 'ready' || t.status === 'progress' || (isDone(t) && inCurrentRelease(ws, t)));

/**
 * Die Nebenquests, die in den Baum gehören: nur, was so weit ist (`sideReady`) – samt allem
 * darunter, damit der Ast ganz ist. Ein Stapel zählt, sobald etwas in ihm so weit ist.
 */
export function sideQuestTasks(ws: Workspace, projectId: string, archived = false): Task[] {
  const out: Task[] = [];
  for (const r of sidequestRoots(ws, projectId)) {
    const all = subtree(ws, r, archived);
    if (all.some((t) => sideReady(ws, t))) out.push(...all);
  }
  // Archivierte Nebenquests nur, wenn sie im laufenden Release erledigt wurden.
  const g = archived ? sidequestsOf(ws, projectId) : null;
  for (const r of g ? ws.archivedGroupRoots(g.id) : []) {
    if (isDone(r) && inCurrentRelease(ws, r)) out.push(...subtree(ws, r, true));
  }
  return out;
}

/** `archived`: erledigt Archiviertes bleibt im Baum stehen. */
export type SkillTreeOptions = { side?: boolean; archived?: boolean };

export function skillTree(ws: Workspace, projectId: string, opts: SkillTreeOptions = {}): SkillTree {
  const items = new Map<string, SkillItem>();
  for (const m of activeMilestones(ws, projectId)) {
    items.set(m.id, m);
    for (const r of opts.archived ? ws.msAllRoots(m) : ws.msRoots(m)) {
      for (const t of subtree(ws, r, !!opts.archived)) items.set(t.id, t);
    }
  }

  // Der Nebenquest-Ast: die Sternkarte, daran die Nebenquests.
  const side = new Set<string>();
  let hub: SideHub | null = null;
  const quests = opts.side ? sideQuestTasks(ws, projectId, opts.archived) : [];
  if (quests.length) {
    const groupId = ws.root(quests[0]!).groupId!;
    hub = { hub: 'sidequests', id: sideHubId(groupId), groupId, deps: [] };
    items.set(hub.id, hub);
    for (const t of quests) {
      if (items.has(t.id)) continue;
      items.set(t.id, t);
      side.add(t.id);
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
    if (!isSkillTask(x)) continue;
    const owner = x.parentId ?? x.milestoneId ?? (hub && side.has(x.id) ? hub.id : null);
    if (owner && items.has(owner)) pairs.push({ source: owner, target: x.id });
  }
  const implied = impliedEdges(pairs, deps).map((l): SkillLink => ({ ...l, implied: true }));

  const state = new Map([...items.values()].map((x) => [x.id, skillState(ws, x)]));
  if (hub) state.set(hub.id, hubState([...side].map((id) => state.get(id) ?? 'open')));
  const archived = new Set([...items.values()].filter((x) => isArchivedTask(ws, x)).map((x) => x.id));
  return { items: [...items.values()], links: [...deps, ...implied], state, outside, side, archived };
}

export function linkState(link: SkillLink, state: Map<string, SkillState>): LinkState {
  const s = state.get(link.source);
  const t = state.get(link.target);
  if (t === 'done') return 'charged';
  // „Gehört zu“: frei ist die Unteraufgabe, sobald es ihr Task ist.
  if (link.implied) return s === 'locked' || t === 'locked' ? 'idle' : 'flow';
  if (s !== 'done') return 'idle';
  // Wartet das Ziel noch auf anderes oder auf seine Unteraufgaben, steht die Energie nur an.
  return t === 'locked' || t === 'waiting' ? 'lit' : 'flow';
}

/** Die Reihe der Leertaste – wie in der Liste, bei Erledigt ist Schluss. */
const CYCLE: Status[] = ['open', 'ready', 'progress', 'done'];

export type SkillStep = { status: Task['status'] } | { refusal: string } | 'same';

/**
 * Ein Schritt mit der Leertaste (⇧ zurück). Gesperrtes kommt nicht voran; eine
 * Eltern-Aufgabe geht wie jede andere durch die Reihe, in Arbeit aber erst, wenn ihre
 * Unteraufgaben erledigt sind. Erledigt ist nur, unter dem alles erledigt ist – dieselbe
 * Regel wie im Inspektor.
 */
export function skillStep(ws: Workspace, t: Task, dir: 1 | -1): SkillStep {
  // Von Hand blockiert: der Schritt hebt das auf.
  if (t.status === 'blocked') return { status: 'open' };
  if (dir > 0 && skillState(ws, t) === 'locked') return { refusal: lockedWhy(ws, t) };
  const at = CYCLE.indexOf(t.status);
  const next = CYCLE[Math.max(0, Math.min(CYCLE.length - 1, at + dir))] as Task['status'];
  if (next === t.status) return 'same';
  if (dir > 0 && next === 'progress' && openKids(ws, t)) return { refusal: waitingWhy(ws, t) };
  if (next === 'done') {
    const why = doneRefusal(ws, t);
    if (why) return { refusal: why };
  }
  return { status: next };
}

/** Warum eine Eltern-Aufgabe noch wartet. */
export function waitingWhy(ws: Workspace, t: Task): string {
  const n = openKids(ws, t);
  return `Erst die Unteraufgaben – noch ${n} offen`;
}

/** Warum eine Aufgabe gesperrt ist – mit dem ersten Vorgänger, der noch fehlt. */
export function lockedWhy(ws: Workspace, t: Task): string {
  const first = blockers(ws, t)[0] ?? milestoneOfTask(ws, t)?.deps.map((id) => ws.milestone(id)).find(
    (m): m is Milestone => !!m && !isArchived(m) && !milestoneDone(ws, m),
  );
  return first ? `Noch gesperrt – erst „${first.title || 'Ohne Titel'}“ erledigen` : 'Noch gesperrt';
}

/** Die Sternkarte ist erledigt, wenn alle Nebenquests im Baum es sind, und läuft, solange eine läuft. */
function hubState(states: SkillState[]): SkillState {
  if (states.every((s) => s === 'done')) return 'done';
  return states.includes('progress') ? 'progress' : 'open';
}
