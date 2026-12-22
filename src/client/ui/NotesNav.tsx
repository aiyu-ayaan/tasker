import { useState } from 'react';
import type { Note } from '@shared/model.js';
import { noteTree, placeNote, type NoteDrop, type NoteNode } from '@shared/notes.js';
import { mayEdit, pageAlone, projectFor, roleIn, scopeProjectIds, useStore } from '../store.js';
import { copyLink } from './Share.js';
import { withTransition } from '../motion.js';
import { CHEVRON_RIGHT, DOC_ICON, SHARED_ICON } from './icons.js';
import { useMenu, type MenuItem } from './Menu.js';
import { tx } from '../../shared/i18n/index.js';

/** Folds the whole section; stored next to the folded pages. */
const SECTION = 'notes-nav';
const MIME = 'application/x-tasker-note';

export const noteTitle = (n: Note): string => n.title || tx('notes.untitled');

const move = (id: string, targetId: string, where: NoteDrop): void => {
  const s = useStore.getState();
  const place = placeNote(s.boot?.notes ?? [], id, targetId, where);
  if (!place) return;
  if (where === 'into') s.setCollapsed(targetId, false);
  void s.patch('note', id, place);
};

export function noteMenu(note: Note): MenuItem[] {
  const s = useStore.getState();
  const all = s.boot?.notes ?? [];
  const beside = all
    .filter((n) => n.projectId === note.projectId && n.parentId === note.parentId)
    .sort((a, b) => a.order - b.order);
  const above = beside[beside.findIndex((n) => n.id === note.id) - 1];
  const share: MenuItem[] = roleIn(s, note.projectId) === 'owner'
    ? [{ label: tx('share.menu'), onSelect: () => s.setSharing(note.id) }]
    : [{ label: tx('share.copyLink'), onSelect: () => copyLink(note.id) }];
  if (!mayEdit(s, note.projectId)) return share;
  const sub: MenuItem = { label: tx('notes.addSubpage'), onSelect: () => void s.addNote({ projectId: note.projectId, parentId: note.id }) };
  // Its place and the trash are a matter of the project, which is not open here.
  if (pageAlone(s)) return [sub, ...share];
  return [
    { label: tx('notes.addSubpage'), onSelect: () => void s.addNote({ projectId: note.projectId, parentId: note.id }) },
    ...share,
    { sep: true },
    // Dragging does the same; these two work with keyboard and touch.
    { label: tx('notes.moveIn'), disabled: !above, onSelect: () => above && move(note.id, above.id, 'into') },
    {
      label: tx('notes.moveOut'),
      disabled: !note.parentId,
      onSelect: () => note.parentId && move(note.id, note.parentId, 'after'),
    },
    { sep: true },
    {
      label: tx('notes.moveToTrash'),
      danger: true,
      onSelect: () => void s.remove('note', note.id, tx('notes.inTheTrash', noteTitle(note))),
    },
  ];
}

/** The page tree of the notes in the sidebar, visible in every view. */
export function NotesNav() {
  const state = useStore();
  const { selected, collapsed, setCollapsed, setView, addNote, scope, view } = state;
  const menu = useMenu();
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; where: NoteDrop } | null>(null);

  const ids = scopeProjectIds(state);
  const all = state.boot?.notes ?? [];
  const tree = ids.flatMap((id) => noteTree(all.filter((n) => n.projectId === id)));
  const folded = !!collapsed[SECTION];

  /** The drop spot under the pointer – `null` where the page cannot go. */
  const spot = (e: React.DragEvent, note: Note): { id: string; where: NoteDrop } | null => {
    if (!dragging) return null;
    const r = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    const where = y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'into';
    return placeNote(all, dragging, note.id, where) ? { id: note.id, where } : null;
  };

  const row = ({ note, kids }: NoteNode, depth: number): React.ReactNode => {
    const title = noteTitle(note);
    const open = !collapsed[note.id];
    const zone = over?.id === note.id ? (over.where === 'into' ? 'dz-on' : `dz-${over.where}`) : '';
    return (
      <div key={note.id}>
        <div className="nav-row note-row" style={{ '--d': depth } as React.CSSProperties}>
          <button
            className={`nav-i ${selected === note.id ? 'on' : ''} ${zone}`}
            aria-current={selected === note.id ? 'page' : undefined}
            title={tx('notes.dragToMove', title)}
            onClick={() => withTransition(() => state.reveal(note.id))}
            onContextMenu={(e) => {
              e.preventDefault();
              menu.openAtPoint(e.clientX, e.clientY, noteMenu(note));
            }}
            draggable={mayEdit(state, note.projectId)}
            onDragStart={(e) => {
              e.dataTransfer.setData(MIME, note.id);
              e.dataTransfer.effectAllowed = 'move';
              setDragging(note.id);
            }}
            onDragEnd={() => {
              setDragging(null);
              setOver(null);
            }}
            onDragOver={(e) => {
              const at = spot(e, note);
              if (at) e.preventDefault();
              if (at?.id !== over?.id || at?.where !== over?.where) setOver(at);
            }}
            onDrop={(e) => {
              const at = spot(e, note);
              if (at && dragging) {
                e.preventDefault();
                move(dragging, at.id, at.where);
              }
              setDragging(null);
              setOver(null);
            }}
          >
            <span className="note-ico">{note.icon || DOC_ICON}</span>
            <span className={note.title ? '' : 'muted'}>{title}</span>
            {state.boot?.shared.includes(note.id) && SHARED_ICON}
            {scope === 'all' && !depth && (
              <span
                className="dot"
                style={{ background: state.ws?.project(note.projectId)?.color }}
                title={state.ws?.project(note.projectId)?.name}
              />
            )}
          </button>
          {kids.length > 0 && (
            <button
              className="note-caret"
              aria-expanded={open}
              aria-label={open ? tx('notes.collapse') : tx('notes.expand')}
              onClick={() => setCollapsed(note.id, open)}
            >
              {CHEVRON_RIGHT}
            </button>
          )}
          <button
            className="nav-more"
            title={tx('notes.pageMenu', title)}
            aria-label={tx('notes.pageMenu', title)}
            aria-haspopup="menu"
            onClick={(e) => menu.openAt(e.currentTarget, () => noteMenu(note), e.detail === 0)}
          >
            ⋯
          </button>
          {mayEdit(state, note.projectId) && <button
            className="nav-more note-add"
            title={tx('notes.addSubpageTo', title)}
            aria-label={tx('notes.addSubpageTo', title)}
            onClick={() => void addNote({ projectId: note.projectId, parentId: note.id })}
          >
            +
          </button>}
        </div>
        {kids.length > 0 && (
          <div className="fold note-kids" inert={!open} style={{ '--d': depth } as React.CSSProperties}>
            <div>{kids.map((k) => row(k, depth + 1))}</div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="nav notes-nav" aria-label={tx('notes.title')}>
      <div className="nav-h nav-h-row">
        <button
          className="note-caret"
          aria-expanded={!folded}
          aria-label={folded ? tx('notes.expand') : tx('notes.collapse')}
          onClick={() => setCollapsed(SECTION, !folded)}
        >
          {CHEVRON_RIGHT}
        </button>
        <button
          className={`notes-home ${view === 'notes' && !selected ? 'on' : ''}`}
          onClick={() =>
            withTransition(() => {
              state.select(null);
              setView('notes');
            })
          }
        >
          {tx('notes.title')}
        </button>
        {mayEdit(state, projectFor(state, 'notes') ?? '') && (
          <button className="linkish" onClick={() => void addNote()}>
            + {tx('notes.newPage')}
          </button>
        )}
      </div>
      <div className="fold" inert={folded}>
        <div>
          {tree.map((n) => row(n, 0))}
          {!tree.length && <p className="side-hint">{tx('notes.empty')}</p>}
        </div>
      </div>
      {menu.node}
    </div>
  );
}
