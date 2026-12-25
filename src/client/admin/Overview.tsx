import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { sizeText } from '@shared/backup.js';
import type { Drive, ServerHealth, ServerNumbers } from '@shared/health.js';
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
      {health.numbers && <Tiles n={health.numbers} />}
      <div className="admin-grid">
        <Health h={health} again={again} />
        <Storage h={health} />
        <Drives h={health} />
        {health.numbers && <Active n={health.numbers} />}
        {health.numbers && <Weeks n={health.numbers} />}
      </div>
    </>
  );
}

function Tiles({ n }: { n: ServerNumbers }) {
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
      {tile(tx('settings.people'), n.people)}
      {tile(tx('overview.projects'), n.projects)}
      {tile(tx('overview.tasks'), n.tasks, tx('overview.tasksDone', n.done.toLocaleString()))}
      {tile(tx('overview.pages'), n.pages)}
    </dl>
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

const Amount = ({ label, hint, children }: { label: string; hint: string; children: ReactNode }) => (
  <Row label={label} hint={hint}>
    <span className="health">{children}</span>
  </Row>
);

const share = (part: number, of: number): string => `${of ? (part / of) * 100 : 0}%`;

function Storage({ h: { storage: s, live } }: { h: ServerHealth }) {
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
      {live !== null && <Amount label={tx('overview.liveSize')} hint={tx('overview.liveSizeHint')}>{unknown}</Amount>}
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
        const used = d.size - d.free;
        const percent = Math.round((used / d.size) * 100);
        return (
          <div key={d.mount} className="health-drive">
            <div>
              <b>{d.device || d.mount}</b>
              <span className="health">{tx('overview.freeOf', sizeText(d.free), sizeText(d.size))}</span>
            </div>
            <div className="health-bar" aria-hidden="true">
              <i className={percent >= 90 ? 'full' : ''} style={{ width: share(used, d.size) }} />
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

function Active({ n }: { n: ServerNumbers }) {
  const bar = (label: string, value: number, text: string) => (
    <div className="health-drive">
      <div>
        <b>{label}</b>
        <span className="health">{text}</span>
      </div>
      <div className="health-bar" aria-hidden="true">
        <i style={{ width: share(value, n.people) }} />
      </div>
    </div>
  );
  const atLeast = (x: number): string => tx('overview.atLeast', x.toLocaleString());
  return (
    <section className="admin-card">
      <header>
        <h3>{tx('overview.active')}</h3>
      </header>
      {bar(tx('overview.active7'), n.active7, atLeast(n.active7))}
      {bar(tx('overview.active30'), n.active30, atLeast(n.active30))}
      {bar(tx('overview.everybody'), n.people, n.people.toLocaleString())}
      <p className="pf-hint">
        {tx('overview.activeHint')} {tx('overview.numbersHint')}
      </p>
    </section>
  );
}

function Weeks({ n }: { n: ServerNumbers }) {
  const most = Math.max(1, ...n.weeks.map((w) => w.done));
  return (
    <section className="admin-card wide">
      <header>
        <h3 id="weeks">{tx('overview.weeks')}</h3>
      </header>
      <p className="pf-hint">{tx('overview.weeksHint')}</p>
      <ol className="weeks" aria-labelledby="weeks">
        {n.weeks.map((w, i) => {
          // At noon, so that it is the same day in every time zone of the browser.
          const day = new Date(`${w.from}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
          return (
            <li key={w.from} title={tx('overview.week', day, w.done)}>
              <span>{i === n.weeks.length - 1 ? tx('overview.thisWeek') : day}</span>
              <b>{w.done.toLocaleString()}</b>
              <i style={{ height: `${(w.done / most) * 160}px` }} />
            </li>
          );
        })}
      </ol>
    </section>
  );
}
