import { useEffect, useRef, useState } from 'react';
import { api, type Drawing, type DrawingMeta, type DrawingOwner } from '../api.js';
import { flushed, mayEdit, projectFor, scopeProjectIds, useStore } from '../store.js';
import { tx } from '../../shared/i18n/index.js';
import { DrawingEmbed } from './Drawings.js';
import { useMenu } from './Menu.js';
import { ProjectMark } from './ProjectMark.js';
import './diagrams.css';

const ownerOf = (d: DrawingMeta): DrawingOwner => (d.taskId ? { kind: 'task', id: d.taskId } : { kind: 'milestone', id: d.milestoneId as string });

/** All drawings of the open project. Each belongs to a task, a section of the design book or a milestone. */
export function DrawingsPage() {
  const s = useStore();
  const menu = useMenu();
  const ids = scopeProjectIds(s);
  const projectId = projectFor(s, 'tasks');
  const may = !!projectId && mayEdit(s, projectId);
  const cards = (s.boot?.drawings ?? [])
    .flatMap((meta) => {
      const owner = s.ws?.task(meta.taskId) ?? s.ws?.milestone(meta.milestoneId);
      return owner && ids.includes(owner.projectId) ? [{ meta, owner }] : [];
    })
    .sort((a, b) => b.meta.updatedAt.localeCompare(a.meta.updatedAt));

  /** A drawing needs something it belongs to, so a new one brings its own task. */
  const add = async (typed: string): Promise<void> => {
    // The brackets would end the reference in the text.
    const name = typed.replace(/[[\]]/g, '').trim();
    if (!name || !projectId) return;
    try {
      const id = await s.addTask({ projectId, title: name, desc: `![[zeichnung:${name}]]` });
      if (!id) return;
      await flushed();
      const owner = { kind: 'task', id } as const;
      const made = await api.addDrawing(owner, name);
      await s.load();
      s.openDrawing({ owner, id: made.id });
    } catch (e) {
      s.say(e instanceof Error ? e.message : tx('drawings.couldNotCreate'));
    }
  };

  return (
    <div className="diagrams">
      <header>
        <p>{tx('drawings.intro')}</p>
        {may && (
          <button className="btn primary" aria-haspopup="menu" onClick={(e) => menu.openAt(e.currentTarget, [{ input: tx('drawingEditor.drawingName'), focus: true, onSubmit: (name) => void add(name) }])}>
            {tx('drawings.new')}
          </button>
        )}
      </header>
      {cards.length ? (
        <ul>
          {cards.map(({ meta, owner }) => {
            const project = ids.length > 1 ? s.ws?.project(owner.projectId) : null;
            const show = (): void => s.reveal(owner.id);
            return (
              <li key={meta.id}>
                {/* Who may only look goes to the text that shows it. */}
                <Face meta={meta} open={mayEdit(s, owner.projectId) ? () => s.openDrawing({ owner: ownerOf(meta), id: meta.id }) : show} />
                <button className="diagram-name" onClick={show}>
                  <b>{owner.title}</b>
                  {project && (
                    <span>
                      <ProjectMark of={project} /> {project.name}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="empty-state">{tx('drawings.none')}</div>
      )}
      {menu.node}
    </div>
  );
}

/** The scene is large, so it is only fetched for what comes into view. */
function Face({ meta, open }: { meta: DrawingMeta; open: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new IntersectionObserver((all) => {
      if (!all.some((e) => e.isIntersecting)) return;
      watch.disconnect();
      setSeen(true);
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (!seen) return;
    let alive = true;
    api.drawings(ownerOf(meta)).then(
      ({ drawings }) => {
        if (!alive) return;
        setFailed(false);
        setDrawing(drawings.find((d) => d.id === meta.id) ?? null);
      },
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [seen, meta.id, meta.version]);
  return (
    <div className="diagram-face drawing-face" ref={box}>
      {drawing ? <DrawingEmbed drawing={drawing} onOpen={open} /> : <span className="muted small">{failed ? tx('drawings.couldNotLoadDrawing') : meta.name}</span>}
    </div>
  );
}
