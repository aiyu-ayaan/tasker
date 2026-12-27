import { useEffect, useRef, useState } from 'react';
import { liveSocket } from './live.js';
import { IDLE_MS, type LiveDoc } from './liveSocket.js';
import { pageAlone, scopeProjectIds, useStore } from './store.js';
import { encodeWhere, presentIn, type Present } from './where.js';

/**
 * Who is where. Every project has a room on the live server without a text; the cursor in it is
 * the view and the item somebody has open there.
 */

/** With "all projects" open one is not to join hundreds of rooms. */
const MAX_ROOMS = 40;

/** Tells the others where one is, and says where they are. Once in the app. */
export function usePresence(): Present[] {
  const on = useStore((s) => !!s.boot?.live && !pageAlone(s));
  const projects = useStore((s) => (on ? scopeProjectIds(s).slice(0, MAX_ROOMS).join() : ''));
  const view = useStore((s) => s.view);
  const open = useStore((s) => s.selected ?? s.note);
  const project = useStore((s) => {
    const x = open && (s.ws?.task(open) ?? s.ws?.milestone(open) ?? s.ws?.release(open) ?? s.boot?.notes.find((n) => n.id === open));
    return x ? x.projectId : null;
  });
  const [rooms, setRooms] = useState<LiveDoc[]>([]);
  const [present, setPresent] = useState<Present[]>([]);
  const [writing, setWriting] = useState(false);
  /** The section of the design book one is in: it is not selected. */
  const [section, setSection] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!projects) return;
    const socket = liveSocket();
    const joined = projects.split(',').map((id) => socket.join(id));
    const read = (): void => setPresent(presentIn(joined));
    const off = joined.map((d) => d.subscribe(read));
    setRooms(joined);
    read();
    return () => {
      for (const f of off) f();
      for (const d of joined) socket.leave(d);
      setRooms([]);
      setPresent([]);
    };
  }, [projects]);

  useEffect(() => {
    if (!on) return;
    const typed = (): void => {
      // Not before React has seen the letter: drawing the app anew in between sets a field back to what it was.
      window.setTimeout(() => setWriting(true));
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setWriting(false), IDLE_MS);
    };
    const entered = (e: FocusEvent): void => setSection((e.target as Element | null)?.closest?.('[data-sec]')?.getAttribute('data-sec') ?? null);
    document.addEventListener('input', typed, true);
    document.addEventListener('focusin', entered);
    return () => {
      window.clearTimeout(timer.current);
      document.removeEventListener('input', typed, true);
      document.removeEventListener('focusin', entered);
    };
  }, [on]);

  useEffect(() => {
    for (const room of rooms) {
      // What one has open in another project is nobody's business here.
      const item = view === 'design' && section && !open ? section : project === room.id ? open : null;
      room.setCursor(encodeWhere({ view, item, writing }));
    }
  }, [rooms, view, open, project, section, writing]);

  return present;
}

/** Goes to where somebody is, and to the very place in the text if they are in one. */
export function goTo({ person, where }: Present): void {
  if (!where) return;
  const s = useStore.getState();
  if (s.view !== where.view) s.setView(where.view);
  if (!where.item) return;
  useStore.getState().reveal(where.item);
  const { item } = where;
  const until = Date.now() + 4000;
  const look = (): void => {
    const page = liveSocket().find(item);
    const cursor = page?.people.get(person.id)?.cursor;
    if (page?.jumpTo && cursor) page.jumpTo(cursor);
    else if (Date.now() < until) setTimeout(look, 100);
  };
  look();
}
