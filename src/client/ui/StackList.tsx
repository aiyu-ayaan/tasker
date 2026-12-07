import { useLayoutEffect, useRef } from 'react';
import { inheritedBlock, ownBlockers } from '@shared/blocking.js';
import { checklist } from '@shared/checklist.js';
import { effectiveCategory, effectiveTags } from '@shared/inherit.js';
import { isDone, type Milestone, type Status, type Task } from '@shared/model.js';
import {
  CHIP_PREP,
  CHIP_SIDE,
  draftMilestones,
  groupsOf,
  groupTasks,
  isCollapsed,
  plannedMilestones,
  sidequestsOf,
  unsortedId,
  unsortedTasks,
  type OutlineRow,
  type OutlineView,
} from '@shared/outline.js';
import { implicitStatus } from '@shared/parentStatus.js';
import { allDone, doneCount, milestoneStats, statusSegments, total, type Segment } from '@shared/progress.js';
import type { Schedule, ScheduledMilestone } from '@shared/schedule.js';
import { familyColors } from '@shared/spur.js';
import type { Workspace } from '@shared/workspace.js';
import './stacklist.css';
import { useStore } from '../store.js';
import { addChild, addIn } from './actions.js';
import { cellMenu, type CellKind } from './cellMenu.js';
import { categoryHue, tagHue } from './colors.js';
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
import { formatDay, formatWeeks, GroupTitle, openIn, PlanEmpty, SectionAction } from './outlineParts.js';
import { rowMenu } from './rowMenu.js';
import { DrawingBadge, TitleEdit } from './rows.js';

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
type Head = MsLine | GroupLine | null;

type Block =
  | { kind: 'row'; row: Extract<OutlineRow, { type: 'project' | 'section' | 'hint' }> }
  | { kind: 'box'; key: string; head: Head; tasks: TaskLine[]; empty: EmptyLine | null };

/** Die flache Zeilenfolge als Fächer: Kopf (Milestone, Gruppe oder keiner) und Inhalt. */
function blocks(rows: OutlineRow[]): Block[] {
  const out: Block[] = [];
  let box: Extract<Block, { kind: 'box' }> | null = null;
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
    if (r.type === 'milestone' || r.type === 'group') {
      box = { kind: 'box', key: r.id, head: r, tasks: [], empty: null };
      out.push(box);
      continue;
    }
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

type Ctx = {
  ws: Workspace;
  menu: Menu;
  shown: Record<string, boolean>;
  fam: Map<string, string>;
  toggle: (id: string, empty?: boolean) => void;
};

export function StackList({
  ws,
  view,
  rows,
  menu,
  shown,
  plan,
}: {
  ws: Workspace;
  view: OutlineView;
  rows: OutlineRow[];
  menu: Menu;
  /** Der Klappzustand, wie er gezeigt wird (mit Falten, siehe `shownCollapsed`). */
  shown: Record<string, boolean>;
  plan: Schedule | null;
}) {
  const { setCollapsed } = useStore.getState();
  const fam = new Map<string, string>();
  for (const pid of new Set(ws.projects.map((p) => p.id))) {
    for (const [k, v] of familyColors(ws, pid)) fam.set(k, v);
  }
  const ctx: Ctx = {
    ws,
    menu,
    shown,
    fam,
    // Geklappt wird gegen das, was dasteht – auch gegen eine Faltung.
    toggle: (id, empty = false) => setCollapsed(id, !isCollapsed(shown, id, empty)),
  };

  // Wie hoch der klebende Kopf jedes Fachs ist: Zeilen, die ins Bild gescrollt werden,
  // halten so viel Abstand nach oben, dass sie nicht darunter verschwinden (T1).
  // Erst danach rückt eine neu ausgewählte Zeile ins Bild – der Inspektor, der mit der
  // Auswahl aufgeht, macht die Liste schmaler und die Kopfbänder dabei oft höher.
  const sheet = useRef<HTMLDivElement>(null);
  const selected = useStore((s) => s.selected);
  const shownSel = useRef<string | null>(null);
  useLayoutEffect(() => {
    for (const box of sheet.current?.querySelectorAll<HTMLElement>(':scope > .box') ?? []) {
      const head = box.querySelector<HTMLElement>(':scope > .band, :scope > .ghead');
      box.style.setProperty('--headh', `${head?.offsetHeight ?? 0}px`);
    }
    if (selected === shownSel.current) return;
    shownSel.current = selected;
    if (selected) sheet.current?.querySelector(`[data-row="${CSS.escape(selected)}"]`)?.scrollIntoView({ block: 'nearest' });
  });

  const parts = blocks(rows);
  if (!parts.length) {
    return (
      <div className="sheet">
        <div className="box">
          <div className="empty-drop">
            {view === 'plan' ? <PlanEmpty /> : 'Der Backlog ist leer.'}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="sheet" ref={sheet}>
      <div className="colh">
        <span />
        <span>Aufgabe</span>
        <span>Kategorie</span>
        <span>Labels</span>
        <span className="right">Stand</span>
      </div>
      {parts.map((b) => {
        if (b.kind === 'box') return <Box key={b.key} ctx={ctx} block={b} plan={plan} />;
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
        return (
          <div key={r.id} className="sec">
            {g ? <GroupTitle id={g} title={r.title} /> : <span>{r.title}</span>}
            {side && <span className="n">{openIn(ws, groupTasks(ws, g as string))} offen</span>}
            <i />
            <SectionAction row={r} />
          </div>
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------------- Fach */

function Box({ ctx, block, plan }: { ctx: Ctx; block: Extract<Block, { kind: 'box' }>; plan: Schedule | null }) {
  const { head } = block;
  const emptyGroup = head?.type === 'group' && !head.tasks.length;
  const open = head ? !isCollapsed(ctx.shown, head.id, emptyGroup) : true;
  const headTarget =
    head?.type === 'milestone'
      ? ({ type: 'milestone', milestone: head.milestone } as const)
      : head?.type === 'group'
        ? ({ type: 'group', row: head } as const)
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
      {open && (
        <div className="rows">
          {tree(block.tasks).map((n) => (
            <Stack key={n.row.id} ctx={ctx} node={n} d={0} fam={ctx.ws.kids(n.row.id).length ? (ctx.fam.get(n.row.id) ?? null) : null} />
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
      Leer – hierher ziehen oder{' '}
      <button className="linkish" onClick={() => void addIn(row.projectId, row.place)}>
        Task anlegen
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
      aria-label={open ? 'Zuklappen' : 'Aufklappen'}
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
              {m.title || <em>Neuer Milestone</em>}
            </span>
          )}
          {cl.total > 0 && (
            <span
              className={`clb ${cl.done === cl.total ? 'full' : ''}`}
              title={`Checkliste in der Beschreibung: ${cl.done} von ${cl.total} erledigt`}
            >
              {CHECK_ICON}
              {cl.done}/{cl.total}
            </span>
          )}
          <button
            className="ib"
            title="Graph anzeigen"
            aria-label="Graph anzeigen"
            onClick={(e) => {
              e.stopPropagation();
              openGraph({ projectId: m.projectId, focusId: m.id });
            }}
          >
            {GRAPH_ICON}
          </button>
          <DrawingBadge ownerId={m.id} />
          {release && (
            <span
              className="relchip"
              title={
                m.releaseId
                  ? `Gehört zu Release ${release.name || release.title}`
                  : `Zählt zu Release ${release.name || release.title} – ein Milestone des Releases benötigt ihn`
              }
            >
              ✦ {release.name || release.title || 'Release'}
            </span>
          )}
          {waiting.length > 0 && (
            <span className="lockb" title={`Wartet auf: ${waiting.map((x) => x.title).join(', ')}`}>
              {LOCK_ICON}
            </span>
          )}
          {stats.isDone ? (
            <>
              <span className="stpill done">Done</span>
              {m.endDate && <span className="eta">{formatDay(new Date(m.endDate))}</span>}
              <button
                className="btn tiny"
                onClick={(e) => {
                  e.stopPropagation();
                  void archiveItem('milestone', m.id);
                }}
              >
                Archivieren
              </button>
            </>
          ) : (
            <>
              {!m.planned && <span className="stpill">Vorbereitet</span>}
              {progress && <span className="stpill progress">In Progress</span>}
              {progress && m.startDate && (
                <span className="eta" title={`Gestartet am ${m.startDate}`}>
                  seit {formatDay(new Date(m.startDate))}
                </span>
              )}
              {stats.tasksDone ? (
                <button
                  className="btn tiny"
                  title="Alle Aufgaben sind erledigt"
                  onClick={(e) => {
                    e.stopPropagation();
                    void setMilestoneStatus(m.id, 'done');
                  }}
                >
                  Als Done markieren
                </button>
              ) : (
                m.planned &&
                line &&
                (stats.open > 0 || line.fixedEnd) && (
                  <span
                    className={`eta ${line.late ? 'late' : ''}`}
                    title={
                      line.late
                        ? `Prognose ${formatWeeks(line.forecastEnd)} liegt nach dem Enddatum`
                        : `Prognose bei ${settings.velocity} Aufgaben pro Woche`
                    }
                  >
                    bis {line.fixedEnd && m.endDate ? formatDay(new Date(m.endDate)) : formatWeeks(line.end)}
                    {line.late ? ' ⚠' : ''}
                  </span>
                )
              )}
            </>
          )}
          <span className="spacer" />
          <button
            className="row-add"
            title="Task in diesem Milestone anlegen"
            aria-label="Task anlegen"
            onClick={(e) => {
              e.stopPropagation();
              void addIn(m.projectId, { milestoneId: m.id });
            }}
          >
            ＋
          </button>
        </div>
        <div className="b-l2">
          <SegBar segments={statusSegments(ws, m)} className="big" />
          <span className="legend">
            {stats.done > 0 && <Legend color="var(--ok)" text={`${stats.done} erledigt`} />}
            {prog > 0 && <Legend color="var(--info)" text={`${prog} in Arbeit`} />}
            {ready > 0 && (
              <Legend color="color-mix(in srgb, var(--accent) 60%, transparent)" text={`${ready} bereit`} />
            )}
            {lockedN > 0 && <Legend color="var(--p1)" text={`${lockedN} gesperrt`} />}
          </span>
        </div>
      </div>
      <div className="b-num" title={`${stats.done} von ${stats.total} Aufgaben erledigt`}>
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
      <span className="g-n">{openIn(ws, row.tasks)} offen</span>
      {!group && <span className="hintline">neu angelegt – hier sortieren</span>}
      <span className="spacer" />
      <SegBar segments={segs} />
      <button
        className="row-add"
        title="Task in dieser Gruppe anlegen"
        aria-label="Task anlegen"
        onClick={() => void addIn(row.projectId, row.place)}
      >
        ＋
      </button>
      {group && (
        <>
          <button className="row-add" title="Umbenennen" aria-label="Umbenennen" onClick={() => edit(group.id)}>
            ✎
          </button>
          <button
            className="row-add"
            title="Gruppe löschen"
            aria-label="Gruppe löschen"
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

const IMPLICIT_WHY: Partial<Record<Status, string>> = {
  progress: 'eine Unteraufgabe ist in Arbeit',
  blocked: 'eine Unteraufgabe ist blockiert',
  unclear: 'eine Unteraufgabe ist unklar',
  open: 'eine Unteraufgabe ist noch offen',
};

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
  const why = implicit ? IMPLICIT_WHY[implicit] : undefined;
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
          title={`${mark ? mark.name : 'Aufgabe (keine eigene Markierung)'} – klicken zum Ändern`}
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
          className={`sd st-${shownStatus} ${implicit ? 'imp' : ''}`}
          role="button"
          tabIndex={-1}
          title={`${STATUS_LABEL[task.status]}${why ? ` · ${why}` : ''} · Klick: Status wählen · Leertaste: nächster Status`}
          aria-label={`Status ${STATUS_LABEL[task.status]}${why ? `, ${why}` : ''} – wählen`}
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
            {task.title || <em>Ohne Titel</em>}
          </span>
        )}
        <span className="badges">
          {cl.total > 0 && (
            <span
              className={`clb ${cl.done === cl.total ? 'full' : ''}`}
              title={`Checkliste in der Beschreibung: ${cl.done} von ${cl.total} erledigt`}
            >
              {CHECK_ICON}
              {cl.done}/{cl.total}
            </span>
          )}
          <DrawingBadge ownerId={task.id} />
          <Lock ws={ws} task={task} />
        </span>
        {folded && <span className="fold-n">· {total(ws, task)} erledigt</span>}
        <span className="acts">
          <button
            title="Unteraufgabe anlegen (⇧ Enter)"
            onClick={(e) => {
              e.stopPropagation();
              void addChild(task);
            }}
          >
            ＋ Unter
          </button>
          <button
            title="Weitere Aktionen"
            onClick={(e) => {
              e.stopPropagation();
              menu.openAt(e.currentTarget, rowMenu(ws, line));
            }}
          >
            ⋯
          </button>
        </span>
      </div>

      <CategoryCell ws={ws} task={task} onClick={cell('cat')} />
      <TagCell ws={ws} task={task} onClick={cell('tags')} />
      <div className="c stand">
        {counted && (
          <span className="cnt" title={`${doneCount(ws, task)} von ${total(ws, task)} Aufgaben erledigt`}>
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
    own.length ? `Blockiert durch: ${own.map((b) => b.title).join(', ')}` : '',
    ...inherited.deps.map((x) => `Geerbt von „${x.via.title}“: ${x.blocker.title}`),
    inherited.statusVia ? `„${inherited.statusVia.title}“ ist als Blockiert markiert` : '',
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

function CategoryCell({ ws, task, onClick }: { ws: Workspace; task: Task; onClick: CellClick }) {
  const eff = effectiveCategory(ws, task);
  if (!eff) {
    return (
      <div className="c cat cell" role="button" tabIndex={-1} title="Kategorie wählen" onClick={onClick}>
        <span className="dash">–</span>
      </div>
    );
  }
  const index = ws.categories
    .filter((c) => c.projectId === eff.category.projectId)
    .sort((a, b) => a.order - b.order)
    .findIndex((c) => c.id === eff.category.id);
  return (
    <div
      className={`c cat cell ${eff.from ? 'inh' : ''}`}
      role="button"
      tabIndex={-1}
      title={eff.from ? `Geerbt von „${eff.from.title}“ – klicken zum Ändern` : 'Kategorie ändern'}
      onClick={onClick}
    >
      <span className="sw" style={{ '--h': categoryHue(index) } as React.CSSProperties} />
      <span className={eff.from ? 'inh-n' : 'own'}>{eff.category.name}</span>
    </div>
  );
}

function TagCell({ ws, task, onClick }: { ws: Workspace; task: Task; onClick: CellClick }) {
  const tags = effectiveTags(ws, task);
  return (
    <div
      className="c tags cell"
      role="button"
      tabIndex={-1}
      title={tags.extra.length ? 'Blasse Labels kommen aus Unteraufgaben – klicken zum Ändern' : 'Labels ändern'}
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
          title={`Aus Unteraufgabe „${x.from.title}“`}
        >
          {x.tag}
        </span>
      ))}
      {!tags.own.length && !tags.extra.length && <span className="add">+ Label</span>}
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
  view: 'plan' | 'backlog';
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
    for (const m of plannedMilestones(ws, projectId)) {
      const s = milestoneStats(ws, m);
      const rel = ws.releaseOf(m);
      parts.push(
        chip(
          m.id,
          m.title || 'Neuer Milestone',
          <>
            {rel && <span className="v">{rel.name || rel.title}</span>}
            <span className="mbar">
              <i style={{ width: `${s.total ? (s.done / s.total) * 100 : 0}%` }} />
            </span>
            <span className="n">
              {s.done}/{s.total}
            </span>
          </>,
          '◆',
        ),
      );
    }
  } else if (projectId) {
    const n = (k: number): React.ReactNode => <span className="n">{k}</span>;
    const prep = draftMilestones(ws, projectId).flatMap((m) => ws.msRoots(m));
    parts.push(chip(CHIP_PREP, 'Vorbereitet', n(openIn(ws, prep)), '◆'));
    const side = sidequestsOf(ws, projectId);
    if (side) parts.push(chip(CHIP_SIDE, 'Nebenquests', n(openIn(ws, groupTasks(ws, side.id))), '★'));
    parts.push(chip(unsortedId(projectId), 'Unsortiert', n(openIn(ws, unsortedTasks(ws, projectId)))));
    for (const g of groupsOf(ws, projectId)) {
      parts.push(chip(g.id, g.title || 'Neue Gruppe', n(openIn(ws, groupTasks(ws, g.id)))));
    }
  }
  return (
    <div className="stl-bar">
      <button className={`fchip ${chips.size ? '' : 'on'}`} onClick={() => onChips(new Set())}>
        Alle
      </button>
      {parts}
      <span className="bar-hint">
        <span>
          <kbd>Enter</kbd> gleiche Ebene
        </span>
        <span>
          <kbd>Tab</kbd> einrücken
        </span>
        <span>
          <kbd>Leertaste</kbd> nächster Status
        </span>
        <span>
          <kbd>Strg</kbd>/<kbd>⇧</kbd> Klick mehrere
        </span>
        <span>
          <kbd>?</kbd> alle Kürzel
        </span>
      </span>
    </div>
  );
}
