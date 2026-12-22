import { useEffect, useRef } from 'react';
import type { Note } from '@shared/model.js';
import { notePath } from '@shared/notes.js';
import type { Workspace } from '@shared/workspace.js';
import { refsAsText, useRefResolver } from '../ui/refs.js';
import { useBook } from '../design/data.js';
import { Editable } from '../design/Editable.js';
import { SectionEditor } from '../design/SectionEditor.js';
import { scopeProjectIds, useStore } from '../store.js';
import { useMenu, type MenuItem } from '../ui/Menu.js';
import { noteMenu, noteTitle } from '../ui/NotesNav.js';
import '../design/design.css';
import './notes.css';
import { LOCALE, tx } from '../../shared/i18n/index.js';

const ICONS = ['📄', '📝', '💡', '📌', '📚', '🎯', '🗓️', '🧠', '🛒', '🏠', '💼', '⭐'];
const MAX_RECENT = 24;

const when = (iso: string): string =>
  new Date(iso).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The notes: the open page, or an overview of the latest ones. The page tree is in the sidebar. */
export default function Notes({ ws }: { ws: Workspace }) {
  const state = useStore();
  const notes = state.boot?.notes ?? [];
  const note = notes.find((n) => n.id === state.selected);
  return (
    <div className="book notes">
      <div className="center">
        <div className="scroller">
          {/* One editor per page: the key keeps the texts apart. */}
          {note ? (
            <Page key={note.id} ws={ws} note={note} notes={notes} />
          ) : (
            <Home ws={ws} notes={notes.filter((n) => scopeProjectIds(state).includes(n.projectId))} />
          )}
        </div>
      </div>
    </div>
  );
}

/** The first words of a page without the Markdown around them. */
const excerpt = (md: string): string =>
  md
    .slice(0, 600)
    .replace(/!\[[^\]]*\]\([^)]*\)|!\[\[[^\]]*\]\]|\[!\w+\]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:[-*+>]\s+|\d+\.\s+|#+\s+)?(?:\[[ xX]\]\s+)?/gm, '')
    .replace(/[*_`~|]+/g, '')
    .trim();

function Home({ ws, notes }: { ws: Workspace; notes: Note[] }) {
  const { addNote, reveal } = useStore.getState();
  const resolve = useRefResolver();
  const recent = [...notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, MAX_RECENT);
  return (
    <div className="notes-board">
      <header className="notes-top">
        <h1 className="doc-title">{tx(recent.length ? 'notes.recent' : 'notes.title')}</h1>
        <button className="btn" onClick={() => void addNote()}>
          + {tx('notes.newPage')}
        </button>
      </header>
      {!recent.length && <p className="doc-sub">{tx('notes.intro')}</p>}
      <div className="notes-grid">
        {recent.map((n) => (
          <button key={n.id} className="notes-card" onClick={() => reveal(n.id)}>
            <b>
              <span className="note-ico">{n.icon || '📄'}</span> {noteTitle(n)}
            </b>
            <span className="notes-text">{refsAsText(excerpt(n.desc), resolve)}</span>
            <small>
              <span className="dot" style={{ background: ws.project(n.projectId)?.color }} />
              <span>{ws.project(n.projectId)?.name}</span>
              <time dateTime={n.updatedAt}>{when(n.updatedAt)}</time>
            </small>
          </button>
        ))}
      </div>
    </div>
  );
}

function Page({ ws, note, notes }: { ws: Workspace; note: Note; notes: Note[] }) {
  const { patch, reveal, addNote, select } = useStore.getState();
  const book = useBook(note.projectId);
  const menu = useMenu();
  const root = useRef<HTMLElement>(null);
  const project = ws.project(note.projectId);
  const kids = notes.filter((n) => n.parentId === note.id).sort((a, b) => a.order - b.order);
  const addSubpage = (): void => void addNote({ projectId: note.projectId, parentId: note.id });

  // A fresh page starts in its title.
  useEffect(() => {
    if (!note.title && !note.desc) root.current?.querySelector<HTMLElement>('.doc-title')?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setIcon = (icon: string): void => void patch('note', note.id, { icon });
  const iconMenu = (): MenuItem[] => [
    ...[ICONS.slice(0, 6), ICONS.slice(6)].map((row, i) => ({
      label: i ? '' : tx('notes.icon'),
      chips: row.map((e) => ({ label: e, on: note.icon === e, onSelect: () => setIcon(e) })),
    })),
    // The server takes 16 characters, enough for joined emoji.
    { input: tx('notes.otherIcon'), onSubmit: (v) => setIcon(v.trim().slice(0, 16)) },
    ...(note.icon ? [{ label: tx('notes.removeIcon'), onSelect: () => setIcon('') }] : []),
  ];

  return (
    <article className="doc" ref={root}>
      <div className="notes-main">
      <nav className="notes-path" aria-label={tx('notes.path')}>
        <button onClick={() => select(null)}>
          <span className="dot" style={{ background: project?.color }} /> {project?.name}
        </button>
        {notePath(notes, note.id)
          .slice(0, -1)
          .map((n) => (
            <button key={n.id} onClick={() => reveal(n.id)}>
              {n.icon} {noteTitle(n)}
            </button>
          ))}
        <span className="docbar-sp" />
        <small>{tx('notes.edited', when(note.updatedAt))}</small>
        <button
          aria-label={tx('notes.pageMenu', noteTitle(note))}
          title={tx('notes.pageMenu', noteTitle(note))}
          aria-haspopup="menu"
          onClick={(e) => menu.openAt(e.currentTarget, () => noteMenu(note), e.detail === 0)}
        >
          ⋯
        </button>
      </nav>

      <button
        className="notes-icon"
        aria-label={tx('notes.changeIcon')}
        title={tx('notes.changeIcon')}
        aria-haspopup="menu"
        onClick={(e) => menu.openAt(e.currentTarget, iconMenu(), e.detail === 0)}
      >
        {note.icon || '📄'}
      </button>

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
          placeholder={tx('notes.untitled')}
          onSave={(title) => void patch('note', note.id, { title: title.slice(0, 500) })}
        />
      </div>

      {book && (
        <SectionEditor
          page={{ ...note, kind: 'note', num: '' }}
          book={book}
          reading={false}
          onJump={reveal}
          onNewPage={addSubpage}
        />
      )}

      </div>

      <aside className="notes-subs">
        {kids.length > 0 && <h2 className="notes-h">{tx('notes.subpages')}</h2>}
        {kids.map((n) => (
          <button key={n.id} onClick={() => reveal(n.id)}>
            <span className="note-ico">{n.icon || '📄'}</span> {noteTitle(n)}
          </button>
        ))}
        <button className="muted" onClick={addSubpage}>
          + {tx('notes.addSubpage')}
        </button>
      </aside>
      {menu.node}
    </article>
  );
}
