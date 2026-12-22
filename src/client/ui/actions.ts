import type { Step } from '@shared/api.js';
import type { Group, Milestone, Project, Task } from '@shared/model.js';
import {
  container,
  draftMilestones,
  groupsOf,
  isLooseRoot,
  plannedMilestones,
  siblings,
  type Placement,
} from '@shared/outline.js';
import type { Workspace } from '@shared/workspace.js';
import { roleIn, useStore } from '../store.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * Handlungen, die Tastatur und Kontextmenü gemeinsam brauchen. Sie stehen hier,
 * damit beide Wege dasselbe tun – im Prototyp ist es auch dieselbe Funktion.
 */

/** Neue Aufgabe anlegen und gleich den Titel bearbeiten. */
export async function addAndEdit(input: Record<string, unknown>): Promise<void> {
  const store = useStore.getState();
  const id = await store.addTask({ title: '', ...input });
  if (id) store.edit(id, true);
}

/** Neue Aufgabe direkt unter der aktuellen, nicht am Ende der Liste. */
export async function addSibling(ws: Workspace, t: Task): Promise<void> {
  const store = useStore.getState();
  const at = siblings(ws, t).indexOf(t) + 1;
  // Neben einer Doku-Seite der obersten Ebene entsteht wieder eine Seite, keine Aufgabe.
  const place = { ...container(t), ...(t.doc && !t.parentId ? { doc: true } : {}) };
  const id = await store.addTask({ title: '', projectId: t.projectId, ...place });
  if (!id) return;
  await store.moveTask(id, { ...place, index: at });
  store.edit(id, true);
}

export async function addChild(t: Task): Promise<void> {
  const store = useStore.getState();
  store.setCollapsed(t.id, false);
  await addAndEdit({ projectId: t.projectId, parentId: t.id });
}

/**
 * Legt eine Aufgabe in einem Behälter an – hinter dem „+“ einer Gruppe und
 * hinter „Neuer Task hier“ im Kontextmenü.
 */
export async function addIn(projectId: string, place: Placement): Promise<void> {
  const store = useStore.getState();
  const box = place.milestoneId ?? place.groupId;
  if (box) store.setCollapsed(box, false);
  await addAndEdit({
    projectId,
    milestoneId: place.milestoneId ?? null,
    groupId: place.groupId ?? null,
  });
}

/** `Tab`: unter die Aufgabe darüber. */
export async function indent(ws: Workspace, t: Task): Promise<void> {
  const store = useStore.getState();
  const list = siblings(ws, t);
  const before = list[list.indexOf(t) - 1];
  if (!before) {
    store.say(tx('actions.noTaskAboveToIndent'));
    return;
  }
  store.setCollapsed(before.id, false);
  await store.moveTask(t.id, { parentId: before.id, index: ws.kids(before.id).length });
}

/** `⇧ Tab`: eine Ebene hinauf, direkt hinter die bisherige Elternaufgabe. */
export async function outdent(ws: Workspace, t: Task): Promise<void> {
  const store = useStore.getState();
  const parent = ws.task(t.parentId);
  if (!parent) {
    store.say(tx('actions.alreadyAtTheTopLevel'));
    return;
  }
  const list = siblings(ws, parent);
  await store.moveTask(t.id, { ...container(parent), index: list.indexOf(parent) + 1 });
}

/**
 * Aus Milestone, Gruppe oder Dokumentation zurück in den losen Backlog, ans
 * Ende – `toBacklog` aus dem Prototyp, samt seinen Meldungen.
 */
export async function toBacklog(t: Task): Promise<void> {
  const store = useStore.getState();
  if (isLooseRoot(t) && !t.releaseId) {
    store.say(tx('actions.alreadyUnderUnsorted'));
    return;
  }
  await store.moveTask(
    t.id,
    {
      parentId: null,
      milestoneId: null,
      groupId: null,
      doc: false,
      releaseId: null,
      index: Number.MAX_SAFE_INTEGER,
    },
    () => tx('actions.isNowInUnsorted', t.title),
  );
}

/**
 * Milestone oder Gruppe eine Stelle nach oben oder unten. Beide Zeilen ändern
 * sich, deshalb gehen die zwei Änderungen als **ein** Schritt-Paar zum Server:
 * so hängt auch nur ein Eintrag im Rücknahme-Stapel.
 */
export async function moveRowBy(
  ws: Workspace,
  item: Milestone | Group,
  delta: 1 | -1,
): Promise<void> {
  const list = neighbours(ws, item);
  const other = list[list.indexOf(item) + delta];
  if (!other) return;
  // Eingeplante Milestones stehen nach `qorder`, alles andere nach `order`.
  const key = 'planned' in item && item.planned ? 'qorder' : 'order';
  const kind = 'planned' in item ? 'milestone' : 'group';
  const value = (x: Milestone | Group): unknown => (x as unknown as Record<string, unknown>)[key];

  await useStore.getState().runSteps(
    [
      { op: 'patch', kind, id: item.id, version: item.version, changes: { [key]: value(other) } },
      { op: 'patch', kind, id: other.id, version: other.version, changes: { [key]: value(item) } },
    ],
    () => tx('actions.moved'),
  );
}

/** Only these can be sorted: the order of somebody else's projects is theirs. */
export const ownProjects = (s: ReturnType<typeof useStore.getState>): Project[] => s.ws?.projects.filter((p) => roleIn(s, p.id) === 'owner') ?? [];

/** The own projects next to this one, under the same project. */
export function besideProject(p: Project): Project[] {
  const own = ownProjects(useStore.getState());
  const above = (x: Project): string | null => (own.some((y) => y.id === x.parentId) ? x.parentId : null);
  return own.filter((x) => above(x) === above(p));
}

/** Projekt in der Seitenleiste eine Stelle nach oben oder unten – ein Schritt-Paar. */
export async function moveProjectBy(p: Project, delta: 1 | -1): Promise<void> {
  const beside = besideProject(p);
  const at = beside.findIndex((x) => x.id === p.id) + delta;
  if (!beside[at]) return;
  await useStore.getState().runSteps(placeSteps('project', 'order', beside, p, at), () => tx('actions.moved'));
}

/** Puts a project under another one, or at the top with `null`, behind what is already there. */
export async function placeProject(p: Project, parentId: string | null): Promise<void> {
  const store = useStore.getState();
  if (parentId) store.setCollapsed(parentId, false);
  const order = Math.max(-1, ...ownProjects(store).map((x) => x.order)) + 1;
  await store.runSteps([{ op: 'patch', kind: 'project', id: p.id, version: p.version, changes: { parentId, order } }], () => tx('actions.moved'));
}

/**
 * Setzt `item` in `list` auf Platz `index` (gezählt ohne `item` selbst) und
 * nummeriert lückenlos neu. Heraus kommen nur die Zeilen, deren Wert sich
 * ändert – als Schritte für **eine** Transaktion. `extra` gehört zur Änderung
 * von `item` dazu (etwa „eingeplant“ oder ein neues Projekt).
 *
 * Der Prototyp rechnet `order ± 0,5`; hier sind die Werte ganzzahlig, deshalb
 * wird die Liste neu durchgezählt – wie der Server es bei Aufgaben tut.
 */
export function placeSteps<T extends { id: string; version: number }>(
  kind: 'milestone' | 'group' | 'project' | 'release',
  key: 'order' | 'qorder',
  list: T[],
  item: T,
  index: number,
  extra: Record<string, unknown> = {},
): Step[] {
  const rest = list.filter((x) => x.id !== item.id);
  rest.splice(Math.min(index, rest.length), 0, item);
  const value = (x: T): unknown => (x as unknown as Record<string, unknown>)[key];

  const steps: Step[] = [];
  rest.forEach((x, i) => {
    const own = x.id === item.id ? extra : {};
    if (value(x) === i && !Object.keys(own).length) return;
    steps.push({ op: 'patch', kind, id: x.id, version: x.version, changes: { ...own, [key]: i } });
  });
  return steps;
}

/** Ob es über oder unter dieser Zeile noch eine gleichrangige gibt. */
export function canMoveRow(ws: Workspace, item: Milestone | Group, delta: 1 | -1): boolean {
  const list = neighbours(ws, item);
  return !!list[list.indexOf(item) + delta];
}

const neighbours = (ws: Workspace, item: Milestone | Group): (Milestone | Group)[] =>
  'planned' in item
    ? item.planned
      ? plannedMilestones(ws, item.projectId)
      : draftMilestones(ws, item.projectId)
    : groupsOf(ws, item.projectId);
