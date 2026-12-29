import { iconItems } from '../ui/rowMenu.js';
import { ProjectMark } from '../ui/ProjectMark.js';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Note, Task } from '@shared/model.js';
import { excerpt, isBlankPage, notePath, notesByDay } from '@shared/notes.js';
import { workNow } from '@shared/play.js';
import { refsIn } from '@shared/refs.js';
import type { Workspace } from '@shared/workspace.js';
import { refsAsText, useRefResolver } from '../ui/refs.js';
import { useBook } from '../design/data.js';
import { Editable } from '../design/Editable.js';
import { Canvas } from '../canvas/Canvas.js';
import { SectionEditor } from '../design/SectionEditor.js';
import { useLivePage } from '../live.js';
import { LiveBar } from './LiveBar.js';
import { PeopleInPane } from '../ui/People.js';
import { withTransition } from '../motion.js';
import { mayEdit, pageAlone, partsOf, projectFor, roleIn, scopeProjectIds, shownNote, useStore } from '../store.js';
import { copyLink } from '../ui/Share.js';
import { CHECK_ICON, DOC_ICON, EXPAND_ICON } from '../ui/icons.js';
import { useMenu, type MenuItem } from '../ui/Menu.js';
import { PageTasks, TaskItem } from '../ui/PageLinks.js';
import { askNewNote, newNoteItems, noteMenu, noteTitle, pageName } from '../ui/NotesNav.js';
import { JobBar, jobMenu, useDoneShown, waitingIn, type Edit } from './PageJobs.js';
import { tickLink } from '@shared/pageJobs.js';
import { CanvasPreview } from '../canvas/Preview.js';
import '../design/design.css';
import './notes.css';
import { LOCALE, tx } from '../../shared/i18n/index.js';

const ICONS = ['📄', '📝', '💡', '📌', '📚', '🎯', '🗓️', '🧠', '🛒', '🏠', '💼', '⭐'];
const MAX_RECENT = 24;

const when = (iso: string): string =>
  new Date(iso).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const time = (iso: string): string => new Date(iso).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });

/** A day in the margin of the overview: “Today”, “Yesterday”, “Sat, 20 December”. */
const dayLabel = (day: string, ago: number): string => {
  if (ago === 0) return tx('notes.today');
  if (ago === 1) return tx('notes.yesterday');
  const date = new Date(`${day}T12:00`);
  const thisYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'long', ...(thisYear ? {} : { year: 'numeric' }) });
};

/**
 * The open page, or the overview of the project. The page tree is in the sidebar.
 * `beside`: this page, in the pane next to another view.
 */
export default function Notes({ ws, beside }: { ws: Workspace; beside?: string }) {
  const state = useStore();
  const notes = state.boot?.notes ?? [];
  const note = notes.find((n) => n.id === (beside ?? state.note));
  const id = note?.id ?? null;
  const scroller = useRef<HTMLDivElement>(null);
  const homeTop = useRef(0);
  /** The page last opened: back in the overview, its title travels to this entry. */
  const last = useRef<string | null>(null);
  // A page opens at its top; the overview comes back where it was left.
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = id ? 0 : homeTop.current;
    if (id) last.current = id;
  }, [id]);
  return (
    <div className="book notes">
      <div className="center">
        <div
          className="scroller"
          ref={scroller}
          onScroll={(e) => {
            if (!id) homeTop.current = e.currentTarget.scrollTop;
          }}
        >
          {/* One editor per page: the key keeps the texts apart. */}
          {note ? (
            <Page key={note.id} ws={ws} note={note} notes={notes} beside={!!beside} />
          ) : beside ? null : (
            <Home ws={ws} last={last.current} notes={notes.filter((n) => scopeProjectIds(state).includes(n.projectId))} />
          )}
        </div>
      </div>
    </div>
  );
}

const MAX_NEXT = 8;
const MAX_NOW = 12;

/** The overview: what is being worked on beside what was written last. */
function Home({ ws, notes, last }: { ws: Workspace; notes: Note[]; last: string | null }) {
  const { reveal, setView, setDialog } = useStore.getState();
  const resolve = useRefResolver();
  const menu = useMenu();
  const state = useStore();
  const oneProject = scopeProjectIds(state).length === 1;
  const alone = pageAlone(state);
  const parts = partsOf(state);
  const canAdd = !alone && mayEdit(state, projectFor(state, 'notes') ?? '');
  const canTask = !alone && parts.tasks && mayEdit(state, projectFor(state, 'tasks') ?? '');
  const ids = scopeProjectIds(state).join(' ');
  const work = useMemo(() => workNow(ws, ids.split(' '), MAX_NEXT), [ws, ids]);
  // Only one title at a time may carry the name of the transition.
  const [moving, setMoving] = useState(last);
  const recent = [...notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, MAX_RECENT);
  const open = (id: string): void => {
    flushSync(() => setMoving(id));
    withTransition(() => reveal(id));
  };
  const item = (t: Task): React.ReactNode => {
    const m = ws.milestoneOf(t);
    return (
      <TaskItem key={t.id} ws={ws} task={t} menu={menu}>
        {m && <small className="home-ms">{m.title}</small>}
        {!oneProject && <ProjectMark of={ws.project(t.projectId)} />}
      </TaskItem>
    );
  };
  const showTasks = !alone && parts.tasks;
  const showPages = parts.notes || notes.length > 0;
  const kinds = newNoteItems({});
  const onlyCanvas = kinds.length === 1 && kinds[0]!.type === 'canvas';
  // Without tasks there is room to see what is on the canvases.
  const boards = showTasks ? [] : recent.filter((n) => n.type === 'canvas');
  const written = showTasks ? recent : recent.filter((n) => n.type !== 'canvas');
  return (
    <div className={`notes-log ${showTasks && showPages ? 'home' : ''}`}>
      <header className="notes-top">
        <h1 className="doc-title">{alone ? tx('notes.title') : tx('store.overview')}</h1>
        <span className="home-actions">
          {canTask && (
            <button className="btn" onClick={() => setDialog('quick')}>
              {tx('quickAdd.newTask')}
            </button>
          )}
          {canAdd && showPages && (
            <button className="btn primary" aria-haspopup="menu" onClick={(e) => askNewNote(menu, e, {})}>
              {onlyCanvas ? tx('canvas.new') : tx('notes.newPage')}
            </button>
          )}
        </span>
      </header>
      {showTasks && (
        <div className="home-work pg-tasks">
          <h2 className="notes-h">
            {tx('notes.inProgress')}
            {work.now.length > 0 && <span className="pg-n">{work.now.length}</span>}
          </h2>
          {work.now.slice(0, MAX_NOW).map(item)}
          {work.now.length > MAX_NOW && (
            <button className="home-more" onClick={() => setView('plan')}>
              {tx('notes.moreInPlan', work.now.length - MAX_NOW)}
            </button>
          )}
          {!work.now.length && <p className="notes-intro">{work.next.length ? tx('notes.nothingInProgress') : tx('notes.noTasks')}</p>}
          {work.next.length > 0 && <h2 className="notes-h">{tx('notes.upNext')}</h2>}
          {work.next.map(item)}
        </div>
      )}
      {showPages && (
        <div className="home-pages">
          {showTasks && <h2 className="notes-h">{tx('notes.pages')}</h2>}
          {!recent.length && <p className="notes-intro">{onlyCanvas ? tx('canvas.intro') : tx('notes.intro')}</p>}
          {boards.length > 0 && (
            <ul className="boards">
              {boards.map((n) => (
                <li key={n.id}>
                  <button className="board" onClick={() => open(n.id)}>
                    <CanvasPreview id={n.id} />
                    <span>
                      <b className={pageName(n) ? '' : 'muted'} style={n.id === moving ? { viewTransitionName: 'note-title' } : undefined}>
                        {noteTitle(n)}
                      </b>
                      <time dateTime={n.updatedAt}>{when(n.updatedAt)}</time>
                    </span>
                    {!oneProject && (
                      <small>
                        <ProjectMark of={ws.project(n.projectId)} />
                        {ws.project(n.projectId)?.name}
                      </small>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {boards.length > 0 && written.length > 0 && <h2 className="notes-h">{tx('modePick.notes')}</h2>}
          {notesByDay(written).map(({ day, ago, notes: entries }) => (
            <section key={day} className="log-day">
              <h2>
                <time dateTime={day}>{dayLabel(day, ago)}</time>
              </h2>
              <div>
                {entries.map((n) => {
                  const text = refsAsText(excerpt(n.desc), resolve);
                  const tasks = [...new Set(refsIn(n.desc))].map((r) => resolve?.(r)).filter((t) => t && !t.section);
                  const done = tasks.filter((t) => t?.done).length;
                  return (
                    <button key={n.id} className="log-entry" onClick={() => open(n.id)}>
                      <span className="note-ico">{n.icon || DOC_ICON}</span>
                      <b className={pageName(n) ? '' : 'muted'} style={n.id === moving ? { viewTransitionName: 'note-title' } : undefined}>
                        {noteTitle(n)}
                      </b>
                      <time dateTime={n.updatedAt}>{time(n.updatedAt)}</time>
                      {text && <span className="log-text">{text}</span>}
                      {(!oneProject || tasks.length > 0 || waitingIn(n)) && (
                        <small>
                          {waitingIn(n) && <span className="home-count">{waitingIn(n)}</span>}
                          {!oneProject && (
                            <>
                              <ProjectMark of={ws.project(n.projectId)} />
                              {ws.project(n.projectId)?.name}
                            </>
                          )}
                          {tasks.length > 0 && (
                            <span className="home-count" title={tx('notes.tasksDone', done, tasks.length)}>
                              {CHECK_ICON} {done}/{tasks.length}
                            </span>
                          )}
                        </small>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
      {menu.node}
    </div>
  );
}

function Page({ ws, note, notes, beside }: { ws: Workspace; note: Note; notes: Note[]; beside: boolean }) {
  const { patch, addNote, setView } = useStore.getState();
  const reveal = (id: string): void => withTransition(() => useStore.getState().reveal(id));
  const book = useBook(note.projectId);
  const menu = useMenu();
  const root = useRef<HTMLElement>(null);
  const addRef = useRef<((ref: number) => void) | null>(null);
  const project = ws.project(note.projectId);
  const kids = notes.filter((n) => n.parentId === note.id).sort((a, b) => a.order - b.order);
  const state = useStore();
  const canvas = note.type === 'canvas';
  const live = useLivePage(state.boot?.live && note.version ? note.id : null);
  const canWrite = mayEdit(state, note.projectId, 'notes');
  const canAdd = mayEdit(state, note.projectId);
  const owns = roleIn(state, note.projectId) === 'owner';

  // A fresh page starts in its title.
  useEffect(() => {
    if (!canvas && !note.title && !note.desc) root.current?.querySelector<HTMLElement>('.doc-title')?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A page that is left without a name and without anything in it goes again.
  const empty = useRef<(() => boolean) | null>(null);
  const editRef = useRef<Edit | null>(null);
  const edit: Edit = (change) => editRef.current?.(change);
  const [text, setText] = useState<string | null>(null);
  const [doneShown, setDoneShown] = useDoneShown();
  const sorts = note.job === 'todo' || note.job === 'links';
  // Not yet on the server, nobody can have typed. A live text that has not arrived only looks empty.
  const known = useRef(false);
  known.current = canWrite && (!state.boot?.live || !note.version || !!live?.doc);
  useLayoutEffect(() => {
    const id = note.id;
    return () => {
      // Asked while the editor is still there.
      const blank = known.current && !!empty.current?.() && !root.current?.querySelector('.doc-title')?.textContent?.trim();
      if (!blank) return;
      // Afterwards: a title saved on leaving has arrived, and a page that is only drawn anew is still shown.
      window.setTimeout(() => {
        const s = useStore.getState();
        const now = s.boot?.notes.find((n) => n.id === id);
        if (now && shownNote(s)?.id !== id && isBlankPage(now, s.boot!.notes, s.boot!.shared)) void s.discard('note', id);
      });
    };
  }, [note.id]);

  const setIcon = (icon: string): void => void patch('note', note.id, { icon });
  const iconMenu = (): MenuItem[] => iconItems(ICONS, note.icon, setIcon);

  return (
    <article className={canvas ? 'doc canvas-doc' : 'doc'} ref={root}>
      <div className="notes-main">
      <nav className="notes-path" aria-label={tx('notes.path')}>
        {!pageAlone(state) && (
          <button onClick={() => withTransition(() => setView('notes'))}>
            <ProjectMark of={project} /> {project?.name}
          </button>
        )}
        {notePath(notes, note.id)
          .slice(0, -1)
          .map((n) => (
            <button key={n.id} onClick={() => reveal(n.id)}>
              {n.icon} {noteTitle(n)}
            </button>
          ))}
        <span className="docbar-sp" />
        {live && <LiveBar page={live.page} full={live.full} {...(canvas ? { canWrite } : {})} />}
        {beside && <PeopleInPane />}
        <small className="notes-edited">{tx('notes.edited', when(note.updatedAt))}</small>
        {!canWrite && <small>{tx('share.viewOnly')}</small>}
        {!state.local && (
          <button className="notes-share" onClick={() => (owns ? state.setSharing(note.id) : void copyLink(note.id))}>
            {owns ? (state.boot?.shared.includes(note.id) ? tx('share.shared') : tx('share.share')) : tx('share.copyLink')}
          </button>
        )}
        <button
          aria-label={tx('notes.pageMenu', noteTitle(note))}
          title={tx('notes.pageMenu', noteTitle(note))}
          aria-haspopup="menu"
          onClick={(e) => menu.openAt(e.currentTarget, () => [...(canWrite && canAdd ? [...jobMenu(note, edit, text ?? note.desc), { sep: true as const }] : []), ...noteMenu(note)], e.detail === 0)}
        >
          ⋯
        </button>
        {beside && (
          <>
            <button
              className="notes-tool"
              title={tx('notes.fullSize')}
              aria-label={tx('notes.fullSize')}
              onClick={() => withTransition(() => useStore.setState({ view: 'notes' }))}
            >
              {EXPAND_ICON}
            </button>
            <button className="notes-tool" aria-label={tx('notes.close')} title={tx('notes.close')} onClick={() => useStore.setState({ note: null })}>
              ✕
            </button>
          </>
        )}
      </nav>

      <div className={canvas ? 'canvas-head' : undefined}>
      {!canWrite && note.icon && <span className="notes-icon">{note.icon}</span>}
      {canWrite && <button
        className={`notes-icon ${note.icon ? '' : 'none'}`}
        {...(note.icon ? { 'aria-label': tx('notes.changeIcon'), title: tx('notes.changeIcon') } : {})}
        aria-haspopup="menu"
        onClick={(e) => menu.openAt(e.currentTarget, iconMenu(), e.detail === 0)}
      >
        {note.icon || tx('notes.addIcon')}
      </button>}

      <div
        onKeyDown={(e) => {
          // Enter leaves the title for the text.
          if (e.key === 'Enter') requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('.pm')?.focus());
        }}
      >
        <Editable
          tag="h1"
          className="doc-title"
          value={note.title}
          locked={!canWrite}
          // The field stays empty, so that the name goes on following the heading until one is typed.
          placeholder={noteTitle(note)}
          onSave={(title) => void patch('note', note.id, { title: title.slice(0, 500) })}
        />
      </div>

      </div>

      {canvas && <Canvas note={note} canWrite={canWrite} live={live?.page ?? null} />}
      {!canvas && book && <JobBar note={note} notes={notes} md={text} edit={edit} doneShown={doneShown} setDoneShown={setDoneShown} />}
      {!canvas && book && (
        <div
          className={sorts ? `job-sorts ${note.job === 'todo' && !doneShown ? 'job-folds' : ''}` : undefined}
          // Followed from here, a saved link counts as opened. The click itself goes on as always.
          onClickCapture={(e) => {
            const link = note.job === 'links' && e.target instanceof Element ? e.target.closest<HTMLElement>('li.todo :is(a[href], [data-url])') : null;
            const url = link && (link.dataset['url'] ?? link.getAttribute('href'));
            if (url && window.getSelection()?.isCollapsed !== false) window.setTimeout(() => edit((md) => tickLink(md, url)));
          }}
        >
        <SectionEditor
          live={live}
          page={{ ...note, kind: 'note', num: '' }}
          book={book}
          // Not there for the server yet: its text opens a moment later.
          reading={!!state.boot?.live && !note.version}
          onJump={reveal}
          addRef={addRef}
          emptyRef={empty}
          editRef={editRef}
          onText={setText}
          savesLinks={note.job === 'links'}
          {...(canAdd ? { onNewPage: (title: string) => addNote({ projectId: note.projectId, parentId: note.id, title }, false) } : {})}
        />
        </div>
      )}

      </div>

      {!canvas && <aside className="notes-subs">
        {!pageAlone(state) && <PageTasks ws={ws} note={note} onAdd={canAdd && (!live || live.canWrite) ? (n) => addRef.current?.(n) : null} />}
        {kids.length > 0 && <h2 className="notes-h">{tx('notes.subpages')}</h2>}
        {kids.map((n) => (
          <button key={n.id} onClick={() => reveal(n.id)}>
            <span className="note-ico">{n.icon || DOC_ICON}</span>
            <span>{noteTitle(n)}</span>
          </button>
        ))}
        {canAdd && (
          <button className="muted" aria-haspopup="menu" onClick={(e) => askNewNote(menu, e, { projectId: note.projectId, parentId: note.id })}>
            + {tx('notes.addSubpage')}
          </button>
        )}
      </aside>}
      {menu.node}
    </article>
  );
}
