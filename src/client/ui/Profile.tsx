import { useEffect, useState } from 'react';
import type { Profile } from '@shared/profile.js';
import { LOCALE, tx, txPlural } from '../../shared/i18n/index.js';
import { api, type Account } from '../api.js';
import { Face } from '../Face.js';
import { useStore } from '../store.js';
import { ProjectMark } from './ProjectMark.js';
import { message } from './setParts.js';

const STATUS = ['done', 'progress', 'ready', 'open'] as const;
const WEEKS = 53;

const num = (n: number): string => n.toLocaleString(LOCALE);
const at = (day: string): Date => new Date(`${day}T12:00`);
const plus = (day: string, n: number): string => {
  const d = new Date(`${day}T00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Who one is and what has been done; `onEdit` opens the form. */
export function ProfilePane({ account, onEdit }: { account: Account; onEdit: () => void }) {
  const [p, setP] = useState<Profile | null>(null);
  const [failed, setFailed] = useState('');
  const load = (): void => {
    setFailed('');
    void api.profile().then(setP, (e: unknown) => setFailed(message(e, tx('profile.failed'))));
  };
  useEffect(load, []);

  return (
    <div className="pro">
      <div className="pro-head">
        <span className="pro-face">
          <Face avatar={account.avatar} />
        </span>
        <div className="pro-who">
          <h3>
            {account.name || account.email}
            {(account.owner || account.admin) && !account.local && <span className="pro-role">{tx(account.owner ? 'admin.owner' : 'settings.admin')}</span>}
          </h3>
          {!account.local && <p>{account.email}</p>}
          {p && <p>{tx('profile.since', new Date(p.since).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' }))}</p>}
        </div>
        <button className="btn" onClick={onEdit}>
          {tx('profile.edit')}
        </button>
      </div>
      {failed ? (
        <p className="pf-hint" role="alert">
          {failed}{' '}
          <button className="btn tiny" onClick={load}>
            {tx('app.tryAgain')}
          </button>
        </p>
      ) : p ? (
        <Numbers p={p} />
      ) : (
        <p className="pf-hint" role="status">
          {tx('profile.loading')}
        </p>
      )}
    </div>
  );
}

function Numbers({ p }: { p: Profile }) {
  const projects = useStore((s) => s.boot?.projects);
  const busiest = p.busiest.flatMap((b) => {
    const project = projects?.find((x) => x.id === b.id);
    return project ? [{ ...b, project }] : [];
  });
  const total = STATUS.reduce((sum, s) => sum + p.tasks[s], 0);
  const tiles: [string, string, string][] = [
    [tx('profile.streak'), txPlural('profile.days', p.streak.now), tx('profile.best', txPlural('profile.days', p.streak.best))],
    [tx('profile.week'), num(p.week), tx('profile.finished')],
    [tx('profile.month'), num(p.month), tx('profile.finished')],
    [tx('profile.allTime'), num(p.finished), tx('profile.finished')],
  ];
  const facts: [string, number][] = [
    [tx('profile.ownProjects'), p.projects.own],
    [tx('profile.sharedProjects'), p.projects.shared],
    [tx('profile.activeMilestones'), p.milestones.active],
    [tx('profile.doneMilestones'), p.milestones.done],
    [tx('notes.pages'), p.pages],
    [tx('profile.canvases'), p.canvases],
  ];
  return (
    <>
      <dl className="pro-tiles">
        {tiles.map(([label, value, sub]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <b>{value}</b>
              <small>{sub}</small>
            </dd>
          </div>
        ))}
      </dl>

      <h3>{tx('profile.activity')}</h3>
      <Activity p={p} />

      {Object.values(p.mix).some(Boolean) && (
        <>
          <h3>{tx('profile.mix')}</h3>
          <Mix mix={p.mix} />
        </>
      )}

      <h3>{tx('profile.tasks')}</h3>
      {total > 0 && (
        <div className="pro-bar" aria-hidden="true">
          {STATUS.map((s) => p.tasks[s] > 0 && <i key={s} className={s} style={{ flexGrow: p.tasks[s] }} />)}
        </div>
      )}
      <dl className="pro-status">
        {STATUS.map((s) => (
          <div key={s}>
            <dt>
              <i className={s} aria-hidden="true" />
              {tx(`overview.status.${s}`)}
            </dt>
            <dd>{num(p.tasks[s])}</dd>
          </div>
        ))}
      </dl>

      {busiest.length > 0 && (
        <>
          <h3>{tx('profile.busiest')}</h3>
          <ul className="pro-list">
            {busiest.map((b) => (
              <li key={b.id}>
                <span>
                  <ProjectMark of={b.project} /> {b.project.name || tx('dialogs.untitled')}
                </span>
                <small>{tx('profile.doneOpen', num(b.done), num(b.open))}</small>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3>{tx('profile.workspace')}</h3>
      <dl className="pro-status">
        {facts.map(([label, n]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{num(n)}</dd>
          </div>
        ))}
      </dl>
      <p className="pf-hint">{tx('profile.scope')}</p>
    </>
  );
}

/** What the work was made of, one axis for each kind; the largest share reaches the end of its axis. */
function Mix({ mix }: { mix: Profile['mix'] }) {
  const all = mix.tasks + mix.milestones + mix.pages + mix.canvases;
  const max = Math.max(...Object.values(mix));
  // From the top clockwise, with the way each axis goes.
  const axes: [string, string, number, number, number][] = [
    ['top', tx('releases.milestones'), mix.milestones, 0, -1],
    ['end', tx('notes.pages'), mix.pages, 1, 0],
    ['bottom', tx('profile.canvases'), mix.canvases, 0, 1],
    ['start', tx('overview.tasks'), mix.tasks, -1, 0],
  ];
  const ends = axes.map(([, , n, x, y]) => [(x * 70 * n) / max, (y * 70 * n) / max] as const);
  return (
    <dl className="pro-mix">
      {axes.map(([side, label, n]) => (
        <div key={side} className={side} title={`${label}: ${num(n)}`}>
          <dt>{label}</dt>
          <dd>{(n / all).toLocaleString(LOCALE, { style: 'percent' })}</dd>
        </div>
      ))}
      <svg viewBox="-75 -75 150 150" aria-hidden="true">
        <path d="M0-70V70M-70 0H70" />
        <polygon points={ends.join(' ')} />
        {ends.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="3.5" />
        ))}
      </svg>
    </dl>
  );
}

/** A year of days, one column a week from Monday on. */
function Activity({ p }: { p: Profile }) {
  const counts = new Map(p.days.map((d) => [d.day, d.n]));
  const max = Math.max(1, ...counts.values());
  const first = plus(p.today, -((at(p.today).getDay() + 6) % 7) - (WEEKS - 1) * 7);
  const weeks = Array.from({ length: WEEKS }, (_, w) => Array.from({ length: 7 }, (_, d) => plus(first, w * 7 + d)).filter((d) => d <= p.today));
  const sum = [...counts.values()].reduce((a, b) => a + b, 0);
  // The root keeps one very busy day from making all others look alike.
  const level = (n: number): number => Math.ceil(4 * Math.sqrt(n / max));
  const said = (day: string): string => txPlural('profile.onDay', counts.get(day) ?? 0, at(day).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }));
  const [picked, setPicked] = useState('');
  return (
    <>
      <div className="pro-heat" role="img" aria-label={tx('profile.activitySaid', num(sum), num(counts.size))}>
        {weeks.map((days, w) => {
          // A month is named above the week its first day lies in.
          const starts = days.find((d) => d.endsWith('-01'));
          return (
            <div key={days[0]}>
              <span>{starts && w < WEEKS - 2 && at(starts).toLocaleDateString(LOCALE, { month: 'short' })}</span>
              {days.map((d) => (
                <i key={d} className={d === picked ? 'on' : undefined} data-level={level(counts.get(d) ?? 0)} title={said(d)} onClick={() => setPicked(d === picked ? '' : d)} />
              ))}
            </div>
          );
        })}
      </div>
      <p className="pro-legend">
        <span role="status">{picked ? said(picked) : tx('profile.activitySaid', num(sum), num(counts.size))}</span>
        <span aria-hidden="true">
          {tx('profile.less')}
          {[0, 1, 2, 3, 4].map((l) => (
            <i key={l} data-level={l} />
          ))}
          {tx('profile.more')}
        </span>
      </p>
    </>
  );
}
