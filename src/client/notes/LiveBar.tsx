import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { guestName, setGuestName, useOthers } from '../live.js';
import { IDLE_MS, type LiveDoc, type Person } from '../liveSocket.js';
import { pageAlone, useStore } from '../store.js';
import { People } from '../ui/People.js';
import { tx } from '../../shared/i18n/index.js';

/** Who else is at this page, and whether what is written arrives. */
/** `canWrite`: what the page itself cannot tell, because it is a canvas. */
export function LiveBar({ page, full, canWrite = page.role === 'edit' }: { page: LiveDoc; full: boolean; canWrite?: boolean }) {
  const live = useStore((s) => s.live);
  const signedOut = useStore((s) => s.signedOut);
  const guest = useStore((s) => s.guest);
  const alone = useStore(pageAlone);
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
      {guest && canWrite && <GuestName />}
      {alone && slot && others.length > 0 && createPortal(<PeopleAt page={page} others={others} />, slot)}
    </>
  );
}

/** A page shared alone has no project around it, so its own people stand at the top. */
function PeopleAt({ page, others }: { page: LiveDoc; others: Person[] }) {
  const [now, setNow] = useState(Date.now);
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
    <People rows={others.map((p) => ({ person: p, writing: writing(p), jump: p.cursor ? () => page.jumpTo?.(p.cursor as string) : undefined }))} />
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
