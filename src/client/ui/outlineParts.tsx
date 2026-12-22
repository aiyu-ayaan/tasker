import { isDone, type Task } from '@shared/model.js';
import type { OutlineRow } from '@shared/outline.js';
import type { Workspace } from '@shared/workspace.js';
import { mayEdit, useStore } from '../store.js';
import { addIn } from './actions.js';
import { TitleEdit } from './rows.js';
import { LOCALE, tx } from '../../shared/i18n/index.js';

/* Teile, die die alte Liste (Doku) und die Stapelliste (Plan) teilen. */

/**
 * Die Überschrift der Nebenquests ist der Name ihrer Gruppe – ein Doppelklick
 * benennt sie um, wie bei den übrigen Gruppen.
 */
export function GroupTitle({ id, title }: { id: string; title: string }) {
  const editing = useStore((s) => s.editing === id);
  if (editing) return <TitleEdit kind="group" id={id} title={title} />;
  return (
    <span className="sec-title" title={tx('outlineParts.doubleClickRename')} onDoubleClick={() => useStore.getState().edit(id)}>
      {title}
    </span>
  );
}

/** Die Handlung rechts in einer Abschnittsüberschrift. */
export function SectionAction({ row }: { row: Extract<OutlineRow, { type: 'section' }> }) {
  // Wie im Prototyp (`addGroup`, `addMilestone`): sofort anlegen und den Namen in
  // der neuen Zeile bearbeiten – bleibt er leer, verschwindet die Zeile wieder.
  const store = useStore.getState;
  if (!mayEdit(store(), row.projectId)) return null;
  if (row.action === 'add-task') {
    return (
      <button className="linkish" onClick={() => void addIn(row.projectId, row.place ?? {})}>
        {tx('outlineParts.task')}
      </button>
    );
  }
  if (row.action === 'add-release') {
    // Das neue Release steht zuoberst und geht im Inspektor auf – dort kommt die Version hinein.
    return (
      <button
        className="linkish"
        onClick={() =>
          void store()
            .addRelease(row.projectId)
            .then((id) => id && store().select(id))
        }
      >
        {tx('outlineParts.release')}
      </button>
    );
  }
  if (row.action === 'add-group') {
    return (
      <button
        className="linkish"
        onClick={() =>
          void store()
            .addGroup('', row.projectId)
            .then((id) => id && store().edit(id, true))
        }
      >
        {tx('outlineParts.group')}
      </button>
    );
  }
  return (
    <button
      className="linkish"
      // Unter „Vorbereitete Milestones“ angelegt: noch ohne Release.
      onClick={() =>
        void store()
          .addMilestone('', { projectId: row.projectId })
          .then((id) => id && store().edit(id, true))
      }
    >
      {tx('outlineParts.milestone')}
    </button>
  );
}

export const openIn = (ws: Workspace, tasks: Task[]): number =>
  tasks.reduce((n, t) => n + (isDone(t) ? 0 : 1) + ws.desc(t).filter((d) => !isDone(d)).length, 0);

export const formatDay = (d: Date): string =>
  d.toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit' });

export const formatWeeks = (weeks: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + Math.round(weeks * 7));
  return formatDay(d);
};
