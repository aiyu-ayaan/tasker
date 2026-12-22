import { useState } from 'react';
import { guestName, setGuestName, useOthers } from '../live.js';
import { nameOf, type LiveDoc, type Person } from '../liveSocket.js';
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
      {others.length > 0 && (
        <span className="live-people" role="group" aria-label={tx('live.here', others.length)}>
          {others.slice(0, SHOWN).map((p) => (
            <Face key={p.id} person={p} />
          ))}
          {others.length > SHOWN && (
            <small title={others.slice(SHOWN, SHOWN + 30).map(nameOf).join(', ')}>+{others.length - SHOWN}</small>
          )}
        </span>
      )}
    </>
  );
}

function Face({ person }: { person: Person }) {
  const name = nameOf(person);
  return (
    <span className="live-face" style={{ '--h': tagHue(name) } as React.CSSProperties} title={name} role="img" aria-label={name}>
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
