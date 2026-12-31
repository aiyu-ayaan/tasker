import type { Project } from '@shared/model.js';
import { noteTree, type TreeNode } from '@shared/notes.js';
import { useStore } from '../store.js';
import { ProjectMark } from './ProjectMark.js';
import { tx } from '../../shared/i18n/index.js';

/** The tree beside a project opened by its link, to look around in its sub-projects. */
export function SharedSide({ projects }: { projects: Project[] }) {
  const scope = useStore((s) => s.scope);
  const setScope = useStore((s) => s.setScope);
  const row = ({ note: p, kids }: TreeNode<Project>, depth: number) => (
    <div key={p.id}>
      <button
        className={`nav-i ${scope === p.id ? 'on' : ''}`}
        aria-current={scope === p.id ? 'page' : undefined}
        style={{ paddingInlineStart: 14 + depth * 16 }}
        onClick={() => setScope(p.id)}
      >
        <ProjectMark of={p} />
        <span>{p.name}</span>
      </button>
      {kids.map((k) => row(k, depth + 1))}
    </div>
  );
  return (
    <nav className="side" aria-label={tx('sidebar.projects')}>
      <div className="side-scroll">
        <div className="nav nav-tree">
          <div className="nav-h">{tx('sidebar.projects')}</div>
          {noteTree(projects).map((n) => row(n, 0))}
        </div>
      </div>
    </nav>
  );
}
