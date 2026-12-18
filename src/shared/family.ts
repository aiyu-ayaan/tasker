import type { Task } from './model.js';
import { draftMilestones, groupsOf, groupTasks, plannedMilestones, unsortedTasks } from './outline.js';
import { activeMilestones, sidequestRoots } from './play.js';
import type { Workspace } from './workspace.js';

/** Die Farben der Familien, in der Reihenfolge der obersten Aufgaben vergeben (L2). */
export const FAM_COLORS = [
  '#e8915a',
  '#e07aa8',
  '#5cc8d8',
  '#b6cf62',
  '#b89ae6',
  '#d9b36c',
  '#7aa8e6',
  '#e6d35a',
  '#8fd1a8',
  '#d98a8a',
];

/**
 * Die Familienfarben eines Projekts für Plan und Backlog (Stapelliste, W5): zuerst die
 * obersten Aufgaben der aktiven Milestones und der Nebenquests, danach alle übrigen in
 * der Reihenfolge Plan → vorbereitete Milestones → Unsortiert → Gruppen.
 */
export function familyColors(ws: Workspace, projectId: string): Map<string, string> {
  const active: Task[] = [
    ...activeMilestones(ws, projectId).flatMap((m) => ws.msRoots(m).filter((t) => !ws.isDoc(t))),
    ...sidequestRoots(ws, projectId),
  ];
  const rest = [
    ...plannedMilestones(ws, projectId).flatMap((m) => ws.msRoots(m)),
    ...draftMilestones(ws, projectId).flatMap((m) => ws.msRoots(m)),
    ...unsortedTasks(ws, projectId),
    ...groupsOf(ws, projectId).flatMap((g) => groupTasks(ws, g.id)),
  ];
  const out = new Map<string, string>();
  let i = 0;
  for (const t of [...active, ...rest]) {
    if (!out.has(t.id)) out.set(t.id, FAM_COLORS[i++ % FAM_COLORS.length] as string);
  }
  return out;
}
