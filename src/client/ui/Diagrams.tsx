import { useEffect, useMemo, useRef } from 'react';
import { DIAGRAM, diagramsIn } from '@shared/diagrams.js';
import type { Note } from '@shared/model.js';
import { mayEdit, projectFor, scopeProjectIds, useStore } from '../store.js';
import { tx } from '../../shared/i18n/index.js';
import { useMenu } from './Menu.js';
import { noteTitle } from './NotesNav.js';
import { ProjectMark } from './ProjectMark.js';
import './diagrams.css';

/** What a new diagram begins with. */
const KINDS = ['flow', 'layers', 'sequence', 'er', 'class', 'state', 'mindmap', 'gantt'] as const;

/** All diagrams of the open project. They live in pages, so any other page can show them, and agents can write them. */
export function Diagrams() {
  const s = useStore();
  const menu = useMenu();
  const ids = scopeProjectIds(s);
  const notes = s.boot?.notes;
  const found = useMemo(
    () => (notes ?? []).filter((n) => ids.includes(n.projectId)).flatMap((note) => diagramsIn(note.desc).map((source, i, all) => ({ note, source, i, of: all.length }))),
    [notes, ids.join()],
  );
  const projectId = projectFor(s, 'notes');
  const may = !!projectId && mayEdit(s, projectId, 'notes');
  const add = (kind: (typeof KINDS)[number]): void =>
    void s.addNote({ ...(projectId ? { projectId } : {}), title: tx(`diagrams.kind.${kind}`), desc: `\`\`\`${DIAGRAM}\n${tx(`diagrams.start.${kind}`)}\n\`\`\`\n` });
  return (
    <div className="diagrams">
      <header>
        <p>{tx('diagrams.intro')}</p>
        {may && (
          <button className="btn primary" aria-haspopup="menu" onClick={(e) => menu.openAt(e.currentTarget, KINDS.map((k) => ({ label: tx(`diagrams.kind.${k}`), onSelect: () => add(k) })))}>
            {tx('diagrams.new')}
          </button>
        )}
      </header>
      {found.length ? (
        <ul>
          {found.map((d) => (
            <Card key={`${d.note.id}${d.i}`} {...d} project={ids.length > 1 ? s.ws?.project(d.note.projectId) : undefined} open={() => s.reveal(d.note.id)} />
          ))}
        </ul>
      ) : (
        <div className="empty-state">{tx('diagrams.none')}</div>
      )}
      {menu.node}
    </div>
  );
}

function Card({ note, source, i, of, project, open }: { note: Note; source: string; i: number; of: number; project: Parameters<typeof ProjectMark>[0]['of'] | undefined; open: () => void }) {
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
    <li>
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
    </li>
  );
}
