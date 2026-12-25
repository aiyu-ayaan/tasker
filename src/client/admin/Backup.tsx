import { useCallback, useEffect, useState } from 'react';
import { backupTime, cronOf, EVERY_HOURS, PLAN, planOf, runFailed, sizeText as size, type BackupAdmin, type BackupFiles, type Schedule, type Plan } from '@shared/backup.js';
import { api, ApiError, type Account } from '../api.js';
import { Code, message, Row } from '../ui/setParts.js';
import { LOCALE, tx } from '../../shared/i18n/index.js';
import type { Say } from './Admin.js';
import { Switch } from './Ai.js';
import { BackupItems, type Act } from './BackupItem.js';
import { Modal } from './Modal.js';

const POLL_MS = 2000;
const when = (iso: string | Date): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

/** Everything on the server in one file: when, where to, who hears of it, and back again. */
export function Backup({ me, say }: { me: Account; say: Say }) {
  const [info, setInfo] = useState<BackupAdmin | null>(null);
  /** The server goes away for a moment after a backup was brought back. */
  const [restarting, setRestarting] = useState(false);
  const act = useCallback<Act>(
    (what, said = tx('settings.saved')) =>
      what().then(
        (next) => {
          setInfo(next);
          if (said) say(said);
          return next;
        },
        (e: unknown) => {
          say(message(e, tx('dialogs.savingFailed')));
          return null;
        },
      ),
    [say],
  );
  useEffect(() => void act(api.backup, ''), [act]);

  const running = info?.running ?? null;
  useEffect(() => {
    if (!running && !restarting) return;
    const timer = setInterval(() => {
      api.backup().then(
        (next) => {
          setInfo(next);
          const last = next.runs[0];
          if (running === 'restore' && !next.running && last?.what === 'restore' && !last.error) setRestarting(true);
        },
        (e: unknown) => {
          // It is back, and nobody is signed in any more.
          if (e instanceof ApiError && e.status === 401) location.reload();
          else if (running === 'restore') setRestarting(true);
        },
      );
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [running, restarting]);

  if (!info) return null;
  const last = info.runs[0];
  const place = info.targets.some((t) => t.on);
  const busy = restarting ? tx('backup.restarting') : running && tx(running === 'restore' ? 'backup.restoring' : 'backup.running');

  return (
    <>
      <section className={`backup-state${info.key && place ? '' : ' bad'}`}>
        <header>
          <div>
            <h3>{tx(info.key && place ? 'backup.ready' : 'backup.notReady')}</h3>
            <p>
              {tx('backup.nowHint')} {last ? tx('backup.last', `${when(last.at)}, ${tx(runFailed(last) ? 'backup.failed' : 'backup.ok')}`) : tx('backup.never')}
            </p>
          </div>
          {busy ? (
            <span role="status">{busy}</span>
          ) : (
            <button type="button" className="btn primary" disabled={!info.key || !place} onClick={() => void act(api.runBackup, '')}>
              {tx('backup.now')}
            </button>
          )}
        </header>
        <ul>
          <Need ok={info.key} label={tx('backup.needKey')} said={tx(info.key ? 'backup.keySet' : info.keyShort ? 'backup.shortKey' : 'backup.keyNotSet')} />
          <Need ok={place} label={tx('backup.needPlace')} said={place ? info.targets.filter((t) => t.on).map((t) => t.name).join(', ') : tx('backup.noTarget')} />
          <Need ok={info.schedule.on} optional label={tx('backup.scheduleTitle')} said={!info.schedule.on || !info.next ? tx('backup.scheduleOff') : info.key && place ? tx('backup.next', soon(info.next)) : tx('backup.nextFails', soon(info.next))} />
        </ul>
        {!info.key && <SetKey again={() => act(api.backup, '').then((now) => now && !now.key && say(tx('backup.stillNoKey')))} />}
      </section>
      <div className="backup-sides">
        <div>
          <ScheduleCard key={JSON.stringify(info.schedule)} info={info} act={act} />
          <BackupItems list="targets" info={info} act={act} />
          <BackupItems list="channels" info={info} act={act} />
        </div>
        <div>
          <Runs info={info} />
          <Files key={`${last?.at}${JSON.stringify(info.targets.map((t) => [t.id, t.fields, t.secrets]))}`} info={info} me={me} busy={!!busy} act={act} say={say} />
        </div>
      </div>
    </>
  );
}

/** One of the things a backup needs, and whether it is there. */
function Need({ ok, optional, label, said }: { ok: boolean; optional?: boolean; label: string; said: string }) {
  return (
    <li className={ok ? 'good' : optional ? 'muted' : 'bad'}>
      <span aria-hidden="true">{ok ? '✓' : optional ? '–' : '!'}</span>
      <div>
        <b>{label}</b>
        <small>{said}</small>
      </div>
    </li>
  );
}

/** The key is made on request only: one that simply stands there looks like the one the server uses. */
function SetKey({ again }: { again: () => Promise<unknown> }) {
  const [key, setKey] = useState<string | null>(null);
  // In the browser, so that it is new each time and never on its way through anything.
  const make = (): void => setKey([...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join(''));
  return (
    <ol className="backup-setkey">
      <li>
        <p>{tx('backup.step1')}</p>
        {key ? (
          <>
            <Code lang=".env" code={`BACKUP_KEY=${key}`} />
            <p className="backup-help">{tx('backup.keyProposed')}</p>
          </>
        ) : (
          <button type="button" className="btn" onClick={make}>
            {tx('backup.makeKey')}
          </button>
        )}
      </li>
      <li>
        <p>{tx('backup.step2')}</p>
        <Code lang={tx('backup.terminal')} code="docker compose up -d" />
      </li>
      <li>
        <p>{tx('backup.step3')}</p>
        <button type="button" className="btn" onClick={() => void again()}>
          {tx('overview.checkAgain')}
        </button>
      </li>
    </ol>
  );
}

function Runs({ info }: { info: BackupAdmin }) {
  return (
    <>
      {info.runs.length > 0 && (
        <section className="ai-card">
          <header>
            <h3>{tx('backup.runsTitle')}</h3>
          </header>
          <ul>
            {info.runs.slice(0, 10).map((r, n) => (
              <li key={r.at} className="backup-item">
                <div className="ai-what">
                  <b>{when(r.at)}</b>
                  <small>
                    {tx(`backup.what.${r.what}`)}
                    {r.size > 0 && ` · ${size(r.size)}`} · {Math.max(1, Math.round(r.ms / 1000))} s
                  </small>
                </div>
                <span className={runFailed(r) ? 'bad' : 'good'}>{tx(runFailed(r) ? 'backup.failed' : 'backup.ok')}</span>
                {[r.error, ...r.targets.map((t) => t.error && `${t.name}: ${t.error}`)].map((e, i) => e && <p key={i} className="bad">{e}</p>)}
                {!r.log?.length && runFailed(r) && <p className="muted">{tx('backup.noLog')}</p>}
                {!!r.log?.length && (
                  <details className="backup-log" open={n === 0 && runFailed(r)}>
                    <summary>{tx('backup.log')}</summary>
                    <Code lang={tx('backup.log')} code={r.log.join('\n')} />
                  </details>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** Monday first; 7 January 2024 was a Sunday. */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ d, name: new Date(2024, 0, 7 + d).toLocaleDateString(LOCALE, { weekday: 'long' }) }));
const soon = (iso: string): string => new Date(iso).toLocaleString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

function ScheduleCard({ info, act }: { info: BackupAdmin; act: Act }) {
  const s = info.schedule;
  const [plan, setPlan] = useState(() => planOf(s.cron) ?? PLAN);
  const [own, setOwn] = useState(() => !planOf(s.cron));
  const [text, setText] = useState(s.cron);
  const cron = own ? text.trim() : plan.time && cronOf(plan);
  const set = (patch: Partial<Plan>): void => setPlan({ ...plan, ...patch });
  // The hours are those of whoever sets it.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const save = (patch: Partial<Schedule>): void => void act(() => api.setBackupSchedule({ ...s, zone, ...patch }));
  return (
    <section className="ai-card">
      <header>
        <div>
          <h3>{tx('backup.scheduleTitle')}</h3>
          <p>{info.next ? tx('backup.next', soon(info.next)) : tx('backup.scheduleOff')}</p>
        </div>
        <Switch label={tx('backup.scheduleOn')} on={s.on} set={(on) => save(on && cron ? { on, cron } : { on })} />
      </header>
      <form
        className="backup-when"
        onSubmit={(e) => {
          e.preventDefault();
          if (cron) save({ cron });
        }}
      >
        <select
          aria-label={tx('backup.often')}
          value={own ? 'own' : plan.every}
          onChange={(e) => {
            const every = e.target.value as Plan['every'] | 'own';
            setOwn(every === 'own');
            if (every === 'own') setText(cron || s.cron);
            else set({ every });
          }}
        >
          <option value="day">{tx('backup.everyDay')}</option>
          <option value="week">{tx('backup.everyWeek')}</option>
          <option value="month">{tx('backup.everyMonth')}</option>
          <option value="hours">{tx('backup.everyHours')}</option>
          <option value="own">{tx('backup.ownCron')}</option>
        </select>
        {own && <input aria-label={tx('backup.cron')} required maxLength={100} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />}
        {!own && plan.every === 'hours' && (
          <select aria-label={tx('backup.everyHours')} value={plan.hours} onChange={(e) => set({ hours: Number(e.target.value) })}>
            {EVERY_HOURS.map((h) => (
              <option key={h} value={h}>
                {h === 1 ? tx('backup.everyHour') : tx('backup.everyNHours', h)}
              </option>
            ))}
          </select>
        )}
        {!own && plan.every === 'week' && (
          <label>
            {tx('backup.on')}
            <select value={plan.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })}>
              {WEEKDAYS.map(({ d, name }) => (
                <option key={d} value={d}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        {!own && plan.every === 'month' && (
          <label>
            {tx('backup.onDay')}
            <select value={plan.day} onChange={(e) => set({ day: Number(e.target.value) })}>
              {Array.from({ length: 28 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
        )}
        {!own && plan.every !== 'hours' && (
          <label>
            {tx('backup.at')}
            <input type="time" required value={plan.time} onChange={(e) => set({ time: e.target.value })} />
          </label>
        )}
        {cron !== s.cron && <button className="btn primary">{tx('settings.save')}</button>}
        <small>
          {own && `${tx('backup.cronHint')} `}
          {tx('backup.zone', (s.on ? s.zone : zone).replace(/_/g, ' '))}
        </small>
      </form>
    </section>
  );
}

/** What there is in all places, the same backup once. Only the owner brings one back. */
function Files({ info, me, busy, act, say }: { info: BackupAdmin; me: Account; busy: boolean; act: Act; say: Say }) {
  const [places, setPlaces] = useState<BackupFiles | null>(null);
  const [chosen, setChosen] = useState<{ target: string; name: string; label: string } | null>(null);
  const [sending, setSending] = useState(false);
  useEffect(() => {
    let gone = false;
    void api.backupFiles().then((r) => gone || setPlaces(r.places), (e: unknown) => gone || say(message(e, tx('settings.loadFailed'))));
    return () => {
      gone = true;
    };
  }, [say]);

  const files = new Map<string, { size: number; at: { id: string; name: string }[] }>();
  for (const p of places ?? []) {
    for (const f of p.files) {
      const one = files.get(f.name) ?? { size: f.size, at: [] };
      one.at.push({ id: p.target, name: p.name });
      files.set(f.name, one);
    }
  }
  const upload = (file: File): void => {
    setSending(true);
    void api
      .uploadBackup(file)
      .then(() => setChosen({ target: 'upload', name: file.name.slice(0, 200), label: file.name }), (e: unknown) => say(message(e, tx('dialogs.savingFailed'))))
      .finally(() => setSending(false));
  };

  return (
    <section className="ai-card">
      <header>
        <div>
          <h3>{tx('backup.filesTitle')}</h3>
          {me.owner && <p>{tx('backup.fromFileHint')}</p>}
        </div>
        {me.owner && (
          <label className="btn pick-file">
            {tx(sending ? 'backup.uploading' : 'backup.fromFile')}
            <input
              type="file"
              accept=".zip"
              disabled={busy || sending || !info.key}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) upload(file);
                e.target.value = '';
              }}
            />
          </label>
        )}
      </header>
      {places?.map((p) => p.error && info.targets.some((t) => t.id === p.target && t.on) && <p key={p.target} className="ai-none bad">{tx('backup.doesNot', p.name, p.error)}</p>)}
      {places && !files.size && <p className="ai-none">{tx('backup.noFiles')}</p>}
      <ul className="backup-files">
        {[...files].sort(([a], [b]) => backupTime(b)!.getTime() - backupTime(a)!.getTime()).map(([name, f]) => (
          <li key={name} className="backup-item">
            <div className="ai-what">
              <b>{when(backupTime(name)!)}</b>
              <small>
                {size(f.size)} · {f.at.map((p) => p.name).join(', ')}
                {name.includes('-before-restore') && ` · ${tx('backup.beforeRestore')}`}
              </small>
            </div>
            <div className="ai-do">
              <a className="btn tiny" href={`/api/admin/backup/files/${f.at[0]!.id}/${name}`} download={name}>
                {tx('backup.download')}
              </a>
              {me.owner && (
                <button type="button" className="btn tiny" disabled={busy || !info.key} onClick={() => setChosen({ target: f.at[0]!.id, name, label: when(backupTime(name)!) })}>
                  {tx('backup.restore')}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {chosen && (
        <Modal title={tx('backup.restoreTitle')} onClose={() => setChosen(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const password = String(new FormData(e.currentTarget).get('password'));
              void act(() => api.restoreBackup(chosen.target, chosen.name, password), '').then((ok) => ok && setChosen(null));
            }}
          >
            <p>
              <b>{chosen.label}</b>
            </p>
            <p className="backup-help">{tx('backup.restoreHint')}</p>
            <label className="field">
              <span>{tx('admin.yourPassword')}</span>
              <input name="password" type="password" required autoComplete="current-password" />
            </label>
            <footer>
              <button className="btn primary">{tx('backup.restoreYes')}</button>
            </footer>
          </form>
        </Modal>
      )}
    </section>
  );
}
