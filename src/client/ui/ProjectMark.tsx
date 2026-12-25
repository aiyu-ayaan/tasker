import { useState } from 'react';
import type { Project } from '../../shared/model.js';
import { imageUrl } from '../api.js';

/** Pictures that could be shown once: no emoji flashes up before them again. */
const seen = new Set<string>();

/**
 * Stands before a project's name: its picture, its emoji, or the dot in its colour. The name says the rest, so screen
 * readers skip it. While the picture is on its way, gone or sealed, the emoji or dot is there.
 */
export const ProjectMark = ({ of }: { of: Pick<Project, 'icon' | 'iconImageId' | 'color' | 'name'> | null | undefined }) => {
  const id = of?.iconImageId;
  const [loaded, setLoaded] = useState<string | null>(null);
  const shown = !!id && (loaded === id || seen.has(id));
  return (
    <>
      {id && (
        <img
          key={id}
          className="proj-img"
          src={imageUrl(id, 'klein')}
          alt=""
          title={of.name}
          aria-hidden="true"
          draggable={false}
          hidden={!shown}
          onLoad={() => (seen.add(id), setLoaded(id))}
          onError={() => (seen.delete(id), setLoaded(''))}
        />
      )}
      {!shown &&
        (of?.icon ? (
          <span className="proj-ico" title={of.name} aria-hidden="true">
            {of.icon}
          </span>
        ) : (
          <span className="dot" style={{ background: of?.color }} title={of?.name} aria-hidden="true" />
        ))}
    </>
  );
};
