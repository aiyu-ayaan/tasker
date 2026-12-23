import type { CSSProperties, ReactNode } from 'react';
import { isArchived, type ArchivedMember } from '@shared/model.js';
import { ownStatus } from '@shared/parentStatus.js';
import { releaseGroups, releaseLabel, type ReleaseGroup } from '@shared/release.js';
import {
  dateFromWeeks,
  isoWeek,
  schedule,
  timelineMilestones,
  weeksFromToday,
  type ScheduledMilestone,
} from '@shared/schedule.js';
import type { Workspace } from '@shared/workspace.js';
import { scopeProjectIds, useStore } from '../store.js';
import { MS_STATUS, STATUS_LABEL } from './icons.js';
import { LOCALE, tx } from '../../shared/i18n/index.js';

/** Ein Stück Balken – Anfang und Ende in Wochen ab heute. */
type Segment = { cls: string; from: number; to: number; title: string };

/**
 * Der Zeitplan aus dem Prototyp: eine Zeile je Milestone mit Aufgaben oder
 * festem Zeitraum (`timelineMilestones`), der Balken zeigt den gerechneten
 * Zeitraum auf einer Wochenachse.
 *
 * Gerechnet wird immer über alle Projekte – du arbeitest allein, also liegen
 * die Milestones hintereinander. Der Projektfilter wählt nur aus, welche
 * Zeilen davon sichtbar sind.
 *
 * Gehört ein Milestone zu einem Release, stehen die Zeilen nach Release
 * gruppiert: über jeder Gruppe ein Band über ihren ganzen Zeitraum, mit einer
 * Marke am Ende – dann ist das Release fertig. Was zu keinem gehört, steht je
 * Projekt darunter. Ohne Releases sieht der Zeitplan aus wie im Prototyp.
 *
 * Archivierte Milestones eines noch nicht archivierten Releases stehen
 * erledigt mit in seiner Gruppe (Wunsch des Nutzers) – mit Balken, wenn ihr
 * Zeitraum gesetzt war. Gerechnet wird mit ihnen nichts.
 */
export function Timeline({ ws }: { ws: Workspace }) {
  const state = useStore();
  const { settings, scope, select } = state;
  const velocity = Math.max(1, settings.velocity);
  const all = schedule(ws, { velocity, milestones: timelineMilestones(ws) }).list;
  const ids = new Set(scopeProjectIds(state));
  const list = all.filter((x) => ids.has(x.milestone.projectId));

  if (!list.length) return <div className="empty-state">{tx('timeline.noMilestoneWithTasksOr')}</div>;
  const groups = releaseGroups(ws, list);
  const grouped = groups.some((g) => g.release);
  const archivedOf = (g: ReleaseGroup): ArchivedMember[] =>
    g.release && !isArchived(g.release) ? g.release.archivedMilestones : [];
  const archivedStarts = groups
    .flatMap(archivedOf)
    .flatMap((a) => (a.startDate ? [weeksFromToday(a.startDate)] : []));

  // Die Achse umfasst alles, was Platz braucht – auch Vergangenes und auch
  // Milestones aus anderen Projekten, damit die Balken vergleichbar bleiben.
  const shown = all.filter((x) => x.open || x.fixed || x.fixedEnd);
  const minW = Math.min(0, Math.floor(Math.min(0, ...shown.map((x) => x.start), ...archivedStarts)));
  const maxW = Math.max(
    minW + 4,
    Math.ceil(Math.max(...all.map((x) => Math.max(x.end, x.forecastEnd)))),
  );
  const span = maxW - minW;
  const pos = (w: number): number => ((w - minW) / span) * 100;
  const step = span > 24 ? 4 : span > 12 ? 2 : 1;

  const ticks: number[] = [];
  for (let w = minW; w <= maxW; w += step) ticks.push(w);

  return (
    <div className="tl">
      <p className="tl-note">
        {tx('timeline.everyMilestoneWithTasksOr')}{' '}<b>{tx('timeline.oneAfterAnotherPerProject')}</b>{' '}
        {tx('timeline.firstThoseInThePlan')}{' '}<b>{tx('timeline.startDate')}</b>{tx('timeline.itBeginsThereThatIs')}{' '}<b>{tx('timeline.inProgress')}</b>{tx('timeline.theyShareTheVelocityEqually')}
        {grouped && (
          <>
            {' '}
            {tx('timeline.milestonesOfA')}{' '}<b>{tx('timeline.release')}</b>{' '}{tx('timeline.standTogetherTheMarkerAt')}
          </>
        )}
      </p>

      <div className="tl-axis">
        <span>{tx('timeline.milestone')}</span>
        <span>{tx('timeline.period')}</span>
        <div className="tl-weeks">
          {ticks.map((w) => (
            <span key={w} style={{ left: `${pos(w)}%` }}>
              {tx('timeline.wk')}{isoWeek(dateFromWeeks(w))}
            </span>
          ))}
        </div>
      </div>

      {groups.map((g) => (
        <div key={`${g.projectId}:${g.release?.id ?? ''}`} className={grouped ? 'tl-group' : undefined}>
          {grouped && (
            <GroupHead
              ws={ws}
              g={g}
              span={span}
              pos={pos}
              showProject={scope === 'all'}
              showToday={minW < 0}
              onOpen={() => {
                state.setView('plan');
                if (g.release) state.select(g.release.id);
              }}
            />
          )}
          {archivedOf(g).map((a) => (
            <ArchivedRow
              key={a.id}
              a={a}
              color={ws.project(g.projectId)?.color ?? 'var(--accent)'}
              span={span}
              pos={pos}
              showToday={minW < 0}
            />
          ))}
          {g.rows.map((x) => (
            <Row
              key={x.milestone.id}
              ws={ws}
              x={x}
              velocity={velocity}
              span={span}
              pos={pos}
              showProject={scope === 'all' && !grouped}
              showToday={minW < 0}
              onSelect={() => select(x.milestone.id)}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/** Die Kopfzeile einer Gruppe: das Release mit seinem Band – oder „Ohne Release“. */
function GroupHead({
  ws,
  g,
  span,
  pos,
  showProject,
  showToday,
  onOpen,
}: {
  ws: Workspace;
  g: ReleaseGroup;
  span: number;
  pos: (w: number) => number;
  showProject: boolean;
  showToday: boolean;
  onOpen: () => void;
}) {
  const project = ws.project(g.projectId);
  const prefix = showProject ? `${project?.name ?? ''} · ` : '';
  if (!g.release) {
    return (
      <div className="tl-row tl-grouphead loose">
        <div className="tl-name">{prefix}{tx('timeline.noRelease')}</div>
      </div>
    );
  }
  const from = Math.max(g.start, 0);
  return (
    <div className="tl-row tl-grouphead">
      <div className="tl-name">
        <span className="ico rel" aria-hidden="true">
          ✦
        </span>
        <button className="linkish" onClick={onOpen} title={tx('timeline.openInThePlan')}>
          {prefix}
          {releaseLabel(g.release)}
        </button>
      </div>
      <div className="tl-dates">{g.done ? tx('timeline.finished') : tx('timeline.finishedOn', day(dateFromWeeks(g.end)))}</div>
      <div className="tl-track" style={{ '--wk': `${100 / span}%` } as CSSProperties}>
        {showToday && <span className="tl-today" style={{ left: `${pos(0)}%` }} title={tx('timeline.today')} />}
        {!g.done && g.end > from && (
          <>
            <i
              className="tl-band"
              style={{ left: `${pos(from)}%`, width: `${pos(g.end) - pos(from)}%` }}
              title={tx('timeline.countUntil', g.rows.length, g.rows.length === 1 ? tx('timeline.milestone') : tx('timeline.milestones'), day(dateFromWeeks(g.end)))}
            />
            <span className="tl-mark" style={{ left: `${pos(g.end)}%` }} title={tx('timeline.releaseDone', day(dateFromWeeks(g.end)))}>
              ✦
            </span>
          </>
        )}
      </div>
    </div>
  );
}

function Row({
  ws,
  x,
  velocity,
  span,
  pos,
  showProject,
  showToday,
  onSelect,
}: {
  ws: Workspace;
  x: ScheduledMilestone;
  velocity: number;
  span: number;
  pos: (w: number) => number;
  showProject: boolean;
  showToday: boolean;
  onSelect: () => void;
}) {
  const m = x.milestone;
  const project = ws.project(m.projectId);
  const color = project?.color ?? 'var(--accent)';
  const waits = x.deps.map((d) => ws.milestone(d)?.title).filter((t): t is string => !!t);

  const segments: Segment[] = [];
  let note: ReactNode = null;
  const workFrom = Math.max(x.start, 0);

  if (x.isDone) {
    if ((x.fixed || x.fixedEnd) && x.end > x.start) {
      segments.push({
        cls: 'donebar',
        from: x.start,
        to: x.end,
        title: tx('timeline.done', x.fixedEnd && m.endDate ? tx('timeline.suffixOn', day(new Date(m.endDate))) : ''),
      });
      note = (
        <span className="tl-done" style={{ paddingLeft: `${pos(x.end)}%` }}>
          ✓
        </span>
      );
    } else {
      note = <span className="tl-done">{tx('timeline.done2')}</span>;
    }
  } else if (!x.open && !x.fixedEnd && !x.fixed) {
    note = <span className="tl-done">{tx('timeline.noOpenTasks')}</span>;
  } else {
    // Ein Startdatum in der Vergangenheit bekommt einen blassen Vorlauf.
    if (x.fixed && x.start < 0 && m.startDate) {
      segments.push({
        cls: 'past',
        from: x.start,
        to: Math.min(0, x.end),
        title: tx('timeline.runningSince', day(new Date(m.startDate))),
      });
    }
    segments.push({
      cls: '',
      from: workFrom,
      to: x.end,
      title:
        x.sharing > 1
          ? tx('timeline.openTasksSharesVelocityWith', x.open, x.sharing - 1, x.sharing === 2 ? tx('timeline.otherActiveMilestone') : tx('timeline.otherActiveMilestones'))
          : tx('timeline.openTasksWeeks', x.open, (x.open / velocity).toFixed(1)),
    });
    if (x.late) {
      segments.push({
        cls: 'over',
        from: Math.max(x.end, workFrom),
        to: x.forecastEnd,
        title: tx('timeline.forecastPastTheEndDate', day(dateFromWeeks(x.forecastEnd))),
      });
    }
  }

  const startLabel =
    x.fixed && m.startDate ? day(new Date(m.startDate)) : day(dateFromWeeks(x.start));
  const endLabel = x.fixedEnd && m.endDate ? day(new Date(m.endDate)) : day(dateFromWeeks(x.end));
  const dates =
    x.open || x.fixedEnd || (x.fixed && !x.isDone)
      ? `${startLabel} → ${x.open || x.fixedEnd ? endLabel : ''}`
      : x.isDone && x.fixed
        ? `${startLabel} →`
        : '–';

  return (
    <div className="tl-row" data-item={m.id}>
      <div>
        <div className="tl-name">
          <span className="dot" style={{ background: color }} aria-hidden="true" />
          <button className="linkish" onClick={onSelect}>
            {m.title || tx('timeline.untitled')}
          </button>
        </div>
        <div className="tl-sub">
          {showProject && `${project?.name ?? ''} · `}
          {MS_STATUS[ownStatus(m) as 'open' | 'progress' | 'done'] ?? STATUS_LABEL[ownStatus(m)]}
          {x.fixed &&
            m.startDate &&
            ` ${tx(x.start <= 0 ? 'timeline.since' : 'timeline.from', day(new Date(m.startDate)))}`}
          {` · ${tx('common.countDone', `${x.done}/${x.total}`)}`}
          {x.early ? (
            <>
              {' '}
              · <span className="warn-text">{tx('timeline.startsBeforeTheEndOf')}{' '}{waits.join(', ')}</span>
            </>
          ) : waits.length ? (
            <>
              {' '}
              · <span className="wait">{tx('timeline.waitsFor')}{' '}{waits.join(', ')}</span>
            </>
          ) : null}
          {x.late && (
            <>
              {' · '}
              <span className="warn-text">
                {tx('timeline.forecast')}{' '}{day(dateFromWeeks(x.forecastEnd))}{' '}{tx('timeline.pastTheEndDate')}
              </span>
            </>
          )}
        </div>
      </div>

      <div className="tl-dates">{dates}</div>

      <div className="tl-track" style={{ '--wk': `${100 / span}%` } as CSSProperties}>
        {showToday && <span className="tl-today" style={{ left: `${pos(0)}%` }} title={tx('timeline.today')} />}
        {segments
          .filter((s) => s.to > s.from)
          .map((s, i) => (
            <i
              key={i}
              className={`tl-bar ${s.cls}`}
              style={{
                left: `${pos(s.from)}%`,
                width: `${pos(s.to) - pos(s.from)}%`,
                background: color,
              }}
              title={s.title}
            />
          ))}
        {note}
      </div>
    </div>
  );
}

/**
 * Ein archivierter Milestone des Releases: erledigt, nicht anklickbar (der
 * Inspektor kennt hier nur Aktives). Ein Balken nur, wenn sein Zeitraum
 * gesetzt war – wie bei einem erledigten aktiven Milestone.
 */
function ArchivedRow({
  a,
  color,
  span,
  pos,
  showToday,
}: {
  a: ArchivedMember;
  color: string;
  span: number;
  pos: (w: number) => number;
  showToday: boolean;
}) {
  const start = a.startDate ? weeksFromToday(a.startDate) : null;
  const end = a.endDate ? weeksFromToday(a.endDate) : null;
  const bar = start !== null && end !== null && end > start;
  const dates =
    a.startDate && a.endDate
      ? `${day(new Date(a.startDate))} → ${day(new Date(a.endDate))}`
      : a.startDate
        ? `${day(new Date(a.startDate))} →`
        : '–';
  return (
    <div className="tl-row archived">
      <div>
        <div className="tl-name">
          <span className="dot" style={{ background: color }} aria-hidden="true" />
          <span title={tx('timeline.isInTheArchive')}>{a.title || tx('timeline.untitled')}</span>
        </div>
        <div className="tl-sub">
          {tx('timeline.archived')}{' '}{a.done}/{a.total}{' '}{tx('timeline.done3')}
          {a.inherited && tx('timeline.viaDependency')}
        </div>
      </div>

      <div className="tl-dates">{dates}</div>

      <div className="tl-track" style={{ '--wk': `${100 / span}%` } as CSSProperties}>
        {showToday && <span className="tl-today" style={{ left: `${pos(0)}%` }} title={tx('timeline.today')} />}
        {bar ? (
          <>
            <i
              className="tl-bar donebar"
              style={{ left: `${pos(start)}%`, width: `${pos(end) - pos(start)}%`, background: color }}
              title={tx('timeline.archived2')}
            />
            <span className="tl-done" style={{ paddingLeft: `${pos(end)}%` }}>
              ✓
            </span>
          </>
        ) : (
          <span className="tl-done">{tx('timeline.archived3')}</span>
        )}
      </div>
    </div>
  );
}

const day = (d: Date): string =>
  d.toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit' });
