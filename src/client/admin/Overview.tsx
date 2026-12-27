import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { sizeText } from '@shared/backup.js';
import { DAYS, type Drive, type ServerHealth, type ServerNumbers } from '@shared/health.js';
import { api } from '../api.js';
import { message, Row } from '../ui/setParts.js';
import { tx } from '../../shared/i18n/index.js';
import type { Say } from './Admin.js';

const when = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const since = (seconds: number): string => {
  const [days, hours, minutes] = [Math.floor(seconds / 86_400), Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60];
  return days ? tx('overview.daysHours', days, hours) : tx('overview.hoursMinutes', hours, minutes);
};

type State = 'good' | 'bad' | 'muted';
const SIGN: Record<State, string> = { good: '✓', bad: '!', muted: '–' };

function Part({ label, hint, state, children }: { label: string; hint: string; state: State; children: string }) {
  return (
    <Row label={label} hint={hint}>
      <span className={`health ${state}`}>
        <span aria-hidden="true">{SIGN[state]}</span> {children}
      </span>
    </Row>
  );
}

/** How the server is, what it holds and how much it is used. */
export function Overview({ say }: { say: Say }) {
  const [health, setHealth] = useState<ServerHealth | null>(null);
  const [asking, setAsking] = useState(false);
  const load = useCallback(() => {
    setAsking(true);
    api
      .serverHealth()
      .then(setHealth, (e: unknown) => say(message(e, tx('settings.loadFailed'))))
      .finally(() => setAsking(false));
  }, [say]);
  useEffect(load, [load]);

  const again = (
    <button type="button" className="btn" disabled={asking} onClick={load}>
      {tx(asking ? 'overview.checking' : 'overview.checkAgain')}
    </button>
  );
  if (!health) return <div className="health-top">{again}</div>;
  return (
    <>
      <Problems h={health} />
      {health.numbers && <Tiles n={health.numbers} />}
      <div className="health-grid">
        {health.numbers && <Activity n={health.numbers} />}
        <Health h={health} again={again} />
        {health.numbers && <Work n={health.numbers} />}
        <Storage h={health} />
        <Drives h={health} />
      </div>
    </>
  );
}

const usedPercent = (d: Drive): number => Math.round(((d.size - d.free) / d.size) * 100);
const FULL = 90;

/** What needs somebody, first of all: what is wrong, why, and the way to where it is put right. */
function Problems({ h }: { h: ServerHealth }) {
  const b = h.backup;
  const list: { title: string; why: string; go?: string }[] = [
    ...(h.database ? [] : [{ title: tx('overview.database'), why: tx('overview.databaseBad') }]),
    ...(h.live === false ? [{ title: tx('overview.live'), why: tx('overview.liveBad') }] : []),
    ...(h.imageStore.ok ? [] : [{ title: tx('overview.store'), why: tx(h.imageStore.kind === 's3' ? 'overview.storeS3Bad' : 'overview.storeFolderBad') }]),
    ...(b && !b.key ? [{ title: tx('overview.noBackups'), why: tx('overview.backupNoKey'), go: tx('overview.setKey') }] : []),
    ...(b?.key && b.last && !b.last.ok ? [{ title: tx('overview.backupFailed', when(b.last.at)), why: b.last.why ?? '', go: tx('overview.seeLog') }] : []),
    ...h.storage.drives.filter((d) => usedPercent(d) >= FULL).map((d) => ({ title: tx('overview.driveFull', d.device || d.mount), why: tx('overview.driveFullHint', sizeText(d.free)) })),
  ];
  if (!list.length) return null;
  return (
    <ul className="health-problems" aria-label={tx('overview.problems')}>
      {list.map((p) => (
        <li key={p.title}>
          <span aria-hidden="true">!</span>
          <div>
            <b>{p.title}</b>
            <p>{p.why}</p>
          </div>
          {p.go && (
            <a className="btn" href="#backup">
              {p.go}
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

function Tiles({ n }: { n: ServerNumbers }) {
  const week = n.days.slice(-7);
  const added = (what: 'tasks' | 'pages'): string => tx('overview.newWeek', week.reduce((sum, d) => sum + d[what], 0).toLocaleString());
  const tile = (label: string, value: number, more?: string) => (
    <div>
      <dt>{label}</dt>
      <dd>
        {value.toLocaleString()}
        {more && <small>{more}</small>}
      </dd>
    </div>
  );
  return (
    <dl className="health-tiles">
      {tile(tx('overview.unfinished'), n.tasks - n.status.done, tx('overview.ofTasks', n.tasks.toLocaleString()))}
      {tile(tx('overview.doneWeek'), week.reduce((sum, d) => sum + d.done, 0), added('tasks'))}
      {tile(tx('overview.pages'), n.pages, added('pages'))}
      {tile(tx('overview.projects'), n.projects)}
      {tile(tx('settings.people'), n.people, tx('overview.activePeople', n.active7.toLocaleString()))}
    </dl>
  );
}

const MEASURES = ['done', 'tasks', 'pages'] as const;
const RANGES = [30, DAYS] as const;
/** The day as the browser writes it. At noon, so that it is the same day in every time zone. */
const dayText = (day: string): string => new Date(`${day}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
/** The next round number, for the top of the scale. */
const round = (x: number): number => {
  const ten = 10 ** Math.floor(Math.log10(x));
  return [1, 2, 4, 5, 10].map((f) => f * ten).find((r) => r >= x)!;
};

function Pick<T extends string | number>({ label, all, at, set, text }: { label: string; all: readonly T[]; at: T; set: (x: T) => void; text: (x: T) => string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {all.map((x) => (
        <button key={x} type="button" role="radio" aria-checked={x === at} className={x === at ? 'on' : ''} onClick={() => set(x)}>
          {text(x)}
        </button>
      ))}
    </div>
  );
}

/** One bar for a day, or for seven of them in the long range. */
function Activity({ n }: { n: ServerNumbers }) {
  const [what, setWhat] = useState<(typeof MEASURES)[number]>('done');
  const [range, setRange] = useState<number>(RANGES[0]);
  const [at, setAt] = useState<number | null>(null);
  const step = range === DAYS ? 7 : 1;
  const days = n.days.slice(-range);
  const bars = Array.from({ length: days.length / step }, (_, i) => {
    const part = days.slice(i * step, (i + 1) * step);
    return { name: step > 1 ? tx('overview.span', dayText(part[0]!.day), dayText(part.at(-1)!.day)) : dayText(part[0]!.day), from: dayText(part[0]!.day), value: part.reduce((sum, d) => sum + d[what], 0) };
  });
  const [most = 0, second = 0] = bars.map((b) => b.value).sort((a, b) => b - a);
  // A day on which a project was brought in would press all others flat: its bar is cut, and says so.
  const cut = second >= 5 && most > second * 4;
  const top = round(Math.max(4, cut ? second : most));
  const total = bars.reduce((sum, b) => sum + b.value, 0);
  const shown = at === null ? null : bars[at];
  return (
    <section className="admin-card health-activity">
      <header>
        <h3>{tx('overview.activity')}</h3>
        <div className="health-picks">
          <Pick label={tx('overview.measure')} all={MEASURES} at={what} set={setWhat} text={(x) => tx(`overview.measure.${x}`)} />
          <Pick label={tx('overview.range')} all={RANGES} at={range} set={(r) => (setRange(r), setAt(null))} text={(r) => tx(r === DAYS ? 'overview.weeks12' : 'overview.days30')} />
        </div>
      </header>
      <p className="health-sum">
        <b>{(shown?.value ?? total).toLocaleString()}</b> {shown ? shown.name : tx(step > 1 ? 'overview.inWeeks' : 'overview.inDays')}
      </p>
      <div className={`health-plot${step > 1 ? '' : ' days'}`} aria-hidden="true" onPointerLeave={() => setAt(null)}>
        <span className="top">{top.toLocaleString()}</span>
        <span className="half">{(top / 2).toLocaleString()}</span>
        <div>
          {bars.map((b, i) => (
            <span key={b.name} className={at === i ? 'at' : ''} onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)}>
              {b.value > top && <b>{b.value.toLocaleString()}</b>}
              <i className={b.value > top ? 'cut' : ''} style={{ height: share(Math.min(b.value, top), top) }} />
              <small>{(bars.length - 1 - i) % (step > 1 ? 2 : 7) === 0 ? b.from : ''}</small>
            </span>
          ))}
        </div>
      </div>
      <p className="pf-hint">
        {tx('overview.daysHint')} {cut && tx('overview.cutHint')}
      </p>
      <details className="health-table">
        <summary>{tx('overview.asTable')}</summary>
        <table>
          <tbody>
            {bars.map((b) => (
              <tr key={b.name}>
                <th scope="row">{b.name}</th>
                <td>{b.value.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}

const STATUS = ['done', 'progress', 'ready', 'open'] as const;

/** How far all tasks are, in one bar. */
function Work({ n }: { n: ServerNumbers }) {
  return (
    <section className="admin-card">
      <header>
        <h3>{tx('overview.allTasks')}</h3>
        <b className="health">{n.tasks.toLocaleString()}</b>
      </header>
      {/* The rows below say the same in words. */}
      <div className="health-parts" aria-hidden="true">
        {STATUS.map((s) => !!n.status[s] && <i key={s} className={`is-${s}`} style={{ flexGrow: n.status[s] }} />)}
      </div>
      {STATUS.map((s) => (
        <Row key={s} icon={<i className={`health-key is-${s}`} aria-hidden="true" />} label={tx(`overview.status.${s}`)}>
          <span className="health">
            {n.status[s].toLocaleString()} <small className="muted">{Math.round((n.status[s] / Math.max(1, n.tasks)) * 100)} %</small>
          </span>
        </Row>
      ))}
    </section>
  );
}

function Health({ h, again }: { h: ServerHealth; again: ReactNode }) {
  const works = (ok: boolean) => ({ state: ok ? 'good' : 'bad', children: tx(ok ? 'overview.works' : 'overview.problem') }) as const;
  const s3 = h.imageStore.kind === 's3';
  return (
    <section className="admin-card">
      <header>
        <h3>{tx('overview.health')}</h3>
        {again}
      </header>
      <Part label={tx('overview.server')} hint={`${h.version ? `${tx('overview.version', h.version)} ` : ''}${tx('overview.uptime', since(h.uptime))}`} {...works(true)} />
      <Part label={tx('overview.database')} hint={tx(h.database ? 'overview.databaseHint' : 'overview.databaseBad')} {...works(h.database)} />
      <Part
        label={tx('overview.live')}
        hint={tx(h.live === null ? 'overview.liveOff' : h.live ? 'overview.liveHint' : 'overview.liveBad')}
        {...(h.live === null ? { state: 'muted', children: tx('overview.notSetUp') } : works(h.live))}
      />
      <Part
        label={tx('overview.store')}
        hint={tx(h.imageStore.ok ? (s3 ? 'overview.storeS3' : 'overview.storeFolder') : s3 ? 'overview.storeS3Bad' : 'overview.storeFolderBad')}
        {...works(h.imageStore.ok)}
      />
      <BackupPart b={h.backup} />
    </section>
  );
}

function BackupPart({ b }: { b: ServerHealth['backup'] }) {
  const label = tx('settings.backup');
  if (!b) return <Part label={label} hint={tx('overview.backupOff')} state="muted">{tx('overview.notSetUp')}</Part>;
  const next = b.next ? tx('overview.backupNext', when(b.next)) : tx('overview.backupNoSchedule');
  const last = b.last ? tx(b.last.ok ? 'overview.backupLast' : 'overview.backupBad', when(b.last.at)) : tx('overview.backupNever');
  if (!b.key) return <Part label={label} hint={`${tx('overview.backupNoKey')} ${last}`} state="bad">{tx('overview.problem')}</Part>;
  return (
    <Part label={label} hint={`${last} ${next}`} state={!b.last ? 'muted' : b.last.ok ? 'good' : 'bad'}>
      {tx(!b.last ? 'overview.noneYet' : b.last.ok ? 'overview.works' : 'overview.problem')}
    </Part>
  );
}

const share = (part: number, of: number): string => `${of ? (part / of) * 100 : 0}%`;

function Storage({ h: { storage: s } }: { h: ServerHealth }) {
  const unknown = <span className="muted">{tx('overview.unknown')}</span>;
  const kinds = [
    { id: 'database', label: tx('overview.database'), hint: tx('overview.databaseSize'), bytes: s.database },
    { id: 'images', label: tx('settings.images'), hint: tx('overview.imagesSize'), bytes: s.images },
    { id: 'files', label: tx('overview.files'), hint: tx('overview.filesSize'), bytes: s.files },
  ];
  const all = kinds.reduce((sum, k) => sum + (k.bytes ?? 0), 0);
  return (
    <section className="admin-card">
      <header>
        <h3>{tx('overview.tasker')}</h3>
        <b className="health">{all ? sizeText(all) : '0 KB'}</b>
      </header>
      {/* The rows below say the same in words. */}
      <div className="health-parts" aria-hidden="true">
        {kinds.map((k) => !!k.bytes && <i key={k.id} className={`of-${k.id}`} style={{ flexGrow: k.bytes }} title={`${k.label}: ${sizeText(k.bytes)}`} />)}
      </div>
      {kinds.map((k) => (
        <Row key={k.id} icon={<i className={`health-key of-${k.id}`} aria-hidden="true" />} label={k.label} hint={k.hint}>
          <span className="health">{k.bytes === null ? unknown : k.bytes ? sizeText(k.bytes) : '0 KB'}</span>
        </Row>
      ))}
    </section>
  );
}

function Drives({ h: { storage: s, imageStore } }: { h: ServerHealth }) {
  const ours = (d: Drive): number => (d.holds.includes('database') ? (s.database ?? 0) : 0) + (d.holds.includes('images') ? (s.images ?? 0) + (s.files ?? 0) : 0);
  const holds = (d: Drive): string => tx(d.holds.length > 1 ? 'overview.holdsAll' : d.holds[0] === 'database' ? 'overview.holdsDatabase' : 'overview.holdsImages');
  return (
    <section className="admin-card">
      <header>
        <h3>{tx('overview.drives')}</h3>
      </header>
      {!s.drives.length && <p className="muted">{tx('overview.unknown')}</p>}
      {s.drives.map((d) => {
        const percent = usedPercent(d);
        return (
          <div key={d.mount} className="health-drive">
            <div>
              <b>{d.device || d.mount}</b>
              <span className="health">{tx('overview.freeOf', sizeText(d.free), sizeText(d.size))}</span>
            </div>
            <div className="health-bar" aria-hidden="true">
              <i className={percent >= FULL ? 'full' : ''} style={{ width: share(d.size - d.free, d.size) }} />
            </div>
            <p>
              {tx('overview.usedShare', percent, sizeText(ours(d)))} {d.type && tx('overview.driveAt', d.mount, d.type)} {holds(d)}
            </p>
          </div>
        );
      })}
      {imageStore.kind === 's3' && <p className="pf-hint">{tx('overview.drivesS3')}</p>}
    </section>
  );
}
