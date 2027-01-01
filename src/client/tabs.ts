import { create } from 'zustand';
import { DETACHED } from './detached.js';
import { FILE } from './file.js';
import { homeView, pageAlone, useStore, type View } from './store.js';
import {
  activeTabOf,
  cloneFilter,
  closeOtherTabs,
  closeTab,
  closeTabsToRight,
  duplicateTab,
  emptyFilter,
  initialTabState,
  moveTab,
  openTab,
  parseTabState,
  reopenClosedTab,
  samePlace,
  selectTab,
  selectTabByIndex,
  serializeTabState,
  stepTab,
  updateActiveTab,
  type TabAction,
  type TabPlace,
  type TabState,
} from './tabModel.js';

export * from './tabModel.js';

const STORAGE_KEY = 'tasker.tabs.v1';

function readStoredTabs(): TabState | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    return parseTabState(localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

function writeStoredTabs(state: TabState): void {
  if (typeof localStorage === 'undefined' || FILE || DETACHED) return;
  try {
    localStorage.setItem(STORAGE_KEY, serializeTabState(state));
  } catch {
    /* Speicher voll oder gesperrt */
  }
}

const currentStorePlace = (): TabPlace => {
  const s = useStore.getState();
  return {
    scope: s.scope,
    view: s.view,
    selected: s.selected,
    note: s.note,
    folder: s.folder,
    filter: cloneFilter(s.filter),
  };
};

let switching = false;

function applyPlaceToStore(place: TabPlace): void {
  switching = true;
  try {
    const prev = useStore.getState();
    useStore.setState({
      scope: place.scope,
      view: place.view,
      selected: place.selected,
      note: place.note,
      folder: place.folder,
      filter: cloneFilter(place.filter),
      filterCollapsed: {},
      editing: null,
      editingNew: false,
      marked: place.selected,
      sideOpen: false,
      ...(place.scope !== 'all' ? { lastProject: place.scope } : {}),
      ...(place.scope !== prev.scope ? { archive: null } : {}),
    });
  } finally {
    switching = false;
  }
}

type TabsStore = TabState & {
  ready: boolean;
  init: () => void;
  select: (id: string) => void;
  selectIndex: (index: number) => void;
  step: (delta: 1 | -1) => void;
  open: (place: TabPlace, opts?: { reuse?: boolean; background?: boolean }) => void;
  openNew: () => void;
  openProject: (projectId: string, opts?: { background?: boolean }) => void;
  openNote: (noteId: string, opts?: { background?: boolean }) => void;
  openItem: (id: string, opts?: { background?: boolean }) => void;
  close: (id?: string) => void;
  reopenClosed: () => void;
  duplicate: (id?: string) => void;
  closeOthers: (keepId: string) => void;
  closeRight: (id: string) => void;
  move: (fromId: string, toId: string) => void;
  dispatch: (action: TabAction) => void;
};

const commit = (
  set: (partial: Partial<TabsStore>) => void,
  next: TabState,
  applyActive: boolean,
): void => {
  set({ tabs: next.tabs, activeId: next.activeId, closed: next.closed });
  writeStoredTabs(next);
  if (applyActive) applyPlaceToStore(activeTabOf(next));
};

export const useTabs = create<TabsStore>((set, get) => ({
  tabs: [],
  activeId: '',
  closed: [],
  ready: false,

  init: () => {
    if (get().ready) return;
    const place = currentStorePlace();
    const stored = FILE || DETACHED ? null : readStoredTabs();
    const hasUrl = typeof location !== 'undefined' && location.pathname !== '/' && location.pathname !== '';
    const initial = initialTabState(place, stored, hasUrl);
    set({ ...initial, ready: true });
    writeStoredTabs(initial);
    // Wenn kein expliziter Pfad geöffnet wurde, aber ein gespeicherter Tab aktiv war, dorthin wechseln.
    if (!hasUrl && stored) {
      const active = activeTabOf(initial);
      if (!samePlace(active, place)) applyPlaceToStore(active);
    }
  },

  select: (id) => {
    const next = selectTab(get(), id);
    if (next === get()) return;
    commit(set, next, true);
  },

  selectIndex: (index) => {
    const next = selectTabByIndex(get(), index);
    if (next === get()) return;
    commit(set, next, true);
  },

  step: (delta) => {
    const next = stepTab(get(), delta);
    if (next === get()) return;
    commit(set, next, true);
  },

  open: (place, opts) => {
    const next = openTab(get(), place, opts);
    commit(set, next, !opts?.background);
  },

  openNew: () => {
    const s = useStore.getState();
    const place: TabPlace = {
      scope: s.scope,
      view: 'notes',
      selected: null,
      note: null,
      folder: null,
      filter: emptyFilter(),
    };
    const next = openTab(get(), place);
    commit(set, next, true);
  },

  openProject: (projectId, opts) => {
    const place: TabPlace = {
      scope: projectId,
      view: 'notes',
      selected: null,
      note: null,
      folder: null,
      filter: emptyFilter(),
    };
    const next = openTab(get(), place, { reuse: false, background: opts?.background });
    commit(set, next, !opts?.background);
  },

  openNote: (noteId, opts) => {
    const s = useStore.getState();
    const note = s.boot?.notes.find((n) => n.id === noteId);
    if (!note) return;
    const place: TabPlace = {
      scope: note.projectId,
      view: 'notes',
      selected: null,
      note: note.id,
      folder: null,
      filter: emptyFilter(),
    };
    const next = openTab(get(), place, { reuse: true, background: opts?.background });
    commit(set, next, !opts?.background);
  },

  openItem: (id, opts) => {
    const s = useStore.getState();
    const ws = s.ws;
    if (!ws) return;
    const task = ws.task(id);
    const ms = task ? null : ws.milestone(id);
    const rel = task || ms ? null : ws.release(id);
    const projectId = task?.projectId ?? ms?.projectId ?? rel?.projectId ?? s.scope;
    const view: View = rel ? 'plan' : homeView(ws, id, null);
    const place: TabPlace = {
      scope: projectId,
      view,
      selected: id,
      note: null,
      folder: null,
      filter: emptyFilter(),
    };
    const next = openTab(get(), place, { reuse: true, background: opts?.background });
    commit(set, next, !opts?.background);
  },

  close: (id) => {
    const prevActive = get().activeId;
    const next = closeTab(get(), id);
    const activeChanged = next.activeId !== prevActive || next.tabs.length === 1;
    commit(set, next, activeChanged);
  },

  reopenClosed: () => {
    const next = reopenClosedTab(get());
    if (next === get()) return;
    commit(set, next, true);
  },

  duplicate: (id) => {
    const next = duplicateTab(get(), id);
    if (next === get()) return;
    commit(set, next, true);
  },

  closeOthers: (keepId) => {
    const prevActive = get().activeId;
    const next = closeOtherTabs(get(), keepId);
    if (next === get()) return;
    commit(set, next, next.activeId !== prevActive);
  },

  closeRight: (id) => {
    const prevActive = get().activeId;
    const next = closeTabsToRight(get(), id);
    if (next === get()) return;
    commit(set, next, next.activeId !== prevActive);
  },

  move: (fromId, toId) => {
    const next = moveTab(get(), fromId, toId);
    if (next === get()) return;
    commit(set, next, false);
  },

  dispatch: (action) => {
    const t = get();
    switch (action.type) {
      case 'select':
        t.select(action.id);
        break;
      case 'close':
        t.close(action.id);
        break;
      case 'new':
        t.openNew();
        break;
      case 'next':
        t.step(1);
        break;
      case 'prev':
        t.step(-1);
        break;
      case 'reopen':
        t.reopenClosed();
        break;
      case 'selectIndex':
        t.selectIndex(action.index);
        break;
      case 'move':
        t.move(action.fromId, action.toId);
        break;
    }
  },
}));

/**
 * Hält den aktiven Reiter im Gleichklang mit `useStore`. Muss einmal beim Start laufen.
 */
export function syncTabs(): () => void {
  if (DETACHED) return () => undefined;
  return useStore.subscribe((s) => {
    if (switching || !s.ws || s.loading || pageAlone(s)) return;
    const tabs = useTabs.getState();
    if (!tabs.ready) {
      tabs.init();
      return;
    }
    const next = updateActiveTab(tabs, {
      scope: s.scope,
      view: s.view,
      selected: s.selected,
      note: s.note,
      folder: s.folder,
      filter: cloneFilter(s.filter),
    });
    if (next !== tabs) {
      useTabs.setState({ tabs: next.tabs, activeId: next.activeId, closed: next.closed });
      writeStoredTabs(next);
    }
  });
}
