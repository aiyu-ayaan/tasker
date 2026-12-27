import { useEffect, useRef, useState, type FormEvent } from 'react';
import { REPO, type Github, type GithubClash, type GithubCode, type GithubFile, type GithubRepo, type GithubSync, type GithubWhen } from '@shared/github.js';
import { withSubProjects } from '@shared/projectMode.js';
import { api, ApiError } from '../api.js';
import { copy } from '../copy.js';
import { ProviderIcon } from '../ProviderIcon.js';
import { useStore } from '../store.js';
import { LOCALE, tx } from '../../shared/i18n/index.js';
import { Modal } from './dialogs.js';
import { EncryptionDialog } from './Encryption.js';
import { Row } from './setParts.js';

/** Where the dialog to reopen is noted while one is at GitHub. */
export const GITHUB_BACK = 'tasker.github.back';

/** Keeping projects on GitHub, and bringing them back. */
export function GithubDialog() {
  const id = useStore((s) => s.githubDialog);
  const github = useStore((s) => s.github);
  const close = (): void => useStore.getState().showGithub(null);
  useEffect(() => {
    if (id) void useStore.getState().loadGithub();
  }, [id]);
  if (!id || !github?.on) return null;
  return id === 'restore' ? <Restore github={github} onClose={close} /> : <Keep key={id} id={id} github={github} onClose={close} />;
}

/** Takes the state out of an answer; a key that came with it does not stay in the store. */
const take = ({ on, device, account, syncs, restore }: Github): void => useStore.setState({ github: { on, account, syncs, restore, ...(device ? { device } : {}) } });

/** One request at a time, and what went wrong with the last one. */
function useAsk() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const run = async (what: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await what();
    } catch (e) {
      setError(e instanceof Error ? e : new Error(tx('githubUi.failed')));
    } finally {
      setBusy(false);
    }
  };
  const more = error instanceof ApiError ? error.more : undefined;
  return { busy, error, setError, run, ask: more?.ask, reconnect: !!more?.reconnect };
}

const Problem = ({ text }: { text: string | undefined | null }) =>
  text ? (
    <p className="login-err" role="alert">
      {text}
    </p>
  ) : null;

/** Asks the state again every `ms`, as long as `active`. */
function usePoll(active: boolean, ms: number): void {
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => void useStore.getState().loadGithub(), ms);
    return () => clearInterval(t);
  }, [active, ms]);
}

/** Without an app of one's own: GitHub gives a code, the person types it there, and the server asks until they have. */
function ConnectCode({ again }: { again: boolean }) {
  const [code, setCode] = useState<GithubCode | null>(null);
  const { busy, error, setError, run } = useAsk();
  useEffect(() => {
    if (!code) return;
    let timer: ReturnType<typeof setTimeout>;
    let gone = false;
    const ask = (): void => {
      void api.githubPollCode().then(
        (a) => {
          if (gone) return;
          if (a.waiting) return void (timer = setTimeout(ask, code.interval * 1000));
          setCode(null);
          take(a);
        },
        (e: unknown) => {
          if (gone) return;
          setCode(null);
          setError(e instanceof Error ? e : new Error(tx('githubUi.failed')));
        },
      );
    };
    timer = setTimeout(ask, code.interval * 1000);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [code, setError]);
  if (!code)
    return (
      <>
        <button type="button" className="btn primary" disabled={busy} onClick={() => void run(async () => setCode((await api.githubStartCode()).code))}>
          <ProviderIcon of="github" />
          {tx(again ? 'githubUi.connectAgain' : 'githubUi.connect')}
        </button>
        <Problem text={error?.message} />
      </>
    );
  return (
    <div role="status">
      <p>{tx('githubUi.codeSteps')}</p>
      <p className="gh-code">{code.userCode}</p>
      <div className="gh-actions">
        <button type="button" className="btn" onClick={() => void copy(code.userCode)}>
          {tx('githubUi.copyCode')}
        </button>
        <a className="btn primary" href={code.url} target="_blank" rel="noreferrer">
          {tx('githubUi.openGithub')}
        </a>
      </div>
      <p className="muted">{tx('githubUi.waiting')}</p>
    </div>
  );
}

/** `back`: the dialog that opens again afterwards. */
function ConnectLink({ back, again = false }: { back?: string; again?: boolean }) {
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (back && !again) link.current?.focus();
  }, [back, again]);
  const byCode = useStore((s) => !!s.github?.device);
  if (byCode) return <ConnectCode again={again} />;
  return (
    <a ref={link} className="btn primary" href="/api/oauth/github?repo=1" onClick={() => back && sessionStorage.setItem(GITHUB_BACK, back)}>
      <ProviderIcon of="github" />
      {tx(again ? 'githubUi.connectAgain' : 'githubUi.connect')}
    </a>
  );
}

const Connect = ({ back, what }: { back?: string; what: string }) => (
  <>
    <p>{what}</p>
    <p className="muted">{tx('githubUi.asks')}</p>
    <div className="gh-actions">
      <ConnectLink back={back} />
    </div>
  </>
);

function Switch({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <Row label={label} hint={hint}>
      <input type="checkbox" role="switch" className="set-switch" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </Row>
  );
}

/* --------------------------------------------------------------- Keeping */

const HOURS = [1, 6, 24] as const;
const COUNTS = [10, 25, 100] as const;

function WhenPick({ value, onChange, disabled }: { value: GithubWhen; onChange: (when: GithubWhen) => void; disabled?: boolean }) {
  const hours = value.mode === 'time' ? value.hours : 1;
  const count = value.mode === 'changes' ? value.count : 25;
  const choices: GithubWhen[] = [{ mode: 'manual' }, { mode: 'time', hours }, { mode: 'changes', count }];
  return (
    <fieldset disabled={disabled}>
      <legend>{tx('githubUi.when')}</legend>
      {choices.map((c) => (
        <div key={c.mode} className="gh-when">
          <label className="gh-choice">
            <input type="radio" name="when" checked={value.mode === c.mode} onChange={() => onChange(c)} />
            {tx(`githubUi.when.${c.mode}`)}
          </label>
          {c.mode === 'time' && value.mode === 'time' && (
            <select aria-label={tx('githubUi.when.time')} value={hours} onChange={(e) => onChange({ mode: 'time', hours: Number(e.target.value) as (typeof HOURS)[number] })}>
              {HOURS.map((n) => (
                <option key={n} value={n}>
                  {tx(`githubUi.every${n}`)}
                </option>
              ))}
            </select>
          )}
          {c.mode === 'changes' && value.mode === 'changes' && (
            <select aria-label={tx('githubUi.when.changes')} value={count} onChange={(e) => onChange({ mode: 'changes', count: Number(e.target.value) as (typeof COUNTS)[number] })}>
              {COUNTS.map((n) => (
                <option key={n} value={n}>
                  {tx('githubUi.after', n)}
                </option>
              ))}
            </select>
          )}
        </div>
      ))}
      {value.mode === 'changes' && <p className="pf-hint">{tx('githubUi.whenLeft')}</p>}
    </fieldset>
  );
}

const suggested = (name: string): string =>
  name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100) || 'project';

function Keep({ id, github, onClose }: { id: string; github: Github; onClose: () => void }) {
  const projects = useStore((s) => s.boot?.projects) ?? [];
  const project = projects.find((p) => p.id === id);
  const sync = github.syncs.find((s) => s.projectId === id);
  const [key, setKey] = useState<{ key: string; repo: string; fresh: boolean } | null>(null);
  const [saved, setSaved] = useState(false);
  const [sealing, setSealing] = useState(false);
  // Also while nothing runs: changes waiting and the next time move on.
  usePoll(!!sync, sync?.running ? 1500 : 10_000);
  if (!project) return null;

  const mustSave = !!key?.fresh && !saved;
  // Only now what can be read without the key may go. The dialog stays, to show how it goes on.
  const done = async (): Promise<void> => {
    if (!key?.fresh || sync?.turning !== 'key') return onClose();
    try {
      take(await api.githubKeySaved(id));
      setKey(null);
      setSaved(false);
    } catch (e) {
      useStore.getState().say(e instanceof Error ? e.message : tx('githubUi.failed'));
    }
  };
  return (
    <>
      {/* Escape reaches both dialogs: the one on top takes it. */}
      <Modal title={tx('githubUi.title', project.name)} onClose={() => void (sealing || done())} blocked={mustSave} closeLabel={tx(key?.fresh ? 'dialogs.done' : 'dialogs.close')}>
        <div className="gh">
          {key ? (
            <>
              <ShowKey value={key.key} repo={key.repo} />
              {key.fresh ? (
                <label className="gh-choice">
                  <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
                  {tx('githubUi.keySaved')}
                </label>
              ) : (
                <div className="gh-actions">
                  <button className="btn" onClick={() => setKey(null)}>
                    {tx('githubUi.back')}
                  </button>
                </div>
              )}
            </>
          ) : sync ? (
            <State id={id} github={github} onKey={(k, fresh) => setKey({ key: k, repo: sync.repo, fresh })} />
          ) : github.account ? (
            <SetUp
              id={id}
              name={suggested(project.name)}
              sealed={withSubProjects(projects, id).some((p) => projects.find((x) => x.id === p)?.sealed)}
              onKey={(k, repo) => setKey({ key: k, repo, fresh: true })}
            />
          ) : (
            <Connect back={id} what={tx('githubUi.what')} />
          )}
          {!key && (
            <Row label={tx('githubUi.sealing')} hint={tx(project.sealed ? 'sealing.isOn' : 'sealing.isOff')}>
              <button type="button" className="btn" onClick={() => setSealing(true)}>
                {tx('sealing.menu')}
              </button>
            </Row>
          )}
        </div>
      </Modal>
      {sealing && <EncryptionDialog id={id} onClose={() => setSealing(false)} />}
    </>
  );
}

function SetUp({ id, name: first, sealed, onKey }: { id: string; name: string; sealed: boolean; onKey: (key: string, repo: string) => void }) {
  const [name, setName] = useState(first);
  const [priv, setPriv] = useState(true);
  const [wish, setWish] = useState(false);
  const encrypted = sealed || wish;
  const [when, setWhen] = useState<GithubWhen>({ mode: 'time', hours: 1 });
  const { busy, error, setError, run, ask, reconnect } = useAsk();

  const start = (replace: boolean): Promise<void> =>
    run(async () => {
      const r = await api.githubLink(id, { name: name.trim(), private: priv, encrypted, replace, when });
      // The key first: the state alone would show the running copy for a moment.
      if (r.key) onKey(r.key, r.syncs.find((s) => s.projectId === id)?.repo ?? name);
      take(r);
    });
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    void start(false);
  };
  const changed = <T,>(set: (v: T) => void) => (v: T) => {
    setError(null);
    set(v);
  };

  return (
    <form onSubmit={submit}>
      <p className="muted">{tx('githubUi.what')}</p>
      <label className="field">
        <span>{tx('githubUi.name')}</span>
        <input autoFocus required maxLength={100} pattern="[A-Za-z0-9_.\-]+" title={tx('githubUi.nameHint')} autoComplete="off" spellCheck={false} value={name} onChange={(e) => changed(setName)(e.target.value)} />
      </label>
      <fieldset>
        <legend>{tx('githubUi.who')}</legend>
        {([true, false] as const).map((p) => (
          <label key={String(p)} className="gh-choice">
            <input type="radio" name="who" checked={priv === p} onChange={() => changed(setPriv)(p)} />
            <span>
              {tx(p ? 'githubUi.private' : 'githubUi.public')}
              <small>{tx(p ? 'githubUi.privateHint' : 'githubUi.publicHint')}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <Switch label={tx('githubUi.encrypt')} hint={tx(sealed ? 'githubUi.encryptFixed' : 'githubUi.encryptHint')} checked={encrypted} disabled={sealed} onChange={changed(setWish)} />
      <WhenPick value={when} onChange={setWhen} />
      {!priv && !encrypted && (
        <p className="share-warn" role="alert">
          {tx('githubUi.publicWarning')}
        </p>
      )}
      <Problem text={error?.message} />
      <div className="gh-actions">
        {ask === 'replace' ? (
          <>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void start(true)}>
              {tx('githubUi.replace')}
            </button>
            <button type="button" className="btn" onClick={() => setError(null)}>
              {tx('githubUi.otherName')}
            </button>
          </>
        ) : (
          <>
            <button className="btn primary" disabled={busy}>
              {tx(busy ? 'githubUi.working' : 'githubUi.start')}
            </button>
            {reconnect && <ConnectLink back={id} again />}
          </>
        )}
      </div>
    </form>
  );
}

function ShowKey({ value, repo }: { value: string; repo: string }) {
  const say = useStore((s) => s.say);
  const download = (): void => {
    const href = URL.createObjectURL(new Blob([tx('githubUi.keyFile', repo, value)], { type: 'text/plain' }));
    Object.assign(document.createElement('a'), { href, download: `tasker-key-${repo.split('/').pop()}.txt` }).click();
    setTimeout(() => URL.revokeObjectURL(href), 60_000);
  };
  return (
    <>
      <p className="share-warn">{tx('githubUi.keyWarn')}</p>
      <output className="gh-key" aria-label={tx('githubUi.key')}>
        {value}
      </output>
      <div className="gh-actions">
        <button className="btn" autoFocus onClick={() => void copy(value).then(() => say(tx('dialogs.copied')), () => say(tx('code.copyFailed')))}>
          {tx('githubUi.keyCopy')}
        </button>
        <button className="btn" onClick={download}>
          {tx('githubUi.keyDownload')}
        </button>
      </div>
    </>
  );
}

const relative = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });
function ago(iso: string): string {
  const s = Math.min(0, Math.round((Date.parse(iso) - Date.now()) / 1000));
  if (s > -60) return relative.format(0, 'second');
  if (s > -3600) return relative.format(Math.round(s / 60), 'minute');
  if (s > -86400) return relative.format(Math.round(s / 3600), 'hour');
  return relative.format(Math.round(s / 86400), 'day');
}

const clock = (iso: string): string => {
  const d = new Date(iso);
  const today = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(LOCALE, { ...(today ? {} : { weekday: 'short' }), hour: '2-digit', minute: '2-digit' });
};

/** The time, asked again every `ms`. */
function useNow(ms: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

const COLUMNS = ['title', 'name', 'desc', 'status', 'changelog', 'rows', 'shapes'] as const;
const columnName = (c: string): string => ((COLUMNS as readonly string[]).includes(c) ? tx(`githubUi.column.${c as (typeof COLUMNS)[number]}`) : c.replace(/_id$/, '').replaceAll('_', ' '));

/** The same thing was changed on two devices: which one stays. */
function Clashes({ id, clashes }: { id: string; clashes: GithubClash[] }) {
  const [picked, setPicked] = useState<Record<string, 'mine' | 'theirs'>>({});
  const { busy, error, run } = useAsk();
  const all = clashes.every((c) => picked[c.key]);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => take(await api.githubAnswer(id, picked)));
      }}
    >
      <div className="gh-clashes">
        {clashes.map((c) => (
          <fieldset key={c.key}>
            <legend>{[c.name, c.column && columnName(c.column)].filter(Boolean).join(': ')}</legend>
            {(['mine', 'theirs'] as const).map((side) => (
              <label key={side} className="gh-choice">
                <input type="radio" name={c.key} checked={picked[c.key] === side} onChange={() => setPicked({ ...picked, [c.key]: side })} />
                <span>
                  {tx(`githubUi.${side}`)}
                  <small>{c.column === null ? tx(c[side] === null ? 'githubUi.wasDeleted' : 'githubUi.wasChanged') : c[side] || tx('githubUi.empty')}</small>
                </span>
              </label>
            ))}
          </fieldset>
        ))}
      </div>
      <Problem text={error?.message} />
      <div className="gh-actions">
        <button className="btn primary" disabled={busy || !all}>
          {tx('githubUi.answer')}
        </button>
      </div>
    </form>
  );
}

/** What came from GitHub and went there the last time. */
function Files({ files }: { files: GithubFile[] }) {
  if (!files.length) return null;
  return (
    <details className="gh-files">
      <summary>{tx('githubUi.files', files.length)}</summary>
      {(['in', 'out'] as const).map((way) => {
        const some = files.filter((f) => f.way === way);
        return some.length ? (
          <div key={way}>
            <h4>{tx(way === 'in' ? 'githubUi.filesIn' : 'githubUi.filesOut')}</h4>
            <ul>
              {some.map((f, i) => (
                <li key={i}>
                  <span>{f.name || tx('githubUi.empty')}</span>
                  <small>{tx(`githubUi.${way}.${f.what}`)}</small>
                </li>
              ))}
            </ul>
          </div>
        ) : null;
      })}
    </details>
  );
}

function State({ id, github, onKey }: { id: string; github: Github; onKey: (key: string, fresh: boolean) => void }) {
  const sync = github.syncs.find((s) => s.projectId === id)!;
  const [stopping, setStopping] = useState(false);
  const { busy, error, setError, run, ask, reconnect } = useAsk();
  // Not on a button: they wait while something is being sent.
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => link.current?.focus(), [stopping]);
  const problem = sync.running ? null : sync.error;
  const now = useNow(5000);
  const showKey = (fresh: boolean): Promise<void> =>
    run(async () => {
      const r = await api.githubKey(id);
      if (r.key) onKey(r.key, fresh);
    });
  const encrypt = (replace: boolean): Promise<void> =>
    run(async () => {
      const r = await api.githubLink(id, { name: sync.repo.split('/')[1]!, private: sync.private, encrypted: true, replace, when: sync.when });
      if (r.key) onKey(r.key, true);
      take(r);
    });
  const wait = sync.waitUntil ? Math.ceil((Date.parse(sync.waitUntil) - now) / 60_000) : 0;

  return (
    <>
      <p>
        <ProviderIcon of="github" />{' '}
        <a ref={link} href={`https://github.com/${sync.repo}`} target="_blank" rel="noreferrer" aria-label={`${tx('githubUi.repo')} ${sync.repo}`}>
          {sync.repo}
        </a>
      </p>
      <p className="muted">
        {tx(sync.private ? 'githubUi.isPrivate' : 'githubUi.isPublic')}
        <br />
        {tx(sync.turning ? `githubUi.turning.${sync.turning}` : sync.encrypted ? 'githubUi.isEncrypted' : 'githubUi.isReadable')}
      </p>
      <div role="status">
        {sync.running ? (
          <p>
            {running(sync)}
            {!!sync.both?.total && ` ${tx('githubUi.progress', sync.both.done, sync.both.total)}`}
          </p>
        ) : (
          !problem && !sync.turning && <p className="good">{sync.at ? tx(sync.changes ? 'githubUi.lastSent' : 'githubUi.upToDate', ago(sync.at)) : tx('githubUi.waiting')}</p>
        )}
        {!sync.running && sync.changes > 0 && <p>{sync.changes === 1 ? tx('githubUi.change') : tx('githubUi.changes', sync.changes)}</p>}
        {sync.next && !sync.running && <p className="muted">{tx('githubUi.next', clock(sync.next))}</p>}
      </div>
      {ask === 'replace' ? (
        <p className="share-warn" role="alert">
          {error?.message}
        </p>
      ) : (
        <>
          <Problem text={error?.message ?? problem} />
          {!sync.running && !!sync.both?.clashes.length && <Clashes key={sync.both.clashes.map((c) => c.key).join()} id={id} clashes={sync.both.clashes} />}
          {sync.both && <Files files={sync.both.files} />}
          <WhenPick value={sync.when} disabled={busy} onChange={(when) => void run(async () => take(await api.githubWhen(id, when)))} />
        </>
      )}
      {wait > 0 && !sync.both?.clashes.length && ask !== 'replace' && !sync.turning && !sync.changedThere && (
        <p id="gh-wait" className="pf-hint">
          {tx('githubUi.again', relative.format(wait, 'minute'))}
        </p>
      )}
      {ask === 'replace' ? (
        <div className="gh-actions">
          <button className="btn danger-solid" disabled={busy} onClick={() => void encrypt(true)}>
            {tx('githubUi.encryptGo')}
          </button>
          <button className="btn" autoFocus onClick={() => setError(null)}>
            {tx('githubUi.cancel')}
          </button>
        </div>
      ) : stopping ? (
        <>
          <p role="alert">{tx('githubUi.stopSure')}</p>
          <div className="gh-actions">
            <button className="btn danger-solid" disabled={busy} onClick={() => void run(async () => take(await api.githubStop(id)))}>
              {tx('githubUi.stop')}
            </button>
            <button className="btn" autoFocus onClick={() => setStopping(false)}>
              {tx('githubUi.cancel')}
            </button>
          </div>
        </>
      ) : (
        <div className="gh-actions">
          {sync.turning === 'key' ? (
            <button className="btn primary" disabled={busy} onClick={() => void showKey(true)}>
              {tx('githubUi.saveKey')}
            </button>
          ) : sync.changedThere && !sync.running ? (
            <button className="btn danger-solid" disabled={busy} onClick={() => void run(async () => take(await api.githubSend(id, true)))}>
              {tx('githubUi.replaceThere')}
            </button>
          ) : !!sync.both?.clashes.length && !sync.running ? null : (
          <button className="btn primary" disabled={busy || sync.running || wait > 0} aria-describedby={wait > 0 ? 'gh-wait' : undefined} onClick={() => void run(async () => take(await api.githubSend(id)))}>
            {tx(problem ? 'githubUi.tryAgain' : 'githubUi.sendNow')}
          </button>
          )}
          {(reconnect || !github.account || problem === tx('github.reconnect')) && <ConnectLink back={id} again />}
          {!sync.encrypted && github.account && sync.repo.startsWith(`${github.account.login}/`) && (
            <button className="btn" disabled={busy || sync.running} onClick={() => void encrypt(false)}>
              {tx('githubUi.encryptThis')}
            </button>
          )}
          {sync.encrypted && sync.turning !== 'key' && (
            <button className="btn" disabled={busy} onClick={() => void showKey(false)}>
              {tx('githubUi.showKey')}
            </button>
          )}
          <button className="btn ghost" onClick={() => setStopping(true)}>
            {tx('githubUi.stop')}
          </button>
        </div>
      )}
    </>
  );
}

/* -------------------------------------------------------------- Settings */

/** The connection, and every project kept there with the way to its own page. */
export function GithubSettings() {
  const github = useStore((s) => s.github);
  const projects = useStore((s) => s.boot?.projects) ?? [];
  useEffect(() => void useStore.getState().loadGithub(), []);
  useNow(30_000);
  usePoll(!!github?.syncs.length, github?.syncs.some((s) => s.running) ? 1500 : 10_000);
  if (!github?.on) return null;
  return (
    <div className="gh">
      {github.account ? <GithubCopies login={github.account.login} projects={github.syncs.length} /> : <Connect what={tx('githubUi.settingsConnect')} />}
      {(github.account || github.syncs.length > 0) && <h3>{tx('githubUi.settingsProjects')}</h3>}
      {github.syncs.map((s) => {
        // One in the trash has no page to go to.
        const project = projects.find((p) => p.id === s.projectId);
        return (
          <Row key={s.projectId} label={project?.name ?? s.repo} hint={project && s.repo}>
            <span className={s.error && !s.running ? 'login-err' : 'muted'}>{stateOf(s)}</span>
            {project && (
              <button className="btn" aria-label={tx('githubUi.settingsOpen', project.name)} onClick={() => useStore.getState().showGithub(project.id)}>
                {tx('githubUi.settingsOptions')}
              </button>
            )}
          </Row>
        );
      })}
      {github.account && !github.syncs.length && <p className="pf-hint">{tx('githubUi.settingsNone', tx('githubUi.menu'))}</p>}
    </div>
  );
}

const running = (s: GithubSync): string => tx(s.both?.step ? `githubUi.step.${s.both.step}` : 'githubUi.sending');

/** How a copy is doing, in one line. */
function stateOf(s: GithubSync): string {
  if (s.running) return running(s);
  if (s.error) return s.error;
  if (s.turning) return tx(`githubUi.turning.${s.turning}`);
  return s.at ? tx(s.changes ? 'githubUi.lastSent' : 'githubUi.upToDate', ago(s.at)) : tx('githubUi.waiting');
}

/** The connection for copies on GitHub, not the one to sign in with. */
function GithubCopies({ login, projects }: { login: string; projects: number }) {
  const say = useStore((s) => s.say);
  const [sure, setSure] = useState(false);
  const disconnect = (): void => {
    void api.githubDisconnect().then(
      (github) => useStore.setState({ github }),
      (e: unknown) => say(e instanceof Error ? e.message : tx('dialogs.savingFailed')),
    );
  };
  return (
    <Row icon={<ProviderIcon of="github" />} label={tx('githubUi.copies')} hint={sure ? tx('githubUi.disconnectSure') : tx('githubUi.copiesHint', login, projects)}>
      {sure ? (
        <>
          <button className="btn danger-solid" onClick={disconnect}>
            {tx('settings.disconnect')}
          </button>
          <button className="btn ghost" autoFocus onClick={() => setSure(false)}>
            {tx('githubUi.cancel')}
          </button>
        </>
      ) : (
        <button className="btn" onClick={() => setSure(true)}>
          {tx('settings.disconnect')}
        </button>
      )}
    </Row>
  );
}

/* ------------------------------------------------------------- Restoring */

function Restore({ github, onClose }: { github: Github; onClose: () => void }) {
  const now = github.restore;
  const running = !!now && !now.projectId && !now.error;
  /** Started or seen running here; what finished before is old news. */
  const watching = useRef(running);
  if (running) watching.current = true;
  usePoll(running, 1000);

  useEffect(() => {
    if (!now || running) return;
    const forget = (): Promise<void> => api.githubForgetRestore().then(take, () => undefined);
    if (!watching.current) void forget();
    else if (now.projectId) {
      watching.current = false;
      const project = now.projectId;
      void (async () => {
        const store = useStore.getState();
        await store.load();
        store.setScope(project);
        store.say(tx('githubUi.restored'));
        onClose();
        await forget();
      })();
    }
  }, [now?.projectId, now?.error, running]);

  return (
    <Modal title={tx('githubUi.restore')} sub={tx('githubUi.restoreNew')} onClose={onClose} closeLabel={tx('dialogs.close')}>
      <div className="gh">
        {!github.account ? (
          <Connect back="restore" what={tx('githubUi.whatRestore')} />
        ) : running || now?.projectId ? (
          <div role="status">
            <p>{tx('githubUi.restoring', now!.repo)}</p>
            <progress className="gh-wide" aria-label={tx('githubUi.restoring', now!.repo)} {...(now!.total ? { value: now!.done, max: now!.total } : {})} />
            {now!.total > 0 && <p className="muted">{tx('githubUi.progress', now!.done, now!.total)}</p>}
          </div>
        ) : (
          <Pick failed={now?.error} onStart={() => (watching.current = true)} />
        )}
      </div>
    </Modal>
  );
}

function Pick({ failed, onStart }: { failed: string | null | undefined; onStart: () => void }) {
  const [repos, setRepos] = useState<GithubRepo[] | null>(null);
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [key, setKey] = useState('');
  const [needsKey, setNeedsKey] = useState(false);
  const [keep, setKeep] = useState(false);
  const list = useAsk();
  const go = useAsk();
  useEffect(() => {
    void list.run(async () => setRepos((await api.githubRepos()).repos));
  }, []);

  const typed = text.trim();
  const found = (repos ?? []).filter((r) => r.repo.toLowerCase().includes(typed.toLowerCase()));
  const own = REPO.test(typed) && !found.some((r) => r.repo.toLowerCase() === typed.toLowerCase());
  const choose = (repo: string | null): void => {
    setPicked(repo);
    setNeedsKey(false);
    setKey('');
    go.setError(null);
  };

  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (!picked) return;
    void go.run(async () => {
      try {
        const r = await api.githubRestore({ repo: picked, keep, ...(needsKey ? { key } : {}) });
        onStart();
        take(r);
      } catch (err) {
        if (err instanceof ApiError && err.more?.ask === 'key') {
          setNeedsKey(true);
          // The first time the question is not an error, the field says it.
          if (!needsKey) return;
        }
        throw err;
      }
    });
  };

  return (
    <form onSubmit={submit}>
      <label className="field">
        <span>{tx('githubUi.search')}</span>
        <input
          autoFocus
          type="search"
          autoComplete="off"
          spellCheck={false}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            choose(null);
          }}
        />
      </label>
      {list.busy && <p role="status">{tx('githubUi.loading')}</p>}
      <Problem text={list.error?.message} />
      {(own || found.length > 0) && (
        <ul className="gh-repos">
          {own && (
            <li>
              <button type="button" aria-pressed={picked === typed} onClick={() => choose(typed)}>
                {tx('githubUi.use', typed)}
              </button>
            </li>
          )}
          {found.map((r) => (
            <li key={r.repo}>
              <button type="button" aria-pressed={picked === r.repo} onClick={() => choose(r.repo)}>
                <span>{r.repo}</span>
                <small>{[r.tasker ? tx('githubUi.byTasker') : null, tx(r.private ? 'githubUi.private' : 'githubUi.public')].filter(Boolean).join(' · ')}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      {repos && !own && !found.length && <p className="pf-hint">{tx('githubUi.none')}</p>}
      {needsKey && (
        <>
          <p className="muted">{tx('github.keyNeeded')}</p>
          <label className="field">
            <span>{tx('githubUi.restoreKey')}</span>
            <input autoFocus required maxLength={200} autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} />
          </label>
        </>
      )}
      <Switch label={tx('githubUi.keep')} checked={keep} onChange={setKeep} />
      <Problem text={go.error?.message ?? failed} />
      <div className="gh-actions">
        <button className="btn primary" disabled={!picked || go.busy}>
          {tx(go.busy ? 'githubUi.working' : 'githubUi.restoreGo')}
        </button>
        {(list.reconnect || go.reconnect) && <ConnectLink back="restore" again />}
      </div>
    </form>
  );
}
