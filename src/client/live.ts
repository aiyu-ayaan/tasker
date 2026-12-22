import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Doc } from 'yjs';
import type { Envelope } from '@shared/events.js';
import { FILE } from './file.js';
import { hearChange } from './events.js';
import { LiveSocket, type LiveDoc, type Person } from './liveSocket.js';
import { useStore } from './store.js';

/** The one connection of this tab to the live server, for pages and changes alike. */
let socket: LiveSocket | null = null;

const NAME_KEY = 'tasker.guestName';
export const guestName = (): string => sessionStorage.getItem(NAME_KEY) ?? '';
export function setGuestName(name: string): void {
  sessionStorage.setItem(NAME_KEY, name.trim());
  socket?.setName(name.trim());
}

/** A page can ask for it before the app has connected. */
function current(): LiveSocket {
  if (socket) return socket;
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/live${FILE ? `?file=${FILE}` : ''}`;
  socket = new LiveSocket(url, {
    event: (e) => hearChange(e as Envelope),
    ready: () => {
      const s = useStore.getState();
      s.setLive(true);
      useStore.setState({ signedOut: false });
      // Between loading and connecting, or while it was away, something may have happened.
      void s.load();
    },
    lost: () => useStore.getState().setLive(false),
    // The browser does not say why. Only an ended session needs the person; everything else passes.
    refused: () => {
      if (useStore.getState().guest) return;
      void fetch('/api/settings').then(
        (r) => useStore.setState({ signedOut: r.status === 401 }),
        () => {},
      );
    },
  });
  if (guestName()) socket.setName(guestName());
  return socket;
}

export function connectLive(): () => void {
  const s = current();
  const hurry = (): void => {
    if (!document.hidden) s.hurry();
  };
  // The browser asks before it closes a tab with text that nobody else has yet.
  const leaving = (e: BeforeUnloadEvent): void => {
    if (s.pending) e.preventDefault();
  };
  window.addEventListener('online', hurry);
  document.addEventListener('visibilitychange', hurry);
  window.addEventListener('beforeunload', leaving);
  return () => {
    window.removeEventListener('online', hurry);
    document.removeEventListener('visibilitychange', hurry);
    window.removeEventListener('beforeunload', leaving);
    s.stop();
    if (socket === s) socket = null;
  };
}

/** A page to write in together; `doc` is there once the text is. */
export type LivePage = { page: LiveDoc; doc: Doc | null; canWrite: boolean; full: boolean };

const nothing = (): (() => void) => () => {};

/** Without an id, or without a live server, `null`. */
export function useLivePage(id: string | null): LivePage | null {
  const [page, setPage] = useState<LiveDoc | null>(null);
  useEffect(() => {
    if (!id) return;
    const s = current();
    const joined = s.join(id);
    setPage(joined);
    return () => {
      setPage(null);
      s.leave(joined);
    };
  }, [id]);
  // Not the cursors: they change all the time and concern only those who draw them.
  useSyncExternalStore(page?.subscribe ?? nothing, () => page && `${page.synced} ${page.role} ${page.full} ${page.doc.guid}`);
  return page && { page, doc: page.synced ? page.doc : null, canWrite: page.synced && page.role === 'edit', full: page.full };
}

/** The others at a page. */
export function useOthers(page: LiveDoc | null): Person[] {
  useSyncExternalStore(page?.subscribe ?? nothing, () => page?.people);
  return page?.others ?? [];
}
