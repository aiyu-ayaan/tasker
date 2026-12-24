import type { Project } from '../../shared/model.js';

/** Stands before a project's name: its icon, or the dot in its colour. The name says the rest, so screen readers skip it. */
export const ProjectMark = ({ of }: { of: Pick<Project, 'icon' | 'color' | 'name'> | null | undefined }) =>
  of?.icon ? (
    <span className="proj-ico" title={of.name} aria-hidden="true">
      {of.icon}
    </span>
  ) : (
    <span className="dot" style={{ background: of?.color }} title={of?.name} aria-hidden="true" />
  );
