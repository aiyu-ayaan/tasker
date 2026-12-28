import { useRef, useState } from 'react';
import { NOTE_TYPES, type Project } from '@shared/model.js';
import { switched, type ProjectKind } from '@shared/projectMode.js';
import { useStore } from '../store.js';
import { tx } from '../../shared/i18n/index.js';
import './newProject.css';

export const NOTE_TYPE_LABEL: Record<Project['noteTypes'], string> = {
  both: tx('modePick.both'),
  page: tx('modePick.notes'),
  canvas: tx('canvas.name'),
};
const PARTS = [
  ['tasks', tx('modePick.tasks')],
  ['notes', tx('modePick.pages')],
] as const;
const EVERYTHING: ProjectKind = { mode: 'both', noteTypes: 'both' };
const SLIDERS = (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

/** The field for a new project. What goes in it is behind the icon, as most take everything. */
export function NewProject({ first = false }: { first?: boolean }) {
  const [kind, setKind] = useState(EVERYTHING);
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const done = (): void => {
    input.current!.value = '';
    setKind(EVERYTHING);
    setOpen(false);
  };
  return (
    <div
      className={`new-proj-box ${first ? 'first' : ''} ${open ? 'open' : ''}`}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !input.current!.value.trim()) done();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        done();
        (document.activeElement as HTMLElement | null)?.blur();
      }}
    >
      <input
        ref={input}
        className="new-proj"
        placeholder={first ? tx('app.projectName') : tx('sidebar.newProject')}
        aria-label={tx('sidebar.createNewProject')}
        autoComplete="off"
        autoFocus={first}
        onKeyDown={(e) => {
          const name = e.currentTarget.value.trim();
          if (e.key !== 'Enter' || !name) return;
          done();
          e.currentTarget.blur();
          void useStore.getState().addProject(name, kind);
        }}
      />
      {/* The name keeps the focus, so that Enter still creates. */}
      <button type="button" className="new-proj-set" aria-expanded={open} aria-label={tx('modePick.projectFor')} title={tx('modePick.projectFor')} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(!open)}>
        {SLIDERS}
      </button>
      {open && (
        <div className="new-proj-kind" ref={(el) => el?.scrollIntoView({ block: 'nearest' })} role="group" aria-label={tx('modePick.projectFor')} onMouseDown={(e) => e.preventDefault()}>
          {PARTS.map(([part, label]) => {
            const other = switched(kind.mode, part);
            return (
              <label key={part}>
                {label}
                <input type="checkbox" role="switch" className="set-switch" checked={kind.mode === 'both' || kind.mode === part} disabled={!other} onChange={() => other && setKind({ ...kind, mode: other })} />
              </label>
            );
          })}
          {kind.mode !== 'tasks' && (
            <div className="seg" role="group" aria-label={tx('modePick.pages')}>
              {NOTE_TYPES.map((t) => (
                <button key={t} type="button" className={kind.noteTypes === t ? 'on' : ''} aria-pressed={kind.noteTypes === t} onClick={() => setKind({ ...kind, noteTypes: t })}>
                  {NOTE_TYPE_LABEL[t]}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
