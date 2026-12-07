import { isDone, type Task } from '@shared/model.js';
import type { OutlineRow } from '@shared/outline.js';
import { planRelease } from '@shared/release.js';
import type { Workspace } from '@shared/workspace.js';
import { currentProjectId, useStore } from '../store.js';
import { addIn } from './actions.js';
import { TitleEdit } from './rows.js';

/* Teile, die die alte Liste (Doku) und die Stapelliste (Plan, Backlog) teilen. */

/**
 * Die Überschrift der Nebenquests ist der Name ihrer Gruppe – ein Doppelklick
 * benennt sie um, wie bei den übrigen Gruppen.
 */
export function GroupTitle({ id, title }: { id: string; title: string }) {
  const editing = useStore((s) => s.editing === id);
  if (editing) return <TitleEdit kind="group" id={id} title={title} />;
  return (
    <span className="sec-title" title="Doppelklick: umbenennen" onDoubleClick={() => useStore.getState().edit(id)}>
      {title}
    </span>
  );
}

/** Die Handlung rechts in einer Abschnittsüberschrift. */
export function SectionAction({ row }: { row: Extract<OutlineRow, { type: 'section' }> }) {
  // Wie im Prototyp (`addGroup`, `addMilestone`): sofort anlegen und den Namen in
  // der neuen Zeile bearbeiten – bleibt er leer, verschwindet die Zeile wieder.
  const store = useStore.getState;
  if (row.action === 'add-task') {
    return (
      <button className="linkish" onClick={() => void addIn(row.projectId, row.place ?? {})}>
        + Task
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
        + Gruppe
      </button>
    );
  }
  return (
    <button
      className="linkish"
      // Aus dem Backlog heraus ist ein Milestone ein vorbereiteter: noch ohne Release.
      onClick={() =>
        void store()
          .addMilestone('', { projectId: row.projectId })
          .then((id) => id && store().edit(id, true))
      }
    >
      + Milestone
    </button>
  );
}

export const openIn = (ws: Workspace, tasks: Task[]): number =>
  tasks.reduce((n, t) => n + (isDone(t) ? 0 : 1) + ws.desc(t).filter((d) => !isDone(d)).length, 0);

/**
 * Der leere Plan zeigt die Wege dorthin: im Plan steht, was zu einem Release
 * gehört – zugeordnet wird in den Releases, und gibt es schon eines, lässt
 * sich ein Milestone direkt darin anlegen.
 */
export function PlanEmpty() {
  const { setView, addMilestone, ws } = useStore();
  const projectId = useStore(currentProjectId);
  const release = ws && projectId ? planRelease(ws, projectId) : null;
  return (
    <>
      Nichts im Plan. Im Plan steht, was zu einem{' '}
      <button className="linkish" onClick={() => setView('releases')}>
        Release
      </button>{' '}
      gehört
      {release && (
        <>
          {' '}– oder{' '}
          <button
            className="linkish"
            onClick={() =>
              void addMilestone('', { releaseId: release.id, projectId: release.projectId }).then(
                (id) => id && useStore.getState().edit(id, true),
              )
            }
          >
            leg direkt einen an
          </button>
        </>
      )}
      .
    </>
  );
}

export const formatDay = (d: Date): string =>
  d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });

export const formatWeeks = (weeks: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + Math.round(weeks * 7));
  return formatDay(d);
};
