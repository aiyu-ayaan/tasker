/**
 * Ein Release im Inspektor: Version, Titel und Status, seine Milestones und
 * Aufgaben, die Kanäle zum Abhaken und das Changelog (siehe PHASE-2.md,
 * „Releases“). Einen eigenen Reiter gibt es seit dem 20.12.2026 nicht mehr: die
 * Releases stehen im Plan über den Milestones, ihr Kopf öffnet sie hier (Wunsch
 * des Nutzers).
 *
 * Die archivierten Milestones eines Releases bringt das Release selbst mit
 * (`archivedMilestones`), ebenso die Zahl der archivierten Bonus-Aufgaben
 * (`archivedBonus`): Nebenquests und andere lose Aufgaben, die mit dem Release
 * rausgehen, aber nicht für „bereit“ zählen. Das Changelog kommt gesondert vom Server: ins
 * Changelog gehören auch archivierte Aufgaben, und die fehlen im aktiven Bestand. Geändert wird es deshalb
 * über Schritte (`runSteps`), die auch archivierte Aufgaben erreichen.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Step } from '@shared/api.js';
import {
  buildChangelog,
  changelogMarkdown,
  changelogState,
  reorderChangelog,
  type ChangelogData,
  type ChangelogItem,
  type ChangelogTask,
} from '@shared/changelog.js';
import { isArchived, type Release } from '@shared/model.js';
import { allDone, milestoneProgressPct } from '@shared/progress.js';
import { RELEASE_STATUS_LABEL, releaseBonus, releaseLabel, releaseStatus } from '@shared/release.js';
import type { Workspace } from '@shared/workspace.js';
import { api } from '../api.js';
import { useLivePage } from '../live.js';
import { useStore } from '../store.js';
import { GRAPH_ICON } from './icons.js';
import { useMenu, type MenuItem } from './Menu.js';
import './releases.css';
import { LOCALE, tx } from '../../shared/i18n/index.js';

/* ------------------------------------------------------------ Changelog laden */

const LiveText = lazy(() => import('../design/LiveText.js'));

/**
 * Lädt, woraus das Changelog entsteht, und hält es aktuell: jede Änderung am
 * Bestand (auch aus einem anderen Tab) holt es neu. Änderungen laufen
 * nacheinander – jede beruht auf den Versionen, die die vorige hinterlassen hat.
 */
function useChangelog(releaseId: string) {
  const boot = useStore((s) => s.boot);
  const say = useStore((s) => s.say);
  const runSteps = useStore((s) => s.runSteps);
  const [data, setData] = useState<ChangelogData | null>(null);
  const latest = useRef<ChangelogData | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    let alive = true;
    api
      .changelog(releaseId)
      .then((d) => {
        if (!alive) return;
        latest.current = d;
        setData(d);
      })
      .catch((e: unknown) => {
        if (alive) say(e instanceof Error ? e.message : tx('releases.couldNotLoadChangelog'));
      });
    return () => {
      alive = false;
    };
  }, [releaseId, boot, say]);

  /** Reiht eine Änderung ein; `build` bekommt den Stand, auf dem sie beruht. */
  const act = useCallback(
    (build: (d: ChangelogData) => Step[] | Promise<void>) => {
      const run = async (): Promise<void> => {
        const d = (latest.current = await api.changelog(releaseId));
        const steps = await build(d);
        if (steps?.length) await runSteps(steps, null);
      };
      queue.current = queue.current.then(run, run);
    },
    [releaseId, runSteps],
  );

  return { data, act };
}

const patchTask = (d: ChangelogData, id: string, changes: Record<string, unknown>): Step[] => {
  const t = d.tasks.find((x) => x.id === id);
  return t ? [{ op: 'patch', kind: 'task', id, version: t.version, changes }] : [];
};

const patchHeading = (id: string, changes: Record<string, unknown>): Step[] => {
  const h = useStore.getState().ws?.headings.find((x) => x.id === id);
  return h ? [{ op: 'patch', kind: 'heading', id, version: h.version, changes }] : [];
};

/* ------------------------------------------------------------------- Karte */

export function ReleaseDetail({ ws, release }: { ws: Workspace; release: Release }) {
  const { patch, remove, addStage, openGraph, select, moveTask } = useStore();
  // Ein frisch angelegtes Release hat noch keine Version – dort beginnt die Eingabe.
  const autoFocus = !release.name && !release.title;
  const menu = useMenu();
  const { data, act } = useChangelog(release.id);
  const stages = ws.releaseStages(release.id);
  const status = releaseStatus(ws, release);
  // Erst das schon Archivierte, dann die aktiven – beides zählt zum Release.
  const members = [
    ...release.archivedMilestones.map((m) => ({ id: m.id, title: m.title, inherited: m.inherited, live: null })),
    ...ws.releaseMilestones(release.id).map((m) => ({
      id: m.id,
      title: m.title,
      inherited: m.releaseId !== release.id,
      live: m,
    })),
  ];
  const bonus = releaseBonus(ws, release);
  // Je Bonus-Aufgabe nur die oberste gestempelte – die Unteraufgaben zählen in ihr.
  const bonusRoots = bonus.tasks.filter((t) => !bonus.tasks.some((x) => x.id === t.parentId));
  const assigned = ws.releaseTasks(release.id);
  const gone = isArchived(release);
  const [stage, setStage] = useState('');

  const addFresh = (): void => {
    const name = stage.trim();
    if (!name) return;
    setStage('');
    void addStage(release.id, name);
  };

  const more = (): MenuItem[] => [
    { label: tx('releases.showGraph'), onSelect: () => openGraph({ projectId: release.projectId, focusId: release.id }) },
    {
      label: gone ? tx('releases.takeOutOfTheArchive') : tx('releases.archive'),
      onSelect: () => void patch('release', release.id, { archivedAt: gone ? null : new Date().toISOString() }),
    },
    { sep: true },
    { label: tx('releases.deleteRelease'), danger: true, onSelect: () => void remove('release', release.id) },
  ];

  // Was sich noch zuordnen lässt: die aktiven Milestones des Projekts, die nicht schon hier sind.
  const candidates = (): MenuItem[] => {
    const list = ws.milestones
      .filter((m) => m.projectId === release.projectId && !isArchived(m) && ws.releaseOf(m)?.id !== release.id)
      .sort((a, b) => Number(b.planned) - Number(a.planned) || a.qorder - b.qorder);
    if (!list.length) return [{ head: tx('releases.noOtherMilestoneInThe') }];
    return list.map((m) => {
      const other = ws.releaseOf(m);
      return {
        label: `◆ ${m.title || tx('releases.untitled')}${other ? tx('releases.soFarIn', other.name || other.title || tx('releases.anotherRelease')) : ''}`,
        onSelect: () => void patch('milestone', m.id, { releaseId: release.id }),
      };
    });
  };

  return (
    <section className={`rl-card in-detail ${gone ? 'gone' : ''}`} data-status={status}>
      <header className="rl-head">
        <span className="ico rel">✦</span>
        <CommitInput
          className="rl-version"
          value={release.name}
          placeholder={tx('releases.version')}
          label={tx('releases.version')}
          autoFocus={autoFocus}
          onCommit={(name) => void patch('release', release.id, { name })}
        />
        <CommitInput
          className="rl-title"
          value={release.title}
          placeholder={tx('releases.title')}
          label={tx('releases.title')}
          onCommit={(title) => void patch('release', release.id, { title })}
        />
        <span className={`rl-status s-${status}`}>
          {gone ? tx('releases.archived') : ''}
          {RELEASE_STATUS_LABEL[status]}
        </span>
        <button
          className="icon-btn"
          title={tx('releases.showGraphThisIsWhere')}
          aria-label={tx('releases.showGraph')}
          onClick={() => openGraph({ projectId: release.projectId, focusId: release.id })}
        >
          {GRAPH_ICON}
        </button>
        <button
          className="icon-btn"
          title={tx('releases.more')}
          aria-label={tx('releases.more')}
          aria-haspopup="menu"
          onClick={(e) => menu.openAt(e.currentTarget, more(), e.detail === 0)}
        >
          ⋯
        </button>
      </header>

      <div className="rl-stages">
        <div className="rl-lane">
          <span className="rl-lbl">{tx('releases.milestones')}</span>
          {members.map((m) => {
            const live = m.live;
            const done = !live || live.status === 'done' || milestoneProgressPct(ws, live) === 100;
            return (
              <span className={`rl-ms ${done ? 'done' : ''} ${live?.status === 'progress' ? 'now' : ''}`} key={m.id}>
                <button
                  className="rl-ms-t"
                  disabled={!live}
                  title={live ? tx('releases.openDetails') : tx('releases.isInTheArchive')}
                  onClick={() => select(m.id)}
                >
                  <span className="ico ms">◆</span> {m.title || tx('releases.untitled')}
                </button>
                <span className="rl-ms-sub">
                  {live ? `${milestoneProgressPct(ws, live)} %` : 'archiviert'}
                </span>
                {m.inherited && (
                  <span
                    className="rl-ms-via"
                    title={tx('releases.notAssignedCountsBecauseA')}
                  >
                    {tx('releases.viaDependency')}
                  </span>
                )}
                {live && !m.inherited && (
                  <button
                    className="rl-x"
                    title={tx('releases.takeOutOfTheRelease')}
                    aria-label={tx('releases.takeOutOfTheRelease2', m.title)}
                    onClick={() => void patch('milestone', m.id, { releaseId: null })}
                  >
                    ✕
                  </button>
                )}
              </span>
            );
          })}
          <button
            className="prop empty"
            aria-haspopup="menu"
            title={tx('releases.assignMilestone')}
            onClick={(e) => menu.openAt(e.currentTarget, candidates(), e.detail === 0)}
          >
            {tx('releases.milestone')}
          </button>
        </div>

        {assigned.length > 0 && (
          <div className="rl-lane">
            <span className="rl-lbl" title={tx('releases.pulledIntoTheReleaseCount')}>
              {tx('releases.tasks')}
            </span>
            {assigned.map((t) => (
              <span className={`rl-ms ${allDone(ws, t) ? 'done' : ''} ${t.status === 'progress' ? 'now' : ''}`} key={t.id}>
                <button className="rl-ms-t" title={tx('releases.openDetails')} onClick={() => select(t.id)}>
                  <span className="ico">★</span> {t.title || tx('releases.untitled')}
                </button>
                <button
                  className="rl-x"
                  title={tx('releases.takeOutOfTheRelease')}
                  aria-label={tx('releases.takeOutOfTheRelease2', t.title)}
                  onClick={() =>
                    void moveTask(
                      t.id,
                      { parentId: null, milestoneId: null, groupId: t.groupId, releaseId: null },
                      () => tx('releases.noLongerBelongsTo', t.title, releaseLabel(release)),
                    )
                  }
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}

        {(bonusRoots.length > 0 || release.archivedBonus > 0) && (
          <div className="rl-lane">
            <span className="rl-lbl" title={tx('releases.shipWithTheReleaseBut')}>
              {tx('releases.bonus')}
            </span>
            {bonusRoots.map((t) => (
              <span className={`rl-ms bonus ${t.status === 'done' ? 'done' : ''} ${t.status === 'progress' ? 'now' : ''}`} key={t.id}>
                <button className="rl-ms-t" title={tx('releases.openDetails')} onClick={() => select(t.id)}>
                  <span className="ico">★</span> {t.title || tx('releases.untitled')}
                </button>
              </span>
            ))}
            <span className="rl-ms-sub">
              {bonus.done}{' '}{tx('releases.done')}{bonus.open ? tx('releases.suffixOpen', bonus.open) : ''}
              {release.archivedBonus ? tx('releases.suffixArchived', release.archivedBonus) : ''}
            </span>
          </div>
        )}

        <div className="rl-lane">
          <span className="rl-lbl">{tx('releases.publishing')}</span>
          {stages.map((s) => (
            <span className={`rl-stage ${s.doneAt ? 'done' : ''}`} key={s.id}>
              <input
                type="checkbox"
                checked={!!s.doneAt}
                aria-label={tx('releases.published', s.name)}
                title={s.doneAt ? tx('releases.publishedOn', new Date(s.doneAt).toLocaleDateString(LOCALE)) : tx('releases.tickOffAsPublished')}
                onChange={() => void patch('stage', s.id, { doneAt: s.doneAt ? null : new Date().toISOString() })}
              />
              <CommitInput
                className="rl-stage-name"
                value={s.name}
                placeholder={tx('releases.channel')}
                label={tx('releases.channel')}
                onCommit={(name) => void patch('stage', s.id, { name })}
              />
              <button
                className="rl-x"
                title={tx('releases.removeChannel')}
                aria-label={tx('releases.removeChannel2', s.name)}
                onClick={() => void remove('stage', s.id, tx('releases.channelRemoved'))}
              >
                ✕
              </button>
            </span>
          ))}
          <input
            className="rl-add"
            value={stage}
            placeholder={tx('releases.channelEGItchPage')}
            aria-label={tx('releases.newChannel')}
            onChange={(e) => setStage(e.target.value)}
            onBlur={addFresh}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addFresh();
            }}
          />
        </div>
      </div>

      <ChangelogBlock ws={ws} release={release} data={data} act={act} open={status !== 'released' && !gone} />
      {menu.node}
    </section>
  );
}

/* --------------------------------------------------------------- Changelog */

function ChangelogBlock({
  ws,
  release,
  data,
  act,
  open,
}: {
  ws: Workspace;
  release: Release;
  data: ChangelogData | null;
  act: ReturnType<typeof useChangelog>['act'];
  /** Ein veröffentlichtes Release zeigt sein Changelog erst auf Wunsch. */
  open: boolean;
}) {
  const { patch, say, select, load } = useStore();
  const headings = useMemo(() => ws.headings.filter((h) => h.releaseId === release.id), [ws, release.id]);
  const log = useMemo(() => (data ? buildChangelog(data.tasks, headings) : null), [data, headings]);
  const skipped = useMemo(() => data?.tasks.filter((t) => changelogState(t) === 'none') ?? [], [data]);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; before: boolean } | null>(null);
  const together = useStore((x) => !!x.boot?.live);
  const live = useLivePage(together ? release.id : null);

  if (!log) return <p className="rl-note muted">{tx('releases.loadingChangelog')}</p>;

  const items = log.items;
  const entries = items.filter((x) => x.kind === 'entry');
  const pending = entries.filter((x) => x.kind === 'entry' && !x.done).length;

  /** Setzt `id` vor `beforeId` (oder ans Ende) – gerechnet wird auf dem Stand zur Zeit der Ausführung. */
  const move = (id: string, beforeId: string | null): void =>
    act((d) => {
      const now = useStore.getState().ws;
      if (!now) return [];
      const current = buildChangelog(d.tasks, now.headings.filter((h) => h.releaseId === release.id)).items;
      return reorderChangelog(current, id, beforeId).flatMap(({ item, order }) =>
        item.kind === 'entry' ? patchTask(d, item.id, { changelogOrder: order }) : patchHeading(item.id, { order }),
      );
    });

  const step = (id: string, by: -1 | 1): void => {
    const i = items.findIndex((x) => x.id === id);
    const before = by < 0 ? items[i - 1] : items[i + 2];
    if (i < 0 || (by < 0 && i === 0) || (by > 0 && i === items.length - 1)) return;
    move(id, before?.id ?? null);
  };

  const drop = (target: ChangelogItem, before: boolean): void => {
    const id = drag;
    setDrag(null);
    setOver(null);
    if (!id || id === target.id) return;
    const next = items[items.findIndex((x) => x.id === target.id) + 1];
    move(id, before ? target.id : (next?.id ?? null));
  };

  const addHeading = (): void =>
    act(async () => {
      await api.create('heading', { releaseId: release.id, title: '' });
      await load();
    });

  const copy = (): void => {
    void navigator.clipboard.writeText(changelogMarkdown(release, items)).then(
      () => say(tx('releases.changelogCopiedAsMarkdown')),
      () => say(tx('releases.copyFailed')),
    );
  };

  const taskLink = (t: ChangelogTask) => (
    <button
      className="rl-ref"
      disabled={!ws.task(t.id)}
      title={ws.task(t.id) ? tx('releases.openDetails2', t.title || tx('releases.untitled')) : tx('releases.isInTheArchive2', t.title || tx('releases.untitled'))}
      onClick={() => select(t.id)}
    >
      ${t.ref}
    </button>
  );

  return (
    <details className="rl-log" open={open}>
      <summary>
        <span className="rl-log-t">{tx('releases.changelog')}</span>
        <span className="muted">
          {entries.length - pending} {entries.length - pending === 1 ? tx('releases.entry') : tx('releases.entries')}
          {pending ? tx('releases.stillOpen', pending) : ''}
        </span>
        {log.undecided.length > 0 && <span className="rl-warn">{log.undecided.length}{' '}{tx('releases.withoutDecision')}</span>}
      </summary>

      {live ? (
        <Suspense fallback={null}>
          <LiveText
            key={release.id}
            page={{ kind: 'release', id: release.id, projectId: release.projectId, title: release.name, desc: release.desc, version: release.version }}
            live={live}
          />
        </Suspense>
      ) : (
        <CommitArea
          value={release.desc}
          placeholder={tx('releases.introductionShownInTheChangelog')}
          label={tx('releases.introduction')}
          onCommit={(desc) => void patch('release', release.id, { desc })}
        />
      )}

      {!items.length && (
        <p className="rl-note muted">
          {tx('releases.noEntriesYetTheChangelog')}
        </p>
      )}

      <ul className="rl-items" onDragLeave={(e) => e.currentTarget === e.target && setOver(null)}>
        {items.map((item) => (
          <li
            key={item.id}
            className={[
              'rl-item',
              item.kind,
              item.kind === 'entry' && !item.done ? 'pending' : '',
              drag === item.id ? 'dragging' : '',
              over?.id === item.id ? (over.before ? 'drop-before' : 'drop-after') : '',
            ]
              .filter(Boolean)
              .join(' ')}
            onDragOver={(e) => {
              if (!drag) return;
              e.preventDefault();
              const box = e.currentTarget.getBoundingClientRect();
              const before = e.clientY < box.top + box.height / 2;
              if (over?.id !== item.id || over.before !== before) setOver({ id: item.id, before });
            }}
            onDrop={(e) => {
              e.preventDefault();
              drop(item, over?.id === item.id ? over.before : true);
            }}
          >
            <span
              className="rl-grip"
              draggable
              role="button"
              tabIndex={0}
              aria-label={tx('releases.moveDragOrAltArrow')}
              title={tx('releases.dragToSortAlt')}
              onDragStart={(e) => {
                e.dataTransfer.setData('text/plain', item.id);
                e.dataTransfer.effectAllowed = 'move';
                setDrag(item.id);
              }}
              onDragEnd={() => {
                setDrag(null);
                setOver(null);
              }}
              onKeyDown={(e) => {
                if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
                e.preventDefault();
                step(item.id, e.key === 'ArrowUp' ? -1 : 1);
              }}
            >
              ⠿
            </span>
            {item.kind === 'heading' ? (
              <>
                <CommitInput
                  className="rl-heading"
                  value={item.heading.title}
                  placeholder={tx('releases.heading')}
                  label={tx('releases.heading')}
                  autoFocus={!item.heading.title}
                  onCommit={(title) => act(() => patchHeading(item.id, { title }))}
                />
                <button
                  className="rl-x"
                  title={tx('releases.removeHeading')}
                  aria-label={tx('releases.removeHeading')}
                  onClick={() => act(() => [{ op: 'purge', kind: 'heading', id: item.id }])}
                >
                  ✕
                </button>
              </>
            ) : (
              <>
                <CommitInput
                  className="rl-entry"
                  value={item.task.changelog}
                  placeholder={tx('releases.changelogLine')}
                  label={tx('releases.changelogLineFor', item.task.title)}
                  onCommit={(changelog) => act((d) => patchTask(d, item.id, { changelog }))}
                />
                {!item.done && (
                  <span className="rl-pill" title={tx('releases.theTaskIsNotDone')}>
                    {tx('releases.stillOpen2')}
                  </span>
                )}
                {taskLink(item.task)}
                <button
                  className="rl-x"
                  title={tx('releases.takeOutOfTheChangelog')}
                  aria-label={tx('releases.takeOutOfTheChangelog2')}
                  onClick={() => act((d) => patchTask(d, item.id, { changelogSkip: true }))}
                >
                  ✕
                </button>
              </>
            )}
          </li>
        ))}
      </ul>

      <div className="rl-log-actions">
        <button className="btn" onClick={addHeading}>
          {tx('releases.heading2')}
        </button>
        <button className="btn" onClick={copy} disabled={!entries.length} title={tx('releases.onlyDoneEntriesWithIntroduction')}>
          {tx('releases.copyAsMarkdown')}
        </button>
      </div>

      {log.undecided.length > 0 && (
        <div className="rl-undecided">
          <p className="rl-sub">{tx('releases.doneNoDecisionYet')}</p>
          {log.undecided.map((t) => (
            <Undecided
              key={t.id}
              task={t}
              link={taskLink(t)}
              onEntry={(changelog) => act((d) => patchTask(d, t.id, { changelog, changelogSkip: false }))}
              onSkip={() => act((d) => patchTask(d, t.id, { changelogSkip: true }))}
            />
          ))}
        </div>
      )}

      {skipped.length > 0 && (
        <details className="rl-skipped">
          <summary className="rl-sub">{tx('releases.withoutEntry')}{skipped.length})</summary>
          {skipped.map((t) => (
            <div className="rl-row" key={t.id}>
              {taskLink(t)}
              <span className="rl-row-t">{t.title || tx('releases.untitled')}</span>
              <button
                className="linkish"
                title={tx('releases.takeBackTheDecision')}
                onClick={() => act((d) => patchTask(d, t.id, { changelogSkip: false }))}
              >
                {tx('releases.decideAfterAll')}
              </button>
            </div>
          ))}
        </details>
      )}
    </details>
  );
}

/** Eine erledigte Aufgabe ohne Entscheidung: eine Zeile schreiben oder „Technisch“. */
function Undecided({
  task,
  link,
  onEntry,
  onSkip,
}: {
  task: ChangelogTask;
  link: React.ReactNode;
  onEntry: (text: string) => void;
  onSkip: () => void;
}) {
  const [text, setText] = useState('');
  const commit = (): void => {
    if (text.trim()) onEntry(text.trim());
  };
  return (
    <div className="rl-row">
      {link}
      <span className="rl-row-t" title={task.title}>
        {task.title || tx('releases.untitled')}
      </span>
      <input
        className="rl-row-in"
        value={text}
        placeholder={tx('releases.changelogLine')}
        aria-label={tx('releases.changelogLineFor', task.title)}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
      <button className="prop empty" title={tx('releases.noEntryForExampleBecause')} onClick={onSkip}>
        {tx('releases.technical')}
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ Felder */

/** Ein Feld, das beim Verlassen und mit Enter übernimmt; Esc verwirft. */
function CommitInput({
  value,
  placeholder,
  label,
  className,
  autoFocus,
  onCommit,
}: {
  value: string;
  placeholder: string;
  label: string;
  className?: string;
  autoFocus?: boolean;
  onCommit: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <input
      className={`rl-in ${className ?? ''}`}
      value={text}
      placeholder={placeholder}
      aria-label={label}
      autoFocus={autoFocus}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (text.trim() !== value) onCommit(text.trim());
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setText(value);
          e.stopPropagation();
        }
      }}
    />
  );
}

function CommitArea({
  value,
  placeholder,
  label,
  onCommit,
}: {
  value: string;
  placeholder: string;
  label: string;
  onCommit: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <textarea
      className="rl-intro"
      value={text}
      rows={Math.min(8, Math.max(2, text.split('\n').length))}
      placeholder={placeholder}
      aria-label={label}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (text !== value) onCommit(text);
      }}
    />
  );
}
