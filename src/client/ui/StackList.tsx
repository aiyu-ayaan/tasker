import { useLayoutEffect, useRef } from 'react';
import { LazyRows } from './LazyRows.js';
import { inheritedBlock, ownBlockers } from '@shared/blocking.js';
import { checklist } from '@shared/checklist.js';
import { effectiveTags, inheritedTagLabel } from '@shared/inherit.js';
import { isArchived, isDone, type Milestone, type Release, type Status, type Task } from '@shared/model.js';
import {
  activeReleases,
  CHIP_PREP,
  CHIP_SIDE,
  draftMilestones,
  groupsOf,
  groupTasks,
  inRelease,
  isCollapsed,
  sidequestsOf,
  unsortedId,
  unsortedTasks,
  type OutlineRow,
  type OutlineView,
} from '@shared/outline.js';
import type { Note } from '@shared/model.js';
import { notesByRef } from '@shared/notes.js';
import { implicitStatus, implicitWhy, ownImplicit } from '@shared/parentStatus.js';
import { openQuestions } from '@shared/questions.js';
import { allDone, doneCount, milestoneStats, statusSegments, total, type Segment } from '@shared/progress.js';
import type { Schedule, ScheduledMilestone } from '@shared/schedule.js';
import { familyColors } from '@shared/family.js';
import { RELEASE_STATUS_LABEL, releaseStats, releaseStatus } from '@shared/release.js';
import type { Workspace } from '@shared/workspace.js';
import './stacklist.css';
import { useStore } from '../store.js';
import { addChild, addIn } from './actions.js';
import { cellMenu, type CellKind } from './cellMenu.js';
import { tagHue } from './colors.js';
import { dragSource, dropTarget, useDragging, useZone } from './dnd.js';
import {
  CHECK_ICON,
  CHEVRON_DOWN,
  DEFAULT_MARK,
  GRAPH_ICON,
  LOCK_ICON,
  PrioIcon,
  SegBar,
  statusMark,
  STATUS_LABEL,
} from './icons.js';
import type { Menu } from './Menu.js';
import { formatDay, formatWeeks, GroupTitle, openIn, SectionAction } from './outlineParts.js';
import { rowMenu } from './rowMenu.js';
import { DrawingBadge, TitleEdit } from './rows.js';
import { PageBadge } from './PageLinks.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * Die Stapelliste für Plan und Backlog (Entwurf `mockups/tabelle`, Verhaltensliste
 * VERHALTEN.md): jeder Milestone und jede Gruppe ist ein Fach, ein Milestone hat ein
 * Kopfband, eine oberste Aufgabe mit Unteraufgaben ist ein Stapel in Familienfarbe.
 *
 * Gezeichnet wird aus derselben Zeilenfolge wie Tastatur und Auswahl (`outline`);
 * hier wird sie nur zu Fächern und Stapeln geschachtelt. Die Regeln stehen unter
 * `.stl` in `stacklist.css`, mit den Klassennamen des Entwurfs.
 */

type TaskLine = Extract<OutlineRow, { type: 'task' }>;
type EmptyLine = Extract<OutlineRow, { type: 'empty' }>;
type GroupLine = Extract<OutlineRow, { type: 'group' }>;
type MsLine = Extract<OutlineRow, { type: 'milestone' }>;
type RelLine = Extract<OutlineRow, { type: 'release' }>;
type RelTasksLine = Extract<OutlineRow, { type: 'reltasks' }>;
type Head = MsLine | GroupLine | RelTasksLine | null;

type BoxBlock = { kind: 'box'; key: string; head: Head; tasks: TaskLine[]; empty: EmptyLine | null };
type Block =
  | { kind: 'row'; row: Extract<OutlineRow, { type: 'project' | 'section' | 'hint' }> }
  | BoxBlock
  /** Ein Release umschließt die Fächer seiner Milestones und seiner Aufgaben. */
  | { kind: 'release'; key: string; row: RelLine; boxes: BoxBlock[] };

/** Die flache Zeilenfolge als Fächer: Kopf (Milestone, Gruppe oder keiner) und Inhalt. */
function blocks(rows: OutlineRow[]): Block[] {
  const out: Block[] = [];
  let box: BoxBlock | null = null;
  let rel: Extract<Block, { kind: 'release' }> | null = null;
  for (const r of rows) {
    if (r.type === 'task' || r.type === 'empty') {
      if (!box) {
        box = { kind: 'box', key: `box:${r.id}`, head: null, tasks: [], empty: null };
        out.push(box);
      }
      if (r.type === 'task') box.tasks.push(r);
      else box.empty = r;
      continue;
    }
    if (r.type === 'release') {
      rel = { kind: 'release', key: r.id, row: r, boxes: [] };
      out.push(rel);
      box = null;
      continue;
    }
    if (r.type === 'milestone' || r.type === 'group' || r.type === 'reltasks') {
      box = { kind: 'box', key: r.id, head: r, tasks: [], empty: null };
      if (rel && r.type !== 'group') rel.boxes.push(box);
      else out.push(box);
      continue;
    }
    rel = null;
    out.push({ kind: 'row', row: r });
    // Die Nebenquests sind Überschrift und ein Fach ohne Kopf zugleich.
    box = r.type === 'section' && r.id.startsWith('sec:sidequests:')
      ? { kind: 'box', key: `side:${r.id}`, head: null, tasks: [], empty: null }
      : null;
    if (box) out.push(box);
  }
  return out;
}

type Node = { row: TaskLine; kids: Node[] };

/** Die sichtbaren Aufgaben eines Fachs als Baum (nach `depth`). */
function tree(rows: TaskLine[]): Node[] {
  const roots: Node[] = [];
  const stack: { depth: number; kids: Node[] }[] = [{ depth: -Infinity, kids: roots }];
  for (const row of rows) {
    while ((stack.at(-1) as { depth: number }).depth >= row.depth) stack.pop();
    const node: Node = { row, kids: [] };
    (stack.at(-1) as { kids: Node[] }).kids.push(node);
    stack.push({ depth: row.depth, kids: node.kids });
  }
  return roots;
}

/** So many rows are drawn or left out together. */
const PART = 20;

/** Stacks in parts of about equal length. shortcut: one stack stays whole, split it if tasks with hundreds of subtasks come up. */
function parts(nodes: Node[]): { nodes: Node[]; ids: string[] }[] {
  const out: { nodes: Node[]; ids: string[] }[] = [];
  const collect = (n: Node, ids: string[]): void => {
    ids.push(n.row.id);
    for (const k of n.kids) collect(k, ids);
  };
  for (const n of nodes) {
    let last = out.at(-1);
    if (!last || last.ids.length >= PART) out.push((last = { nodes: [], ids: [] }));
    last.nodes.push(n);
    collect(n, last.ids);
  }
  return out;
}

const NO_NOTES: Note[] = [];

type Ctx = {
  ws: Workspace;
  menu: Menu;
  shown: Record<string, boolean>;
  fam: Map<string, string>;
  /** The pages that name a task or milestone, by its number. */
  pages: Map<number, Note[]>;
  toggle: (id: string, empty?: boolean) => void;
  /** Archivierte Releases zeigen – der Link an der Überschrift „Releases“. */
  archived: { on: boolean; toggle: () => void };
};

export function StackList({
  ws,
  view,
  rows,
  menu,
  shown,
  plan,
  archivedReleases = false,
  onArchivedReleases = () => undefined,
}: {
  ws: Workspace;
  view: OutlineView;
  rows: OutlineRow[];
  menu: Menu;
  /** Der Klappzustand, wie er gezeigt wird (mit Falten, siehe `shownCollapsed`). */
  shown: Record<string, boolean>;
  plan: Schedule | null;
  archivedReleases?: boolean;
  onArchivedReleases?: () => void;
}) {
  const { setCollapsed } = useStore.getState();
  const pages = notesByRef(useStore((s) => s.boot?.notes) ?? NO_NOTES);
  const fam = new Map<string, string>();
  for (const pid of new Set(ws.projects.map((p) => p.id))) {
    for (const [k, v] of familyColors(ws, pid)) fam.set(k, v);
  }
  const ctx: Ctx = {
    ws,
    menu,
    shown,
    fam,
    pages,
    // Geklappt wird gegen das, was dasteht – auch gegen eine Faltung.
    toggle: (id, empty = false) => setCollapsed(id, !isCollapsed(shown, id, empty)),
    archived: { on: archivedReleases, toggle: onArchivedReleases },
  };

  // Wie hoch der klebende Kopf jedes Fachs ist: Zeilen, die ins Bild gescrollt werden,
  // halten so viel Abstand nach oben, dass sie nicht darunter verschwinden (T1).
  // Erst danach rückt eine neu ausgewählte Zeile ins Bild – der Inspektor, der mit der
  // Auswahl aufgeht, macht die Liste schmaler und die Kopfbänder dabei oft höher.
  const sheet = useRef<HTMLDivElement>(null);
  const selected = useStore((s) => s.selected);
  const shownSel = useRef<string | null>(null);
  useLayoutEffect(() => {
    // Read everything first: writing in between makes the browser lay out the page again for every box.
    const boxes = [...(sheet.current?.querySelectorAll<HTMLElement>('.box') ?? [])].map(
      (box) => [box, `${box.querySelector<HTMLElement>(':scope > .band, :scope > .ghead')?.offsetHeight ?? 0}px`] as const,
    );
    for (const [box, height] of boxes) {
      if (box.style.getPropertyValue('--headh') !== height) box.style.setProperty('--headh', height);
    }
    if (selected === shownSel.current) return;
    shownSel.current = selected;
    if (selected) sheet.current?.querySelector(`[data-row="${CSS.escape(selected)}"]`)?.scrollIntoView({ block: 'nearest' });
  });

  const list = blocks(rows);
  if (!list.length) {
    return (
      <div className="sheet">
        <div className="box">
          <div className="empty-drop">{view === 'plan' ? tx('stackList.nothingPlannedYet') : tx('stackList.empty')}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="sheet" ref={sheet}>
      {list.map((b) => {
        if (b.kind === 'box') return <Box key={b.key} ctx={ctx} block={b} plan={plan} />;
        if (b.kind === 'release') return <RelGroup key={b.key} ctx={ctx} block={b} plan={plan} />;
        const r = b.row;
        if (r.type === 'project') {
          return (
            <div key={r.id} className="sec phead">
              <span className="dot" style={{ background: r.project.color }} aria-hidden="true" />
              <span>{r.project.name}</span>
              <i />
            </div>
          );
        }
        if (r.type === 'hint') {
          return (
            <div key={r.id} className="box">
              <div className="empty-drop">{r.text}</div>
            </div>
          );
        }
        const side = r.id.startsWith('sec:sidequests:');
        const g = side ? r.place?.groupId : null;
        return <Section key={r.id} ctx={ctx} row={r} side={side} groupId={g ?? null} />;
      })}
    </div>
  );
}

/**
 * Abschnittsüberschrift. „Vorbereitete Milestones“ nimmt Milestones auf – dorthin
 * gezogen verlässt einer sein Release.
 */
function Section({
  ctx,
  row,
  side,
  groupId,
}: {
  ctx: Ctx;
  row: Extract<OutlineRow, { type: 'section' }>;
  side: boolean;
  groupId: string | null;
}) {
  const { ws } = ctx;
  const drafts = row.action === 'add-draft-milestone';
  const archived =
    row.action === 'add-release'
      ? ws.releases.filter((r) => r.projectId === row.projectId && isArchived(r)).length
      : 0;
  const target = drafts ? ({ type: 'drafts', projectId: row.projectId } as const) : null;
  const zone = useZone(target);
  return (
    <div className={`sec ${zone ? 'dz-into' : ''}`} {...(target ? dropTarget(target) : {})}>
      {groupId ? <GroupTitle id={groupId} title={row.title} /> : <span>{row.title}</span>}
      {side && groupId && (
        <span className="n">{openIn(ws, groupTasks(ws, groupId).filter((t) => !inRelease(ws, t)))}{' '}{tx('stackList.open')}</span>
      )}
      <i />
      {archived > 0 && (
        <button className="linkish" onClick={ctx.archived.toggle}>
          {ctx.archived.on ? tx('stackList.hideArchived') : tx('stackList.archived', archived)}
        </button>
      )}
      <SectionAction row={row} />
    </div>
  );
}

/* ---------------------------------------------------------------- Release */

/**
 * Ein Release mit seinen Milestones und Aufgaben (Wunsch des Nutzers, 20.12.2026):
 * der Kopf zeigt Version, Stand und Prognose, alles Weitere – Kanäle, Changelog –
 * steht im Inspektor.
 */
function RelGroup({ ctx, block, plan }: { ctx: Ctx; block: Extract<Block, { kind: 'release' }>; plan: Schedule | null }) {
  const r = block.row.release;
  const open = !isCollapsed(ctx.shown, r.id);
  const target = { type: 'release', release: r } as const;
  const zone = useZone(target);
  return (
    <section className={['rel', open ? '' : 'closed', zone === 'into' ? 'dz-on' : ''].filter(Boolean).join(' ')}>
      <RelHead ctx={ctx} r={r} open={open} plan={plan} />
      {open && (
        <div className="rel-body">
          {block.boxes.map((b) => (
            <Box key={b.key} ctx={ctx} block={b} plan={plan} />
          ))}
          {!block.boxes.length && (
            <div className="box">
              <div className="empty-drop" {...dropTarget(target)}>
                {tx('stackList.emptyDragMilestonesOrSide')}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function RelHead({ ctx, r, open, plan }: { ctx: Ctx; r: Release; open: boolean; plan: Schedule | null }) {
  const { ws } = ctx;
  const { selected, multi, select, clearMulti, addMilestone, edit, editing, settings } = useStore();
  const status = releaseStatus(ws, r);
  const stats = releaseStats(ws, r);
  const stages = ws.releaseStages(r.id);
  const published = stages.filter((s) => s.doneAt).length;
  const target = { type: 'release', release: r } as const;
  const zone = useZone(target);
  const dragging = useDragging(r.id);
  // Die Prognose: das späteste Ende seiner Milestones im Zeitplan.
  const lines = ws
    .releaseMilestones(r.id)
    .map((m) => plan?.byId.get(m.id))
    .filter((x): x is ScheduledMilestone => !!x && !x.isDone);
  const end = lines.length ? Math.max(...lines.map((x) => (x.late ? Math.max(x.end, x.forecastEnd) : x.end))) : null;
  const late = lines.some((x) => x.late);
  const pct = stats.total ? (stats.done / stats.total) * 100 : 0;

  return (
    <div
      data-row={r.id}
      className={[
        'rhead',
        `rs-${status}`,
        isArchived(r) ? 'gone' : '',
        selected === r.id && !multi.size ? 'sel' : '',
        dragging ? 'dragging' : '',
        zone && zone !== 'into' ? `dz-${zone}` : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={() => {
        clearMulti();
        select(r.id);
      }}
      {...dragSource('release', r.id, !editing)}
      {...dropTarget(target)}
    >
      <span className="r-star">✦</span>
      <Chev open={open} onToggle={() => ctx.toggle(r.id)} />
      <span className="r-ver">{r.name || tx('stackList.noVersion')}</span>
      {r.title && <span className="r-title">{r.title}</span>}
      <span className={`r-status s-${status}`}>
        {isArchived(r) ? tx('stackList.archived2') : ''}
        {RELEASE_STATUS_LABEL[status]}
      </span>
      {stages.length > 0 && (status === 'ready' || published > 0) && (
        <span className="r-stages" title={stages.map((s) => `${s.doneAt ? '✓' : '○'} ${s.name}`).join('\n')}>
          {published}/{stages.length}{' '}{tx('stackList.channels')}
        </span>
      )}
      {end !== null && status !== 'released' && (
        <span
          className={`eta ${late ? 'late' : ''}`}
          title={late ? tx('stackList.aMilestoneIsPastIts') : tx('stackList.forecastAtTasksPerWeek', settings.velocity)}
        >
          {tx('stackList.to')}{' '}{formatWeeks(end)}
          {late ? ' ⚠' : ''}
        </span>
      )}
      <span className="spacer" />
      <button
        className="row-add"
        title={tx('stackList.createMilestoneInThisRelease')}
        aria-label={tx('stackList.createMilestone')}
        onClick={(e) => {
          e.stopPropagation();
          void addMilestone('', { projectId: r.projectId, releaseId: r.id }).then((id) => id && edit(id, true));
        }}
      >
        ＋
      </button>
      <span className="mbar r-bar" title={tx('stackList.ofTasksDone', stats.done, stats.total)}>
        <i style={{ width: `${pct}%` }} />
      </span>
      <span className="r-num">
        <b>{stats.done}</b>/{stats.total}
      </span>
    </div>
  );
}

/** Kopf des Fachs mit den Aufgaben, die mit dem Release rausgehen. */
function RelTasksHead({ ctx, row, open }: { ctx: Ctx; row: RelTasksLine; open: boolean }) {
  const { ws } = ctx;
  const target = { type: 'release', release: row.release } as const;
  const toggle = (): void => ctx.toggle(row.id);
  const segs: Segment[] = leavesOf(ws, row.tasks).map((t) => ({ kind: 'task', status: t.status }));
  return (
    <div
      data-row={row.id}
      className="ghead rt"
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('input, textarea, button')) return;
        toggle();
      }}
      {...dropTarget(target)}
    >
      <span className="g-lead">
        <span className="tray">★</span>
      </span>
      <Chev open={open} onToggle={toggle} />
      <span className="g-title">{tx('stackList.tasks')}</span>
      <span className="g-n">{openIn(ws, row.tasks)}{' '}{tx('stackList.open')}</span>
      <span className="hintline">{tx('stackList.pulledInOnesCountBonus')}</span>
      <span className="spacer" />
      <SegBar segments={segs} />
    </div>
  );
}

/* ---------------------------------------------------------------- Fach */

function Box({ ctx, block, plan }: { ctx: Ctx; block: BoxBlock; plan: Schedule | null }) {
  const { head } = block;
  const emptyGroup = head?.type === 'group' && !head.tasks.length;
  const open = head ? !isCollapsed(ctx.shown, head.id, emptyGroup) : true;
  const headTarget =
    head?.type === 'milestone'
      ? ({ type: 'milestone', milestone: head.milestone } as const)
      : head?.type === 'group'
        ? ({ type: 'group', row: head } as const)
        : head?.type === 'reltasks'
          ? ({ type: 'release', release: head.release } as const)
          : null;
  const headZone = useZone(headTarget);
  const emptyZone = useZone(block.empty ? { type: 'empty', row: block.empty } : null);
  const into = headZone === 'into' || !!emptyZone;
  const inbox = head?.type === 'group' && !head.group;

  return (
    <section className={['box', open ? '' : 'closed', inbox ? 'inbox' : '', into ? 'dz-on' : ''].filter(Boolean).join(' ')}>
      {head?.type === 'milestone' && (
        <Band ctx={ctx} m={head.milestone} open={open} line={plan?.byId.get(head.id) ?? null} />
      )}
      {head?.type === 'group' && <GroupHead ctx={ctx} row={head} open={open} />}
      {head?.type === 'reltasks' && <RelTasksHead ctx={ctx} row={head} open={open} />}
      {open && (
        <div className="rows">
          {parts(tree(block.tasks)).map((p, i) => (
            <LazyRows key={i} ids={p.ids}>
              {() =>
                p.nodes.map((n) => (
                  <Stack key={n.row.id} ctx={ctx} node={n} d={0} fam={ctx.ws.kids(n.row.id).length ? (ctx.fam.get(n.row.id) ?? null) : null} />
                ))
              }
            </LazyRows>
          ))}
          {block.empty && <EmptyFach row={block.empty} />}
        </div>
      )}
    </section>
  );
}

/** Leeres Fach (R8): hierher ziehen oder gleich anlegen. */
function EmptyFach({ row }: { row: EmptyLine }) {
  return (
    <div className="empty-drop" {...dropTarget({ type: 'empty', row })}>
      {tx('stackList.emptyDragHereOr')}{' '}
      <button className="linkish" onClick={() => void addIn(row.projectId, row.place)}>
        {tx('stackList.createTask')}
      </button>
    </div>
  );
}

/* ---------------------------------------------------------------- Kopfband */

const TRAY_ICON = (
  <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2 9.5l2-6h8l2 6V13H2z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    <path d="M2 9.5h3.6l.8 1.6h3.2l.8-1.6H14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
  </svg>
);

function Chev({ open, none = false, onToggle }: { open: boolean; none?: boolean; onToggle?: () => void }) {
  return (
    <button
      className={`chev ${none ? 'none' : open ? '' : 'shut'}`}
      tabIndex={-1}
      aria-label={open ? tx('stackList.collapse') : tx('stackList.expand')}
      onClick={(e) => {
        e.stopPropagation();
        onToggle?.();
      }}
    >
      {CHEVRON_DOWN}
    </button>
  );
}

/** Die Blätter unter diesen Wurzeln – für Legende (D3) und den Balken im Fachkopf (G2). */
function leavesOf(ws: Workspace, roots: Task[]): Task[] {
  const out: Task[] = [];
  const walk = (t: Task): void => {
    const kids = ws.countedKids(t.id);
    if (kids.length) kids.forEach(walk);
    else out.push(t);
  };
  roots.forEach(walk);
  return out;
}

const locked = (ws: Workspace, t: Task): boolean => {
  if (isDone(t)) return false;
  const inh = inheritedBlock(ws, t);
  return ownBlockers(ws, t).length > 0 || inh.deps.length > 0;
};

function Band({
  ctx,
  m,
  open,
  line,
}: {
  ctx: Ctx;
  m: Milestone;
  open: boolean;
  line: ScheduledMilestone | null;
}) {
  const { ws } = ctx;
  const { selected, multi, select, clearMulti, editing, edit, settings, setMilestoneStatus, archiveItem, openGraph } =
    useStore();
  const stats = milestoneStats(ws, m);
  const leaves = leavesOf(ws, ws.msCounted(m));
  const prog = leaves.filter((l) => l.status === 'progress').length;
  const ready = leaves.filter((l) => l.status === 'ready').length;
  const lockedN = leaves.filter((l) => locked(ws, l)).length;
  const cl = checklist(m.desc);
  const asks = openQuestions(m.desc);
  const release = ws.releaseOf(m);
  const waiting = m.deps.map((id) => ws.milestone(id)).filter((x): x is Milestone => !!x && x.status !== 'done');
  const target = { type: 'milestone', milestone: m } as const;
  const zone = useZone(target);
  const dragging = useDragging(m.id);
  const progress = m.status === 'progress';

  return (
    <div
      data-row={m.id}
      className={[
        'band',
        m.planned ? '' : 'prepared',
        selected === m.id && !multi.size ? 'sel' : '',
        dragging ? 'dragging' : '',
        zone && zone !== 'into' ? `dz-${zone}` : '',
      ]
        .filter(Boolean)
        .join(' ')}
      // Ein Klick wählt den Milestone aus (W2), nur der Pfeil klappt.
      onClick={() => {
        clearMulti();
        select(m.id);
      }}
      {...dragSource('milestone', m.id, !editing)}
      {...dropTarget(target)}
    >
      <span className="b-dia">◆</span>
      <Chev open={open} onToggle={() => ctx.toggle(m.id)} />
      <div className="b-main">
        <div className="b-l1">
          {editing === m.id ? (
            <TitleEdit kind="milestone" id={m.id} title={m.title} />
          ) : (
            <span className="b-title" onDoubleClick={() => edit(m.id)}>
              {m.title || <em>{tx('stackList.newMilestone')}</em>}
            </span>
          )}
          {cl.total > 0 && (
            <span
              className={`clb ${cl.done === cl.total ? 'full' : ''}`}
              title={tx('stackList.checklistInTheDescriptionOf', cl.done, cl.total)}
            >
              {CHECK_ICON}
              {cl.done}/{cl.total}
            </span>
          )}
          {asks.length > 0 && !stats.isDone && (
            <span
              className="qb"
              title={tx('stackList.inTheDescription', asks.length === 1 ? tx('stackList.openQuestion') : tx('stackList.openQuestions', asks.length), asks.map((q) => `? ${q.text}`).join('\n'))}
            >
              ?{asks.length > 1 ? asks.length : ''}
            </span>
          )}
          <button
            className="ib"
            title={tx('stackList.showGraph')}
            aria-label={tx('stackList.showGraph')}
            onClick={(e) => {
              e.stopPropagation();
              openGraph({ projectId: m.projectId, focusId: m.id });
            }}
          >
            {GRAPH_ICON}
          </button>
          <DrawingBadge ownerId={m.id} />
          <PageBadge pages={ctx.pages.get(m.ref)} menu={ctx.menu} />
          {/* Unter seinem Release steht er ohnehin – der Hinweis nur, wenn er über eine Abhängigkeit mitzählt. */}
          {release && !m.releaseId && (
            <span
              className="relchip"
              title={
                m.releaseId
                  ? tx('stackList.belongsToRelease', release.name || release.title)
                  : tx('stackList.countsTowardReleaseAMilestone', release.name || release.title)
              }
            >
              ✦ {release.name || release.title || tx('stackList.release')}
            </span>
          )}
          {waiting.length > 0 && (
            <span className="lockb" title={tx('stackList.waitingFor', waiting.map((x) => x.title).join(', '))}>
              {LOCK_ICON}
            </span>
          )}
          {stats.isDone ? (
            <>
              <span className="stpill done">{tx('stackList.done')}</span>
              {m.endDate && <span className="eta">{formatDay(new Date(m.endDate))}</span>}
              <button
                className="btn tiny"
                onClick={(e) => {
                  e.stopPropagation();
                  void archiveItem('milestone', m.id);
                }}
              >
                {tx('stackList.archive')}
              </button>
            </>
          ) : (
            <>
              {!m.planned && <span className="stpill">{tx('stackList.prepared')}</span>}
              {progress && <span className="stpill progress">{tx('stackList.inProgress')}</span>}
              {progress && m.startDate && (
                <span className="eta" title={tx('stackList.startedOn', m.startDate)}>
                  {tx('stackList.since')}{' '}{formatDay(new Date(m.startDate))}
                </span>
              )}
              {stats.tasksDone ? (
                <button
                  className="btn tiny"
                  title={tx('stackList.allTasksAreDone')}
                  onClick={(e) => {
                    e.stopPropagation();
                    void setMilestoneStatus(m.id, 'done');
                  }}
                >
                  {tx('stackList.markAsDone')}
                </button>
              ) : (
                m.planned &&
                line &&
                (stats.open > 0 || line.fixedEnd) && (
                  <span
                    className={`eta ${line.late ? 'late' : ''}`}
                    title={
                      line.late
                        ? tx('stackList.forecastIsPastTheEnd', formatWeeks(line.forecastEnd))
                        : tx('stackList.forecastAtTasksPerWeek', settings.velocity)
                    }
                  >
                    {tx('stackList.to')}{' '}{line.fixedEnd && m.endDate ? formatDay(new Date(m.endDate)) : formatWeeks(line.end)}
                    {line.late ? ' ⚠' : ''}
                  </span>
                )
              )}
            </>
          )}
          <span className="spacer" />
          <button
            className="row-add"
            title={tx('stackList.createTaskInThisMilestone')}
            aria-label={tx('stackList.createTask2')}
            onClick={(e) => {
              e.stopPropagation();
              void addIn(m.projectId, { milestoneId: m.id });
            }}
          >
            ＋
          </button>
          {/* Legende und Balken stehen in der Zeile des Titels – der Kopf bleibt einzeilig. */}
          <span className="legend">
            {stats.done > 0 && <Legend color="var(--ok)" text={tx('common.countDone', stats.done)} />}
            {prog > 0 && <Legend color="var(--info)" text={tx('stackList.inProgress2', prog)} />}
            {ready > 0 && (
              <Legend color="color-mix(in srgb, var(--accent) 60%, transparent)" text={tx('stackList.countReady', ready)} />
            )}
            {lockedN > 0 && <Legend color="var(--p1)" text={tx('stackList.countLocked', lockedN)} />}
          </span>
        </div>
      </div>
      <SegBar segments={statusSegments(ws, m)} className="big" />
      <div className="b-num" title={tx('stackList.ofTasksDone', stats.done, stats.total)}>
        <b>{stats.done}</b>/{stats.total}
      </div>
    </div>
  );
}

const Legend = ({ color, text }: { color: string; text: string }) => (
  <span>
    <i style={{ background: color }} />
    {text}
  </span>
);

/* ---------------------------------------------------------------- Fachkopf */

function GroupHead({ ctx, row, open }: { ctx: Ctx; row: GroupLine; open: boolean }) {
  const { ws } = ctx;
  const { editing, edit, remove } = useStore();
  const { group } = row;
  const target = { type: 'group', row } as const;
  const zone = useZone(target);
  const dragging = useDragging(group?.id ?? row.id);
  const toggle = (): void => ctx.toggle(row.id, !row.tasks.length);
  const segs: Segment[] = leavesOf(ws, row.tasks).map((t) => ({ kind: 'task', status: t.status }));

  return (
    <div
      data-row={row.id}
      className={['ghead', dragging ? 'dragging' : '', zone && zone !== 'into' ? `dz-${zone}` : ''].filter(Boolean).join(' ')}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('input, textarea, button')) return;
        toggle();
      }}
      {...dragSource('group', group?.id ?? row.id, !!group && !editing)}
      {...dropTarget(target)}
    >
      <span className="g-lead">{!group && <span className="tray">{TRAY_ICON}</span>}</span>
      <Chev open={open} onToggle={toggle} />
      {group && editing === group.id ? (
        <TitleEdit kind="group" id={group.id} title={group.title} />
      ) : (
        <span className="g-title" {...(group ? { onDoubleClick: () => edit(group.id) } : {})}>
          {row.title}
        </span>
      )}
      <span className="g-n">{openIn(ws, row.tasks)}{' '}{tx('stackList.open')}</span>
      {!group && <span className="hintline">{tx('stackList.newlyCreatedSortHere')}</span>}
      <span className="spacer" />
      <SegBar segments={segs} />
      <button
        className="row-add"
        title={tx('stackList.createTaskInThisGroup')}
        aria-label={tx('stackList.createTask2')}
        onClick={() => void addIn(row.projectId, row.place)}
      >
        ＋
      </button>
      {group && (
        <>
          <button className="row-add" title={tx('stackList.rename')} aria-label={tx('stackList.rename')} onClick={() => edit(group.id)}>
            ✎
          </button>
          <button
            className="row-add"
            title={tx('stackList.deleteGroup')}
            aria-label={tx('stackList.deleteGroup')}
            onClick={() => void remove('group', group.id)}
          >
            ✕
          </button>
        </>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- Stapel und Zeile */

/**
 * Jede aufgeklappte Elternaufgabe umschließt ihre Unteraufgaben: das ergibt auf
 * jeder Ebene dieselbe Führungslinie (S4); der oberste Stapel trägt zusätzlich
 * den Streifen in der Familienfarbe (S2).
 */
function Stack({ ctx, node, d, fam }: { ctx: Ctx; node: Node; d: number; fam: string | null }) {
  const t = node.row.task;
  const par = ctx.ws.kids(t.id).length > 0;
  const open = par && !isCollapsed(ctx.shown, t.id);
  const folded = par && !open && allDone(ctx.ws, t);
  const row = <StackRow ctx={ctx} line={node.row} d={d} fam={fam} par={par} open={open} folded={folded} />;
  if (!par || (!open && d > 0)) return row;
  const style = { '--d': d, '--fam': fam ?? 'transparent' } as React.CSSProperties;
  return (
    <div className={['stk', d === 0 ? 'top' : '', node.kids.length ? 'o' : ''].filter(Boolean).join(' ')} style={style}>
      {row}
      {node.kids.map((k) => (
        <Stack key={k.row.id} ctx={ctx} node={k} d={d + 1} fam={fam} />
      ))}
    </div>
  );
}

function StackRow({
  ctx,
  line,
  d,
  fam,
  par,
  open,
  folded,
}: {
  ctx: Ctx;
  line: TaskLine;
  d: number;
  fam: string | null;
  par: boolean;
  open: boolean;
  folded: boolean;
}) {
  const { ws, menu } = ctx;
  const task = line.task;
  const { selected, select, editing, edit, multi, toggleMulti, rangeMulti, clearMulti } = useStore();
  const target = { type: 'task', task } as const;
  const zone = useZone(target);
  const dragging = useDragging(task.id);
  const mark = ws.mark(task.markId);
  const implicit = implicitStatus(ws, task);
  const shownStatus = implicit ?? task.status;
  const why = implicitWhy(task, implicit);
  const inherited = implicit && !ownImplicit(task, implicit);
  const cl = checklist(task.desc);
  const counted = ws.countedKids(task.id).length > 0;

  // Klick auf eine Zelle öffnet ihr Menü darunter, statt die Zeile auszuwählen.
  const cell =
    (kind: CellKind) =>
    (e: React.MouseEvent<HTMLElement>): void => {
      // Mit Strg oder Umschalt gilt der Klick der Mehrfachauswahl der Zeile (A1).
      if (e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.stopPropagation();
      menu.openAt(e.currentTarget, cellMenu(kind, task.id));
    };

  return (
    <div
      data-row={task.id}
      className={[
        'r',
        `st-${task.status}`,
        d === 0 ? 'root' : '',
        par ? 'par' : '',
        fam ? 'in-stack' : '',
        isDone(task) ? 'done' : '',
        folded ? 'fold' : '',
        multi.has(task.id) ? 'multi' : '',
        selected === task.id && !multi.size ? 'sel' : '',
        editing === task.id ? 'editing' : '',
        dragging ? 'dragging' : '',
        zone ? `dz-${zone}` : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{ '--d': d, '--fam': fam ?? 'transparent' } as React.CSSProperties}
      onClick={(e) => {
        // Strg wählt einzeln dazu, Umschalt den Bereich – sonst gilt nur diese Zeile.
        // Solange ein Namensfeld offen ist, gilt beides nicht (A1).
        if ((e.ctrlKey || e.metaKey) && !editing) toggleMulti(task.id);
        else if (e.shiftKey && !editing) rangeMulti(task.id);
        else {
          clearMulti();
          select(task.id);
        }
      }}
      {...dragSource('task', task.id, editing !== task.id)}
      {...dropTarget(target)}
    >
      <span className="g">
        <span
          className="mk cell"
          role="button"
          tabIndex={-1}
          title={tx('stackList.clickToChange', mark ? mark.name : tx('stackList.taskNoMarkOfIts'))}
          onClick={cell('mark')}
        >
          {mark ? mark.emoji : DEFAULT_MARK.emoji}
        </span>
        <span className={`pr cell p${task.prio}`} role="button" tabIndex={-1} onClick={cell('prio')}>
          <PrioIcon prio={task.prio} cell />
        </span>
      </span>

      <div className="tt">
        <Chev open={open} none={!par} onToggle={() => ctx.toggle(task.id)} />
        <span
          className={`sd st-${shownStatus} ${inherited ? 'imp' : ''}`}
          role="button"
          tabIndex={-1}
          title={tx('stackList.clickChooseStatusSpaceNext', STATUS_LABEL[task.status], why ? ` · ${why}` : '')}
          aria-label={tx('stackList.statusChoose', STATUS_LABEL[task.status], why ? `, ${why}` : '')}
          // Klick wählt die Zeile aus und öffnet die Statusauswahl darunter (C2);
          // mit Strg oder Umschalt gilt der Klick der Mehrfachauswahl der Zeile.
          onClick={(e) => {
            if (e.ctrlKey || e.metaKey || e.shiftKey) return;
            e.stopPropagation();
            if (!multi.has(task.id)) {
              clearMulti();
              select(task.id);
            }
            menu.openAt(e.currentTarget, cellMenu('status', task.id));
          }}
        >
          {statusMark(shownStatus)}
        </span>
        {editing === task.id ? (
          <TitleEdit kind="task" id={task.id} title={task.title} boxed />
        ) : (
          <span className="title" onDoubleClick={() => edit(task.id)}>
            {task.title || <em>{tx('stackList.untitled')}</em>}
          </span>
        )}
        <span className="badges">
          {cl.total > 0 && (
            <span
              className={`clb ${cl.done === cl.total ? 'full' : ''}`}
              title={tx('stackList.checklistInTheDescriptionOf', cl.done, cl.total)}
            >
              {CHECK_ICON}
              {cl.done}/{cl.total}
            </span>
          )}
          <DrawingBadge ownerId={task.id} />
          <PageBadge pages={ctx.pages.get(task.ref)} menu={menu} />
          <Lock ws={ws} task={task} />
          {d === 0 && !task.releaseId && task.releasedIn && inRelease(ws, task) && (
            <span
              className="bonusb"
              title={tx('stackList.bonusShipsWithTheRelease')}
            >
              {tx('stackList.bonus')}
            </span>
          )}
        </span>
        {folded && <span className="fold-n">· {total(ws, task)}{' '}{tx('stackList.done2')}</span>}
        <span className="acts">
          <button
            title={tx('stackList.createSubtaskEnter')}
            onClick={(e) => {
              e.stopPropagation();
              void addChild(task);
            }}
          >
            {tx('stackList.sub')}
          </button>
          <button
            title={tx('stackList.moreActions')}
            onClick={(e) => {
              e.stopPropagation();
              menu.openAt(e.currentTarget, rowMenu(ws, line));
            }}
          >
            ⋯
          </button>
        </span>
      </div>

      <TagCell ws={ws} task={task} onClick={cell('tags')} />
      <div className="c stand">
        {counted && (
          <span className="cnt" title={tx('stackList.ofTasksDone', doneCount(ws, task), total(ws, task))}>
            {doneCount(ws, task)}/{total(ws, task)}
          </span>
        )}
        {(counted || cl.total > 0) && <SegBar segments={statusSegments(ws, task)} />}
      </div>
    </div>
  );
}

/** Schloss (D6): ab zwei offenen Voraussetzungen mit Zahl, nur geerbt blass. */
function Lock({ ws, task }: { ws: Workspace; task: Task }) {
  const own = ownBlockers(ws, task);
  const inherited = inheritedBlock(ws, task);
  const reasons = [
    own.length ? tx('stackList.blockedBy', own.map((b) => b.title).join(', ')) : '',
    ...inherited.deps.map((x) => tx('stackList.inheritedFrom', x.via.title, x.blocker.title)),
    inherited.statusVia ? tx('stackList.isBlocked', inherited.statusVia.title) : '',
  ].filter(Boolean);
  if (!reasons.length) return null;
  return (
    <span className={`lockb ${own.length ? '' : 'inh'}`} title={reasons.join('\n')}>
      {LOCK_ICON}
      {own.length > 1 ? own.length : ''}
    </span>
  );
}

type CellClick = (e: React.MouseEvent<HTMLElement>) => void;

function TagCell({ ws, task, onClick }: { ws: Workspace; task: Task; onClick: CellClick }) {
  const tags = effectiveTags(ws, task);
  return (
    <div
      className="c tags cell"
      role="button"
      tabIndex={-1}
      title={tags.extra.length ? tx('stackList.fadedLabelsComeFromThe') : tx('stackList.changeLabels')}
      onClick={onClick}
    >
      {tags.own.map((tag) => (
        <span key={tag} className="tag" style={{ '--h': tagHue(tag) } as React.CSSProperties}>
          {tag}
        </span>
      ))}
      {tags.extra.map((x) => (
        <span
          key={x.tag}
          className="tag inh"
          style={{ '--h': tagHue(x.tag) } as React.CSSProperties}
          title={inheritedTagLabel(x)}
        >
          {x.tag}
        </span>
      ))}
      {!tags.own.length && !tags.extra.length && <span className="add">{tx('stackList.label')}</span>}
    </div>
  );
}

/* ---------------------------------------------------------------- Filterleiste */

/** Die Chips der Filterleiste (F2, F3) – leer heißt „Alle“. */
export function StackBar({
  ws,
  view,
  projectId,
  chips,
  onChips,
}: {
  ws: Workspace;
  view: 'plan';
  /** Null bei „Alle Projekte“: dann nur „Alle“ (W7). */
  projectId: string | null;
  chips: ReadonlySet<string>;
  onChips: (next: Set<string>) => void;
}) {
  const flip = (id: string): void => {
    const next = new Set(chips);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChips(next);
  };
  const chip = (id: string, label: string, extra: React.ReactNode, dia = ''): React.ReactNode => (
    <button key={id} className={`fchip ${chips.has(id) ? 'on' : ''}`} onClick={() => flip(id)}>
      {dia && <span className="dia">{dia}</span>}
      {label}
      {extra}
    </button>
  );
  const parts: React.ReactNode[] = [];
  if (projectId && view === 'plan') {
    // Je Release ein Chip, dann die Abschnitte darunter (F3).
    for (const r of activeReleases(ws, projectId)) {
      const s = releaseStats(ws, r);
      parts.push(
        chip(
          r.id,
          r.name || r.title || tx('stackList.noVersion'),
          <>
            <span className="mbar">
              <i style={{ width: `${s.total ? (s.done / s.total) * 100 : 0}%` }} />
            </span>
            <span className="n">
              {s.done}/{s.total}
            </span>
          </>,
          '✦',
        ),
      );
    }
    const n = (k: number): React.ReactNode => <span className="n">{k}</span>;
    const here = (tasks: Task[]): Task[] => tasks.filter((t) => !inRelease(ws, t));
    const prep = draftMilestones(ws, projectId).flatMap((m) => ws.msRoots(m));
    parts.push(chip(CHIP_PREP, tx('stackList.prepared'), n(openIn(ws, prep)), '◆'));
    const side = sidequestsOf(ws, projectId);
    if (side) parts.push(chip(CHIP_SIDE, tx('stackList.sideQuests'), n(openIn(ws, here(groupTasks(ws, side.id)))), '★'));
    parts.push(chip(unsortedId(projectId), tx('stackList.unsorted'), n(openIn(ws, here(unsortedTasks(ws, projectId))))));
    for (const g of groupsOf(ws, projectId)) {
      parts.push(chip(g.id, g.title || tx('stackList.newGroup'), n(openIn(ws, here(groupTasks(ws, g.id))))));
    }
  }
  return (
    <div className="stl-bar">
      <button className={`fchip ${chips.size ? '' : 'on'}`} onClick={() => onChips(new Set())}>
        {tx('stackList.all')}
      </button>
      {parts}
      <span className="bar-hint">
        <span>
          <kbd>{tx('stackList.enter')}</kbd>{' '}{tx('stackList.sameLevel')}
        </span>
        <span>
          <kbd>{tx('stackList.tab')}</kbd>{' '}{tx('stackList.indent')}
        </span>
        <span>
          <kbd>{tx('stackList.space')}</kbd>{' '}{tx('stackList.nextStatus')}
        </span>
        <span>
          <kbd>{tx('stackList.ctrl')}</kbd>/<kbd>⇧</kbd>{' '}{tx('stackList.clickSeveral')}
        </span>
        <span>
          <kbd>?</kbd>{' '}{tx('stackList.allShortcuts')}
        </span>
      </span>
    </div>
  );
}
