import { avatarOf } from './imageFile.js';
import { isPicture } from '../../shared/avatar.js';
import { Face } from '../Face.js';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import type { CodecksRefsResult, CodecksSummary } from '@shared/api.js';
import { FONTS, type Font, type Settings } from '@shared/model.js';
import { api, type Account, type Connections } from '../api.js';
import { useBackClose } from '../back.js';
import { About } from './About.js';
import { Agents, pendingIn } from './Agents.js';
import { DwellSettings } from './DwellPrompt.js';
import { GithubSettings } from './Github.js';
import { ProfilePane } from './Profile.js';
import { useStore } from '../store.js';
import { NameInput, Shortcuts } from './dialogs.js';
import { THEME_LABEL } from './icons.js';
import { ProviderIcon } from '../ProviderIcon.js';
import { LANGUAGES, getLocaleChoice, languageName, setLocale, tx } from '../../shared/i18n/index.js';
import { message, Row } from './setParts.js';

// Only where the desktop app runs the server: elsewhere they stand in the admin panel.
const AiSetUp = lazy(() => Promise.all([import('../admin/Ai.js'), import('../admin/admin.css')]).then(([m]) => ({ default: m.Ai })));
const GithubSetUp = lazy(() => Promise.all([import('../admin/Github.js'), import('../admin/admin.css')]).then(([m]) => ({ default: m.Github })));

/** The settings: sections at the side, one of them open. */

type Section = 'account' | 'appearance' | 'language' | 'planning' | 'shortcuts' | 'about' | 'agents' | 'github' | 'import' | 'dwell' | 'ai';

const GROUPS: { title: 'general' | 'workspace'; sections: Section[] }[] = [
  { title: 'general', sections: ['appearance', 'language', 'planning', 'shortcuts', 'dwell', 'about'] },
  { title: 'workspace', sections: ['ai', 'agents', 'github', 'import'] },
];

const SUB: Record<Section, string> = {
  account: tx('profile.sub'),
  appearance: tx('settings.appearanceSub'),
  language: tx('settings.languageSub'),
  planning: tx('settings.planningSub'),
  shortcuts: tx('dialogs.shortcutsWorkWhenTheList'),
  about: tx('settings.aboutSub'),
  agents: tx('settings.agentsSub'),
  github: tx('githubUi.settingsSub'),
  import: tx('settings.importSub'),
  dwell: tx('dwell.sub'),
  ai: tx('settings.aiAloneSub'),
};

type AccountProps = { account: Account; onAccount: (account: Account) => void; onLogout: () => void };

/** The address that messages to agents name (`#agents`). It may be there before anybody has signed in. */
let agentsWanted = location.hash === '#agents';
export const wantAgents = (): boolean => (agentsWanted ||= location.hash === '#agents');

export function SettingsDialog({ onClose, ...of }: AccountProps & { onClose: () => void }) {
  const { account } = of;
  const [section, setSection] = useState<Section>(agentsWanted ? 'agents' : 'appearance');
  useEffect(() => {
    if (!agentsWanted) return;
    agentsWanted = false;
    if (location.hash === '#agents') history.replaceState(history.state, '', location.pathname + location.search);
  }, []);
  const asks = useStore((s) => pendingIn(s.agents).length);
  const say = useStore((s) => s.say);
  /** Switched on or off here, the rest of the app has to know. */
  const sayAndLoad = useCallback((text: string): void => {
    say(text);
    void useStore.getState().loadGithub();
  }, [say]);
  const [licences, setLicences] = useState(false);
  /** The form behind the profile. */
  const [editing, setEditing] = useState(false);
  useBackClose(onClose);
  const github = useStore((s) => !!s.github?.on);
  const byCode = useStore((s) => !!s.github?.device);
  const dwell = useStore((s) => !!s.boot?.dwell);
  // The dialog of a project's copy lies on top, and Escape reaches both.
  const under = useStore((s) => !!s.githubDialog && !!s.github?.on);
  // On a phone the list of sections and the open one take turns.
  const [paged, setPaged] = useState(agentsWanted && matchMedia('(max-width: 720px)').matches);
  useBackClose(() => setPaged(false), paged);
  useBackClose(() => setEditing(false), editing);
  const open = (s: Section): void => {
    setSection(s);
    setLicences(false);
    setEditing(false);
    setPaged(matchMedia('(max-width: 720px)').matches);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || under) return;
      e.stopPropagation();
      if (licences) setLicences(false);
      else if (editing) setEditing(false);
      else onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, under, licences, editing]);

  const entry = (s: Section, children: React.ReactNode, className = '') => (
    <button key={s} className={className} aria-current={section === s ? 'page' : undefined} autoFocus={section === s} onClick={() => open(s)}>
      {children}
    </button>
  );

  return (
    <div className="help" onClick={onClose}>
      <div className={paged ? 'set paged' : 'set'} role="dialog" aria-modal="true" aria-label={tx('settings.title')} onClick={(e) => e.stopPropagation()}>
        <nav className="set-nav" aria-label={tx('settings.title')}>
          <h2>{tx('settings.title')}</h2>
          {entry(
            'account',
            <>
              <span className="set-avatar" aria-hidden="true">
                <Face avatar={account.avatar} />
              </span>
              <span className="set-who">
                <b>{account.name}</b>
                {!account.local && <small>{account.email}</small>}
              </span>
            </>,
            'set-me',
          )}
          {GROUPS.map((g) => (
            <div key={g.title} className="set-group">
              <h3>{tx(`settings.${g.title}`)}</h3>
              {g.sections.filter((s) => (s !== 'github' || github || account.local) && (s !== 'ai' || account.local) && (s !== 'dwell' || dwell)).map((s) =>
                entry(
                  s,
                  <>
                    {tx(`settings.${s}`)}
                    {s === 'agents' && asks > 0 && <span className="ask-n">{asks}</span>}
                  </>,
                ),
              )}
            </div>
          ))}
        </nav>
        <div className="set-pane" key={editing ? 'edit' : section}>
          <header>
            <button className={editing ? 'btn ghost tiny set-back always' : 'btn ghost tiny set-back'} onClick={() => history.back()}>
              <span className="flip-rtl" aria-hidden="true">←</span> {tx(editing ? 'settings.profile' : 'settings.title')}
            </button>
            <h2>{editing ? tx('profile.edit') : tx(`settings.${section === 'account' ? 'profile' : section}`)}</h2>
            <p className="muted">{editing ? tx('settings.accountSub') : SUB[section]}</p>
          </header>
          {section === 'account' && (editing ? <AccountPane {...of} /> : <ProfilePane account={account} onEdit={() => setEditing(true)} />)}
          {section === 'appearance' && <Appearance />}
          {section === 'language' && <Language />}
          {section === 'planning' && <Planning />}
          {section === 'shortcuts' && (
            <div className="set-help">
              <Shortcuts />
            </div>
          )}
          {section === 'about' && <About licences={licences} setLicences={setLicences} />}
          {section === 'agents' && <Agents />}
          {section === 'dwell' && <DwellSettings />}
          {section === 'ai' && (
            <Suspense>
              <div className="admin">
                <AiSetUp say={say} alone />
              </div>
            </Suspense>
          )}
          {section === 'github' && (
            <Suspense>
              {github && <GithubSettings />}
              {account.local &&
                (byCode ? (
                  <details className="admin">
                    <summary>{tx('settings.githubOwnApp')}</summary>
                    <GithubSetUp say={sayAndLoad} alone />
                  </details>
                ) : (
                  <div className="admin">
                    <GithubSetUp say={sayAndLoad} alone />
                  </div>
                ))}
            </Suspense>
          )}
          {section === 'import' && (
            <>
              <h3>{tx('dialogs.importFromCodecks')}</h3>
              <CodecksImport onDone={onClose} />
              <h3>{tx('dialogs.convertCodecksLinks')}</h3>
              <CodecksRefs onDone={onClose} />
            </>
          )}
        </div>
        <button className="icon-btn set-close" aria-label={tx('dialogs.close')} onClick={onClose}>
          ✕
        </button>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- General */

function AccountPane({ account, onAccount, onLogout }: AccountProps) {
  const say = useStore((s) => s.say);
  const [other, setOther] = useState<Connections | null>(null);
  useEffect(() => {
    void api.connections().then(setOther, () => undefined);
  }, []);

  const save = (patch: { name?: string; avatar?: string }): void => {
    void api
      .updateAccount(patch)
      .then((r) => onAccount(r.account))
      .catch((e: unknown) => say(message(e, tx('dialogs.savingFailed'))));
  };
  const picture = (what: () => Promise<{ account: Account }>): void => {
    void what().then(
      (r) => {
        onAccount(r.account);
        say(tx('settings.pictureSaved'));
      },
      (e: unknown) => say(message(e, tx('dialogs.savingFailed'))),
    );
  };
  const providers = other ? [...new Set([...other.connected.map((c) => c.provider), ...other.available])] : [];

  return (
    <>
      <h3>{tx('settings.profile')}</h3>
      <Row label={tx('settings.picture')} hint={tx('settings.pictureHint')}>
        <span className="set-face">
          <Face avatar={account.avatar} />
        </span>
        <label className="btn pick-file">
          {tx('settings.pictureUpload')}
          <input
            type="file"
            accept="image/*"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) picture(async () => api.uploadPicture(await avatarOf(file)));
            }}
          />
        </label>
        {other?.connected.map(
          (c) =>
            c.picture && (
              <button key={c.provider + c.email} className="btn" onClick={() => picture(() => api.takePicture(c.provider))}>
                <ProviderIcon of={c.provider} /> {tx('settings.pictureFrom', tx(`settings.provider.${c.provider}`))}
              </button>
            ),
        )}
        {isPicture(account.avatar) && (
          <button className="btn ghost" onClick={() => save({ avatar: '' })}>
            {tx('settings.pictureRemove')}
          </button>
        )}
      </Row>
      {!isPicture(account.avatar) && (
        <Row label={tx('settings.avatar')} hint={tx('settings.avatarHint')}>
          <NameInput className="avatar-in" value={account.avatar} onCommit={(avatar) => save({ avatar })} />
        </Row>
      )}
      <Row label={tx('dialogs.name')}>
        <NameInput value={account.name} onCommit={(name) => save({ name })} />
      </Row>
      {!account.local && <Row label={tx('dialogs.email')} hint={other && !other.password ? '' : tx('dialogs.theEmailIsYourSign')}>
        <span className="muted">{account.email}</span>
      </Row>}

      {providers.length > 0 && <h3>{tx('settings.connected')}</h3>}
      {providers.map((p) => {
        const mine = other?.connected.filter((c) => c.provider === p) ?? [];
        return mine.length ? (
          <Row key={p} icon={<ProviderIcon of={p} />} label={tx(`settings.provider.${p}`)} hint={tx('settings.connectedAs', mine.map((c) => c.email).join(', '))}>
            <button className="btn" onClick={() => void api.disconnect(p).then(setOther, (e: unknown) => say(message(e, tx('dialogs.savingFailed'))))}>
              {tx('settings.disconnect')}
            </button>
          </Row>
        ) : (
          <Row key={p} icon={<ProviderIcon of={p} />} label={tx(`settings.provider.${p}`)} hint={tx('settings.connectHint')}>
            <a className="btn" href={`/api/oauth/${p}?link=1`}>
              {tx('settings.connect')}
            </a>
          </Row>
        );
      })}

      {!account.local && <>
      <h3>{tx('dialogs.password')}</h3>
      {other && !other.password ? <p className="pf-hint">{tx('settings.noPassword')}</p> : <PasswordForm />}

      <h3>{tx('dialogs.session')}</h3>
      <Row label={tx('dialogs.signOut')} hint={tx('settings.signOutHint')}>
        <button className="btn" onClick={onLogout}>
          {tx('dialogs.signOut')}
        </button>
      </Row>
      </>}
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

function Language() {
  return (
    <Row label={tx('settings.language')} hint={tx('settings.languageHint')}>
      <select
        aria-label={tx('settings.language')}
        value={getLocaleChoice()}
        onChange={(e) => {
          void setLocale(e.target.value).then(() => location.reload());
        }}
      >
        <option value="">{tx('icons.system')}</option>
        {LANGUAGES.map((tag) => (
          <option key={tag} value={tag}>
            {languageName(tag)}
          </option>
        ))}
      </select>
    </Row>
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
