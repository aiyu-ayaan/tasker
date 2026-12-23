import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { guestName, setGuestName, useOthers } from '../live.js';
import { IDLE_MS, nameOf, type LiveDoc, type Person } from '../liveSocket.js';
import { useStore } from '../store.js';
import { tagHue } from '../ui/colors.js';
import { tx } from '../../shared/i18n/index.js';

const SHOWN = 5;

/** Who else is at this page, and whether what is written arrives. */
export function LiveBar({ page, full }: { page: LiveDoc; full: boolean }) {
  const live = useStore((s) => s.live);
  const signedOut = useStore((s) => s.signedOut);
  const guest = useStore((s) => s.guest);
  const others = useOthers(page);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById('live-slot')), []);
  return (
    <>
      {full && (
        <small className="live-state" role="status">
          {tx('live.full')}
        </small>
      )}
      {!live && (
        <small className="live-state" role="status">
          {signedOut ? tx('live.signedOut') : page.synced ? tx('live.reconnecting') : tx('live.connecting')}
        </small>
      )}
      {guest && page.role === 'edit' && <GuestName />}
      {slot && others.length > 0 && createPortal(<People page={page} others={others} />, slot)}
    </>
  );
}

/** The faces in the bar at the top; pointing at them, or a click, opens what each of them is doing. */
function People({ page, others }: { page: LiveDoc; others: Person[] }) {
  const [now, setNow] = useState(Date.now);
  const [open, setOpen] = useState(false);
  const writing = (p: Person): boolean => !!p.cursor && now - p.wroteAt < IDLE_MS;
  const busy = others.some(writing);
  // Nobody reports that they stopped.
  useEffect(() => {
    setNow(Date.now());
    if (!busy) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [others.map((p) => p.wroteAt).join(), busy]);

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
        aria-label={tx('live.here', others.length)}
        onClick={(e) => setOpen(e.detail === 0 ? !open : true)}
      >
        {others.slice(0, SHOWN).map((p) => (
          <Face key={p.id} person={p} writing={writing(p)} />
        ))}
        {others.length > SHOWN && <small>+{others.length - SHOWN}</small>}
      </button>
      {open && (
        <div className="live-list">
          <ul>
            {others.map((p) => (
              <li key={p.id}>
                <Face person={p} writing={writing(p)} />
                <span className="live-who">
                  <b>{nameOf(p)}</b>
                  <small>{writing(p) ? tx('live.writing') : tx('live.idle')}</small>
                </span>
                {p.cursor && (
                  <button type="button" aria-label={tx('live.jumpTo', nameOf(p))} onClick={() => p.cursor && page.jumpTo?.(p.cursor)}>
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

function Face({ person, writing }: { person: Person; writing: boolean }) {
  const name = nameOf(person);
  return (
    <span className={`live-face ${writing ? 'writing' : ''}`} style={{ '--h': tagHue(name) } as React.CSSProperties} aria-hidden="true">
      {person.avatar || name.trim().slice(0, 1).toUpperCase()}
    </span>
  );
}

function GuestName() {
  const [name, setName] = useState(guestName);
  return (
    <input
      className="live-name"
      value={name}
      maxLength={40}
      placeholder={tx('live.yourName')}
      aria-label={tx('live.yourName')}
      onChange={(e) => setName(e.target.value)}
      onBlur={() => setGuestName(name)}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
}
