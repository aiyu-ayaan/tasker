import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { sizeText } from '@shared/backup.js';
import type { ServerHealth, ServerNumbers } from '@shared/health.js';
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

  return (
    <>
      <div className="health-again">
        <button type="button" className="btn" disabled={asking} onClick={load}>
          {tx(asking ? 'overview.checking' : 'overview.checkAgain')}
        </button>
      </div>
      {health && (
        <>
          <Health h={health} />
          <Storage h={health} />
          {health.numbers && <Numbers n={health.numbers} />}
        </>
      )}
    </>
  );
}

function Health({ h }: { h: ServerHealth }) {
  const works = (ok: boolean) => ({ state: ok ? 'good' : 'bad', children: tx(ok ? 'overview.works' : 'overview.problem') }) as const;
  const s3 = h.imageStore.kind === 's3';
  return (
    <section>
      <h3>{tx('overview.health')}</h3>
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

const Amount = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <Row label={label} {...(hint ? { hint } : {})}>
    <span className="health">{children}</span>
  </Row>
);

function Storage({ h: { storage: s, imageStore, live } }: { h: ServerHealth }) {
  const unknown = <span className="muted">{tx('overview.unknown')}</span>;
  const size = (bytes: number | null): ReactNode => (bytes === null ? unknown : bytes ? sizeText(bytes) : '0 KB');
  return (
    <section>
      <h3>{tx('overview.storage')}</h3>
      <Amount label={tx('overview.database')} hint={tx('overview.databaseSize')}>{size(s.database)}</Amount>
      <Amount label={tx('settings.images')} hint={tx('overview.imagesSize')}>{size(s.images)}</Amount>
      <Amount label={tx('overview.files')} hint={tx('overview.filesSize')}>{size(s.files)}</Amount>
      {live !== null && <Amount label={tx('overview.liveSize')} hint={tx('overview.liveSizeHint')}>{unknown}</Amount>}
      <Amount label={tx('overview.free')} hint={tx(imageStore.kind === 's3' ? 'overview.freeHintS3' : 'overview.freeHint')}>
        {s.disk ? tx('overview.freeOf', sizeText(s.disk.free), sizeText(s.disk.size)) : unknown}
      </Amount>
    </section>
  );
}

function Numbers({ n }: { n: ServerNumbers }) {
  const most = Math.max(1, ...n.weeks.map((w) => w.done));
  return (
    <section>
      <h3>{tx('overview.numbers')}</h3>
      <p className="pf-hint">{tx('overview.numbersHint')}</p>
      <Amount label={tx('settings.people')}>{n.people.toLocaleString()}</Amount>
      <Amount label={tx('overview.active7')} hint={tx('overview.activeHint')}>{tx('overview.atLeast', n.active7.toLocaleString())}</Amount>
      <Amount label={tx('overview.active30')}>{tx('overview.atLeast', n.active30.toLocaleString())}</Amount>
      <Amount label={tx('overview.projects')}>{n.projects.toLocaleString()}</Amount>
      <Amount label={tx('overview.tasks')}>{n.tasks.toLocaleString()}</Amount>
      <Amount label={tx('overview.pages')}>{n.pages.toLocaleString()}</Amount>
      <h4 id="weeks">{tx('overview.weeks')}</h4>
      <p className="pf-hint">{tx('overview.weeksHint')}</p>
      <ol className="weeks" aria-labelledby="weeks">
        {n.weeks.map((w, i) => {
          // At noon, so that it is the same day in every time zone of the browser.
          const day = new Date(`${w.from}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
          return (
            <li key={w.from} title={tx('overview.week', day, w.done)}>
              <span>{i === n.weeks.length - 1 ? tx('overview.thisWeek') : day}</span>
              <b>{w.done.toLocaleString()}</b>
              <i style={{ height: `${(w.done / most) * 100}px` }} />
            </li>
          );
        })}
      </ol>
    </section>
  );
}
