import { useEffect, useState } from 'react';
import type { CodecksRefsResult, CodecksSummary } from '@shared/api.js';
import { FONTS, type Font, type Settings } from '@shared/model.js';
import { version } from '../../../package.json';
import { api, type Account, type ApiToken, type Person, type Provider, type ServerInfo } from '../api.js';
import { useBackClose } from '../back.js';
import { useStore } from '../store.js';
import { NameInput, Shortcuts } from './dialogs.js';
import { THEME_LABEL } from './icons.js';
import { RecoveryKey } from './Encryption.js';
import { tx } from '../../shared/i18n/index.js';
import './settings.css';

/** The settings: sections at the side, one of them open. */

type Section = 'account' | 'appearance' | 'planning' | 'shortcuts' | 'about' | 'agents' | 'import' | 'people' | 'signIn' | 'images';

const GROUPS: { title: 'general' | 'workspace' | 'administration'; sections: Section[] }[] = [
  { title: 'general', sections: ['appearance', 'planning', 'shortcuts', 'about'] },
  { title: 'workspace', sections: ['agents', 'import'] },
  { title: 'administration', sections: ['people', 'signIn', 'images'] },
];

const SUB: Record<Section, string> = {
  account: tx('settings.accountSub'),
  appearance: tx('settings.appearanceSub'),
  planning: tx('settings.planningSub'),
  shortcuts: tx('dialogs.shortcutsWorkWhenTheList'),
  about: tx('settings.aboutSub'),
  agents: tx('settings.agentsSub'),
  import: tx('settings.importSub'),
  people: tx('settings.peopleSub'),
  signIn: tx('settings.signInSub'),
  images: tx('settings.imagesSub'),
};

const message = (e: unknown, otherwise: string): string => (e instanceof Error ? e.message : otherwise);

type AccountProps = { account: Account; onAccount: (account: Account) => void; onLogout: () => void };

export function SettingsDialog({ onClose, ...of }: AccountProps & { onClose: () => void }) {
  const { account } = of;
  const [section, setSection] = useState<Section>('appearance');
  useBackClose(onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const entry = (s: Section, children: React.ReactNode, className = '') => (
    <button key={s} className={className} aria-current={section === s ? 'page' : undefined} autoFocus={section === s} onClick={() => setSection(s)}>
      {children}
    </button>
  );

  return (
    <div className="help" onClick={onClose}>
      <div className="set" role="dialog" aria-modal="true" aria-label={tx('settings.title')} onClick={(e) => e.stopPropagation()}>
        <nav className="set-nav" aria-label={tx('settings.title')}>
          <h2>{tx('settings.title')}</h2>
          {entry(
            'account',
            <>
              <span className="set-avatar" aria-hidden="true">
                {account.avatar}
              </span>
              <span className="set-who">
                <b>{account.name}</b>
                <small>{account.email}</small>
              </span>
            </>,
            'set-me',
          )}
          {GROUPS.filter((g) => g.title !== 'administration' || account.admin).map((g) => (
            <div key={g.title} className="set-group">
              <h3>{tx(`settings.${g.title}`)}</h3>
              {g.sections.map((s) => entry(s, tx(`settings.${s}`)))}
            </div>
          ))}
        </nav>
        <div className="set-pane" key={section}>
          <header>
            <h2>{tx(`settings.${section}`)}</h2>
            <p className="muted">{SUB[section]}</p>
          </header>
          {section === 'account' && <AccountPane {...of} />}
          {section === 'appearance' && <Appearance />}
          {section === 'planning' && <Planning />}
          {section === 'shortcuts' && (
            <div className="set-help">
              <Shortcuts />
            </div>
          )}
          {section === 'about' && <About />}
          {section === 'agents' && <Agents />}
          {section === 'import' && (
            <>
              <h3>{tx('dialogs.importFromCodecks')}</h3>
              <CodecksImport onDone={onClose} />
              <h3>{tx('dialogs.convertCodecksLinks')}</h3>
              <CodecksRefs onDone={onClose} />
            </>
          )}
          {section === 'people' && <People me={account.id} />}
          {section === 'signIn' && <SignIn />}
          {section === 'images' && <Images />}
        </div>
        <button className="icon-btn set-close" aria-label={tx('dialogs.close')} onClick={onClose}>
          ✕
        </button>
      </div>
    </div>
  );
}

/** One setting: what it is on the left, the control on the right. */
function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <div>
        <b>{label}</b>
        {hint && <p>{hint}</p>}
      </div>
      <div className="set-ctl">{children}</div>
    </div>
  );
}

/* --------------------------------------------------------------- General */

function AccountPane({ account, onAccount, onLogout }: AccountProps) {
  const say = useStore((s) => s.say);
  const [other, setOther] = useState<{ connected: Provider[]; available: Provider[] } | null>(null);
  useEffect(() => {
    void api.connections().then(setOther, () => undefined);
  }, []);

  const save = (patch: { name?: string; avatar?: string }): void => {
    void api
      .updateAccount(patch)
      .then((r) => onAccount(r.account))
      .catch((e: unknown) => say(message(e, tx('dialogs.savingFailed'))));
  };
  const providers = other ? [...new Set([...other.connected, ...other.available])] : [];

  return (
    <>
      <h3>{tx('settings.profile')}</h3>
      <Row label={tx('settings.avatar')} hint={tx('settings.avatarHint')}>
        <NameInput className="avatar-in" value={account.avatar} onCommit={(avatar) => save({ avatar })} />
      </Row>
      <Row label={tx('dialogs.name')}>
        <NameInput value={account.name} onCommit={(name) => save({ name })} />
      </Row>
      <Row label={tx('dialogs.email')} hint={tx('dialogs.theEmailIsYourSign')}>
        <span className="muted">{account.email}</span>
      </Row>

      {providers.length > 0 && <h3>{tx('settings.connected')}</h3>}
      {providers.map((p) =>
        other?.connected.includes(p) ? (
          <Row key={p} label={tx(`settings.provider.${p}`)}>
            <span className="muted">{tx('settings.isConnected')}</span>
          </Row>
        ) : (
          <Row key={p} label={tx(`settings.provider.${p}`)} hint={tx('settings.connectHint')}>
            <a className="btn" href={`/api/oauth/${p}?link=1`}>
              {tx('settings.connect')}
            </a>
          </Row>
        ),
      )}

      <h3>{tx('dialogs.password')}</h3>
      <PasswordForm />

      <h3>{tx('sealing.recoveryKey')}</h3>
      <RecoveryKey />

      <h3>{tx('dialogs.session')}</h3>
      <Row label={tx('dialogs.signOut')} hint={tx('settings.signOutHint')}>
        <button className="btn" onClick={onLogout}>
          {tx('dialogs.signOut')}
        </button>
      </Row>
    </>
  );
}

function PasswordForm() {
  const say = useStore((s) => s.say);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    try {
      await api.changePassword(current, next);
      setCurrent('');
      setNext('');
      say(tx('dialogs.passwordChangedOtherDevicesAre'));
    } catch (err) {
      say(err instanceof Error ? err.message : tx('dialogs.couldNotChangeThePassword'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="pf-grid" onSubmit={(e) => void submit(e)}>
      <label className="field">
        <span>{tx('dialogs.currentPassword')}</span>
        <input
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
      </label>
      <label className="field">
        <span>{tx('dialogs.newPassword')}</span>
        <input
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
      </label>
      <button className="btn" disabled={busy || !current || next.length < 8}>
        {tx('dialogs.changePassword')}
      </button>
    </form>
  );
}

const FONT_LABEL: Record<Font, string> = {
  jetbrains: tx('dialogs.fontJetbrains'),
  plex: tx('dialogs.fontPlex'),
  grotesk: tx('dialogs.fontGrotesk'),
  literata: tx('dialogs.fontLiterata'),
  system: tx('dialogs.fontSystem'),
};

function Appearance() {
  const { settings, setTheme, setFont, setHeadingTitles } = useStore();
  return (
    <>
      <Row label={tx('settings.theme')} hint={tx('settings.themeHint')}>
        <div className="seg" role="radiogroup" aria-label={tx('settings.theme')}>
          {(['system', 'light', 'dark'] as Settings['theme'][]).map((t) => (
            <button
              key={t}
              className={settings.theme === t ? 'on' : ''}
              role="radio"
              aria-checked={settings.theme === t}
              onClick={() => void setTheme(t)}
            >
              {THEME_LABEL[t]}
            </button>
          ))}
        </div>
      </Row>
      <Row label={tx('settings.headingTitles')} hint={tx('settings.headingTitlesHint')}>
        <input
          type="checkbox"
          role="switch"
          className="set-switch"
          aria-label={tx('settings.headingTitles')}
          checked={settings.headingTitles}
          onChange={(e) => void setHeadingTitles(e.target.checked)}
        />
      </Row>
      <h3>{tx('dialogs.font')}</h3>
      <div className="font-pick" role="radiogroup" aria-label={tx('dialogs.font')}>
        {FONTS.map((f) => (
          <label key={f} data-font={f}>
            <input type="radio" name="font" checked={settings.font === f} onChange={() => void setFont(f)} />
            <b>{FONT_LABEL[f]}</b>
            <span>{tx('dialogs.fontSample')}</span>
          </label>
        ))}
      </div>
    </>
  );
}

function Planning() {
  const { settings, setVelocity } = useStore();
  return (
    <Row label={tx('dialogs.velocityForForecasts')} hint={tx('dialogs.tasksPerWeekTimelineAnd')}>
      <input
        type="number"
        min={1}
        max={200}
        aria-label={tx('dialogs.velocityForForecasts')}
        defaultValue={settings.velocity}
        key={settings.velocity}
        onBlur={(e) => void setVelocity(Number(e.target.value))}
      />
    </Row>
  );
}

const SOURCE = 'https://github.com/aiyu-ayaan/tasker';

function About() {
  return (
    <>
      <Row label={tx('settings.version')}>
        <span className="muted">{version}</span>
      </Row>
      <Row label={tx('settings.source')} hint={tx('settings.sourceHint')}>
        <a className="btn" href={SOURCE} target="_blank" rel="noreferrer">
          {tx('settings.open')}
        </a>
      </Row>
    </>
  );
}

/* ------------------------------------------------------------- AI agents */

type Client = { id: 'claude' | 'antigravity' | 'codex' | 'copilot' | 'vscode' | 'opencode' | 'other'; lang: string; hint?: string; code: string };

/** How each agent is told about the server. The commands were checked against the tools' own help or documentation. */
export function clients(url: string, token: string): Client[] {
  const headers = { Authorization: `Bearer ${token}` };
  const json = (x: unknown): string => JSON.stringify(x, null, 2);
  return [
    { id: 'claude', lang: 'bash', code: `claude mcp add --transport http --scope user tasker ${url} --header "Authorization: Bearer ${token}"` },
    { id: 'antigravity', lang: 'bash', code: `agy mcp add --type http --header "Authorization: Bearer ${token}" tasker ${url}` },
    {
      id: 'codex',
      lang: 'bash',
      hint: tx('settings.client.codexHint'),
      code: `export TASKER_TOKEN=${token}\ncodex mcp add tasker --url ${url} --bearer-token-env-var TASKER_TOKEN`,
    },
    { id: 'copilot', lang: 'bash', code: `copilot mcp add --transport http --header "Authorization: Bearer ${token}" tasker ${url}` },
    { id: 'vscode', lang: 'json', hint: tx('settings.client.vscodeHint'), code: json({ servers: { tasker: { type: 'http', url, headers } } }) },
    { id: 'opencode', lang: 'bash', code: `opencode mcp add --url ${url} --header Authorization="Bearer ${token}" --global tasker` },
    { id: 'other', lang: 'json', hint: tx('settings.client.otherHint'), code: json({ mcpServers: { tasker: { type: 'http', url, headers } } }) },
  ];
}

/** For encrypted projects: the same tools as a program on one's own computer, which has the key. */
export function bridge(origin: string, token: string): { lang: string; code: string }[] {
  const env = { TASKER_URL: origin, TASKER_TOKEN: token, TASKER_RECOVERY_KEY: 'YOUR_RECOVERY_KEY' };
  const flags = Object.entries(env).map(([k, v]) => `-e ${k}=${v}`).join(' ');
  return [
    { lang: 'bash', code: `curl -fo tasker-mcp.cjs ${origin}/tasker-mcp.cjs\nclaude mcp add tasker --scope user ${flags} -- node "$PWD/tasker-mcp.cjs"` },
    { lang: 'json', code: JSON.stringify({ mcpServers: { tasker: { command: 'node', args: ['/path/to/tasker-mcp.cjs'], env } } }, null, 2) },
  ];
}

function Code({ lang, code }: { lang: string; code: string }) {
  const say = useStore((s) => s.say);
  return (
    <figure className="set-code">
      <figcaption>
        <span>{lang}</span>
        <button className="btn tiny" onClick={() => void navigator.clipboard.writeText(code).then(() => say(tx('dialogs.copied')))}>
          {tx('settings.copy')}
        </button>
      </figcaption>
      <pre>{code}</pre>
    </figure>
  );
}

function Agents() {
  const say = useStore((s) => s.say);
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [name, setName] = useState('');
  /** Shown once: the server only keeps its hash. */
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `${location.origin}/mcp`;

  useEffect(() => {
    void api.tokens().then(
      (r) => setTokens(r.tokens),
      (e: unknown) => say(message(e, tx('settings.loadFailed'))),
    );
  }, [say]);

  async function create(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    try {
      const t = await api.createToken(name.trim());
      setTokens((list) => [t, ...list]);
      setFresh(t.token);
      setName('');
    } catch (err) {
      say(message(err, tx('dialogs.couldNotCreateToken')));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(t: ApiToken): Promise<void> {
    if (!confirm(tx('dialogs.revokeTokenToolsUsingIt', t.name))) return;
    try {
      await api.revokeToken(t.id);
      setTokens((list) => list.filter((x) => x.id !== t.id));
      say(tx('dialogs.tokenRevoked'));
    } catch (err) {
      say(message(err, tx('dialogs.couldNotRevokeToken')));
    }
  }

  const day = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString() : tx('settings.never'));

  return (
    <>
      <Row label={tx('settings.endpoint')} hint={tx('settings.endpointHint')}>
        <code className="set-chip">{url}</code>
      </Row>

      <h3>{tx('settings.step1')}</h3>
      <form className="set-line" onSubmit={(e) => void create(e)}>
        <input
          aria-label={tx('dialogs.tokenName')}
          value={name}
          placeholder={tx('dialogs.eGClaudeCodeLaptop')}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
        />
        <button className="btn primary" disabled={busy || !name.trim()}>
          {tx('dialogs.createToken')}
        </button>
      </form>
      {fresh && (
        <div role="status">
          <Code lang="token" code={fresh} />
          <p className="pf-hint">{tx('settings.tokenOnce')}</p>
        </div>
      )}

      <h3>{tx('settings.step2')}</h3>
      <p className="pf-hint">{fresh ? tx('settings.step2Hint') : tx('settings.step2Empty')}</p>
      {clients(url, fresh ?? 'YOUR_TOKEN').map((c) => (
        <section key={c.id} className="set-client">
          <h4>{tx(`settings.client.${c.id}`)}</h4>
          {c.hint && <p className="pf-hint">{c.hint}</p>}
          <Code lang={c.lang} code={c.code} />
        </section>
      ))}

      <h3>{tx('settings.bridge')}</h3>
      <p className="pf-hint">{tx('settings.bridgeHint')}</p>
      {bridge(location.origin, fresh ?? 'YOUR_TOKEN').map((c) => (
        <Code key={c.lang} lang={c.lang} code={c.code} />
      ))}

      {tokens.length > 0 && <h3>{tx('settings.tokens')}</h3>}
      {tokens.map((t) => (
        <Row
          key={t.id}
          label={t.name}
          hint={`${t.hint}${tx('dialogs.created')} ${day(t.createdAt)} ${tx('dialogs.lastUsed')} ${day(t.lastUsedAt)}`}
        >
          <button className="btn tiny ghost" onClick={() => void revoke(t)}>
            {tx('dialogs.revoke')}
          </button>
        </Row>
      ))}
    </>
  );
}

/* ---------------------------------------------------------------- Import */

/**
 * Übergangsweise, solange die Daten aus Codecks herüberkommen: Datei wählen,
 * Vorschau ansehen, bestätigen. Die Vorschau läuft den echten Import und
 * rollt ihn zurück.
 */
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function CodecksImport({ onDone }: { onDone: () => void }) {
  const { say, load } = useStore();
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const [preview, setPreview] = useState<CodecksSummary | null>(null);
  const [busy, setBusy] = useState(false);

  async function pick(f: File | undefined): Promise<void> {
    setPreview(null);
    setFile(null);
    if (!f) return;
    setBusy(true);
    try {
      const csv = await f.text();
      setPreview(await api.importCodecks(csv, true));
      setFile({ name: f.name, csv });
    } catch (e) {
      say(e instanceof Error ? e.message : tx('dialogs.couldNotReadTheFile'));
    } finally {
      setBusy(false);
    }
  }

  async function run(): Promise<void> {
    if (!file) return;
    setBusy(true);
    try {
      const s = await api.importCodecks(file.csv, false);
      await load();
      say(tx('dialogs.imported', s.projects.join(', ')));
      onDone();
    } catch (e) {
      say(e instanceof Error ? e.message : tx('dialogs.importFailed'));
      setBusy(false);
    }
  }

  return (
    <>
      <label className="field">
        <span>{tx('dialogs.csvExportFromCodecks')}</span>
        <input
          type="file"
          accept=".csv,text/csv"
          disabled={busy}
          onChange={(e) => void pick(e.target.files?.[0])}
        />
      </label>
      {preview ? (
        <>
          <p className="pf-hint">
            {tx('dialogs.project')}{' '}<b>{preview.projects.join(', ')}</b>:{' '}
            {count(preview.tasks, tx('dialogs.task'), tx('dialogs.tasks2'))},{' '}
            {count(preview.subtasks, tx('dialogs.subtask'), tx('dialogs.subtasks'))},{' '}
            {count(preview.docs, tx('dialogs.docPage'), tx('dialogs.docPages'))}
            {preview.unclear ? tx('dialogs.ofThemUnclear', preview.unclear) : ''}.
            {preview.milestones.length > 0 && <>{' '}{tx('dialogs.milestones')}{' '}{preview.milestones.join(', ')}.</>}
            {preview.sections.length > 0 && <>{' '}{tx('dialogs.sectionsInTheDesignBook')}{' '}{preview.sections.join(', ')}.</>}
            {preview.labels.length > 0 && <>{' '}{tx('dialogs.labels')}{' '}{preview.labels.join(', ')}.</>}
          </p>
          <button className="btn" disabled={busy} onClick={() => void run()}>
            {tx('dialogs.import')}
          </button>
        </>
      ) : (
        <p className="pf-hint">
          {tx('dialogs.inCodecksSelectCardsExport')}
        </p>
      )}
    </>
  );
}

/**
 * Codecks-Verweise ($3yw) in schon importierten Texten zu Tasker-Nummern machen.
 * Alle Exporte auf einmal, damit auch Verweise über Projekte hinweg ein Ziel
 * finden. Erst die Vorschau mit jeder einzelnen Änderung, dann umwandeln.
 */
function CodecksRefs({ onDone }: { onDone: () => void }) {
  const { say, load } = useStore();
  const [csvs, setCsvs] = useState<string[] | null>(null);
  const [preview, setPreview] = useState<CodecksRefsResult | null>(null);
  const [busy, setBusy] = useState(false);

  async function pick(files: FileList | null): Promise<void> {
    setPreview(null);
    setCsvs(null);
    if (!files?.length) return;
    setBusy(true);
    try {
      const texts = await Promise.all([...files].map((f) => f.text()));
      setPreview(await api.convertCodecksRefs(texts, true));
      setCsvs(texts);
    } catch (e) {
      say(e instanceof Error ? e.message : tx('dialogs.couldNotReadTheFiles'));
    } finally {
      setBusy(false);
    }
  }

  async function run(): Promise<void> {
    if (!csvs) return;
    setBusy(true);
    try {
      const r = await api.convertCodecksRefs(csvs, false);
      await load();
      say(tx('dialogs.linksConvertedIn', count(r.texts.length, tx('dialogs.text'), tx('dialogs.texts'))));
      onDone();
    } catch (e) {
      say(e instanceof Error ? e.message : tx('dialogs.convertingFailed'));
      setBusy(false);
    }
  }

  const changes = preview?.texts.flatMap((t) => t.changes) ?? [];
  const linked = changes.filter((c) => c.link !== null).length;
  const unclear = changes.filter((c) => c.ref === null && c.link === null).length;

  return (
    <>
      <label className="field">
        <span>{tx('dialogs.allCsvExportsFromCodecks')}</span>
        <input
          type="file"
          accept=".csv,text/csv"
          multiple
          disabled={busy}
          onChange={(e) => void pick(e.target.files)}
        />
      </label>
      {!preview && (
        <p className="pf-hint">
          {tx('dialogs.turnsCodecksLinksLike3yw')}
        </p>
      )}
      {preview && (
        <>
          <p className="pf-hint">
            {count(changes.length - linked - unclear, tx('dialogs.linkBecomes'), tx('dialogs.linksBecome'))}{' '}{tx('dialogs.aTaskerLink')}{' '}{count(linked, tx('dialogs.linkBecomes'), tx('dialogs.linksBecome'))}{' '}{tx('dialogs.aCodecksLinkIn')}{' '}
            {count(preview.texts.length, tx('dialogs.text'), tx('dialogs.texts'))}.
            {unclear > 0 && <> {count(unclear, tx('dialogs.linkIs'), tx('dialogs.linksAre'))}{' '}{tx('dialogs.ambiguousAndStayAsThey')}</>}
            {preview.skipped.length > 0 && <>{' '}{tx('dialogs.alreadyConverted')}{' '}{preview.skipped.join(', ')}.</>}
            {preview.unknownProjects.length > 0 && (
              <>{' '}{tx('dialogs.notInTasker')}{' '}{preview.unknownProjects.join(', ')}.</>
            )}
          </p>
          {preview.texts.length > 0 && (
            <ul className="refs-preview">
              {preview.texts.map((t) => (
                <li key={t.id}>
                  <b>{t.title || tx('dialogs.untitled')}</b>
                  {t.changes.map((c, i) => (
                    <div key={i} className={c.ref === null ? 'muted' : ''}>
                      ${c.code} →{' '}
                      {c.ref !== null
                        ? tx('dialogs.text2', c.ref, c.target)
                        : c.link
                          ? tx('dialogs.codecksLink', c.reason)
                          : `bleibt (${c.reason})`}
                    </div>
                  ))}
                </li>
              ))}
            </ul>
          )}
          <button className="btn" disabled={busy || !preview.texts.length} onClick={() => void run()}>
            {tx('dialogs.convert')}
          </button>
        </>
      )}
    </>
  );
}

/* -------------------------------------------------------- Administration */

/** Everybody with an account. There is no mail server, so the administrator passes on the link for a password. */
function People({ me }: { me: string }) {
  const say = useStore((s) => s.say);
  const [people, setPeople] = useState<Person[]>([]);
  const [email, setEmail] = useState('');
  const [link, setLink] = useState<{ id: string; url: string } | null>(null);
  const linkOf = (id: string, token: string): void => setLink({ id, url: `${location.origin}/#reset=${token}` });

  const load = (): Promise<void> => api.users().then((r) => setPeople(r.users));
  /** Every change here ends with the list as it is then. */
  const act = (what: () => Promise<unknown>): void => {
    void what()
      .then(load)
      .catch((e: unknown) => say(message(e, tx('settings.loadFailed'))));
  };
  useEffect(() => act(async () => undefined), []);

  return (
    <>
      <h3>{tx('settings.addPerson')}</h3>
      <form
        className="set-line"
        onSubmit={(e) => {
          e.preventDefault();
          act(async () => {
            const made = await api.createUser(email.trim());
            linkOf(made.id, made.token);
            setEmail('');
          });
        }}
      >
        <input type="email" required aria-label={tx('dialogs.email')} placeholder={tx('login.youExampleCom')} value={email} onChange={(e) => setEmail(e.target.value)} />
        <button className="btn primary">{tx('settings.add')}</button>
      </form>
      <p className="pf-hint">{tx('settings.addPersonHint')}</p>

      <h3>{tx('settings.people')}</h3>
      {people.map((p) => (
        <div key={p.id}>
          <Row
            label={`${p.avatar} ${p.name}${p.id === me ? ` (${tx('settings.you')})` : ''}${p.admin ? ` · ${tx('settings.admin')}` : ''}`}
            hint={tx('settings.personMeta', p.email, p.projects, p.lastSeenAt ? new Date(p.lastSeenAt).toLocaleDateString() : tx('settings.never'))}
          >
            <button className="btn tiny ghost" onClick={() => act(async () => linkOf(p.id, (await api.createResetToken(p.id)).token))}>
              {tx('dialogs.newPasswordLink')}
            </button>
            {p.id !== me && (
              <>
                <button className="btn tiny ghost" onClick={() => act(() => api.setAdmin(p.id, !p.admin))}>
                  {p.admin ? tx('settings.endAdmin') : tx('settings.makeAdmin')}
                </button>
                <button
                  className="btn tiny ghost"
                  onClick={() => {
                    if (!confirm(tx('settings.confirmRemove', p.name))) return;
                    act(async () => {
                      await api.removeUser(p.id);
                      say(tx('settings.removed', p.name));
                    });
                  }}
                >
                  {tx('settings.remove')}
                </button>
              </>
            )}
          </Row>
          {link?.id === p.id && (
            <div role="status">
              <p className="pf-hint">{tx('dialogs.newPasswordLinkHint', p.name)}</p>
              <Code lang="link" code={link.url} />
            </div>
          )}
        </div>
      ))}
    </>
  );
}

/** Where an OAuth app is made. */
const CONSOLE: Record<Provider, string> = {
  google: 'https://console.cloud.google.com/apis/credentials',
  github: 'https://github.com/settings/applications/new',
  microsoft: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade',
};

function SignIn() {
  const say = useStore((s) => s.say);
  const [info, setInfo] = useState<ServerInfo | null>(null);
  useEffect(() => {
    void api.server().then(setInfo, (e: unknown) => say(message(e, tx('settings.loadFailed'))));
  }, [say]);
  if (!info) return null;

  const save = (patch: Parameters<typeof api.updateServer>[0]): void => {
    void api
      .updateServer(patch)
      .then((r) => {
        setInfo(r);
        say(tx('settings.saved'));
      })
      .catch((e: unknown) => say(message(e, tx('dialogs.savingFailed'))));
  };

  return (
    <>
      <Row label={tx('settings.signup')} hint={tx('settings.signupHint')}>
        <input
          type="checkbox"
          role="switch"
          className="set-switch"
          aria-label={tx('settings.signup')}
          checked={info.signup}
          onChange={(e) => save({ signup: e.target.checked })}
        />
      </Row>
      <h3>{tx('settings.providersTitle')}</h3>
      <p className="pf-hint">{tx('settings.providersHint')}</p>
      {info.providers.map(({ provider: p, clientId, hasSecret }) => (
        <details key={p} className="set-provider">
          <summary>
            <b>{tx(`settings.provider.${p}`)}</b>
            <span className="muted">{clientId && hasSecret ? tx('settings.on') : tx('settings.off')}</span>
          </summary>
          <form
            key={clientId}
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const clientSecret = String(f.get('secret'));
              save({ provider: { name: p, clientId: String(f.get('id')), ...(clientSecret ? { clientSecret } : {}), origin: location.origin } });
            }}
          >
            <p className="pf-hint">
              <a href={CONSOLE[p]} target="_blank" rel="noreferrer">
                {tx('settings.getApp')}
              </a>
            </p>
            <Code lang={tx('settings.redirect')} code={`${location.origin}/api/oauth/${p}/callback`} />
            <label className="field">
              <span>{tx('settings.clientId')}</span>
              <input name="id" required autoComplete="off" defaultValue={clientId} />
            </label>
            <label className="field">
              <span>{tx('settings.clientSecret')}</span>
              <input
                name="secret"
                type="password"
                autoComplete="new-password"
                required={!hasSecret}
                placeholder={hasSecret ? tx('settings.secretKept') : ''}
              />
            </label>
            <button className="btn primary">{tx('settings.save')}</button>{' '}
            {clientId && (
              <button type="button" className="btn ghost" onClick={() => save({ provider: { name: p, clientId: '', origin: location.origin } })}>
                {tx('settings.turnOff')}
              </button>
            )}
          </form>
        </details>
      ))}
    </>
  );
}

function Images() {
  const { settings, setImageLimits } = useStore();
  return (
    <>
      <label className="field pf-vel">
        <span>{tx('dialogs.sizePerImage')}</span>
        <input
          type="number"
          min={50}
          max={5000}
          step={50}
          defaultValue={settings.imageMaxKb}
          key={`kb${settings.imageMaxKb}`}
          onBlur={(e) => void setImageLimits({ imageMaxKb: Number(e.target.value) })}
        />
      </label>
      <label className="field pf-vel">
        <span>{tx('dialogs.longerEdge')}</span>
        <input
          type="number"
          min={400}
          max={8000}
          step={160}
          defaultValue={settings.imageMaxEdge}
          key={`px${settings.imageMaxEdge}`}
          onBlur={(e) => void setImageLimits({ imageMaxEdge: Number(e.target.value) })}
        />
      </label>
      <p className="pf-hint">
        {tx('dialogs.kilobytesAndPixelsUploadedImages')}
      </p>
      <label className="field pf-folder">
        <span>{tx('dialogs.folderForTheDesignBook')}</span>
        <input
          type="text"
          maxLength={120}
          defaultValue={settings.designImageFolder}
          key={`gdd${settings.designImageFolder}`}
          onBlur={(e) => {
            const name = e.target.value.trim();
            if (!name) e.target.value = settings.designImageFolder;
            else if (name !== settings.designImageFolder) void setImageLimits({ designImageFolder: name });
          }}
        />
      </label>
      <p className="pf-hint">
        {tx('dialogs.imagesUploadedInTheDesign')}
      </p>
      <label className="field pf-folder">
        <span>{tx('dialogs.folderForCoverImages')}</span>
        <input
          type="text"
          maxLength={120}
          defaultValue={settings.coverImageFolder}
          key={`cover${settings.coverImageFolder}`}
          onBlur={(e) => {
            const name = e.target.value.trim();
            if (!name) e.target.value = settings.coverImageFolder;
            else if (name !== settings.coverImageFolder) void setImageLimits({ coverImageFolder: name });
          }}
        />
      </label>
      <p className="pf-hint">{tx('dialogs.coverImagesDraggedOrPasted')}</p>
    </>
  );
}
