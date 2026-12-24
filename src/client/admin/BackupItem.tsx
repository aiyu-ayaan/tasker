import { useState, type FormEvent } from 'react';
import { CHANNEL_KINDS, TARGET_KINDS, fieldsOf, type BackupAdmin, type BackupChannel, type BackupTarget, type ChannelKind, type TargetKind } from '@shared/backup.js';
import { api } from '../api.js';
import { tx } from '../../shared/i18n/index.js';
import { Code } from '../ui/setParts.js';
import { CONSOLE } from './SignIn.js';
import { Remove, Switch } from './Ai.js';
import { Modal } from './Modal.js';

export type Act = (what: () => Promise<BackupAdmin>, said?: string) => Promise<BackupAdmin | null>;
type Item = BackupTarget | BackupChannel;

/** The places backups go to, or the channels that hear of them: both are a list of things with a few fields. */
export function BackupItems({ list, info, act }: { list: 'targets' | 'channels'; info: BackupAdmin; act: Act }) {
  const [open, setOpen] = useState<Item | 'new' | null>(null);
  const [said, setSaid] = useState<Record<string, { ok: boolean | null; text: string }>>({});
  const all: Item[] = info[list];
  const places = list === 'targets';

  const test = async (x: Item): Promise<void> => {
    const say = (ok: boolean | null, text: string): void => setSaid((s) => ({ ...s, [x.id]: { ok, text } }));
    say(null, tx('backup.testing'));
    let error: string | null = null;
    await act(async () => {
      const r = await api.testBackupItem(list, x.id);
      error = r.error;
      return r.overview;
    }, '').then((r) => (r ? say(!error, error ? tx('backup.doesNot', x.name, error) : tx('backup.works', x.name)) : setSaid({})));
  };

  return (
    <section className="ai-card">
      <header>
        <div>
          <h3>{tx(places ? 'backup.targetsTitle' : 'backup.channelsTitle')}</h3>
          <p>{tx(places ? 'backup.targetsHint' : 'backup.channelsHint')}</p>
        </div>
        <button type="button" className="btn primary" onClick={() => setOpen('new')}>
          {tx(places ? 'backup.addTarget' : 'backup.addChannel')}
        </button>
      </header>
      {!all.length && <p className="ai-none">{tx(places ? 'backup.noTargets' : 'backup.noChannels')}</p>}
      <ul>
        {all.map((x) => {
          const s = said[x.id] ?? (x.error ? { ok: false, text: x.error } : null);
          const connected = x.secrets.includes('refresh');
          return (
            <li key={x.id} className="backup-item">
              <div className="ai-what">
                <b>{x.name}</b>
                <small>
                  {x.name !== tx(`backup.kind.${x.kind}`) && `${tx(`backup.kind.${x.kind}`)} · `}
                  {'keep' in x ? tx('backup.keepShort', x.keep) : tx(x.when === 'always' ? 'backup.whenAlways' : 'backup.whenFailed')}
                </small>
              </div>
              <div className="ai-do">
                {x.kind === 'drive' && (
                  <a className={`btn tiny${connected ? '' : ' primary'}`} href={`/api/oauth/google?drive=${x.id}`}>
                    {tx(connected ? 'backup.reconnectDrive' : 'backup.connectDrive')}
                  </a>
                )}
                <button type="button" className="btn tiny" disabled={s?.ok === null} onClick={() => void test(x)}>
                  {tx('backup.test')}
                </button>
                <button type="button" className="btn tiny" aria-label={tx('admin.aiEditOf', x.name)} onClick={() => setOpen(x)}>
                  {tx('admin.aiEdit')}
                </button>
                <Switch label={tx('admin.aiUse', x.name)} on={x.on} set={(on) => {
                    setSaid({});
                    void act(() => api.saveBackupItem(list, x.id, { ...x, on }));
                  }} />
              </div>
              {s && (
                <p role="status" className={s.ok === false ? 'bad' : s.ok ? 'ok' : undefined}>
                  {s.text}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {open && (
        <Edit
          list={list}
          x={open === 'new' ? null : open}
          info={info}
          act={act}
          onClose={() => {
            setOpen(null);
            setSaid({});
          }}
        />
      )}
    </section>
  );
}

const DRIVE_API = 'https://console.cloud.google.com/apis/library/drive.googleapis.com';
/** Google sends people back only to a domain with https, or to this very machine. */
const googleTakes = (at: { protocol: string; hostname: string }): boolean =>
  ['localhost', '127.0.0.1', '[::1]'].includes(at.hostname) || (at.protocol === 'https:' && /\.[a-z][\w-]*$/i.test(at.hostname));

function Edit({ list, x, info, act, onClose }: { list: 'targets' | 'channels'; x: Item | null; info: BackupAdmin; act: Act; onClose: () => void }) {
  const kinds: readonly (TargetKind | ChannelKind)[] = list === 'targets' ? TARGET_KINDS : CHANNEL_KINDS;
  const [kind, setKind] = useState(x?.kind ?? kinds[0]!);
  const [busy, setBusy] = useState(false);
  /** Google Drive needs an app at Google, and then somebody who agrees there. */
  const noApp = kind === 'drive' && !info.google;
  const connect = kind === 'drive' && !x?.secrets.includes('refresh');

  const save = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const get = (k: string): string => String(f.get(k) ?? '').trim();
    setBusy(true);
    const done = await act(async () => {
      if (noApp) await api.updateServer({ provider: { name: 'google', clientId: get('clientId'), clientSecret: get('clientSecret'), origin: location.origin } });
      return api.saveBackupItem(list, x?.id ?? null, {
        kind,
        name: get('name'),
        on: x?.on ?? true,
        fields: Object.fromEntries(fieldsOf(kind).map((d) => [d.key, get(d.key)])),
        ...(list === 'targets' ? { keep: Number(get('keep')) } : { when: get('when') as BackupChannel['when'] }),
      });
    });
    setBusy(false);
    if (!done) return;
    const id = x?.id ?? done.targets.find((t) => !info.targets.some((o) => o.id === t.id))?.id;
    if (connect && id) location.assign(`/api/oauth/google?drive=${id}`);
    else onClose();
  };

  return (
    <Modal title={x?.name ?? tx(list === 'targets' ? 'backup.addTarget' : 'backup.addChannel')} onClose={onClose}>
      <form onSubmit={(e) => void save(e)}>
        {!x && (
          <label className="field">
            <span>{tx('backup.what')}</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {tx(`backup.kind.${k}`)}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="backup-help">{tx(`backup.help.${kind}`, info.folder)}</p>
        {kind === 'drive' && !googleTakes(location) && <p className="backup-help bad">{tx('backup.driveAddress', location.origin)}</p>}
        {connect && !noApp && (
          <p className="backup-help">
            <a href={DRIVE_API} target="_blank" rel="noreferrer">
              {tx('backup.driveApi')}
            </a>
            {'. '}
            {tx('backup.driveApiOn')}
          </p>
        )}
        {noApp && (
          <>
            <ol className="backup-steps">
              <li>
                <a href={DRIVE_API} target="_blank" rel="noreferrer">
                  {tx('backup.driveApi')}
                </a>{' '}
                {tx('backup.driveApiHint')}
              </li>
              <li>
                <a href="https://console.cloud.google.com/auth/audience" target="_blank" rel="noreferrer">
                  {tx('backup.driveAudience')}
                </a>{' '}
                {tx('backup.driveAudienceHint')}
              </li>
              <li>
                <a href={CONSOLE.google} target="_blank" rel="noreferrer">
                  {tx('backup.driveClient')}
                </a>{' '}
                {tx('backup.driveClientHint')}
                <Code lang={tx('settings.redirect')} code={`${location.origin}/api/oauth/google/callback`} />
              </li>
              <li>{tx('backup.drivePaste')}</li>
            </ol>
            <label className="field">
              <span>{tx('settings.clientId')}</span>
              <input name="clientId" required autoComplete="off" spellCheck={false} />
            </label>
            <label className="field">
              <span>{tx('settings.clientSecret')}</span>
              <input name="clientSecret" type="password" required autoComplete="new-password" />
            </label>
            <p className="backup-help">{tx('backup.driveAlsoSignIn')}</p>
          </>
        )}
        <div key={kind}>
          {fieldsOf(kind).map((d) => {
            const kept = !!d.secret && !!x?.secrets.includes(d.key);
            return (
              <label className="field" key={d.key}>
                <span>
                  {tx(`backup.field.${d.key}`)}
                  {d.optional && ` (${tx('backup.optional')})`}
                </span>
                <input
                  name={d.key}
                  type={d.secret ? 'password' : d.url ? 'url' : 'text'}
                  autoComplete={d.secret ? 'new-password' : 'off'}
                  spellCheck={false}
                  required={!d.optional && !kept}
                  defaultValue={x?.fields[d.key] ?? ''}
                  placeholder={kept ? tx('settings.secretKept') : ''}
                />
              </label>
            );
          })}
          <label className="field">
            <span>{tx('admin.aiName')}</span>
            <input name="name" required maxLength={80} defaultValue={x?.name ?? tx(`backup.kind.${kind}`)} />
          </label>
        </div>
        {list === 'targets' ? (
          <label className="field">
            <span>{tx('backup.keep')}</span>
            <input name="keep" type="number" required min={1} max={365} defaultValue={x && 'keep' in x ? x.keep : 7} />
          </label>
        ) : (
          <label className="field">
            <span>{tx('backup.when')}</span>
            <select name="when" defaultValue={x && 'when' in x ? x.when : 'always'}>
              <option value="always">{tx('backup.whenAlways')}</option>
              <option value="failed">{tx('backup.whenFailed')}</option>
            </select>
          </label>
        )}
        <footer>
          {x && <Remove onYes={() => void act(() => api.removeBackupItem(list, x.id)).then((ok) => ok && onClose())} />}
          <button className="btn primary" disabled={busy}>
            {tx(connect ? 'backup.saveConnect' : 'settings.save')}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
