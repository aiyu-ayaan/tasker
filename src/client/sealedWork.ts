import type { Undoable } from '@shared/api.js';
import { convertibleParts, replaceItems } from '@shared/checklist.js';
import { stripEmbed } from '@shared/drawingName.js';
import { tx } from '@shared/i18n/index.js';
import type { Milestone, Task } from '@shared/model.js';
import { api } from './api.js';

/** What the server does by reading a text. In an encrypted project the client has to do it. */

/** As `checklistToSubtasks` on the server, but in several requests: if one fails, what was made goes again. */
export async function checklistToSubtasks(task: Task, which?: number[], headings?: number[]): Promise<Undoable> {
  const items = convertibleParts(task.desc, which, headings);
  if (!items.length) throw new Error(headings ? tx('repo.noHeadingToConvert') : tx('repo.noOpenCheckboxToConvert'));
  const made: { item: (typeof items)[number]; id: string; ref: number }[] = [];
  const purge = () => made.map((m) => ({ op: 'purge', kind: 'task', id: m.id }) as const);
  try {
    for (const item of items) {
      const kid = await api.create<Task>('task', { projectId: task.projectId, parentId: task.id, title: item.title.slice(0, 500), desc: item.desc });
      made.push({ item, id: kid.id, ref: kid.ref as number });
    }
    const now = await api.patch<Task>('task', task.id, task.version, { desc: replaceItems(task.desc, made) });
    return {
      count: made.length,
      undo: [{ op: 'patch', kind: 'task', id: task.id, version: now.version, changes: { desc: task.desc } }, ...purge()],
    };
  } catch (e) {
    // The bridge for agents may not purge, only move to the trash.
    if (made.length) await api.steps(purge()).catch(() => Promise.all(made.map((m) => api.remove('task', m.id)))).catch(console.error);
    throw e;
  }
}

/** With a drawing, what shows it goes from the text of its owner. The text first: if somebody changed it, nothing is gone. */
export async function deleteDrawing(id: string, name: string, kind: 'task' | 'milestone', owner: Task | Milestone): Promise<Undoable> {
  if (!owner.desc.includes(`![[zeichnung:${name}]]`)) return api.deleteDrawing(id);
  const now = await api.patch<Task | Milestone>(kind, owner.id, owner.version, { desc: stripEmbed(owner.desc, name) });
  const { count, undo } = await api.deleteDrawing(id);
  return { count, undo: [...undo, { op: 'patch', kind, id: owner.id, version: now.version, changes: { desc: owner.desc } }] };
}
