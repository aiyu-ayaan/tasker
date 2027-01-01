import { SHOWN_STATUS, type Note, type Project, type Status } from '@shared/model.js';
import { named, notePath } from '@shared/notes.js';
import type { OutlineFilter } from '@shared/outline.js';
import { releaseLabel } from '@shared/release.js';
import type { Workspace } from '@shared/workspace.js';
import { VIEWS, type View } from './where.js';
import { tx } from '../shared/i18n/index.js';

/**
 * Was ein Reiter festhält: den kompletten Navigationszustand eines Ortes in der App.
 * So lassen sich mehrere Aufgaben, Seiten oder Projekt-Ansichten nebeneinander offen halten.
 */
export type TabPlace = {
  scope: string;
  view: View;
  selected: string | null;
  note: string | null;
  folder: string | null;
  filter: OutlineFilter;
};

export type Tab = TabPlace & {
  id: string;
};

export type TabState = {
  tabs: Tab[];
  activeId: string;
  /** Zuletzt geschlossene Reiter (jüngster zuletzt), zum Wiederöffnen. */
  closed: TabPlace[];
};

export type TabMeta = {
  title: string;
  subtitle: string | null;
  icon: string | null;
  color: string | null;
  kind: 'note' | 'task' | 'milestone' | 'release' | 'project' | 'all';
};

export type TabAction =
  | { type: 'select'; id: string }
  | { type: 'close'; id?: string }
  | { type: 'new' }
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'reopen' }
  | { type: 'selectIndex'; index: number }
  | { type: 'move'; fromId: string; toId: string };

export const MAX_CLOSED = 10;
export const MAX_TABS = 40;

let seq = 0;
export const makeTabId = (): string => `t_${Date.now().toString(36)}_${(++seq).toString(36)}`;

export const emptyFilter = (): OutlineFilter => ({ tag: null, markId: null, status: null });

export const cloneFilter = (f?: OutlineFilter | null): OutlineFilter => ({
  tag: f?.tag ?? null,
  markId: f?.markId ?? null,
  status: f?.status ?? null,
});

export const clonePlace = (p: TabPlace): TabPlace => ({
  scope: p.scope,
  view: p.view,
  selected: p.selected,
  note: p.note,
  folder: p.folder,
  filter: cloneFilter(p.filter),
});

export function sameFilter(a: OutlineFilter, b: OutlineFilter): boolean {
  return (
    (a.tag ?? null) === (b.tag ?? null) &&
    (a.markId ?? null) === (b.markId ?? null) &&
    (a.status ?? null) === (b.status ?? null)
  );
}

export function samePlace(a: TabPlace, b: TabPlace): boolean {
  return (
    a.scope === b.scope &&
    a.view === b.view &&
    a.selected === b.selected &&
    a.note === b.note &&
    a.folder === b.folder &&
    sameFilter(a.filter, b.filter)
  );
}

/** Ob zwei Reiter denselben Gegenstand zeigen (für „In neuem Tab öffnen“ ohne Duplikat). */
export function sameTarget(a: TabPlace, b: TabPlace): boolean {
  return a.scope === b.scope && a.view === b.view && a.selected === b.selected && a.note === b.note;
}

export function activeTabOf(state: TabState): Tab {
  return state.tabs.find((t) => t.id === state.activeId) ?? state.tabs[0]!;
}

/** Startzustand aus gespeichertem Stand und aktuellem Ort der URL. */
export function initialTabState(current: TabPlace, stored?: TabState | null, hasExplicitUrl = false): TabState {
  if (stored && stored.tabs.length > 0) {
    const active = activeTabOf(stored);
    if (!hasExplicitUrl || samePlace(active, current)) {
      return {
        tabs: stored.tabs.map((t) => ({ ...clonePlace(t), id: t.id })),
        activeId: active.id,
        closed: stored.closed.slice(-MAX_CLOSED).map(clonePlace),
      };
    }
    // Explizite URL weicht vom zuletzt aktiven Tab ab: passenden Tab wählen oder aktiven aktualisieren.
    const match = stored.tabs.find((t) => sameTarget(t, current));
    if (match) {
      return {
        tabs: stored.tabs.map((t) =>
          t.id === match.id ? { ...clonePlace(current), id: t.id } : { ...clonePlace(t), id: t.id },
        ),
        activeId: match.id,
        closed: stored.closed.slice(-MAX_CLOSED).map(clonePlace),
      };
    }
    return {
      tabs: stored.tabs.map((t) =>
        t.id === active.id ? { ...clonePlace(current), id: t.id } : { ...clonePlace(t), id: t.id },
      ),
      activeId: active.id,
      closed: stored.closed.slice(-MAX_CLOSED).map(clonePlace),
    };
  }
  const id = makeTabId();
  return {
    tabs: [{ ...clonePlace(current), id }],
    activeId: id,
    closed: [],
  };
}

/** Aktiven Reiter auf den aktuellen Navigationszustand nachziehen. */
export function updateActiveTab(state: TabState, place: TabPlace): TabState {
  const active = activeTabOf(state);
  if (samePlace(active, place)) return state;
  return {
    ...state,
    tabs: state.tabs.map((t) => (t.id === active.id ? { ...clonePlace(place), id: t.id } : t)),
  };
}

/** Öffnet einen neuen Reiter (oder wechselt zu einem vorhandenen, wenn `reuse` gesetzt ist). */
export function openTab(
  state: TabState,
  place: TabPlace,
  opts?: { reuse?: boolean; background?: boolean; id?: string },
): TabState {
  if (opts?.reuse) {
    const existing = state.tabs.find((t) => sameTarget(t, place));
    if (existing) {
      return opts.background ? state : selectTab(state, existing.id);
    }
  }
  const id = opts?.id ?? makeTabId();
  const nextTab: Tab = { ...clonePlace(place), id };
  const activeIdx = state.tabs.findIndex((t) => t.id === state.activeId);
  const insertAt = activeIdx >= 0 ? activeIdx + 1 : state.tabs.length;
  const tabs = [...state.tabs.slice(0, insertAt), nextTab, ...state.tabs.slice(insertAt)].slice(0, MAX_TABS);
  return {
    ...state,
    tabs,
    activeId: opts?.background ? state.activeId : id,
  };
}

export function selectTab(state: TabState, id: string): TabState {
  if (state.activeId === id || !state.tabs.some((t) => t.id === id)) return state;
  return { ...state, activeId: id };
}

/** 1-basierter Index (1–8 direkt, 9 = letzter Tab, wie in Browsern). */
export function selectTabByIndex(state: TabState, index: number): TabState {
  if (index < 1 || state.tabs.length === 0) return state;
  const target = index >= 9 ? state.tabs[state.tabs.length - 1] : state.tabs[index - 1];
  return target ? selectTab(state, target.id) : state;
}

/** Zum nächsten (+1) oder vorherigen (-1) Reiter springen (läuft im Kreis). */
export function stepTab(state: TabState, delta: 1 | -1): TabState {
  if (state.tabs.length <= 1) return state;
  const idx = state.tabs.findIndex((t) => t.id === state.activeId);
  const next = (idx + delta + state.tabs.length) % state.tabs.length;
  return { ...state, activeId: state.tabs[next]!.id };
}

/** Schließt einen Reiter. Bleibt keiner übrig, entsteht ein frischer Übersichts-Reiter. */
export function closeTab(state: TabState, id?: string): TabState {
  const targetId = id ?? state.activeId;
  const idx = state.tabs.findIndex((t) => t.id === targetId);
  if (idx < 0) return state;
  const victim = state.tabs[idx]!;
  const closed = [...state.closed, clonePlace(victim)].slice(-MAX_CLOSED);
  if (state.tabs.length === 1) {
    const freshId = makeTabId();
    const fresh: Tab = {
      id: freshId,
      scope: victim.scope,
      view: 'notes',
      selected: null,
      note: null,
      folder: null,
      filter: emptyFilter(),
    };
    return { tabs: [fresh], activeId: freshId, closed };
  }
  const tabs = state.tabs.filter((t) => t.id !== targetId);
  let activeId = state.activeId;
  if (targetId === state.activeId) {
    activeId = (tabs[idx] ?? tabs[idx - 1])!.id;
  }
  return { tabs, activeId, closed };
}

/** Stellt den zuletzt geschlossenen Reiter wieder her. */
export function reopenClosedTab(state: TabState): TabState {
  if (state.closed.length === 0) return state;
  const last = state.closed[state.closed.length - 1]!;
  return openTab({ ...state, closed: state.closed.slice(0, -1) }, last);
}

export function duplicateTab(state: TabState, id?: string): TabState {
  const src = state.tabs.find((t) => t.id === (id ?? state.activeId));
  if (!src) return state;
  return openTab(state, clonePlace(src));
}

export function closeOtherTabs(state: TabState, keepId: string): TabState {
  const keep = state.tabs.find((t) => t.id === keepId);
  if (!keep || state.tabs.length <= 1) return state;
  const removed = state.tabs.filter((t) => t.id !== keepId).map(clonePlace);
  return {
    tabs: [keep],
    activeId: keep.id,
    closed: [...state.closed, ...removed].slice(-MAX_CLOSED),
  };
}

export function closeTabsToRight(state: TabState, id: string): TabState {
  const idx = state.tabs.findIndex((t) => t.id === id);
  if (idx < 0 || idx === state.tabs.length - 1) return state;
  const tabs = state.tabs.slice(0, idx + 1);
  const removed = state.tabs.slice(idx + 1).map(clonePlace);
  const activeId = tabs.some((t) => t.id === state.activeId) ? state.activeId : tabs[tabs.length - 1]!.id;
  return {
    tabs,
    activeId,
    closed: [...state.closed, ...removed].slice(-MAX_CLOSED),
  };
}

/** Verschiebt einen Reiter per Ziehen an die Stelle eines anderen. */
export function moveTab(state: TabState, fromId: string, toId: string): TabState {
  if (fromId === toId) return state;
  const from = state.tabs.findIndex((t) => t.id === fromId);
  const to = state.tabs.findIndex((t) => t.id === toId);
  if (from < 0 || to < 0) return state;
  const tabs = [...state.tabs];
  const [item] = tabs.splice(from, 1);
  tabs.splice(to, 0, item!);
  return { ...state, tabs };
}

const viewLabel = (view: View): string => {
  switch (view) {
    case 'skilltree':
      return tx('store.skillTree');
    case 'plan':
      return tx('store.plan');
    case 'design':
      return tx('store.design');
    case 'timeline':
      return tx('store.timeline');
    case 'notes':
      return tx('store.overview');
    case 'diagrams':
      return tx('diagrams.tab');
    case 'drawings':
      return tx('drawings.tab');
    case 'bilder':
      return tx('store.images');
    case 'archive':
      return tx('store.archive');
    case 'trash':
      return tx('store.trash');
  }
};

export type TabContext = {
  projects: Project[];
  notes: Note[];
};

/** Ermittelt Titel, Untertitel und Symbol eines Reiters aus dem laufenden Bestand. */
export function describeTab(
  tab: TabPlace,
  ws: Workspace | null,
  boot: TabContext | null,
  headingTitles: boolean,
): TabMeta {
  const project =
    tab.scope !== 'all' ? (ws?.project(tab.scope) ?? boot?.projects.find((p) => p.id === tab.scope) ?? null) : null;
  const projectName = tab.scope === 'all' ? tx('app.allProjects') : (project?.name ?? tx('app.project2'));
  const projectColor = project?.color ?? null;

  if (tab.view === 'notes' && tab.note) {
    const note = boot?.notes.find((n) => n.id === tab.note);
    if (note) {
      const title = named([note], headingTitles)[0]?.title || tx('notes.untitled');
      const noteProj = ws?.project(note.projectId)?.name ?? projectName;
      return {
        title,
        subtitle: noteProj,
        icon: note.icon || (note.type === 'canvas' ? '🖌️' : null),
        color: ws?.project(note.projectId)?.color ?? projectColor,
        kind: 'note',
      };
    }
  }

  if (tab.selected && ws) {
    const task = ws.task(tab.selected);
    if (task) {
      const num = task.ref ? `$${task.ref} ` : '';
      const mark = ws.mark(task.markId);
      const taskProj = ws.project(task.projectId);
      return {
        title: `${num}${task.title || tx('app.untitled')}`,
        subtitle: `${taskProj?.name ?? projectName} · ${viewLabel(tab.view)}`,
        icon: mark?.emoji ?? null,
        color: taskProj?.color ?? projectColor,
        kind: 'task',
      };
    }
    const ms = ws.milestone(tab.selected);
    if (ms) {
      const msProj = ws.project(ms.projectId);
      return {
        title: ms.title || tx('app.untitled'),
        subtitle: `${msProj?.name ?? projectName} · ${viewLabel(tab.view)}`,
        icon: '◆',
        color: msProj?.color ?? projectColor,
        kind: 'milestone',
      };
    }
    const rel = ws.release(tab.selected);
    if (rel) {
      const relProj = ws.project(rel.projectId);
      return {
        title: releaseLabel(rel),
        subtitle: `${relProj?.name ?? projectName} · ${viewLabel(tab.view)}`,
        icon: '🏷️',
        color: relProj?.color ?? projectColor,
        kind: 'release',
      };
    }
  }

  const viewSuffix = tab.view === 'notes' ? '' : ` · ${viewLabel(tab.view)}`;
  return {
    title: `${projectName}${viewSuffix}`,
    subtitle: tab.scope === 'all' ? null : notePath(ws?.projects ?? [], tab.scope).map((p) => p.name).join(' / ') || null,
    icon: project?.icon || null,
    color: projectColor,
    kind: tab.scope === 'all' ? 'all' : 'project',
  };
}

/* ----------------------------------------------------------- Persistenz */

const isValidView = (v: unknown): v is View => typeof v === 'string' && (VIEWS as readonly string[]).includes(v);

const parseStatus = (v: unknown): Status | null =>
  typeof v === 'string' && (SHOWN_STATUS as readonly string[]).includes(v) ? (v as Status) : null;

const parsePlace = (raw: unknown): TabPlace | null => {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.scope !== 'string' || !r.scope) return null;
  if (!isValidView(r.view)) return null;
  const f = r.filter && typeof r.filter === 'object' ? (r.filter as Record<string, unknown>) : {};
  return {
    scope: r.scope,
    view: r.view,
    selected: typeof r.selected === 'string' ? r.selected : null,
    note: typeof r.note === 'string' ? r.note : null,
    folder: typeof r.folder === 'string' ? r.folder : null,
    filter: {
      tag: typeof f.tag === 'string' ? f.tag : null,
      markId: typeof f.markId === 'string' ? f.markId : null,
      status: parseStatus(f.status),
    },
  };
};

export function serializeTabState(state: TabState): string {
  return JSON.stringify({
    tabs: state.tabs.slice(0, MAX_TABS),
    activeId: state.activeId,
    closed: state.closed.slice(-MAX_CLOSED),
  });
}

export function parseTabState(raw: string | null): TabState | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (!Array.isArray(data.tabs)) return null;
    const tabs: Tab[] = [];
    const seen = new Set<string>();
    for (const item of data.tabs) {
      const place = parsePlace(item);
      const id = item && typeof item === 'object' ? (item as Record<string, unknown>).id : null;
      if (!place || typeof id !== 'string' || !id || seen.has(id)) continue;
      seen.add(id);
      tabs.push({ ...place, id });
      if (tabs.length >= MAX_TABS) break;
    }
    if (tabs.length === 0) return null;
    const activeId = typeof data.activeId === 'string' && seen.has(data.activeId) ? data.activeId : tabs[0]!.id;
    const closed: TabPlace[] = Array.isArray(data.closed)
      ? data.closed.map(parsePlace).filter((p): p is TabPlace => p !== null).slice(-MAX_CLOSED)
      : [];
    return { tabs, activeId, closed };
  } catch {
    return null;
  }
}
