import { convertibleItems } from '@shared/checklist.js';
import {
  isArchived,
  isDone,
  TASK_STATUS,
  NOTE_TYPES,
  type Group,
  type Milestone,
  type Prio,
  type Project,
  type Task,
} from '@shared/model.js';
import {
  marksOf,
  doneInContainer,
  draftMilestones,
  groupsOf,
  sidequestsOf,
  isCollapsed,
  isLooseRoot,
  plannedMilestones,
  type OutlineRow,
  type OutlineView,
} from '@shared/outline.js';
import { planRelease, releaseLabel, releaseStatus } from '@shared/release.js';
import { projectContent, switched } from '@shared/projectMode.js';
import type { Workspace } from '@shared/workspace.js';
import { roleIn, collapsedOf, useStore } from '../store.js';
import { useTabs } from '../tabs.js';
import { copyLink, makePrivate } from './Share.js';
import { NOTE_TYPE_LABEL } from './NewProject.js';
import {
  addAndEdit,
  addChild,
  addIn,
  addSibling,
  canMoveRow,
  moveProjectBy,
  moveRowBy,
  toBacklog, besideProject, ownProjects, placeProject } from './actions.js';
import { notePath } from '@shared/notes.js';
import { MS_STATUS, STATUS_LABEL } from './icons.js';
import type { MenuItem } from './Menu.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * Die Kontextmenüs einer einzelnen Zeile – aus dem Prototyp übernommen
 * (`taskMenu`, `docMenu`, `msMenu`, `grpMenu`). Für eine Mehrfachauswahl gilt
 * stattdessen `bulkMenu`.
 *
 * Die Menüs werden beim Öffnen gebaut und lesen den Speicher direkt: so zeigen
 * Häkchen und gesperrte Einträge immer den Stand von genau diesem Augenblick.
 */
export function rowMenu(ws: Workspace, row: OutlineRow): MenuItem[] {
  if (row.type === 'task') return ws.isDoc(row.task) ? docMenu(ws, row.task) : taskMenu(ws, row.task);
  if (row.type === 'milestone') return milestoneMenu(ws, row.milestone);
  if (row.type === 'group') return groupMenu(ws, row);
  return [];
}

const STATUSES = TASK_STATUS;
const PRIOS: Prio[] = [0, 1, 2, 3];

export function taskMenu(ws: Workspace, t: Task): MenuItem[] {
  const store = useStore.getState();
  const done = isDone(t);

  return [
    { label: tx('rowMenu.openDetails'), onSelect: () => store.select(t.id) },
    { label: tx('tabs.openInNewTab'), onSelect: () => useTabs.getState().openItem(t.id) },
    { label: tx('rowMenu.showGraph'), onSelect: () => store.openGraph({ projectId: t.projectId, focusId: t.id }) },
    { label: tx('rowMenu.rename'), kbd: 'F2', onSelect: () => store.edit(t.id) },
    {
      // Ohne Tastenkürzel: die Leertaste schaltet durch, sie setzt nichts direkt.
      label: done ? tx('rowMenu.markAsOpen') : tx('rowMenu.markAsDone'),
      onSelect: () => void store.patch('task', t.id, { status: done ? 'open' : 'done' }),
    },
    { label: tx('rowMenu.status'), sub: statusSub(t) },
    { label: tx('rowMenu.mark'), sub: markSub(ws, t) },
    { sep: true },
    { label: tx('rowMenu.newTaskBelow'), kbd: tx('rowMenu.enter'), onSelect: () => void addSibling(ws, t) },
    { label: tx('rowMenu.newSubtask'), kbd: tx('rowMenu.enter2'), onSelect: () => void addChild(t) },
    { sep: true },
    {
      label: tx('rowMenu.priority'),
      chips: PRIOS.map((v) => ({
        label: v ? `P${v}` : '–',
        on: t.prio === v,
        onSelect: () => void store.patch('task', t.id, { prio: v }),
      })),
    },
    { sep: true },
    { label: tx('rowMenu.moveTo'), sub: moveSub(ws, t) },
    { label: tx('rowMenu.toAnotherProject'), sub: taskProjectSub(ws, t) },
    { label: tx('rowMenu.toTheBacklog'), kbd: 'B', disabled: isLooseRoot(t), onSelect: () => void toBacklog(t) },
    { sep: true },
    { label: tx('rowMenu.duplicate'), onSelect: () => void store.duplicateTask(t.id) },
    {
      // Nur mit Unteraufgaben – sie werden die Aufgaben des Milestones.
      label: tx('rowMenu.convertToMilestone'),
      disabled: ws.kids(t.id).length === 0,
      onSelect: () => void store.convertToMilestone(t.id),
    },
    {
      // Jede offene Checkbox der Beschreibung wird eine Unteraufgabe.
      label: tx('rowMenu.checkboxesToSubtasks'),
      disabled: convertibleItems(t.desc).length === 0,
      onSelect: () => void store.checklistToSubtasks(t.id),
    },
    { label: tx('rowMenu.archive'), kbd: 'A', onSelect: () => void store.archiveItem('task', t.id) },
    { sep: true },
    {
      label: tx('rowMenu.moveToTrash'),
      kbd: tx('rowMenu.del'),
      danger: true,
      onSelect: () => void store.remove('task', t.id),
    },
    {
      label: tx('rowMenu.deletePermanently'),
      danger: true,
      onSelect: () => void store.destroy('task', t.id),
    },
  ];
}

/** Eine Dokumentationsseite kennt weder Status noch Priorität. */
export function docMenu(ws: Workspace, t: Task): MenuItem[] {
  const store = useStore.getState();
  return [
    { label: tx('rowMenu.openDetails'), onSelect: () => store.select(t.id) },
    { label: tx('tabs.openInNewTab'), onSelect: () => useTabs.getState().openItem(t.id) },
    { label: tx('rowMenu.rename'), kbd: 'F2', onSelect: () => store.edit(t.id) },
    { sep: true },
    { label: tx('rowMenu.newPageBelow'), kbd: tx('rowMenu.enter'), onSelect: () => void addSibling(ws, t) },
    { label: tx('rowMenu.newSubpage'), kbd: tx('rowMenu.enter2'), onSelect: () => void addChild(t) },
    { sep: true },
    { label: tx('rowMenu.moveTo'), sub: moveSub(ws, t) },
    { label: tx('rowMenu.toAnotherProject'), sub: taskProjectSub(ws, t, { doc: true }) },
    { sep: true },
    { label: tx('rowMenu.duplicate'), onSelect: () => void store.duplicateTask(t.id) },
    { label: tx('rowMenu.archive'), kbd: 'A', onSelect: () => void store.archiveItem('task', t.id) },
    { sep: true },
    {
      label: tx('rowMenu.moveToTrash'),
      kbd: tx('rowMenu.del'),
      danger: true,
      onSelect: () => void store.remove('task', t.id),
    },
    {
      label: tx('rowMenu.deletePermanently'),
      danger: true,
      onSelect: () => void store.destroy('task', t.id),
    },
  ];
}

export function milestoneMenu(ws: Workspace, m: Milestone): MenuItem[] {
  const store = useStore.getState();
  const collapsed = !!collapsedOf(store)[m.id];
  const donePending = doneInContainer(ws, m.projectId, { milestoneId: m.id });

  return [
    { label: tx('rowMenu.openDetails'), onSelect: () => store.select(m.id) },
    { label: tx('tabs.openInNewTab'), onSelect: () => useTabs.getState().openItem(m.id) },
    { label: tx('rowMenu.showGraph'), onSelect: () => store.openGraph({ projectId: m.projectId, focusId: m.id }) },
    { label: tx('rowMenu.rename'), kbd: 'F2', onSelect: () => store.edit(m.id) },
    {
      label: tx('rowMenu.newTaskInside'),
      kbd: tx('rowMenu.enter'),
      onSelect: () => void addIn(m.projectId, { milestoneId: m.id }),
    },
    { sep: true },
    {
      label: tx('rowMenu.status'),
      sub: (['open', 'progress', 'done'] as const).map((s) => ({
        label: MS_STATUS[s],
        check: m.status === s,
        onSelect: () => void store.setMilestoneStatus(m.id, s),
      })),
    },
    {
      label: tx('rowMenu.moveUp'),
      disabled: !canMoveRow(ws, m, -1),
      onSelect: () => void moveRowBy(ws, m, -1),
    },
    {
      label: tx('rowMenu.moveDown'),
      disabled: !canMoveRow(ws, m, 1),
      onSelect: () => void moveRowBy(ws, m, 1),
    },
    { label: tx('rowMenu.release'), sub: releaseSub(ws, m) },
    {
      label: tx('rowMenu.toAnotherProject'),
      sub: ws.projects.map((p) => ({
        label: p.name,
        check: p.id === m.projectId,
        onSelect: () => {
          if (p.id === m.projectId) return;
          // Der Milestone nimmt seine Aufgaben mit; das erledigt der Server.
          void store.patch('milestone', m.id, { projectId: p.id });
        },
      })),
    },
    {
      label: collapsed ? tx('rowMenu.expand') : tx('rowMenu.collapse'),
      kbd: collapsed ? '→' : '←',
      onSelect: () => store.setCollapsed(m.id, !collapsed),
    },
    { sep: true },
    {
      label: tx('rowMenu.archiveFinishedTasks'),
      disabled: !donePending.length,
      onSelect: () => void archiveTasks(donePending),
    },
    {
      // Die Aufgaben des Milestones werden Unteraufgaben des Tasks.
      label: tx('rowMenu.convertToTask'),
      onSelect: () => void store.convertToTask(m.id),
    },
    {
      label: tx('rowMenu.archiveMilestone'),
      kbd: 'A',
      onSelect: () => void store.archiveItem('milestone', m.id),
    },
    { sep: true },
    {
      label: tx('rowMenu.moveToTrash'),
      kbd: tx('rowMenu.del'),
      danger: true,
      onSelect: () => void store.remove('milestone', m.id),
    },
    {
      label: tx('rowMenu.deletePermanently'),
      danger: true,
      onSelect: () => void store.destroy('milestone', m.id),
    },
  ];
}

/** Gruppen und „Unsortiert“ – zwei Varianten, wie im Prototyp. */
export function groupMenu(ws: Workspace, row: Extract<OutlineRow, { type: 'group' }>): MenuItem[] {
  const store = useStore.getState();
  const collapsed = isCollapsed(collapsedOf(store), row.id, !row.tasks.length);
  const donePending = doneInContainer(ws, row.projectId, row.place);

  const common: MenuItem[] = [
    {
      label: collapsed ? tx('rowMenu.expand') : tx('rowMenu.collapse'),
      onSelect: () => store.setCollapsed(row.id, !collapsed),
    },
    {
      label: tx('rowMenu.archiveFinished'),
      disabled: !donePending.length,
      onSelect: () => void archiveTasks(donePending),
    },
  ];

  if (!row.group) {
    return [
      { label: tx('rowMenu.newTaskHere'), onSelect: () => void addIn(row.projectId, row.place) },
      ...common,
      { sep: true },
      { label: tx('rowMenu.newGroup'), onSelect: () => void newGroup(row.projectId) },
    ];
  }

  const g: Group = row.group;
  return [
    { label: tx('rowMenu.newTaskInThisGroup'), onSelect: () => void addIn(row.projectId, row.place) },
    { label: tx('rowMenu.rename'), onSelect: () => store.edit(g.id) },
    {
      label: tx('rowMenu.moveUp'),
      disabled: !canMoveRow(ws, g, -1),
      onSelect: () => void moveRowBy(ws, g, -1),
    },
    {
      label: tx('rowMenu.moveDown'),
      disabled: !canMoveRow(ws, g, 1),
      onSelect: () => void moveRowBy(ws, g, 1),
    },
    ...common,
    { sep: true },
    { label: tx('rowMenu.newGroup'), onSelect: () => void newGroup(row.projectId) },
    { label: tx('rowMenu.deleteGroup'), danger: true, onSelect: () => void store.remove('group', g.id) },
  ];
}

/**
 * Rechtsklick auf die freie Fläche der Liste: anlegen, was in diese Ansicht
 * gehört – dieselben Wege wie die Knöpfe im Kopf und in den Abschnitten.
 */
export function listMenu(view: OutlineView, projectId: string): MenuItem[] {
  const store = useStore.getState();
  const milestone = (releaseId: string | null): MenuItem => ({
    label: tx('rowMenu.newMilestone'),
    onSelect: () =>
      void store.addMilestone('', { releaseId, projectId }).then((id) => id && store.edit(id, true)),
  });

  if (view === 'plan') {
    // Im Plan steht nur, was zu einem Release gehört.
    const release = store.ws ? planRelease(store.ws, projectId) : null;
    return release ? [milestone(release.id)] : [{ head: tx('rowMenu.createAReleaseFirst') }];
  }
  return [
    { label: tx('rowMenu.newTask'), onSelect: () => void addIn(projectId, {}) },
    { sep: true },
    milestone(null),
    { label: tx('rowMenu.newGroup'), onSelect: () => void newGroup(projectId) },
  ];
}

/** Die Farben des Prototyps (`PROJECT_COLORS`) mit ihren Namen. */
export const PROJECT_COLORS: [string, string][] = [
  ['#2A6B5A', tx('rowMenu.firGreen')],
  ['#3F63A8', tx('rowMenu.blue')],
  ['#A8651A', tx('rowMenu.ochre')],
  ['#7A4FA0', tx('rowMenu.violet')],
  ['#B04A6A', tx('rowMenu.berry')],
  ['#3E8A8A', tx('rowMenu.teal')],
  ['#6B7A2A', tx('rowMenu.olive')],
  ['#8A5A44', tx('rowMenu.brown')],
];

const PROJECT_ICONS = ['📁', '🚀', '💻', '📱', '🌐', '🎮', '🎨', '🧪', '🌱', '🏠', '📚', '⭐'];

/** Choosing an emoji for a page or project: twelve at hand, all others by search, or none. */
export const iconItems = (icons: string[], current: string, set: (icon: string) => void): MenuItem[] => [
  ...[icons.slice(0, 6), icons.slice(6)].map((row, i) => ({
    label: i ? '' : tx('notes.icon'),
    chips: row.map((e) => ({ label: e, on: current === e, onSelect: () => set(e) })),
  })),
  { emoji: current, onPick: set },
  ...(current ? [{ label: tx('notes.removeIcon'), onSelect: () => set('') }] : []),
];

/** „⋯“ und Rechtsklick an einem Projekt in der Seitenleiste – `projMenu` im Prototyp. */
export function projectMenu(ws: Workspace, p: Project): MenuItem[] {
  const store = useStore.getState();
  const beside = besideProject(p);
  const i = beside.findIndex((x) => x.id === p.id);
  // Not under itself, nor under what sits below it.
  const above = ownProjects(store).filter((x) => !notePath(ws.projects, x.id).some((y) => y.id === p.id));
  const last = ws.projects.length <= 1;
  const has = store.boot ? projectContent(store.boot, p.id) : { tasks: false, notes: false };

  const role = roleIn(store, p.id);
  const me = store.me;
  if (role !== 'owner') {
    return [
      { label: tx('rowMenu.open'), onSelect: () => store.setScope(p.id) },
      { label: tx('share.copyLink'), onSelect: () => void copyLink(p.id) },
      { sep: true },
      { label: tx('share.leave'), danger: true, disabled: !me || !!ws.project(p.parentId), onSelect: () => void store.leave(p.id) },
    ];
  }

  return [
    { label: tx('rowMenu.open'), onSelect: () => store.setScope(p.id) },
    { label: tx('tabs.openInNewTab'), onSelect: () => useTabs.getState().openProject(p.id) },
    {
      label: tx('rowMenu.newSubproject'),
      onSelect: () => void store.addProject(tx('rowMenu.subprojectName'), { mode: p.mode, noteTypes: p.noteTypes }, p.id).then((id) => id && store.setEditProject(id)),
    },
    ...(store.local ? [] : [{ label: tx('share.menu'), onSelect: () => store.setSharing(p.id) }]),
    ...(store.boot?.shared.includes(p.id) ? [{ label: tx('share.makePrivate'), danger: true, onSelect: () => void makePrivate(p.id).catch((e: Error) => store.say(e.message)) }] : []),
    // With copies on GitHub it is on their page. Without, what is encrypted still has to be reached, and what lies in it.
    ...(notePath(ws.projects, p.id).some((x) => x.sealed) && !store.github?.on ? [{ label: tx('sealing.menu'), onSelect: () => store.showEncryption(p.id) }] : []),
    ...(store.github?.on ? [{ label: tx('githubUi.menu'), onSelect: () => store.showGithub(p.id) }] : []),
    { label: tx('rowMenu.rename'), kbd: tx('rowMenu.doubleClick'), onSelect: () => store.setEditProject(p.id) },
    // Im selben Dialog steht das Titelbild des Projekts.
    { label: tx('rowMenu.marksCoverImage'), onSelect: () => store.openMarks(p.id) },
    {
      label: tx('rowMenu.icon'),
      sub: [
        // An emoji chosen now has to show, so the picture before it goes.
        ...iconItems(PROJECT_ICONS, p.iconImageId ? '' : p.icon, (icon) => void store.patch('project', p.id, { icon, ...(p.iconImageId ? { iconImageId: null } : {}) })),
        { label: tx('rowMenu.iconImage'), check: !!p.iconImageId, onSelect: () => store.openMarks(p.id) },
        ...(p.iconImageId ? [{ label: tx('cards.removeIconImage'), onSelect: () => void store.patch('project', p.id, { iconImageId: null }) }] : []),
      ],
    },
    {
      label: tx('rowMenu.colour'),
      sub: PROJECT_COLORS.map(([color, name]) => ({
        label: name,
        check: p.color.toLowerCase() === color.toLowerCase(),
        onSelect: () => void store.patch('project', p.id, { color }),
      })),
    },
    {
      label: tx('modePick.projectFor'),
      // A half that has something in it stays – it would show anyway.
      sub: [
        ...(['tasks', 'notes'] as const).map((part) => {
          const mode = switched(p.mode, part, has);
          return { label: tx(part === 'tasks' ? 'modePick.tasks' : 'modePick.pages'), check: p.mode === 'both' || p.mode === part, disabled: !mode, onSelect: () => void (mode && store.patch('project', p.id, { mode })) };
        }),
        ...(p.mode === 'tasks' && !has.notes
          ? []
          : [{ head: tx('modePick.pages') }, ...NOTE_TYPES.map((t) => ({ label: NOTE_TYPE_LABEL[t], check: p.noteTypes === t, onSelect: () => void store.patch('project', p.id, { noteTypes: t }) }))]),
      ],
    },
    { sep: true },
    { label: tx('rowMenu.moveUp'), disabled: i <= 0, onSelect: () => void moveProjectBy(p, -1) },
    {
      label: tx('rowMenu.moveDown'),
      disabled: i >= beside.length - 1,
      onSelect: () => void moveProjectBy(p, 1),
    },
    {
      label: tx('rowMenu.moveUnder'),
      disabled: !above.length && !p.parentId,
      sub: [
        { label: tx('rowMenu.topLevel'), check: !p.parentId, onSelect: () => void placeProject(p, null) },
        ...above.map((x) => ({ label: x.name, check: p.parentId === x.id, onSelect: () => void placeProject(p, x.id) })),
      ],
    },
    { sep: true },
    {
      label: tx('rowMenu.newTaskInThePlan'),
      disabled: p.mode === 'notes' && !has.tasks,
      onSelect: () => {
        store.setScope(p.id);
        store.setView('plan');
        void addIn(p.id, {});
      },
    },
    { sep: true },
    {
      label: tx('rowMenu.moveProjectToTrash'),
      danger: true,
      disabled: last,
      onSelect: () => void store.trashProject(p.id),
    },
    {
      label: tx('rowMenu.deleteProjectPermanently'),
      danger: true,
      disabled: last,
      onSelect: () => void store.trashProject(p.id, true),
    },
  ];
}

/* ------------------------------------------------------------- Untermenüs */

export const statusSub = (t: Task): MenuItem[] =>
  STATUSES.map((s) => ({
    label: STATUS_LABEL[s],
    check: t.status === s,
    onSelect: () => void useStore.getState().patch('task', t.id, { status: s }),
  }));

/** Zu welchem Release ein Milestone gehört – oder gleich ein neues daraus. */
export function releaseSub(ws: Workspace, m: Milestone): MenuItem[] {
  const store = useStore.getState();
  const releases = ws.releases
    .filter((r) => r.projectId === m.projectId && (r.id === m.releaseId || (!isArchived(r) && releaseStatus(ws, r) !== 'released')))
    .sort((a, b) => a.order - b.order);
  return [
    {
      label: tx('rowMenu.noRelease'),
      check: !m.releaseId,
      onSelect: () => void store.patch('milestone', m.id, { releaseId: null }),
    },
    ...releases.map((r) => ({
      label: releaseLabel(r),
      check: r.id === m.releaseId,
      onSelect: () => void store.patch('milestone', m.id, { releaseId: r.id }),
    })),
    { sep: true },
    { label: tx('rowMenu.createNewReleaseFromIt'), onSelect: () => void store.releaseFromMilestone(m.id) },
  ];
}

export function markSub(ws: Workspace, t: Task): MenuItem[] {
  const store = useStore.getState();
  return [
    {
      label: tx('rowMenu.none'),
      check: !t.markId,
      onSelect: () => void store.patch('task', t.id, { markId: null }),
    },
    ...marksOf(ws, t.projectId).map((k) => ({
      label: `${k.emoji} ${k.name}`,
      check: t.markId === k.id,
      onSelect: () => void store.patch('task', t.id, { markId: k.id }),
    })),
    { sep: true },
    // Die Markierungen gehören zum Projekt der Aufgabe, auch unter „Alle Projekte“.
    { label: tx('rowMenu.manageMarks'), onSelect: () => store.openMarks(t.projectId) },
  ];
}

/**
 * Die Ziele innerhalb des Projekts: Dokumentation, Backlog mit Unsortiert und den eigenen Gruppen, dann die
 * Milestones. Das Häkchen steht beim Behälter, in dem die Aufgabe schon liegt.
 */
function moveSub(ws: Workspace, t: Task): MenuItem[] {
  const store = useStore.getState();
  const projectId = t.projectId;
  const loose = { parentId: null, milestoneId: null, groupId: null };
  // Eine Unteraufgabe liegt in keinem Behälter – dann passt nirgends ein Haken.
  const here = t.parentId ? null : keyOf(t);

  const to = (target: Record<string, unknown>, label: string): MenuItem => ({
    label,
    check: here === keyOf(target),
    onSelect: () => {
      if (here === keyOf(target)) return;
      void store.moveTask(t.id, { projectId, ...target, index: Number.MAX_SAFE_INTEGER });
    },
  });

  const items: MenuItem[] = [
    { head: tx('rowMenu.documentation') },
    to({ ...loose, doc: true }, tx('rowMenu.documentation2')),
    { head: tx('rowMenu.backlog') },
    ...sidequestTarget(ws, projectId, (g) => to({ ...loose, groupId: g.id, doc: false }, `★ ${g.title || tx('rowMenu.sideQuests')}`)),
    to({ ...loose, doc: false }, tx('rowMenu.unsorted')),
    ...groupsOf(ws, projectId).map((g) =>
      to({ ...loose, groupId: g.id, doc: false }, g.title || tx('rowMenu.newGroup')),
    ),
  ];

  const milestones = (list: Milestone[], head: string): void => {
    if (!list.length) return;
    items.push({ head });
    for (const m of list) {
      items.push(to({ ...loose, milestoneId: m.id, doc: false }, `◆ ${m.title || tx('rowMenu.untitled')}`));
    }
  };
  milestones(plannedMilestones(ws, projectId), tx('rowMenu.milestonesInThePlan'));
  milestones(draftMilestones(ws, projectId), tx('rowMenu.preparedMilestones'));

  return items;
}

/** `M` an einer Aufgabe – `propMenu(x, 'loc')` im Prototyp. */
export function locationMenu(ws: Workspace, t: Task): MenuItem[] {
  return [
    ...moveSub(ws, t),
    { sep: true },
    { label: tx('rowMenu.underATask'), sub: underSub(ws, t) },
    { label: tx('rowMenu.toAnotherProject'), sub: taskProjectSub(ws, t) },
  ];
}

/**
 * Alle Aufgaben des Projekts als Baum, eingerückt nach Tiefe. Die Aufgabe
 * selbst fehlt und mit ihr ihr ganzer Unterbaum – dort hinein ginge es nicht.
 */
function underSub(ws: Workspace, t: Task): MenuItem[] {
  const store = useStore.getState();
  const out: MenuItem[] = [];
  const walk = (x: Task, depth: number): void => {
    if (x.id === t.id) return;
    out.push({
      label: '   '.repeat(depth) + (x.title || tx('rowMenu.untitled')),
      check: t.parentId === x.id,
      onSelect: () => {
        if (t.parentId === x.id) return;
        store.setCollapsed(x.id, false);
        void store.moveTask(t.id, { parentId: x.id, index: Number.MAX_SAFE_INTEGER });
      },
    });
    for (const k of ws.kids(x.id)) walk(k, depth + 1);
  };
  for (const r of ws.tasks) {
    if (r.projectId === t.projectId && !r.parentId && ws.isActive(r)) walk(r, 0);
  }
  return out.length ? out : [{ label: tx('rowMenu.noMatchingTasks'), disabled: true }];
}

/** „In anderes Projekt“: die Aufgabe landet dort im Backlog, eine Seite in der Doku. */
function taskProjectSub(ws: Workspace, t: Task, o: { doc?: boolean } = {}): MenuItem[] {
  const store = useStore.getState();
  return ws.projects.map((p) => ({
    label: p.name,
    check: p.id === t.projectId,
    onSelect: () => {
      if (p.id === t.projectId) return;
      void store.moveTask(t.id, {
        parentId: null,
        milestoneId: null,
        groupId: null,
        doc: !!o.doc,
        projectId: p.id,
        index: Number.MAX_SAFE_INTEGER,
      });
    },
  }));
}

/* ----------------------------------------------------------------- Hilfen */

/** Ein Behälter als Zeichenkette, damit sich Ziel und Ist vergleichen lassen. */
const keyOf = (t: { doc?: unknown; milestoneId?: unknown; groupId?: unknown }): string =>
  t.doc ? 'doc' : t.milestoneId ? `m:${String(t.milestoneId)}` : t.groupId ? `g:${String(t.groupId)}` : 'u';

/** Mehrere Aufgaben in einem Zug archivieren – ein Eintrag im Rücknahme-Stapel. */
const archiveTasks = (tasks: Task[]): Promise<void> =>
  useStore.getState().runSteps(
    tasks.map((t) => ({ op: 'archive' as const, kind: 'task' as const, id: t.id })),
    (n) => tx('rowMenu.archivedCount', n, n === 1 ? tx('rowMenu.task') : tx('rowMenu.tasks')),
  );

/** „Neue Gruppe“: leer anlegen und gleich den Namen tippen, wie im Prototyp. */
async function newGroup(projectId: string): Promise<void> {
  const store = useStore.getState();
  const id = await store.addGroup('', projectId);
  if (id) store.edit(id, true);
}

/** Die Nebenquests als Ziel – gibt es sie (noch) nicht, fehlt der Eintrag. */
function sidequestTarget(ws: Workspace, projectId: string, item: (g: Group) => MenuItem): MenuItem[] {
  const g = sidequestsOf(ws, projectId);
  return g ? [item(g)] : [];
}
