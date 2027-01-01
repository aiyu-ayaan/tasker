import { useState } from 'react';
import type { Note } from '@shared/model.js';
import { named, noteTree, placeNote, type NoteDrop, type NoteNode } from '@shared/notes.js';
import { takesNote } from '@shared/projectMode.js';
import { mayEdit, pageAlone, projectFor, roleIn, shownNote, useStore } from '../store.js';
import { useTabs } from '../tabs.js';
import { copyLink } from './Share.js';
import { withTransition } from '../motion.js';
import { CHEVRON_RIGHT, DOC_ICON, SHARED_ICON } from './icons.js';
import { useMenu, type MenuItem } from './Menu.js';
import { tx } from '../../shared/i18n/index.js';

const MIME = 'application/x-tasker-note';

/** The name of the page itself, or the one its heading gives it; '' for one without either. */
export const pageName = (n: Note): string => named([n], useStore.getState().settings.headingTitles)[0]!.title;

export const noteTitle = (n: Note): string => pageName(n) || tx('notes.untitled');

const move = (id: string, targetId: string, where: NoteDrop): void => {
  const s = useStore.getState();
  const place = placeNote(s.boot?.notes ?? [], id, targetId, where);
  if (!place) return;
  if (where === 'into') s.setCollapsed(targetId, false);
  void s.patch('note', id, place);
};

/** A page or a canvas: that is chosen when it is made. The canvas gets an icon, by which older apps know that it is not empty. */
export const newNoteItems = (input: { projectId?: string; parentId?: string }) => {
  const s = useStore.getState();
  const project = s.boot?.projects.find((p) => p.id === (input.projectId ?? projectFor(s, 'notes')));
  return [
    { type: 'page' as const, label: `📄 ${tx('canvas.page')}`, onSelect: () => void s.addNote(input) },
    { type: 'canvas' as const, label: `🖌️ ${tx('canvas.name')}`, onSelect: () => void s.addNote({ ...input, type: 'canvas', icon: '🖌️' }) },
  ].filter((i) => takesNote(project, i.type));
};
/** Asks only where the project takes both. */
export const askNewNote = (menu: ReturnType<typeof useMenu>, e: React.MouseEvent<HTMLElement>, input: { projectId?: string; parentId?: string }): void => {
  const items = newNoteItems(input);
  if (items.length === 1) items[0]!.onSelect();
  else menu.openAt(e.currentTarget, items, e.detail === 0);
};

export function noteMenu(note: Note): MenuItem[] {
  const s = useStore.getState();
  const all = s.boot?.notes ?? [];
  const beside = all
    .filter((n) => n.projectId === note.projectId && n.parentId === note.parentId)
    .sort((a, b) => a.order - b.order);
  const above = beside[beside.findIndex((n) => n.id === note.id) - 1];
  const share: MenuItem[] = s.local ? [] : roleIn(s, note.projectId) === 'owner'
    ? [{ label: tx('share.menu'), onSelect: () => s.setSharing(note.id) }]
    : [{ label: tx('share.copyLink'), onSelect: () => void copyLink(note.id) }];
  const openTabItem: MenuItem[] = pageAlone(s)
    ? []
    : [{ label: tx('tabs.openInNewTab'), onSelect: () => useTabs.getState().openNote(note.id) }];
  if (!mayEdit(s, note.projectId)) return [...openTabItem, ...share];
  const kinds = newNoteItems({ projectId: note.projectId, parentId: note.id });
  const sub: MenuItem = { label: tx('notes.addSubpage'), ...(kinds.length === 1 ? { onSelect: kinds[0]!.onSelect } : { sub: kinds }) };
  // Its place and the trash are a matter of the project, which is not open here.
  if (pageAlone(s)) return [sub, ...share];
  return [
    ...openTabItem,
    sub,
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

/** The pages of one project, under its row in the sidebar. `depth` is that of the project. */
export function PageTree({ projectId, depth: top }: { projectId: string; depth: number }) {
  const state = useStore();
  const { collapsed, setCollapsed } = state;
  const openId = shownNote(state)?.id;
  const menu = useMenu();
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; where: NoteDrop } | null>(null);

  const all = state.boot?.notes ?? [];
  const tree = noteTree(all.filter((n) => n.projectId === projectId));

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
            className={`nav-i ${openId === note.id ? 'on' : ''} ${zone}`}
            aria-current={openId === note.id ? 'page' : undefined}
            title={tx('notes.dragToMove', title)}
            onClick={(e) => {
              if (!pageAlone(state) && (e.ctrlKey || e.metaKey)) useTabs.getState().openNote(note.id);
              else withTransition(() => state.reveal(note.id));
            }}
            onAuxClick={(e) => {
              if (!pageAlone(state) && e.button === 1) {
                e.preventDefault();
                useTabs.getState().openNote(note.id, { background: true });
              }
            }}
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
            <span className={pageName(note) ? '' : 'muted'}>{title}</span>
            {state.boot?.shared.includes(note.id) && SHARED_ICON}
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
            aria-haspopup="menu"
            onClick={(e) => menu.openAt(e.currentTarget, newNoteItems({ projectId: note.projectId, parentId: note.id }), e.detail === 0)}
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
    <>
      {tree.map((n) => row(n, top + 1))}
      {menu.node}
    </>
  );
}
