import { useEffect, useState } from 'react';
import { create } from 'zustand';
import {
  container,
  countIn,
  draftMilestones,
  groupsOf,
  inRelease,
  plannedMilestones,
  relTasksId,
  sidequestsOf,
  siblings,
  type OutlineRow,
  type Placement,
} from '@shared/outline.js';
import type { Step } from '@shared/api.js';
import { dependsOn } from '@shared/blocking.js';
import { releaseLabel } from '@shared/release.js';
import type { Mark, Milestone, Project, Release, Task } from '@shared/model.js';
import type { Workspace } from '@shared/workspace.js';
import { folderPath, useStore, whereLabel, type View } from '../store.js';
import { placeSteps, toBacklog, ownProjects, placeProject } from './actions.js';
import { notePath } from '@shared/notes.js';
import { appendImages } from './imageDrop.js';
import { snapshotDrop } from './dropFlip.js';
import { setCover, type CoverOwner } from './Cards.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * Ziehen und Ablegen, Regeln wie im Prototyp (`dragover`/`applyDrop`):
 *
 * - **Aufgabe** über einer Aufgabe: oben „davor“, unten „danach“, in der Mitte
 *   „hinein“. Über Milestone, Gruppe, leerem Platzhalter, Reiter (Plan,
 *   Backlog, Doku, Archiv) und Projekt in der Seitenleiste: „hinein“.
 * - **Milestone** über einem Milestone: davor oder danach – und damit in dessen
 *   Release oder zu den vorbereiteten; über einem Release-Kopf: hinein; über der
 *   Überschrift „Vorbereitete Milestones“: aus dem Release heraus; über dem
 *   Reiter Archiv: hinein.
 * - **Aufgabe** über einem Release-Kopf (oder dem Fach „Aufgaben“ darunter):
 *   ins Release gezogen – sie gehört dann fest dazu (Wunsch des Nutzers, 20.12.2026).
 * - **Projekt** über einem Projekt, **Gruppe** über einer Gruppe desselben
 *   Projekts: davor oder danach.
 * - **Release** über einem Release desselben Projekts: davor oder danach
 *   (Wunsch des Nutzers).
 *
 * Über den Prototyp hinaus (Wunsch des Nutzers): Gehört die gezogene Aufgabe
 * zu einer Mehrfachauswahl, wandern alle Ausgewählten mit. Am Listenrand
 * scrollt es mit, und kurzes Verweilen über einem Reiter öffnet ihn.
 *
 * Der Zustand liegt in einem eigenen kleinen Speicher, weil Liste,
 * Seitenleiste und Reiter an einem Ziehvorgang beteiligt sind.
 */
export type Zone = 'before' | 'after' | 'child' | 'into';

type DragKind = 'task' | 'milestone' | 'group' | 'project' | 'release' | 'image' | 'folder';

export type Drag = {
  kind: DragKind;
  id: string;
  /** Die Aufgaben, die mitwandern – bei einer Mehrfachauswahl alle obersten. */
  ids: string[];
  /** Wohin eine Aufgabe nicht darf: sie selbst und ihr Teilbaum. */
  blocked: Set<string>;
};

type DragState = {
  drag: Drag | null;
  over: { key: string; zone: Zone } | null;
  /**
   * Shift ist gedrückt – bei offenem Inspektor holt das das Ablage-Panel.
   * Tastatur-Ereignisse gibt es beim Ziehen nicht; die Zieh-Ereignisse tragen
   * den Zustand aber mit.
   */
  shift: boolean;
};

export const useDrag = create<DragState>(() => ({ drag: null, over: null, shift: false }));

type GroupRowT = Extract<OutlineRow, { type: 'group' }>;
type EmptyRowT = Extract<OutlineRow, { type: 'empty' }>;

export type Target =
  /**
   * `card`: eine Karte – nimmt zusätzlich ein Galeriebild als Titelbild.
   * `lane`: die Schublade der Karte (Kartenansicht) – wo auch immer man auf
   * ihrer freien Fläche loslässt, heißt es „hinein“, ans Ende.
   */
  | { type: 'task'; task: Task; card?: boolean; lane?: boolean }
  /** Karten: das Feld „Titelbild“ im Inspektor, nimmt ein Galeriebild. */
  | { type: 'cover'; task: Task }
  | { type: 'milestone'; milestone: Milestone }
  | { type: 'group'; row: GroupRowT }
  | { type: 'empty'; row: EmptyRowT }
  /** `panel`: die Kachel im Ablage-Panel – öffnet beim Verweilen keinen Reiter. */
  | { type: 'tab'; view: View; panel?: boolean }
  /** Nimmt Aufgaben (in diesen Backlog), Projekte (Reihenfolge) und ein Galeriebild als Kartenbild. */
  | { type: 'project'; project: Project }
  /** Markierung in der Seitenleiste: ein Galeriebild wird ihr Kartenbild. */
  | { type: 'mark'; mark: Mark }
  /** Ein Label in der Seitenleiste, das an Abschnitten des Designbuchs hängt: ein Galeriebild wird sein Bild – in jedem dieser Projekte. */
  | { type: 'label'; tag: string; projects: Project[] }
  /** Ein Release-Kopf im Plan: nimmt Releases desselben Projekts (Reihenfolge), Milestones und Aufgaben. */
  | { type: 'release'; release: Release }
  /** Die Überschrift „Vorbereitete Milestones“: nimmt Milestones aus ihrem Release. */
  | { type: 'drafts'; projectId: string }
  /** Die beiden Felder im Inspektor: Ablegen setzt eine Abhängigkeit. */
  | { type: 'dep'; dir: 'by' | 'blocks'; item: Task | Milestone }
  /**
   * Die Beschreibung im Inspektor. Nimmt nur Bilder aus der Galerie: auswählen,
   * zum Reiter „Bilder“ wechseln, das Bild auf den Text ziehen.
   */
  | { type: 'desc'; kind: 'task' | 'milestone'; item: Task | Milestone }
  /**
   * Ein Ordner der Galerie – die Kachel selbst und die Spur oben. `null` ist
   * die oberste Ebene, also „aus dem Ordner heraus“.
   */
  | { type: 'folder'; id: string | null };

const keyOf = (t: Target): string => {
  switch (t.type) {
    case 'task':
      return t.task.id;
    case 'milestone':
      return t.milestone.id;
    case 'group':
    case 'empty':
      return t.row.id;
    case 'tab':
      return `tab:${t.view}`;
    case 'project':
      return `proj:${t.project.id}`;
    case 'mark':
      return `mark:${t.mark.id}`;
    case 'label':
      return `label:${t.tag}`;
    case 'release':
      return `rel:${t.release.id}`;
    case 'drafts':
      return `drafts:${t.projectId}`;
    case 'dep':
      return `dep:${t.dir}:${t.item.id}`;
    case 'cover':
      return `cover:${t.task.id}`;
    case 'desc':
      return `desc:${t.item.id}`;
    case 'folder':
      return `folder:${t.id ?? 'oben'}`;
  }
};

/**
 * Darf `from` auf `to` warten? Ein Milestone wartet nur auf Milestones, ein
 * Task auch auf einen Milestone. Schon Verknüpftes und Kreise fallen raus.
 */
export function canDepend(ws: Workspace, from: Task | Milestone, to: Task | Milestone): boolean {
  if (from.id === to.id) return false;
  if ('planned' in from && !('planned' in to)) return false;
  if (from.deps.includes(to.id)) return false;
  return !dependsOn(ws, to, from.id);
}

const clear = (): void => useDrag.setState({ drag: null, over: null, shift: false });

/* ------------------------------------------------------ Mitscrollen */

/**
 * Über den Prototyp hinaus (Wunsch des Nutzers): Hält man eine gezogene Zeile
 * an den oberen oder unteren Rand der Liste, scrollt sie langsam mit – je
 * näher am Rand, desto schneller. Oben beginnt der Rand unter dem stehenden
 * Kopf, damit das Ablegen auf den Reitern ungestört bleibt.
 */
const EDGE = 60;
const MAX_STEP = 8;

let pointerX: number | null = null;
let pointerY: number | null = null;
let frame = 0;

const track = (e: DragEvent): void => {
  pointerX = e.clientX;
  pointerY = e.clientY;
  if (e.shiftKey !== useDrag.getState().shift) useDrag.setState({ shift: e.shiftKey });
};

/* Reiter öffnen sich beim Verweilen */

/**
 * Ebenfalls Wunsch des Nutzers: Bleibt man mit einer gezogenen Zeile kurz über
 * Plan, Backlog oder Doku, öffnet sich der Reiter – so lässt sich etwa eine
 * Auswahl aus dem Backlog direkt auf einen Milestone im Plan legen.
 */
const SPRING_MS = 600;
const SPRING_VIEWS: View[] = ['plan'];

let tabHover: { view: View; el: HTMLElement; since: number } | null = null;

function hoverTab(view: View, el: HTMLElement): void {
  if (tabHover?.view === view) return;
  tabHover = { view, el, since: performance.now() };
}

function springStep(): void {
  if (!tabHover || pointerX === null || pointerY === null) return;
  const box = tabHover.el.getBoundingClientRect();
  const inside =
    pointerX >= box.left && pointerX <= box.right && pointerY >= box.top && pointerY <= box.bottom;
  if (!inside) {
    tabHover = null;
    return;
  }
  if (performance.now() - tabHover.since < SPRING_MS) return;
  const store = useStore.getState();
  if (store.view !== tabHover.view && SPRING_VIEWS.includes(tabHover.view)) {
    store.setView(tabHover.view);
    watchDetached();
  }
  tabHover = null;
}

/**
 * Mit dem Ansichtswechsel verschwindet meist die gezogene Zeile aus dem DOM –
 * dann meldet der Browser das Ende des Ziehens (`dragend`) nicht mehr. Maus-
 * ereignisse gibt es während des Ziehens nicht; kommt wieder eins, ist es vorbei.
 */
function watchDetached(): void {
  const done = (): void => clear();
  for (const type of ['mousemove', 'pointerdown', 'keydown']) {
    document.addEventListener(type, done, { capture: true, once: true });
  }
  const off = useDrag.subscribe((s) => {
    if (s.drag) return;
    for (const type of ['mousemove', 'pointerdown', 'keydown']) {
      document.removeEventListener(type, done, { capture: true });
    }
    off();
  });
}

function scrollStep(): void {
  springStep();
  // Die Stapelliste scrollt in sich selbst; ohne Spaltenköpfe zählt ihre Oberkante.
  const own = document.querySelector<HTMLElement>('.main .list.stl');
  const main = own ?? document.querySelector<HTMLElement>('.main');
  if (main && pointerY !== null) {
    const box = main.getBoundingClientRect();
    const head = own ? undefined : main.querySelector('.mhead')?.getBoundingClientRect();
    const top = head && head.height ? head.bottom : box.top;
    const speed = (d: number): number => Math.ceil(MAX_STEP * (1 - d / EDGE) ** 2);
    if (pointerY >= top && pointerY < top + EDGE) main.scrollTop -= speed(pointerY - top);
    else if (pointerY <= box.bottom && pointerY > box.bottom - EDGE) {
      main.scrollTop += speed(box.bottom - pointerY);
    }
  }
  frame = requestAnimationFrame(scrollStep);
}

useDrag.subscribe((s, prev) => {
  if (!!s.drag === !!prev.drag) return;
  // In der Einfangphase – die Ablageziele halten das Ereignis sonst unterwegs an.
  if (s.drag) {
    document.addEventListener('dragover', track, true);
    frame = requestAnimationFrame(scrollStep);
  } else {
    document.removeEventListener('dragover', track, true);
    cancelAnimationFrame(frame);
    pointerX = null;
    pointerY = null;
    tabHover = null;
  }
});

/**
 * Die gezogene Aufgabe für das Ablage-Panel – erst einen Augenblick nach dem
 * Start. Ändert sich die Seite noch im `dragstart`, bricht der Browser das
 * Ziehen sofort wieder ab.
 */
export function useDraggedTask(): Drag | null {
  const drag = useDrag((s) => (s.drag?.kind === 'task' ? s.drag : null));
  const [shown, setShown] = useState<Drag | null>(null);
  useEffect(() => {
    const id = setTimeout(() => setShown(drag), drag ? 30 : 0);
    return () => clearTimeout(id);
  }, [drag]);
  return drag && shown;
}

/** Die Zone, die gerade über diesem Ziel angezeigt wird. */
export const useZone = (target: Target | null): Zone | null => {
  const key = target ? keyOf(target) : null;
  return useDrag((s) => (s.over?.key === key ? s.over.zone : null));
};

/** Ob diese Zeile gerade gezogen wird (bei einer Auswahl: jede ausgewählte). */
export const useDragging = (id: string): boolean =>
  useDrag((s) => !!s.drag && (s.drag.id === id || s.drag.ids.includes(id)));

/** Macht ein Element ziehbar. */
export function dragSource(kind: DragKind, id: string, enabled = true) {
  return {
    draggable: enabled,
    onDragStart: (e: React.DragEvent) => {
      e.stopPropagation();
      e.dataTransfer.effectAllowed = 'move';
      try {
        e.dataTransfer.setData('text/plain', id);
      } catch {
        // Manche Browser erlauben das nicht – das Ziehen geht trotzdem.
      }
      useDrag.setState({ drag: start(kind, id), over: null, shift: e.shiftKey });
    },
    onDragEnd: clear,
  };
}

function start(kind: DragKind, id: string): Drag {
  const { ws, multi, visible, imageSel } = useStore.getState();
  let ids = [id];
  // Ein Bild aus einer Auswahl nimmt die ganze Auswahl mit – in der Reihenfolge,
  // in der sie zusammengeklickt wurde.
  if (kind === 'image' && imageSel.has(id) && imageSel.size > 1) ids = [...imageSel];
  if (kind === 'task' && ws && multi.has(id) && multi.size > 1) {
    // In der Reihenfolge der Liste, ohne die, deren Vorfahre schon mitwandert.
    const order = (x: string): number => {
      const i = visible.indexOf(x);
      return i < 0 ? Number.MAX_SAFE_INTEGER : i;
    };
    ids = [...multi]
      .filter((x) => ws.task(x) && !ws.ancestors(ws.task(x) as Task).some((a) => multi.has(a.id)))
      .sort((a, b) => order(a) - order(b));
  }
  const blocked = new Set<string>();
  if (kind === 'task' && ws) {
    for (const x of ids) {
      blocked.add(x);
      const t = ws.task(x);
      if (t) for (const d of ws.desc(t)) blocked.add(d.id);
    }
  }
  return { kind, id, ids, blocked };
}

/** Macht ein Element zum Ablageziel. */
export function dropTarget(target: Target) {
  return {
    onDragOver: (e: React.DragEvent) => {
      const { drag, over } = useDrag.getState();
      if (!drag) return;
      // Über sich selbst oder dem eigenen Teilbaum: hier abgelegt bleibt alles,
      // wie es ist. Ohne das fiele das Ablegen zum Behälter darunter durch
      // (Milestone, Gruppe) und die Aufgabe rutschte dort ans Ende.
      if (target.type === 'task' && drag.kind === 'task' && drag.blocked.has(target.task.id)) {
        e.stopPropagation();
        if (over) useDrag.setState({ over: null });
        return;
      }
      const zone = zoneFor(drag, target, e);
      if (!zone) return;
      if (target.type === 'tab' && !target.panel) hoverTab(target.view, e.currentTarget as HTMLElement);
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      const key = keyOf(target);
      if (over?.key !== key || over.zone !== zone) useDrag.setState({ over: { key, zone } });
    },
    onDrop: (e: React.DragEvent) => {
      const { drag, over } = useDrag.getState();
      if (!drag || !over || over.key !== keyOf(target)) return;
      e.preventDefault();
      e.stopPropagation();
      // Lage vor dem Umsortieren merken, solange die Kopie einer Karte noch da ist (`dropFlip.ts`).
      if (drag.kind === 'task' || drag.kind === 'milestone' || drag.kind === 'group') snapshotDrop(drag.ids);
      clear();
      void applyDrop(drag, target, over.zone);
    },
  };
}

function zoneFor(drag: Drag, target: Target, e: React.DragEvent): Zone | null {
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const y = (e.clientY - box.top) / box.height;
  const half: Zone = y < 0.5 ? 'before' : 'after';

  // Die Felder im Inspektor nehmen, was dort eine Abhängigkeit ergibt.
  if (target.type === 'dep') return depPairs(drag, target).length ? 'into' : null;

  // Die Beschreibung nimmt nur Bilder – eine Zeile fällt dort durch.
  if (target.type === 'desc') return drag.kind === 'image' ? 'into' : null;

  // Ein Ordner der Galerie nimmt Bilder und andere Ordner auf – aber nie sich
  // selbst und nichts, worin er schon liegt: der Ast hinge danach nirgends.
  if (target.type === 'folder') {
    if (drag.kind === 'image') return 'into';
    if (drag.kind !== 'folder') return null;
    const ahnen = folderPath(target.id).map((f) => f.id);
    return target.id === drag.id || ahnen.includes(drag.id) ? null : 'into';
  }
  // Karten: ein Galeriebild auf Karte oder Titelbild-Feld wird das Titelbild.
  if (target.type === 'cover' || (target.type === 'task' && target.card && drag.kind === 'image')) {
    return drag.kind === 'image' ? 'into' : null;
  }
  // Seitenleiste: ein Galeriebild wird das Kartenbild von Projekt oder Markierung.
  if (drag.kind === 'image' && (target.type === 'project' || target.type === 'mark' || target.type === 'label')) {
    return 'into';
  }
  if (target.type === 'mark' || target.type === 'label') return null;
  if (drag.kind === 'image' || drag.kind === 'folder') return null;

  switch (drag.kind) {
    case 'task':
      if (target.type === 'task') {
        if (drag.blocked.has(target.task.id)) return null;
        if (target.lane) return 'child';
        // Karten stehen nebeneinander: dort liegt „davor/danach“ links und rechts.
        const x = (e.clientX - box.left) / box.width;
        const at =
          (e.currentTarget as HTMLElement).dataset['axis'] === 'x'
            ? (document.documentElement.dir === 'rtl' ? 1 - x : x)
            : y;
        return at < 0.28 ? 'before' : at > 0.72 ? 'after' : 'child';
      }
      if (target.type === 'tab') {
        return ['plan', 'design', 'archive'].includes(target.view) ? 'into' : null;
      }
      if (target.type === 'drafts') return null;
      return 'into';
    case 'milestone': {
      // Davor oder danach heißt auch: ins Release des Ziels – oder zu den vorbereiteten.
      if (target.type === 'milestone') return target.milestone.id === drag.id ? null : half;
      if (target.type === 'release' || target.type === 'drafts') return 'into';
      return target.type === 'tab' && target.view === 'archive' ? 'into' : null;
    }
    case 'project':
      if (target.type !== 'project') return null;
      // Never under itself or its own sub-projects.
      if (notePath(useStore.getState().ws?.projects ?? [], target.project.id).some((p) => p.id === drag.id)) return null;
      return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'into';
    case 'release': {
      if (target.type !== 'release' || target.release.id === drag.id) return null;
      const r = useStore.getState().ws?.release(drag.id);
      return r?.projectId === target.release.projectId ? half : null;
    }
    case 'group':
      return target.type === 'group' && target.row.group && target.row.group.id !== drag.id
        ? half
        : null;
  }
}

/* ------------------------------------------------------------ Ablegen */

async function applyDrop(drag: Drag, target: Target, zone: Zone): Promise<void> {
  const ws = useStore.getState().ws;
  if (!ws) return;
  if (target.type === 'dep') return dropDep(drag, target);
  if (target.type === 'desc') return dropImage(drag, target);
  if (drag.kind === 'image' && (target.type === 'cover' || target.type === 'task')) {
    const id = drag.ids[0];
    return id ? setCover({ kind: 'task', item: target.task }, id) : undefined;
  }
  if (drag.kind === 'image' && target.type === 'label') {
    const id = drag.ids[0];
    if (!id) return;
    for (const p of target.projects) await setCover({ kind: 'label', item: p, tag: target.tag }, id);
    return;
  }
  if (drag.kind === 'image' && (target.type === 'project' || target.type === 'mark')) {
    const id = drag.ids[0];
    if (!id) return;
    const owner: CoverOwner =
      target.type === 'project'
        ? { kind: 'project', item: target.project }
        : { kind: 'mark', item: target.mark };
    return setCover(owner, id);
  }
  if (target.type === 'folder') {
    const store = useStore.getState();
    if (drag.kind === 'folder') return store.moveFolder(drag.id, target.id);
    if (drag.kind === 'image') return store.sortIntoFolder(drag.ids, target.id);
    return;
  }
  switch (drag.kind) {
    case 'image':
    case 'folder':
      return;
    case 'task':
      return dropTasks(ws, drag, target, zone);
    case 'milestone':
      return dropMilestone(ws, drag.id, target, zone);
    case 'project':
      return dropProject(ws, drag.id, target, zone);
    case 'release':
      return dropRelease(ws, drag.id, target, zone);
    case 'group':
      return dropGroup(ws, drag.id, target, zone);
  }
}

type DepTarget = Extract<Target, { type: 'dep' }>;

/** Die Paare „wartet auf“, die dieses Ablegen ergeben würde – leere Liste heißt: geht nicht. */
function depPairs(drag: Drag, target: DepTarget): { from: Task | Milestone; to: Task | Milestone }[] {
  const ws = useStore.getState().ws;
  if (!ws || (drag.kind !== 'task' && drag.kind !== 'milestone')) return [];
  const item = ws.task(target.item.id) ?? ws.milestone(target.item.id);
  if (!item) return [];

  return drag.ids
    .map((id) => (drag.kind === 'task' ? ws.task(id) : ws.milestone(id)))
    .filter((x): x is Task | Milestone => !!x)
    .map((x) => (target.dir === 'by' ? { from: item, to: x } : { from: x, to: item }))
    .filter((p) => canDepend(ws, p.from, p.to));
}

type DescTarget = Extract<Target, { type: 'desc' }>;

/**
 * Ein Bild aus der Galerie auf die Beschreibung: der Verweis kommt ans Ende des
 * Textes. Damit lässt sich eine Aufgabe auswählen, zum Reiter „Bilder“ wechseln
 * und von dort etwas hereinziehen – dafür bleibt die Auswahl beim Reiterwechsel
 * stehen.
 */
async function dropImage(drag: Drag, target: DescTarget): Promise<void> {
  const { images } = useStore.getState();
  const list = drag.ids.map((id) => images.find((b) => b.id === id)).filter((b) => !!b);
  await appendImages(target.kind, target.item, list);
}

async function dropDep(drag: Drag, target: DepTarget): Promise<void> {
  const store = useStore.getState();
  const pairs = depPairs(drag, target);
  if (!pairs.length) {
    store.say(tx('dnd.noDependencyComesFromThat'));
    return;
  }

  // Alles, was auf dasselbe wartet, in einem Schritt – sonst stolpern die Versionen.
  const byFrom = new Map<string, { from: Task | Milestone; to: string[] }>();
  for (const p of pairs) {
    const entry = byFrom.get(p.from.id) ?? { from: p.from, to: [] };
    entry.to.push(p.to.id);
    byFrom.set(p.from.id, entry);
  }

  const steps: Step[] = [...byFrom.values()].map(({ from, to }) => ({
    op: 'patch',
    kind: 'planned' in from ? 'milestone' : 'task',
    id: from.id,
    version: from.version,
    changes: { deps: [...new Set([...from.deps, ...to])] },
  }));

  const first = pairs[0] as { from: Task | Milestone; to: Task | Milestone };
  const name = (x: Task | Milestone): string => x.title || tx('dnd.untitled');
  await store.runSteps(steps, () =>
    pairs.length === 1
      ? tx('dnd.nowWaitsFor', name(first.from), name(first.to))
      : tx('dnd.dependenciesSet', pairs.length),
  );
}

const loose = { parentId: null, milestoneId: null, groupId: null };
const END = Number.MAX_SAFE_INTEGER;
const tasksWord = (n: number): string => `${n} ${n === 1 ? tx('dnd.task') : tx('dnd.tasks')}`;

async function dropTasks(ws: Workspace, drag: Drag, target: Target, zone: Zone): Promise<void> {
  const store = useStore.getState();
  // Stapelliste: das Ziel-Fach klappt auf (P3), die abgelegte Aufgabe ist danach
  // ausgewählt (P5) – bei mehreren bleibt die Auswahl, wie sie ist (A5).
  const stack = !!document.querySelector('.main .list.stl');
  if (stack && zone === 'into' && target.type === 'milestone') store.setCollapsed(target.milestone.id, false);
  if (stack && zone === 'into' && target.type === 'group') store.setCollapsed(target.row.id, false);
  if (stack && zone === 'into' && target.type === 'release') {
    store.setCollapsed(target.release.id, false);
    store.setCollapsed(relTasksId(target.release.id), false);
  }
  await dropTasksIn(ws, drag, target, zone);
  const inList = zone !== 'into' || ['milestone', 'group', 'empty', 'release'].includes(target.type);
  const now = useStore.getState().ws;
  const moved = now?.task(drag.id);
  if (stack && inList && drag.ids.length === 1 && moved) {
    store.clearMulti();
    store.select(drag.id);
  }
  // Gestempelt geht eine Aufgabe mit dem Release raus, auch wenn sie woanders liegt – sie bleibt dort stehen.
  if (now && moved && drag.ids.length === 1 && target.type !== 'release' && !moved.releaseId && inRelease(now, moved)) {
    const r = now.release(moved.releasedIn);
    if (r) store.say(tx('dnd.hasAlreadyBeenStartedAnd', moved.title, releaseLabel(r)));
  }
}

async function dropTasksIn(ws: Workspace, drag: Drag, target: Target, zone: Zone): Promise<void> {
  const store = useStore.getState();
  const t = ws.task(drag.id);
  if (!t) return;
  const many = drag.ids.length > 1;

  /** Eine Aufgabe oder die ganze Auswahl an dasselbe Ziel. */
  const move = (
    to: Record<string, unknown>,
    one?: (moved: Task | null, now: Workspace | null) => string,
    all?: (n: number, now: Workspace | null) => string,
  ): Promise<void> =>
    many
      ? store.bulk({ type: 'move', target: to }, (n) =>
          all ? all(n, useStore.getState().ws) : tx('dnd.movedCount', tasksWord(n)),
        )
      : store.moveTask(t.id, to, one);

  /** Wo die erste gezogene Aufgabe jetzt liegt – für die Meldung. */
  const whereNow = (now: Workspace | null): string => {
    const x = now?.task(t.id);
    return now && x ? whereLabel(now, x) : '';
  };

  if (zone === 'into') {
    switch (target.type) {
      case 'tab':
        if (target.view === 'archive') {
          if (many) {
            await store.bulk({ type: 'archive' }, (n) => tx('dnd.archivedCount', tasksWord(n)));
          } else await store.archiveItem('task', t.id);
          return;
        }
        if (target.view === 'plan') {
          if (!many) return toBacklog(t);
          return move(
            { ...loose, doc: false, index: END },
            undefined,
            (n) => tx('dnd.areNowInUnsorted', tasksWord(n)),
          );
        }
        if (target.view === 'design') {
          return move(
            { ...loose, doc: true, index: END },
            () => tx('dnd.isNowInTheDocumentation', t.title),
            (n) => tx('dnd.areNowInTheDocumentation', tasksWord(n)),
          );
        }
        return;

      case 'project': {
        const p = target.project;
        return move(
          { ...loose, doc: false, projectId: p.id, index: END },
          () => tx('dnd.movedToTheBacklogOf', p.name),
          (n) => tx('dnd.movedToTheBacklogOf2', tasksWord(n), p.name),
        );
      }

      case 'release': {
        const r = target.release;
        const side = sidequestsOf(ws, r.projectId)?.id ?? null;
        // Eine lose Wurzel bleibt in ihrer Gruppe, alles andere kommt zu den Nebenquests.
        const own = !t.parentId && !t.milestoneId && !t.doc && t.projectId === r.projectId;
        return move(
          {
            ...loose,
            groupId: !many && own ? t.groupId : side,
            projectId: r.projectId,
            doc: false,
            releaseId: r.id,
            index: END,
          },
          () => tx('dnd.nowBelongsTo', t.title, releaseLabel(r)),
          (n) => tx('dnd.nowBelongTo', tasksWord(n), releaseLabel(r)),
        );
      }

      case 'milestone':
      case 'group':
      case 'empty': {
        const dest =
          target.type === 'milestone'
            ? {
                projectId: target.milestone.projectId,
                place: { milestoneId: target.milestone.id } as Placement,
              }
            : { projectId: target.row.projectId, place: target.row.place };
        return move(
          {
            ...loose,
            milestoneId: dest.place.milestoneId ?? null,
            groupId: dest.place.groupId ?? null,
            projectId: dest.projectId,
            doc: false,
            // In eine Gruppe gezogen verlässt eine Aufgabe ihr Release.
            releaseId: null,
            index: many ? END : countIn(ws, dest.projectId, dest.place, t.id),
          },
          (_, now) => tx('dnd.nowIn', whereNow(now)),
          (n, now) => tx('dnd.areNowIn', tasksWord(n), whereNow(now)),
        );
      }
      default:
        return;
    }
  }

  if (target.type !== 'task') return;
  const onto = target.task;

  if (zone === 'child') {
    store.setCollapsed(onto.id, false);
    return move({ parentId: onto.id, index: ws.kids(onto.id).filter((k) => !drag.blocked.has(k.id)).length });
  }

  // Davor oder danach: Platz unter den künftigen Geschwistern, ohne die Gezogenen.
  const list = siblings(ws, onto).filter((x) => !drag.ids.includes(x.id));
  const at = list.indexOf(onto);
  if (at < 0) {
    store.say(tx('dnd.targetNotFound'));
    return;
  }
  // Neben einer Wurzel unter einem Release gehört sie danach auch dazu – sonst zu keinem.
  const rel = !onto.parentId && inRelease(ws, onto) ? (onto.releaseId ?? onto.releasedIn) : null;
  return move({
    ...container(onto),
    projectId: onto.projectId,
    // Neben einer Wurzel gilt auch deren Art: Doku-Seite oder Aufgabe.
    ...(onto.parentId ? {} : { doc: onto.doc, releaseId: rel }),
    index: at + (zone === 'after' ? 1 : 0),
  });
}

async function dropMilestone(ws: Workspace, id: string, target: Target, zone: Zone): Promise<void> {
  const store = useStore.getState();
  const m = ws.milestone(id);
  if (!m) return;

  if (zone === 'into' && target.type === 'tab') {
    if (target.view === 'archive') return store.archiveItem('milestone', id);
    return;
  }

  /** Zählt er nach dem Ablegen noch über eine Abhängigkeit zu einem Release? Dann sagen, warum. */
  const stillIn = (): void => {
    const now = useStore.getState().ws;
    const x = now?.milestone(id);
    const r = x && now?.releaseOf(x);
    if (r) store.say(tx('dnd.stillCountsTowardAMilestone', m.title, releaseLabel(r)));
  };

  // Auf einen Release-Kopf: hinein, hinter seinen letzten Milestone. Auf „Vorbereitete Milestones“: heraus.
  if (target.type === 'release' || target.type === 'drafts') {
    const r = target.type === 'release' ? target.release : null;
    const projectId = r ? r.projectId : (target as { projectId: string }).projectId;
    const extra: Record<string, unknown> = { releaseId: r?.id ?? null };
    if (m.projectId !== projectId) extra['projectId'] = projectId;
    if (r) {
      store.setCollapsed(r.id, false);
      const list = plannedMilestones(ws, projectId).filter((y) => y.id !== id);
      const last = ws.releaseMilestones(r.id).filter((y) => y.id !== id).at(-1);
      const at = last ? list.indexOf(last) + 1 : list.length;
      await store.runSteps(placeSteps('milestone', 'qorder', [...list, m], m, at, extra), () =>
        tx('dnd.nowBelongsTo', m.title, releaseLabel(r)),
      );
      return;
    }
    const list = draftMilestones(ws, projectId).filter((y) => y.id !== id);
    await store.runSteps(placeSteps('milestone', 'order', [...list, m], m, list.length, extra), null);
    stillIn();
    return;
  }
  if (target.type !== 'milestone') return;

  // Wie im Prototyp: der Milestone übernimmt das Projekt des Ziels – und dessen Release.
  const x = target.milestone;
  const key = x.planned ? 'qorder' : 'order';
  const list = (x.planned ? plannedMilestones : draftMilestones)(ws, x.projectId).filter(
    (y) => y.id !== id,
  );
  const toRelease = x.planned ? (ws.releaseOf(x)?.id ?? null) : null;
  const extra: Record<string, unknown> = {};
  if (m.projectId !== x.projectId) {
    extra['projectId'] = x.projectId;
    extra['releaseId'] = toRelease;
  } else if (toRelease !== (ws.releaseOf(m)?.id ?? null)) {
    extra['releaseId'] = toRelease;
  }
  const at = list.indexOf(x) + (zone === 'after' ? 1 : 0);
  await store.runSteps(placeSteps('milestone', key, [...list, m], m, at, extra), null);
  if (!toRelease) stillIn();
}

async function dropProject(ws: Workspace, id: string, target: Target, zone: Zone): Promise<void> {
  const p = ws.project(id);
  if (!p || target.type !== 'project') return;
  const store = useStore.getState();
  if (zone === 'into') return placeProject(p, target.project.id);
  const own = ownProjects(store);
  const list = own.filter((x) => x.id !== id);
  const at = list.findIndex((x) => x.id === target.project.id) + (zone === 'after' ? 1 : 0);
  const { parentId } = target.project;
  await store.runSteps(placeSteps('project', 'order', own, p, at, parentId === p.parentId ? {} : { parentId }), null);
}

/**
 * Releases stehen mit dem höchsten `order` zuoberst – „davor“ heißt also:
 * in der aufsteigenden Liste hinter das Ziel.
 */
async function dropRelease(ws: Workspace, id: string, target: Target, zone: Zone): Promise<void> {
  const r = ws.release(id);
  if (!r || target.type !== 'release' || target.release.projectId !== r.projectId) return;
  const all = ws.releases.filter((x) => x.projectId === r.projectId).sort((a, b) => a.order - b.order);
  const at = all.filter((x) => x.id !== id).indexOf(target.release) + (zone === 'before' ? 1 : 0);
  await useStore.getState().runSteps(placeSteps('release', 'order', all, r, at), null);
}

async function dropGroup(ws: Workspace, id: string, target: Target, zone: Zone): Promise<void> {
  const store = useStore.getState();
  const g = ws.group(id);
  const x = target.type === 'group' ? target.row.group : null;
  if (!g || !x) return;
  if (g.projectId !== x.projectId) {
    store.say(tx('dnd.groupsStayInTheirProject'));
    return;
  }
  const all = groupsOf(ws, g.projectId);
  const at = all.filter((y) => y.id !== id).indexOf(x) + (zone === 'after' ? 1 : 0);
  await store.runSteps(placeSteps('group', 'order', all, g, at), null);
}
