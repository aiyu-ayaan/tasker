import { Face as Picture } from '../Face.js';
import { createContext, useContext, useState } from 'react';
import { nameOf, type Person } from '../liveSocket.js';
import { goTo } from '../presence.js';
import type { Present } from '../where.js';
import { useStore, VIEW_LABEL } from '../store.js';
import { tx } from '../../shared/i18n/index.js';
import { tagHue } from './colors.js';
import { noteTitle } from './NotesNav.js';
import './people.css';

const SHOWN = 5;

export type Row = { person: Person; writing: boolean; where?: string; jump?: (() => void) | undefined };

/** The faces in the bar at the top; pointing at them, or a click, opens what each of them is doing. */
export function People({ rows }: { rows: Row[] }) {
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  return (
    <div
      className="live-people"
      onPointerEnter={(e) => e.pointerType === 'mouse' && setOpen(true)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && setOpen(false)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}
      onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
    >
      <button
        type="button"
        className="live-faces"
        aria-expanded={open}
        aria-label={tx('live.here', rows.length)}
        onClick={(e) => setOpen(e.detail === 0 ? !open : true)}
      >
        {rows.slice(0, SHOWN).map((r) => (
          <Face key={r.person.id} {...r} />
        ))}
        {rows.length > SHOWN && <small>+{rows.length - SHOWN}</small>}
      </button>
      {open && (
        <div className="live-list">
          <ul>
            {rows.map(({ person, writing, where, jump }) => (
              <li key={person.id}>
                <Face person={person} writing={writing} />
                <span className="live-who">
                  <b>{nameOf(person)}</b>
                  <small>
                    {writing ? tx('live.writing') : tx('live.idle')}
                    {where && ` · ${where}`}
                  </small>
                </span>
                {jump && (
                  <button type="button" aria-label={tx('live.jumpTo', nameOf(person))} onClick={jump}>
                    {tx('live.jump')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Face({ person, writing }: Row) {
  const name = nameOf(person);
  return (
    <span className={`live-face ${writing ? 'writing' : ''}`} style={{ '--h': tagHue(name) } as React.CSSProperties} aria-hidden="true">
      <Picture avatar={person.avatar} otherwise={name.trim().slice(0, 1).toUpperCase()} />
    </span>
  );
}

export const PresentContext = createContext<Present[]>([]);

/** Everybody in the open projects, whatever view they are in. */
export function PeopleHere() {
  const present = useContext(PresentContext);
  const ws = useStore((s) => s.ws);
  const notes = useStore((s) => s.boot?.notes);
  const rows = present.map((p): Row => {
    const { person, where } = p;
    if (!where) return { person, writing: false };
    const id = where.item;
    const note = id ? notes?.find((n) => n.id === id) : undefined;
    const title = id && (note ? noteTitle(note) : (ws?.task(id) ?? ws?.milestone(id))?.title || ws?.release(id)?.name);
    return { person, writing: where.writing, where: title ? `${VIEW_LABEL[where.view]}, ${title}` : VIEW_LABEL[where.view], jump: () => goTo(p) };
  });
  return (
    <>
      <People rows={rows} />
      {/* Every view marks the items the others have open. `decodeWhere` lets only plain ids through. */}
      <style>
        {present
          .filter((p) => p.where?.item)
          .map((p) => `[data-row="${p.where!.item}"],[data-item="${p.where!.item}"]{box-shadow:inset 3px 0 hsl(${tagHue(nameOf(p.person))} 60% 50%)}`)
          .join('\n')}
      </style>
    </>
  );
}

/** For the head of the pane: in a narrow window it lies over the bar at the top, faces and all. */
export const PeopleInPane = () => (
  <span className="pane-people">
    <PeopleHere />
  </span>
);
