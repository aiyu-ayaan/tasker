import type { BulkAction } from '@shared/api.js';
import { projectTags } from '@shared/inherit.js';
import { TASK_STATUS, type Group, type Task } from '@shared/model.js';
import { draftMilestones, marksOf, groupsOf, plannedMilestones, sidequestsOf } from '@shared/outline.js';
import type { Workspace } from '@shared/workspace.js';
import { useStore } from '../store.js';
import { PRIO_LABEL, STATUS_LABEL } from './icons.js';
import { useMenu, type Menu, type MenuItem } from './Menu.js';
import { tx } from '../../shared/i18n/index.js';

/** „Unklar“ und „Blockiert“ werden nicht gesetzt – sie hängen an der Beschreibung (`- ?`, `!>`). */
const STATUSES = TASK_STATUS;
const PRIOS = [0, 1, 2, 3] as const;

/**
 * Die Leiste, die bei einer Mehrfachauswahl unten einschwebt – aus dem
 * Prototyp übernommen. Jeder Knopf öffnet ein Menü und schickt genau eine
 * Anfrage für die ganze Auswahl.
 */
export function BulkBar({ ws }: { ws: Workspace }) {
  const { multi, clearMulti, bulk } = useStore();
  const menu = useMenu();
  const n = multi.size;
  if (!n) return null;

  const tasks = [...multi].map((id) => ws.task(id)).filter((t): t is Task => !!t);
  const word = (k: number): string => (k === 1 ? tx('bulkBar.task') : tx('bulkBar.tasks'));
  const run = (action: BulkAction, what: string): void =>
    void bulk(action, (count) => `${count} ${word(count)}: ${what}`);

  return (
    <>
      <div className="bulk" role="toolbar" aria-label={tx('bulkBar.multiSelection')}>
        <span className="bulk-count">
          <b>{n}</b> {word(n)}{' '}{tx('bulkBar.selected')}
        </span>
        <span className="bulk-sep" />
        <Btn menu={menu} items={() => statusItems(tasks, run)}>
          {tx('bulkBar.status')}
        </Btn>
        <Btn menu={menu} items={() => prioItems(tasks, run)}>
          {tx('bulkBar.priority')}
        </Btn>
        <Btn menu={menu} items={() => markItems(ws, tasks, run)}>
          {tx('bulkBar.mark')}
        </Btn>
        <Btn menu={menu} items={() => labelItems(ws, tasks, run)}>
          {tx('bulkBar.labels')}
        </Btn>
        <Btn menu={menu} items={() => moveItems(ws, tasks, run)}>
          {tx('bulkBar.move')}
        </Btn>
        <span className="bulk-sep" />
        <button
          className="bulk-btn"
          title="A"
          onClick={() => void bulk({ type: 'archive' }, (c) => tx('bulkBar.archivedCount', c, word(c)))}
        >
          {tx('bulkBar.archive')}
        </button>
        <button
          className="bulk-btn danger-text"
          title={tx('bulkBar.del')}
          onClick={() =>
            void bulk({ type: 'trash' }, (c) => tx('bulkBar.movedToTrash', c, word(c)))
          }
        >
          {tx('bulkBar.trash')}
        </button>
        <button
          className="icon-btn bulk-close"
          title={tx('bulkBar.clearSelectionEsc')}
          aria-label={tx('bulkBar.clearSelection')}
          onClick={clearMulti}
        >
          ✕
        </button>
      </div>
      {menu.node}
    </>
  );
}

/**
 * Dasselbe als ein Menü – das bekommt der Rechtsklick auf eine ausgewählte
 * Zeile. Die Auswahl kommt hier aus dem Speicher, nicht aus Eigenschaften:
 * das Menü wird beim Öffnen gebaut, nicht beim Zeichnen.
 */
export function bulkMenu(ws: Workspace): MenuItem[] {
  const store = useStore.getState();
  const tasks = [...store.multi].map((id) => ws.task(id)).filter((t): t is Task => !!t);
  const word = (k: number): string => (k === 1 ? tx('bulkBar.task') : tx('bulkBar.tasks'));
  const run: Run = (action, what) =>
    void store.bulk(action, (count) => `${count} ${word(count)}: ${what}`);

  return [
    { head: tx('bulkBar.selected2', tasks.length) },
    { label: tx('bulkBar.status'), sub: statusItems(tasks, run) },
    { label: tx('bulkBar.priority'), sub: prioItems(tasks, run) },
    { label: tx('bulkBar.mark'), sub: markItems(ws, tasks, run) },
    { label: tx('bulkBar.labels'), sub: labelItems(ws, tasks, run) },
    { label: tx('bulkBar.moveTo'), sub: moveItems(ws, tasks, run) },
    { sep: true },
    {
      label: tx('bulkBar.archive'),
      onSelect: () => void store.bulk({ type: 'archive' }, (c) => tx('bulkBar.archivedCount', c, word(c))),
    },
    { label: tx('bulkBar.clearSelection'), onSelect: store.clearMulti },
    { sep: true },
    {
      label: tx('bulkBar.moveToTrash'),
      danger: true,
      onSelect: () =>
        void store.bulk({ type: 'trash' }, (c) => tx('bulkBar.movedToTrash', c, word(c))),
    },
    { label: tx('bulkBar.deletePermanently'), danger: true, onSelect: () => void store.destroyMulti() },
  ];
}

/**
 * Klick auf eine Zelle einer ausgewählten Zeile: das Menü gilt der ganzen
 * Auswahl, genau wie im Prototyp (`openCell` mit `bulkItems`).
 */
export function bulkCellMenu(ws: Workspace, kind: 'mark' | 'prio' | 'tags' | 'status'): MenuItem[] {
  const store = useStore.getState();
  const tasks = [...store.multi].map((id) => ws.task(id)).filter((t): t is Task => !!t);
  const word = (k: number): string => (k === 1 ? tx('bulkBar.task') : tx('bulkBar.tasks'));
  const run: Run = (action, what) =>
    void store.bulk(action, (count) => `${count} ${word(count)}: ${what}`);

  if (kind === 'prio') return prioItems(tasks, run);
  if (kind === 'status') return statusItems(tasks, run);
  if (kind === 'mark') return markItems(ws, tasks, run);
  return labelItems(ws, tasks, run);
}

function Btn({
  menu,
  items,
  children,
}: {
  menu: Menu;
  items: () => MenuItem[];
  children: React.ReactNode;
}) {
  return (
    <button
      className="bulk-btn"
      aria-haspopup="menu"
      onClick={(e) => menu.openAt(e.currentTarget, items(), e.detail === 0)}
    >
      {children}
    </button>
  );
}

/* --------------------------------------------------------------- Die Menüs */

type Run = (action: BulkAction, what: string) => void;

/** Das Häkchen steht nur, wenn die ganze Auswahl denselben Wert hat. */
const allSame = <T,>(tasks: Task[], read: (t: Task) => T, value: T): boolean =>
  tasks.length > 0 && tasks.every((t) => read(t) === value);

const statusItems = (tasks: Task[], run: Run): MenuItem[] =>
  STATUSES.map((s) => ({
    label: STATUS_LABEL[s],
    check: allSame(tasks, (t) => t.status, s),
    onSelect: () => run({ type: 'patch', changes: { status: s } }, tx('bulkBar.status2', STATUS_LABEL[s])),
  }));

const prioItems = (tasks: Task[], run: Run): MenuItem[] =>
  PRIOS.map((v) => ({
    label: v ? `P${v} · ${PRIO_LABEL[v]}` : tx('bulkBar.none'),
    check: allSame(tasks, (t) => t.prio, v),
    onSelect: () =>
      run({ type: 'patch', changes: { prio: v } }, tx('bulkBar.priority2', v ? PRIO_LABEL[v] : tx('bulkBar.noneLower'))),
  }));

/** Markierungen gehören einem Projekt – gemischte Auswahl kann das nicht. */
function markItems(ws: Workspace, tasks: Task[], run: Run): MenuItem[] {
  const projectIds = [...new Set(tasks.map((t) => t.projectId))];
  if (projectIds.length !== 1) {
    return [{ label: tx('bulkBar.onlyForTasksFromOne'), disabled: true }];
  }

  return [
    {
      label: tx('bulkBar.none'),
      check: allSame(tasks, (t) => t.markId, null),
      onSelect: () => run({ type: 'patch', changes: { markId: null } }, tx('bulkBar.markRemoved')),
    },
    ...marksOf(ws, projectIds[0] as string).map((k) => ({
      label: `${k.emoji} ${k.name}`,
      check: allSame(tasks, (t) => t.markId, k.id),
      onSelect: () =>
        run({ type: 'patch', changes: { markId: k.id } }, tx('bulkBar.mark2', k.emoji, k.name)),
    })),
  ];
}

function labelItems(ws: Workspace, tasks: Task[], run: Run): MenuItem[] {
  const all = projectTags(ws, tasks.map((t) => t.projectId));
  const present = [...new Set(tasks.flatMap((t) => t.tags))].sort();

  return [
    {
      label: tx('bulkBar.add'),
      sub: [
        {
          input: tx('bulkBar.newLabel'),
          onSubmit: (value) => {
            const tag = value.replace(/^#+/, '').trim();
            if (tag) void run({ type: 'tag', tag, add: true }, tx('bulkBar.labelAdded', tag));
          },
        },
        ...all.map((g) => ({
          label: `#${g}`,
          check: tasks.every((t) => t.tags.includes(g)),
          onSelect: () => run({ type: 'tag', tag: g, add: true }, tx('bulkBar.labelAdded', g)),
        })),
      ],
    },
    {
      label: tx('bulkBar.remove'),
      sub: present.length
        ? present.map((g) => ({
            label: `#${g}`,
            onSelect: () => run({ type: 'tag', tag: g, add: false }, tx('bulkBar.labelRemoved', g)),
          }))
        : [{ label: tx('bulkBar.noLabelsYet'), disabled: true }],
    },
  ];
}

/**
 * Die Ziele wie im Kontextmenü: Dokumentation, Backlog mit Unsortiert und den eigenen Gruppen, dann die Milestones. Ganz unten der
 * Weg in ein anderes Projekt, der immer im Unsortierten landet.
 */
function moveItems(ws: Workspace, tasks: Task[], run: Run): MenuItem[] {
  const projectIds = [...new Set(tasks.map((t) => t.projectId))];

  const toProject: MenuItem[] = ws.projects.map((p) => ({
    label: p.name,
    check: projectIds.length === 1 && projectIds[0] === p.id,
    onSelect: () =>
      run(
        {
          type: 'move',
          target: {
            parentId: null,
            milestoneId: null,
            groupId: null,
            doc: false,
            projectId: p.id,
          },
        },
        tx('bulkBar.movedToUnsorted', p.name),
      ),
  }));

  if (projectIds.length !== 1) {
    return [
      { head: tx('bulkBar.tasksFromSeveralProjects') },
      { label: tx('bulkBar.intoProjectBacklog'), sub: toProject },
    ];
  }

  const projectId = projectIds[0] as string;
  const to = (target: Record<string, unknown>, label: string): MenuItem => ({
    label,
    onSelect: () =>
      run({ type: 'move', target: { projectId, ...target } }, tx('bulkBar.movedTo', label)),
  });
  const loose = { parentId: null, milestoneId: null, groupId: null };

  const items: MenuItem[] = [
    { head: tx('bulkBar.documentation') },
    to({ ...loose, doc: true }, tx('bulkBar.documentation2')),
    { head: tx('bulkBar.backlog') },
    ...sidequestTarget(ws, projectId, (g) => to({ ...loose, groupId: g.id, doc: false }, `★ ${g.title || tx('bulkBar.sideQuests')}`)),
    to({ ...loose, doc: false }, tx('bulkBar.unsorted')),
    ...groupsOf(ws, projectId).map((g) =>
      to({ ...loose, groupId: g.id, doc: false }, g.title || tx('bulkBar.newGroup')),
    ),
  ];

  const milestones = (list: ReturnType<typeof plannedMilestones>, head: string): void => {
    if (!list.length) return;
    items.push({ head });
    for (const m of list)
      items.push(to({ milestoneId: m.id, doc: false }, `◆ ${m.title || tx('bulkBar.untitled')}`));
  };
  milestones(plannedMilestones(ws, projectId), tx('bulkBar.milestonesInThePlan'));
  milestones(draftMilestones(ws, projectId), tx('bulkBar.preparedMilestones'));

  items.push({ sep: true }, { label: tx('bulkBar.intoAnotherProject'), sub: toProject });
  return items;
}

/** Die Nebenquests als Ziel – gibt es sie (noch) nicht, fehlt der Eintrag. */
function sidequestTarget(ws: Workspace, projectId: string, item: (g: Group) => MenuItem): MenuItem[] {
  const g = sidequestsOf(ws, projectId);
  return g ? [item(g)] : [];
}
