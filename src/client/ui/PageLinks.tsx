import { useEffect, useState } from 'react';
import type { Milestone, Note, Task } from '@shared/model.js';
import { isDone } from '@shared/model.js';
import { notesByRef } from '@shared/notes.js';
import { implicitStatus } from '@shared/parentStatus.js';
import { refsIn } from '@shared/refs.js';
import type { Workspace } from '@shared/workspace.js';
import { DETACHED } from '../detached.js';
import { mayEdit, useStore } from '../store.js';
import { cellMenu } from './cellMenu.js';
import { DOC_ICON, STATUS_LABEL, statusMark } from './icons.js';
import { useMenu, type Menu } from './Menu.js';
import { NewThing } from './NewThing.js';
import { noteTitle } from './NotesNav.js';
import { refResolver, type RefTarget } from './refs.js';
import { takesNote } from '@shared/projectMode.js';
import { tx } from '../../shared/i18n/index.js';

/** Notes and tasks know of each other through the `$142` in the text of a page – shown here from both sides. */

/** A task with its status, which can be changed here; its title opens it. */
export function TaskItem({ ws, task, menu, children }: { ws: Workspace; task: Task; menu: Menu; children?: React.ReactNode }) {
  const status = implicitStatus(ws, task) ?? task.status;
  const may = useStore((s) => mayEdit(s, task.projectId));
  return (
    <div className={`pg-task ${isDone(task) ? 'done' : ''}`}>
      <button
        className={`sd st-${status}`}
        disabled={!may}
        title={STATUS_LABEL[status]}
        aria-label={tx('stackList.statusChoose', STATUS_LABEL[status], '')}
        aria-haspopup="menu"
        onClick={(e) => menu.openAt(e.currentTarget, cellMenu('status', task.id), e.detail === 0)}
      >
        {statusMark(status)}
      </button>
      <button className="pg-title" onClick={() => useStore.getState().follow(task.id)}>
        {task.title || tx('refs.untitled')}
      </button>
      {children}
    </div>
  );
}

/** What a page names: its tasks and milestones, in the order of the text. `onAdd` puts a new one into the text. */
export function PageTasks({ ws, note, onAdd }: { ws: Workspace; note: Note; onAdd: ((ref: number) => void) | null }) {
  const menu = useMenu();
  const stubs = useStore((s) => s.boot?.refStubs);
  // With the live server the stored text follows the typing by a few seconds.
  const [added, setAdded] = useState<number[]>([]);
  useEffect(() => setAdded((a) => a.filter((n) => !refsIn(note.desc).includes(n))), [note.desc]);

  const resolve = refResolver(ws, stubs);
  // What cannot be found may belong to a project that is not open to this person.
  const found = [...new Set([...refsIn(note.desc), ...added])].map(resolve).filter((t): t is RefTarget => !!t && !t.section);
  const mode = ws.project(note.projectId)?.mode;
  if (!found.length && (!onAdd || mode === 'notes')) return null;

  const add = async (title: string): Promise<void> => {
    const id = await useStore.getState().addTask({ projectId: note.projectId, title });
    const ref = (await useStore.getState().numbered(id))?.ref;
    if (!ref) return;
    setAdded((a) => [...a, ref]);
    onAdd?.(ref);
  };
  const done = found.filter((t) => t.done).length;
  return (
    <section className="pg-tasks">
      <h2 className="notes-h">
        {tx('notes.tasks')}
        {found.length > 0 && <span className="pg-n">{done}/{found.length}</span>}
      </h2>
      {found.map((t) => {
        const task = t.archived ? null : ws.task(t.id);
        if (task) return <TaskItem key={t.id} ws={ws} task={task} menu={menu} />;
        return (
          <div key={t.id} className={`pg-task ${t.done || t.archived ? 'done' : ''}`}>
            <span className="pg-ico">{t.kind === 'milestone' ? '◆' : '✓'}</span>
            <button className="pg-title" onClick={() => useStore.getState().follow(t.id)}>
              {t.title || tx('refs.untitled')}
            </button>
          </div>
        );
      })}
      {onAdd && <NewThing className="muted" label={`+ ${tx('notes.addTask')}`} placeholder={tx('notes.taskTitle')} onCreate={add} />}
      {menu.node}
    </section>
  );
}

/** The other way round: the pages that name a task or milestone. */
export function PagesOf({ ws, item }: { ws: Workspace; item: Task | Milestone }) {
  const state = useStore();
  const all = state.boot?.notes ?? [];
  const pages = notesByRef(all).get(item.ref) ?? [];
  const project = ws.project(item.projectId);
  const canAdd =
    !DETACHED && mayEdit(state, item.projectId) && takesNote(project, 'page') && (project?.mode !== 'tasks' || all.some((n) => n.projectId === item.projectId));
  if (!pages.length && !canAdd) return null;
  return (
    <section className="d-section pages-sec">
      <div className="h3row">
        <h3>{pages.length ? tx('inspector.pagesCount', pages.length) : tx('inspector.pages')}</h3>
        {canAdd && (
          <button
            className="linkish"
            title={tx('inspector.newPageAbout')}
            onClick={() => void state.addNote({ projectId: item.projectId, title: item.title, desc: `$${item.ref}` })}
          >
            + {tx('notes.newPage')}
          </button>
        )}
      </div>
      {pages.map((n) => {
        const label = (
          <>
            <span className="note-ico">{n.icon || DOC_ICON}</span>
            <span>{noteTitle(n)}</span>
          </>
        );
        // The window of its own shows only the inspector: the page opens in the app.
        return DETACHED ? (
          <a key={n.id} className="child" href={`/${n.projectId}/notes/${n.id}`} target="_blank" rel="noopener">
            {label}
          </a>
        ) : (
          <button key={n.id} className="child" onClick={() => state.reveal(n.id)}>
            {label}
          </button>
        );
      })}
    </section>
  );
}

/** On a row of the plan: so many pages name it. */
export function PageBadge({ pages, menu }: { pages: Note[] | undefined; menu: Menu }) {
  if (!pages) return null;
  const { reveal } = useStore.getState();
  const names = tx('stackList.pagesNameIt', pages.map(noteTitle).join(', '));
  return (
    <button
      className="pageb"
      title={names}
      aria-label={names}
      onClick={(e) => {
        e.stopPropagation();
        if (pages.length === 1) reveal((pages[0] as Note).id);
        else menu.openAt(e.currentTarget, () => pages.map((n) => ({ label: `${n.icon} ${noteTitle(n)}`.trim(), onSelect: () => reveal(n.id) })), e.detail === 0);
      }}
    >
      {DOC_ICON}
      {pages.length > 1 && pages.length}
    </button>
  );
}
