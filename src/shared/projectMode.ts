import type { Data, Project, ProjectMode } from './model.js';

type Content = Pick<Data, 'tasks' | 'milestones' | 'releases' | 'notes'> & { archiveCounts: Record<string, number> };

/** A project and all under it, the project itself first. */
export function withSubProjects(projects: readonly Pick<Project, 'id' | 'parentId'>[], id: string): string[] {
  const ids = [id];
  // The list grows while it is walked, so grandchildren are reached too.
  for (const at of ids) for (const p of projects) if (p.parentId === at && !ids.includes(p.id)) ids.push(p.id);
  return ids;
}

/** What is in a project, whatever it was created for. */
export function projectContent(d: Content, projectId: string): { tasks: boolean; notes: boolean } {
  const mine = (x: { projectId: string }): boolean => x.projectId === projectId;
  return {
    tasks: d.tasks.some(mine) || d.milestones.some(mine) || d.releases.some(mine) || !!d.archiveCounts[projectId],
    notes: d.notes.some(mine),
  };
}

/**
 * Which half of the app these projects show: what they were created for, plus
 * whatever they contain – a task sent in by an add-on must never be invisible.
 */
export function shownParts(d: Content, projects: Project[]): { tasks: boolean; notes: boolean } {
  const has = (part: 'tasks' | 'notes', other: ProjectMode): boolean =>
    projects.some((p) => p.mode !== other || projectContent(d, p.id)[part]);
  return { tasks: has('tasks', 'notes'), notes: has('notes', 'tasks') };
}

export type ProjectKind = Pick<Project, 'mode' | 'noteTypes'>;

/** The mode after one half was switched on or off; `null` if it has to stay: nothing would be left, or it has something in it, which would show anyway. */
export function switched(mode: ProjectMode, part: 'tasks' | 'notes', has?: { tasks: boolean; notes: boolean }): ProjectMode | null {
  if (mode !== 'both') return mode === part ? null : 'both';
  return has?.[part] ? null : part === 'tasks' ? 'notes' : 'tasks';
}

/** Whether new pages of this kind are offered. What is there already always shows. */
export const takesNote = (p: Pick<Project, 'noteTypes'> | null | undefined, type: 'page' | 'canvas'): boolean => !p || p.noteTypes !== (type === 'page' ? 'canvas' : 'page');
