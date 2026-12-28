import { useEffect, useState, useSyncExternalStore } from 'react';
import { XmlElement, type Doc, type XmlFragment } from 'yjs';
import type { Envelope } from '@shared/events.js';
import { LIVE_FIELD } from '@shared/live.js';
import type { Note } from '@shared/model.js';
import { FILE } from './file.js';
import { hearChange } from './events.js';
import { LiveSocket, type LiveDoc, type Pages, type Person } from './liveSocket.js';
import { sealingOf } from './sealedLive.js';
import { sealer } from './sealer.js';
import { localCopy } from './localCopy.js';
import { mayCopy, sessionOver, useStore } from './store.js';

/** The one connection of this tab to the live server, for pages and changes alike. */
let socket: LiveSocket | null = null;

const NAME_KEY = 'tasker.guestName';
export const guestName = (): string => sessionStorage.getItem(NAME_KEY) ?? '';
export function setGuestName(name: string): void {
  sessionStorage.setItem(NAME_KEY, name.trim());
  socket?.setName(name.trim());
}

/** Pages whose text the server may not have, as far as they lie on this device. */
const waiting = new Set<string>();
const showWaiting = (id: string, waits: boolean): void => {
  if (waits) waiting.add(id);
  else waiting.delete(id);
  useStore.setState({ waitingTexts: waiting.size });
};
/** The rooms of projects and canvases hold no text, only people. */
const textless = (id: string): boolean => {
  const { boot } = useStore.getState();
  return !!boot && (boot.projects.some((p) => p.id === id) || boot.notes.some((n) => n.id === id && n.type === 'canvas'));
};
const pages: Pages = {
  read: async (id) => (mayCopy() ? localCopy.readPage(id) : []),
  keep: async (id, page, waits) => {
    if (!mayCopy() || textless(id)) return false;
    // Readable only if it is known to be from a project that is not encrypted.
    if (!localCopy.guarded && !page.project && sealer.any && (sealer.projectOf(id) || !sealer.homeOf(id))) return false;
    const kept = await localCopy.keepPage(id, page, waits);
    if (kept) showWaiting(id, waits);
    return kept;
  },
};
/** What was written before the page was closed goes out also if nobody opens it. */
async function sendWaiting(): Promise<void> {
  if (!mayCopy()) return;
  for (const id of await localCopy.waitingPages()) {
    showWaiting(id, true);
    if (socket && !socket.find(id)) socket.leave(socket.join(id));
  }
}

/** A page can ask for it before the app has connected. */
export function liveSocket(): LiveSocket {
  if (socket) return socket;
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/live${FILE ? `?file=${FILE}` : ''}`;
  socket = new LiveSocket(url, {
    event: (e) => hearChange(e as Envelope),
    sealing: (id) => {
      const project = sealer.projectOf(id);
      if (!project || project === id || textless(id)) return null;
      const key = sealer.keyOf(project);
      return key ? sealingOf(key, project, id) : 'locked';
    },
    ready: () => {
      const s = useStore.getState();
      s.setLive(true);
      useStore.setState({ signedOut: false });
      // Between loading and connecting, or while it was away, something may have happened.
      // The keys to encrypted projects come with it.
      void s.load().then(sendWaiting);
    },
    lost: () => useStore.getState().setLive(false),
    // The browser does not say why. Only an ended session needs the person; everything else passes.
    refused: () => {
      if (useStore.getState().guest) return;
      void fetch('/api/settings').then(
        (r) => {
          useStore.setState({ signedOut: r.status === 401 });
          if (r.status === 401) void sessionOver();
        },
        () => {},
      );
    },
  }, undefined, pages);
  void localCopy.waitingPages().then((ids) => mayCopy() && ids.forEach((id) => showWaiting(id, true)));
  if (guestName()) socket.setName(guestName());
  sealer.onChange = () => socket?.resealed();
  return socket;
}

export function connectLive(): () => void {
  const s = liveSocket();
  const hurry = (): void => {
    if (!document.hidden) s.hurry();
  };
  // The browser asks before it closes a tab with text that nobody else has yet.
  const leaving = (e: BeforeUnloadEvent): void => {
    if (s.unsafe) e.preventDefault();
  };
  window.addEventListener('online', hurry);
  document.addEventListener('visibilitychange', hurry);
  window.addEventListener('beforeunload', leaving);
  // The browser may keep the page for "back"; the others must not see somebody there who left.
  const left = (): void => s.drop();
  window.addEventListener('pagehide', left);
  return () => {
    window.removeEventListener('online', hurry);
    document.removeEventListener('visibilitychange', hurry);
    window.removeEventListener('beforeunload', leaving);
    window.removeEventListener('pagehide', left);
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
    const s = liveSocket();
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

/** Every catalog of that name in a live text gets the new one, and nothing else in it is touched. */
export function renameEmbeds(within: XmlFragment, from: string, to: string): void {
  for (const x of within.toArray()) {
    if (!(x instanceof XmlElement)) continue;
    if (x.nodeName === 'embed' && x.getAttribute('kind') === 'katalog' && x.getAttribute('name') === from) x.setAttribute('name', to);
    renameEmbeds(x, from, to);
  }
}

/**
 * A catalog has a new name: the notes that show it follow. With a live server this happens in the
 * live document. To replace the whole text, as below, could undo what somebody is writing just now.
 */
export function renameInNotes(notes: Note[], from: string, to: string): void {
  const { boot, patch } = useStore.getState();
  for (const n of notes) {
    if (!boot?.live) {
      void patch('note', n.id, { desc: n.desc.split(`![[katalog:${from}]]`).join(`![[katalog:${to}]]`) });
      continue;
    }
    const s = liveSocket();
    const page = s.join(n.id);
    const go = (): boolean => {
      if (!page.synced && !page.gone) return false;
      if (page.synced && page.role === 'edit') page.doc.transact(() => renameEmbeds(page.doc.getXmlFragment(LIVE_FIELD), from, to));
      s.leave(page);
      return true;
    };
    if (go()) continue;
    const off = page.subscribe(() => {
      if (page.synced || page.gone) off();
      go();
    });
  }
}

/** The others at a page. */
export function useOthers(page: LiveDoc | null): Person[] {
  useSyncExternalStore(page?.subscribe ?? nothing, () => page?.people);
  return page?.others ?? [];
}
