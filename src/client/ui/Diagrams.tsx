import { useEffect, useMemo, useRef } from 'react';
import { DIAGRAM, diagramLevel, FOLDER_ICON } from '@shared/diagrams.js';
import type { Note } from '@shared/model.js';
import { notePath } from '@shared/notes.js';
import { mayEdit, projectFor, scopeProjectIds, useStore } from '../store.js';
import { takesNote } from '@shared/projectMode.js';
import { tx } from '../../shared/i18n/index.js';
import { useMenu, type MenuItem } from './Menu.js';
import { noteMenu, noteTitle } from './NotesNav.js';
import { ProjectMark } from './ProjectMark.js';
import './diagrams.css';

/** What a new diagram begins with. */
const KINDS = [
  'flow', 'layers', 'c4', 'sequence', 'er', 'class', 'state', 'mindmap', 'gantt',
  'timeline', 'journey', 'git', 'kanban', 'requirement', 'quadrant', 'pie', 'chart', 'sankey', 'block',
] as const;

/** All diagrams of the open project. They live in pages, so any other page can show them, and agents can write them. */
export function Diagrams() {
  const s = useStore();
  const menu = useMenu();
  const ids = scopeProjectIds(s);
  const notes = s.boot?.notes;
  const scoped = useMemo(() => (notes ?? []).filter((n) => ids.includes(n.projectId)), [notes, ids.join()]);
  // In the address, so that the way back and a reload lead there.
  const go = (folder: string | null): void => useStore.setState({ folder });
  // Gone or in another project: back to the top.
  const at = scoped.find((n) => n.id === s.folder) ?? null;
  const { folders, cards } = useMemo(() => diagramLevel(scoped, at?.id ?? null), [scoped, at]);
  const projectId = at?.projectId ?? projectFor(s, 'notes');
  const may = !!projectId && mayEdit(s, projectId, 'notes') && takesNote(s.boot?.projects.find((p) => p.id === projectId), 'page');
  const add = (kind: (typeof KINDS)[number]): void =>
    void s.addNote({ ...(projectId ? { projectId } : {}), parentId: at?.id ?? null, title: tx(`diagrams.kind.${kind}`), desc: `\`\`\`${DIAGRAM}\n${tx(`diagrams.start.${kind}`)}\n\`\`\`\n` });
  const addFolder = (title: string): void => {
    if (title.trim()) void s.addNote({ ...(projectId ? { projectId } : {}), parentId: at?.id ?? null, title: title.trim(), icon: FOLDER_ICON }, false);
  };
  /** The menu of the page, and where else in its project it can go. */
  const menuOf = (note: Note): MenuItem[] => {
    const inside = (n: Note): boolean => notePath(scoped, n.id).some((p) => p.id === note.id);
    const targets = scoped.filter((n) => n.projectId === note.projectId && n.id !== note.parentId && !inside(n) && (n.icon === FOLDER_ICON || diagramLevel(scoped, n.id).cards.length));
    const to = (parentId: string | null) => (): void => void s.patch('note', note.id, { parentId });
    const move: MenuItem[] = [
      ...(note.parentId ? [{ label: tx('diagrams.top'), onSelect: to(null) }] : []),
      ...targets.map((n) => ({ label: notePath(scoped, n.id).map(noteTitle).join(' / '), onSelect: to(n.id) })),
    ];
    const open: MenuItem = { label: tx('diagrams.openPage'), onSelect: () => s.reveal(note.id) };
    const rename = (title: string): void => {
      if (title.trim() && title.trim() !== note.title) void s.patch('note', note.id, { title: title.trim() });
    };
    const may = mayEdit(s, note.projectId, 'notes');
    return [open, ...(may ? [{ label: tx('rowMenu.rename'), sub: [{ input: tx('diagrams.name'), value: note.title, focus: true, onSubmit: rename }] }] : []), ...(may && move.length ? [{ label: tx('gallery.moveToFolder'), sub: move }] : []), { sep: true }, ...noteMenu(note)];
  };
  const more = (note: Note) => (
    <button className="btn ghost diagram-more" aria-haspopup="menu" aria-label={tx('diagrams.more', noteTitle(note))} onClick={(e) => menu.openAt(e.currentTarget, menuOf(note), e.detail === 0)}>
      ⋯
    </button>
  );
  const context = (note: Note) => (e: React.MouseEvent) => {
    e.preventDefault();
    menu.openAtPoint(e.clientX, e.clientY, menuOf(note));
  };
  return (
    <div className="diagrams">
      <header>
        {at ? (
          <nav aria-label={tx('diagrams.path')}>
            <button onClick={() => go(null)}>{tx('diagrams.tab')}</button>
            {notePath(scoped, at.id).map((n) => (
              <span key={n.id}>
                /{' '}
                <button aria-current={n.id === at.id ? 'page' : undefined} onClick={() => go(n.id)}>
                  {noteTitle(n)}
                </button>
              </span>
            ))}
          </nav>
        ) : (
          <p>{tx('diagrams.intro')}</p>
        )}
        {may && (
          <button className="btn" aria-haspopup="menu" onClick={(e) => menu.openAt(e.currentTarget, [{ input: tx('diagrams.folderName'), focus: true, onSubmit: addFolder }])}>
            {tx('diagrams.newFolder')}
          </button>
        )}
        {may && (
          <button className="btn primary" aria-haspopup="menu" onClick={(e) => menu.openAt(e.currentTarget, KINDS.map((k) => ({ label: tx(`diagrams.kind.${k}`), onSelect: () => add(k) })))}>
            {tx('diagrams.new')}
          </button>
        )}
      </header>
      {folders.length > 0 && (
        <ul className="diagram-folders">
          {folders.map(({ note, count }) => (
            <li key={note.id} onContextMenu={context(note)}>
              <button className="diagram-name" onClick={() => go(note.id)}>
                <b>
                  {note.icon || FOLDER_ICON} {noteTitle(note)}
                </b>
                <span>{tx('diagrams.count', count)}</span>
              </button>
              {more(note)}
            </li>
          ))}
        </ul>
      )}
      {cards.length ? (
        <ul>
          {cards.map((d) => (
            <Card key={`${d.note.id}${d.i}`} {...d} project={ids.length > 1 ? s.ws?.project(d.note.projectId) : undefined} open={() => s.reveal(d.note.id)} more={more(d.note)} context={context(d.note)} />
          ))}
        </ul>
      ) : (
        !folders.length && <div className="empty-state">{tx(at ? 'diagrams.noneHere' : 'diagrams.none')}</div>
      )}
      {menu.node}
    </div>
  );
}

function Card({ note, source, i, of, project, open, more, context }: { note: Note; source: string; i: number; of: number; project: Parameters<typeof ProjectMark>[0]['of'] | undefined; open: () => void; more: React.ReactNode; context: (e: React.MouseEvent) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // Only what comes into view is drawn.
    const seen = new IntersectionObserver((all) => {
      if (!all.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      void import('../design/editor/diagram.js').then(({ drawDiagram }) => drawDiagram(el, source));
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [source]);
  return (
    <li onContextMenu={context}>
      <div className="diagram-face" ref={box} />
      <button className="diagram-name" onClick={open}>
        <b>{noteTitle(note)}</b>
        {of > 1 && <span>{tx('diagrams.nth', i + 1, of)}</span>}
        {project && (
          <span>
            <ProjectMark of={project} /> {project.name}
          </span>
        )}
      </button>
      {more}
    </li>
  );
}
