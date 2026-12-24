import { useCallback, useEffect, useState } from 'react';
import { backupTime, runFailed, sizeText as size, type BackupAdmin, type BackupFiles, type Schedule } from '@shared/backup.js';
import { api, ApiError, type Account } from '../api.js';
import { Code, message, Row } from '../ui/setParts.js';
import { tx } from '../../shared/i18n/index.js';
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
  const busy = restarting ? tx('backup.restarting') : running && tx(running === 'restore' ? 'backup.restoring' : 'backup.running');

  return (
    <>
      {!info.key && (
        <div className="backup-key" role="alert">
          <b>{tx('backup.keyMissing')}</b>
          <p>{tx('backup.keyMissingHint')}</p>
          <NewKey />
        </div>
      )}
      <Row label={tx('backup.now')} hint={`${tx('backup.nowHint')} ${!info.targets.some((t) => t.on) ? tx('backup.noTarget') : last ? tx('backup.last', `${when(last.at)}, ${tx(runFailed(last) ? 'backup.failed' : 'backup.ok')}`) : tx('backup.never')}`}>
        {busy ? (
          <span role="status">{busy}</span>
        ) : (
          <button type="button" className="btn primary" disabled={!info.key || !info.targets.some((t) => t.on)} onClick={() => void act(api.runBackup, '')}>
            {tx('backup.now')}
          </button>
        )}
      </Row>
      <ScheduleCard key={JSON.stringify(info.schedule)} info={info} act={act} />
      <BackupItems list="targets" info={info} act={act} />
      <BackupItems list="channels" info={info} act={act} />
      <Files key={`${last?.at}${JSON.stringify(info.targets.map((t) => [t.id, t.fields, t.secrets]))}`} info={info} me={me} busy={!!busy} act={act} say={say} />
      {info.runs.length > 0 && (
        <section className="ai-card">
          <header>
            <h3>{tx('backup.runsTitle')}</h3>
          </header>
          <ul>
            {info.runs.slice(0, 10).map((r) => (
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
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** Made in the browser, so that it is new each time and never on its way through anything. */
function NewKey() {
  const [key] = useState(() => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join(''));
  return <Code lang=".env" code={`BACKUP_KEY=${key}`} />;
}

const PRESETS = { daily: '0 3 * * *', hourly: '0 */6 * * *', weekly: '0 3 * * 0', monthly: '0 3 1 * *' };

function ScheduleCard({ info, act }: { info: BackupAdmin; act: Act }) {
  const s = info.schedule;
  const known = (Object.keys(PRESETS) as (keyof typeof PRESETS)[]).find((k) => PRESETS[k] === s.cron);
  const [own, setOwn] = useState(!known);
  const [cron, setCron] = useState(s.cron);
  // The hours are those of whoever sets it.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const save = (patch: Partial<Schedule>): void => void act(() => api.setBackupSchedule({ ...s, zone, ...patch }));
  return (
    <section className="ai-card">
      <header>
        <div>
          <h3>{tx('backup.scheduleTitle')}</h3>
          <p>{info.next ? tx('backup.next', when(info.next)) : tx('backup.scheduleOn')}</p>
        </div>
        <Switch label={tx('backup.scheduleOn')} on={s.on} set={(on) => save({ on })} />
      </header>
      <div className="backup-when">
        <select
          aria-label={tx('backup.often')}
          value={own ? 'own' : known}
          onChange={(e) => {
            const k = e.target.value as keyof typeof PRESETS | 'own';
            setOwn(k === 'own');
            if (k !== 'own') save({ cron: PRESETS[k] });
          }}
        >
          {(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((k) => (
            <option key={k} value={k}>
              {tx(`backup.${k}`)}
            </option>
          ))}
          <option value="own">{tx('backup.ownCron')}</option>
        </select>
        {own && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save({ cron: cron.trim() });
            }}
          >
            <input aria-label={tx('backup.cron')} required maxLength={100} spellCheck={false} value={cron} onChange={(e) => setCron(e.target.value)} />
            <button className="btn">{tx('settings.save')}</button>
          </form>
        )}
        <small>
          {own && `${tx('backup.cronHint')} `}
          {tx('backup.zone', s.on ? s.zone : zone)}
        </small>
      </div>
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
          <label className="btn backup-file">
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
