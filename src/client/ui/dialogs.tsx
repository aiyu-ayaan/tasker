import { useEffect, useState } from 'react';
import type { CodecksRefsResult, CodecksSummary } from '@shared/api.js';
import { FONTS, type Font, type Settings } from '@shared/model.js';
import { marksOf } from '@shared/outline.js';
import type { Workspace } from '@shared/workspace.js';
import { api, type Account, type ApiToken, type Person } from '../api.js';
import { useBackClose } from '../back.js';
import { useStore } from '../store.js';
import { CoverSlot } from './Cards.js';
import { THEME_LABEL } from './icons.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * Die Dialoge aus dem Prototyp: Markierungen, Profil und die
 * Tastenkürzel-Hilfe. Alle liegen als Überlagerung über der Anwendung, Klick
 * daneben und Escape schließen.
 */
export function Modal({
  title,
  sub,
  onClose,
  children,
  wide = false,
  closeLabel = tx('dialogs.done'),
}: {
  title: string;
  sub?: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
  /** Die Hilfe schließt im Prototyp mit „Schließen“, die übrigen Dialoge mit „Fertig“. */
  closeLabel?: string;
}) {
  useBackClose(onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  return (
    <div className="help" onClick={onClose}>
      <div
        className={`help-card ${wide ? 'wide' : ''}`}
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{title}</h2>
        {sub && <p className="muted dlg-sub">{sub}</p>}
        {children}
        <p className="dlg-foot">
          <button className="btn" onClick={onClose}>
            {closeLabel}
          </button>
        </p>
      </div>
    </div>
  );
}

/* --------------------------------------------------------- Markierungen */

const EMOJI_PICKS = ['🐞', '🔧', '✨', '📐', '🎨', '🎧', '🚀', '📌', '🧪', '📝', '🔒', '⚡'];

export function MarksDialog({
  ws,
  projectId,
  onClose,
}: {
  ws: Workspace;
  projectId: string;
  onClose: () => void;
}) {
  const { patch, remove, say, load } = useStore();
  const project = ws.project(projectId);
  const marks = marksOf(ws, projectId);
  const [emoji, setEmoji] = useState('');
  const [name, setName] = useState('');

  async function add(): Promise<void> {
    if (!emoji.trim() || !name.trim()) {
      say(tx('dialogs.enterEmojiAndName'));
      return;
    }
    await api.create('mark', { projectId, emoji: emoji.trim(), name: name.trim() }).catch((e: unknown) => {
      say(e instanceof Error ? e.message : tx('dialogs.couldNotCreate'));
    });
    setEmoji('');
    setName('');
    await load();
  }

  return (
    <Modal
      title={tx('dialogs.marks')}
      sub={tx('dialogs.forTheProjectTheEmoji', project?.name ?? '')}
      onClose={onClose}
    >
      {project && (
        <div className="mk-row cover-default">
          <CoverSlot owner={{ kind: 'project', item: project }} />
          <span className="hint">
            {tx('dialogs.coverImageOfTheProject')}
          </span>
        </div>
      )}
      <p className="hint">
        {tx('dialogs.theImageOnTheRight')}
      </p>
      <h3>{tx('dialogs.existing')}</h3>
      {marks.length ? (
        <div className="mk-list">
          {marks.map((k) => (
            <div className="mk-row" key={k.id}>
              <NameInput
                className="mk-in-emoji"
                value={k.emoji}
                onCommit={(next) => void patch('mark', k.id, { emoji: next })}
              />
              <NameInput value={k.name} onCommit={(next) => void patch('mark', k.id, { name: next })} />
              <span className="mk-count">
                {ws.tasks.filter((t) => t.markId === k.id).length}{' '}{tx('dialogs.tasks')}
              </span>
              <CoverSlot owner={{ kind: 'mark', item: k }} />
              <button
                className="icon-btn"
                title={tx('dialogs.delete')}
                aria-label={tx('dialogs.deleteMark', k.name)}
                onClick={() => void remove('mark', k.id)}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="hint">{tx('dialogs.noMarksYet')}</p>
      )}

      <h3>{tx('dialogs.newMark')}</h3>
      <div className="mk-row">
        <input
          className="mk-in-emoji"
          placeholder="🙂"
          aria-label={tx('dialogs.emojiForNewMark')}
          maxLength={8}
          value={emoji}
          onChange={(e) => setEmoji(e.target.value)}
        />
        <input
          className="mk-in-name"
          placeholder={tx('dialogs.nameEGFeature')}
          aria-label={tx('dialogs.nameOfTheNewMark')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void add();
          }}
        />
        <button className="btn" onClick={() => void add()}>
          {tx('dialogs.add')}
        </button>
      </div>
      <div className="mk-picks">
        {EMOJI_PICKS.map((e) => (
          <button key={e} aria-label={tx('dialogs.apply', e)} onClick={() => setEmoji(e)}>
            {e}
          </button>
        ))}
      </div>
      <p className="hint">
        {tx('dialogs.tipOnWindows')}{' '}<kbd>{tx('dialogs.win')}</kbd>+<kbd>.</kbd>{' '}{tx('dialogs.opensTheEmojiPicker')}
      </p>
    </Modal>
  );
}

/* ---------------------------------------------------------------- Profil */

const FONT_LABEL: Record<Font, string> = {
  jetbrains: tx('dialogs.fontJetbrains'),
  plex: tx('dialogs.fontPlex'),
  grotesk: tx('dialogs.fontGrotesk'),
  literata: tx('dialogs.fontLiterata'),
  system: tx('dialogs.fontSystem'),
};

export function ProfileDialog({
  account,
  onAccount,
  onLogout,
  onClose,
}: {
  account: Account;
  onAccount: (account: Account) => void;
  onLogout: () => void;
  onClose: () => void;
}) {
  const { settings, setVelocity, say, setTheme, setFont } = useStore();

  const save = (patch: { name?: string; avatar?: string }): void => {
    void api
      .updateAccount(patch)
      .then((r) => onAccount(r.account))
      .catch((e: unknown) => say(e instanceof Error ? e.message : tx('dialogs.savingFailed')));
  };

  return (
    <Modal title={tx('dialogs.profileSettings')} sub={tx('dialogs.appliesToYourAccount')} onClose={onClose}>
      <h3>{tx('dialogs.account')}</h3>
      <div className="pf-row">
        <NameInput
          className="avatar-in"
          value={account.avatar}
          onCommit={(avatar) => save({ avatar })}
        />
        <div className="pf-grid">
          <label className="field">
            <span>{tx('dialogs.name')}</span>
            <NameInput value={account.name} onCommit={(name) => save({ name })} />
          </label>
          <label className="field">
            <span>{tx('dialogs.email')}</span>
            <input value={account.email} readOnly title={tx('dialogs.theEmailIsYourSign')} />
          </label>
        </div>
      </div>
      <p className="pf-hint">
        {tx('dialogs.avatarEmojiOrTwoLetters')}
      </p>

      <h3>{tx('dialogs.appearance')}</h3>
      <div className="seg" role="radiogroup" aria-label={tx('dialogs.appearance')}>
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

      <h3>{tx('dialogs.planning')}</h3>
      <label className="field pf-vel">
        <span>{tx('dialogs.velocityForForecasts')}</span>
        <input
          type="number"
          min={1}
          max={200}
          defaultValue={settings.velocity}
          key={settings.velocity}
          onBlur={(e) => void setVelocity(Number(e.target.value))}
        />
      </label>
      <p className="pf-hint">{tx('dialogs.tasksPerWeekTimelineAnd')}</p>

      {account.admin && <ServerSettings />}

      <h3>{tx('dialogs.password')}</h3>
      <PasswordForm />

      <h3>{tx('dialogs.accessForAiToolsMcp')}</h3>
      <McpTokens />

      <h3>{tx('dialogs.importFromCodecks')}</h3>
      <CodecksImport onDone={onClose} />

      <h3>{tx('dialogs.convertCodecksLinks')}</h3>
      <CodecksRefs onDone={onClose} />

      <h3>{tx('dialogs.session')}</h3>
      <button className="btn ghost" onClick={onLogout}>
        {tx('dialogs.signOut')}
      </button>
    </Modal>
  );
}

/** What applies to everybody on this server; only the administrator sees and changes it. */
function ServerSettings() {
  const { settings, setImageLimits } = useStore();
  return (
    <>
      <h3>{tx('dialogs.people')}</h3>
      <People />

      <h3>{tx('dialogs.images')}</h3>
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

/** Everybody with an account. There is no mail server, so the administrator passes on the link for a new password. */
function People() {
  const say = useStore((s) => s.say);
  const [people, setPeople] = useState<Person[]>([]);
  const [link, setLink] = useState<{ id: string; url: string } | null>(null);

  useEffect(() => {
    void api
      .users()
      .then((r) => setPeople(r.users))
      .catch((e: unknown) => say(e instanceof Error ? e.message : tx('dialogs.couldNotLoadPeople')));
  }, [say]);

  async function reset(p: Person): Promise<void> {
    try {
      const { token } = await api.createResetToken(p.id);
      setLink({ id: p.id, url: `${location.origin}/#reset=${token}` });
    } catch (e) {
      say(e instanceof Error ? e.message : tx('dialogs.couldNotCreateLink'));
    }
  }

  return (
    <ul className="tk-list">
      {people.map((p) => (
        <li key={p.id}>
          <span className="tk-name">
            {p.avatar} {p.name || p.email}
          </span>
          <span className="tk-meta">{p.admin ? tx('dialogs.administrator', p.email) : p.email}</span>
          <button className="btn tiny ghost" onClick={() => void reset(p)}>
            {tx('dialogs.newPasswordLink')}
          </button>
          {link?.id === p.id && (
            <div className="tk-fresh">
              <p className="pf-hint">{tx('dialogs.newPasswordLinkHint', p.name || p.email)}</p>
              <code className="tk-code">{link.url}</code>
              <button
                className="btn tiny"
                onClick={() => void navigator.clipboard.writeText(link.url).then(() => say(tx('dialogs.copied')))}
              >
                {tx('dialogs.copyLink')}
              </button>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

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

/**
 * Zugangs-Tokens für den MCP-Endpunkt. Ein neues Token steht genau einmal da –
 * der Server kennt danach nur noch seinen Hash.
 */
function McpTokens() {
  const say = useStore((s) => s.say);
  const [tokens, setTokens] = useState<ApiToken[] | null>(null);
  const [name, setName] = useState('');
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api
      .tokens()
      .then((r) => setTokens(r.tokens))
      .catch(() => setTokens([]));
  }, []);

  const url = `${location.origin}/mcp`;
  const command = fresh
    ? `claude mcp add --transport http tasker ${url} --header "Authorization: Bearer ${fresh}"`
    : '';

  async function create(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    try {
      const t = await api.createToken(name.trim());
      setTokens((list) => [t, ...(list ?? [])]);
      setFresh(t.token);
      setName('');
    } catch (err) {
      say(err instanceof Error ? err.message : tx('dialogs.couldNotCreateToken'));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(t: ApiToken): Promise<void> {
    if (!confirm(tx('dialogs.revokeTokenToolsUsingIt', t.name))) return;
    try {
      await api.revokeToken(t.id);
      setTokens((list) => (list ?? []).filter((x) => x.id !== t.id));
      say(tx('dialogs.tokenRevoked'));
    } catch (err) {
      say(err instanceof Error ? err.message : tx('dialogs.couldNotRevokeToken'));
    }
  }

  const copy = (value: string): void => {
    void navigator.clipboard.writeText(value).then(() => say(tx('dialogs.copied')));
  };

  const day = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString() : 'nie');

  return (
    <>
      <form className="pf-grid" onSubmit={(e) => void create(e)}>
        <label className="field">
          <span>{tx('dialogs.tokenName')}</span>
          <input
            value={name}
            placeholder={tx('dialogs.eGClaudeCodeLaptop')}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button className="btn" disabled={busy || !name.trim()}>
          {tx('dialogs.createToken')}
        </button>
      </form>

      {fresh && (
        <div className="tk-fresh">
          <p className="pf-hint">
            {tx('dialogs.theTokenIsShownOnly')}
          </p>
          <code className="tk-code">{command}</code>
          <p className="tk-actions">
            <button className="btn tiny" onClick={() => copy(command)}>
              {tx('dialogs.copyCommand')}
            </button>
            <button className="btn tiny ghost" onClick={() => copy(fresh)}>
              {tx('dialogs.copyTokenOnly')}
            </button>
            <button className="btn tiny ghost" onClick={() => setFresh(null)}>
              {tx('dialogs.hide')}
            </button>
          </p>
        </div>
      )}

      {tokens && tokens.length > 0 && (
        <ul className="tk-list">
          {tokens.map((t) => (
            <li key={t.id}>
              <span className="tk-name">{t.name}</span>
              <span className="tk-meta">
                {t.hint}{tx('dialogs.created')}{' '}{day(t.createdAt)}{' '}{tx('dialogs.lastUsed')}{' '}{day(t.lastUsedAt)}
              </span>
              <button className="btn tiny ghost" onClick={() => void revoke(t)}>
                {tx('dialogs.revoke')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="pf-hint">
        {tx('dialogs.withATokenClaudeCode')}{' '}{url}
        <br />
        {tx('dialogs.theSameTokenAlsoWorks')}{' '}{location.origin}{tx('dialogs.apiEGForAn')}
      </p>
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

/* ----------------------------------------------------------------- Hilfe */

export function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      title={tx('dialogs.keyboardShortcutsQuickCapture')}
      sub={tx('dialogs.shortcutsWorkWhenTheList')}
      onClose={onClose}
      closeLabel={tx('dialogs.close')}
      wide
    >
      <h3>{tx('dialogs.list')}</h3>
      <dl>
        <dt>
          <kbd>↑</kbd> <kbd>↓</kbd>
        </dt>
        <dd>{tx('dialogs.select')}</dd>
        <dt>
          <kbd>←</kbd> <kbd>→</kbd>
        </dt>
        <dd>{tx('dialogs.collapseExpand')}</dd>
        <dt>
          <kbd>{tx('dialogs.enter')}</kbd>
        </dt>
        <dd>
          {tx('dialogs.newTaskOnTheSame')}
        </dd>
        <dt>
          <kbd>{tx('dialogs.shift')}</kbd>+<kbd>{tx('dialogs.enter')}</kbd>
        </dt>
        <dd>{tx('dialogs.newSubtask')}</dd>
        <dt>
          <kbd>{tx('dialogs.tab')}</kbd> / <kbd>{tx('dialogs.shift')}</kbd>+<kbd>{tx('dialogs.tab')}</kbd>
        </dt>
        <dd>{tx('dialogs.indentOutdent')}</dd>
        <dt>
          <kbd>{tx('dialogs.alt')}</kbd>+<kbd>↑</kbd> <kbd>↓</kbd>
        </dt>
        <dd>{tx('dialogs.moveMilestonesToo')}</dd>
        <dt>
          <kbd>{tx('dialogs.space')}</kbd> / <kbd>{tx('dialogs.shift')}</kbd>+<kbd>{tx('dialogs.space')}</kbd>
        </dt>
        {/* Abweichung vom Prototyp, auf Wunsch: Unklar und Blockiert hängen an der Beschreibung. */}
        <dd>{tx('dialogs.statusForwardBackOpenIn')}</dd>
        <dt>
          <kbd>F2</kbd> / <kbd>E</kbd>
        </dt>
        <dd>{tx('dialogs.editTitle')}</dd>
        <dt>
          <kbd>B</kbd>
        </dt>
        <dd>{tx('dialogs.taskToBacklogUnsorted')}</dd>
        <dt>
          <kbd>M</kbd>
        </dt>
        <dd>{tx('dialogs.moveTaskTo')}</dd>
        <dt>
          <kbd>A</kbd>
        </dt>
        <dd>{tx('dialogs.archiveInTheArchiveRestore')}</dd>
        <dt>
          <kbd>{tx('dialogs.del')}</kbd>
        </dt>
        <dd>{tx('dialogs.delete')}</dd>
        <dt>
          <kbd>{tx('dialogs.ctrl')}</kbd>{tx('dialogs.click')}
        </dt>
        <dd>{tx('dialogs.addTaskToRemoveFrom')}</dd>
        <dt>
          <kbd>{tx('dialogs.shift')}</kbd>{tx('dialogs.click')}
        </dt>
        <dd>{tx('dialogs.selectRange')}</dd>
        <dt>
          <kbd>{tx('dialogs.shift')}</kbd>+<kbd>↑</kbd> <kbd>↓</kbd>
        </dt>
        <dd>{tx('dialogs.extendSelection')}</dd>
        <dt>
          <kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>A</kbd>
        </dt>
        <dd>{tx('dialogs.selectAllVisibleTasks')}</dd>
        <dt>
          <kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>G</kbd>
        </dt>
        <dd>{tx('dialogs.combineSelectionUnderANew')}</dd>
        <dt>
          {tx('dialogs.rightClick')}{' '}<kbd>{tx('dialogs.shift')}</kbd>+<kbd>F10</kbd>
        </dt>
        <dd>{tx('dialogs.contextMenuForTaskMilestone')}</dd>
        <dt>
          <kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>Z</kbd>
        </dt>
        <dd>{tx('dialogs.undo')}</dd>
        <dt>
          <kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>N</kbd>
        </dt>
        <dd>
          {tx('dialogs.quickTaskFromAnyView')}{' '}
          <kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>{tx('dialogs.enter')}</kbd>{' '}{tx('dialogs.sendsItStraightToRefinement')}
        </dd>
        <dt>
          <kbd>/</kbd>{' '}{tx('dialogs.or')}{' '}<kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>K</kbd>
        </dt>
        <dd>
          {tx('dialogs.searchAllTabsTitleDescription')}{' '}<code>$142</code>{' '}{tx('dialogs.forANumber')}{' '}
          <code>{tx('dialogs.bug')}</code>{' '}{tx('dialogs.forALabel')}
        </dd>
        <dt>
          <kbd>[</kbd>
        </dt>
        <dd>{tx('dialogs.collapseExpandSidebar')}</dd>
        <dt>{tx('dialogs.drawing')}</dt>
        {/* Der Editor ist Excalidraw: dort gehört Esc dem Editor, fertig ist man mit „Fertig“. */}
        <dd>
          {tx('dialogs.drawingInTheDetailPanel')}{' '}<kbd>P</kbd>{' '}{tx('dialogs.pen')}{' '}<kbd>R</kbd>{' '}{tx('dialogs.rectangle')}{' '}
          <kbd>O</kbd>{' '}{tx('dialogs.ellipse')}{' '}<kbd>A</kbd>{' '}{tx('dialogs.arrow')}{' '}<kbd>T</kbd>{' '}{tx('dialogs.text3')}{' '}<kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>Z</kbd>{tx('dialogs.doneCloses')}
        </dd>
      </dl>

      <h3>{tx('dialogs.description')}</h3>
      <dl>
        <dt>
          <kbd>{tx('dialogs.enter')}</kbd>
        </dt>
        <dd>
          {tx('dialogs.inAList')}<code>- </code>, <code>1. </code>, <code>- [ ] </code>{tx('dialogs.startTheNextItemIn')}
        </dd>
        <dt>
          <kbd>{tx('dialogs.shift')}</kbd>+<kbd>{tx('dialogs.enter')}</kbd>
        </dt>
        <dd>{tx('dialogs.newLineWithoutANew')}</dd>
        <dt>
          <kbd>{tx('dialogs.tab')}</kbd> / <kbd>{tx('dialogs.shift')}</kbd>+<kbd>{tx('dialogs.tab')}</kbd>
        </dt>
        <dd>{tx('dialogs.indentOutdentListItem')}</dd>
        <dt>
          <kbd>$</kbd>
        </dt>
        <dd>{tx('dialogs.linkToTaskOrMilestone')}</dd>
        <dt>
          <kbd>/</kbd>
        </dt>
        <dd>{tx('dialogs.commandsTodolistList')}</dd>
      </dl>

      <h3>{tx('dialogs.quickCapture')}</h3>
      <dl>
        <dt>
          <code>{tx('dialogs.code')}</code>
        </dt>
        <dd>{tx('dialogs.label')}</dd>
        <dt>
          <code>!1</code>{' '}{tx('dialogs.text4')}{' '}<code>!3</code>
        </dt>
        <dd>{tx('dialogs.priority')}</dd>
        <dt>
          <code>{tx('dialogs.bug2')}</code>
        </dt>
        <dd>
          {tx('dialogs.markNameOrItsStart')}{' '}
          <code>{tx('dialogs.crashOnLoading')}</code>
        </dd>
        <dt>
          <code>{tx('dialogs.progress')}</code>
        </dt>
        <dd>
          {tx('dialogs.status')}<code>~o</code>{' '}{tx('dialogs.open')}{' '}<code>~p</code>{' '}{tx('dialogs.inProgress')}{' '}
          <code>~e</code>{' '}{tx('dialogs.done2')}
        </dd>
        <dt>
          <code>{tx('dialogs.gtDemo')}</code>
        </dt>
        <dd>
          {tx('dialogs.intoMilestoneBacklogGroupOr')}{' '}
          <code>{tx('dialogs.gtNiceTo')}</code>)
        </dd>
        <dt>
          <code>{tx('dialogs.afterHitbox')}</code>
        </dt>
        <dd>{tx('dialogs.dependsOnThisTask')}</dd>
        <dt>
          <code>{tx('dialogs.web')}</code>
        </dt>
        <dd>{tx('dialogs.intoThisProject')}</dd>
      </dl>
      <p className="muted" style={{ fontSize: 13 }}>
        {tx('dialogs.without')}{' '}<code>{tx('dialogs.gt')}</code>{' '}{tx('dialogs.aNewTaskLandsIn')}
      </p>

      <h3>{tx('dialogs.dragAmpDrop')}</h3>
      <dl>
        <dt>{tx('dialogs.task2')}</dt>
        <dd>
          {tx('dialogs.ontoTaskTopBottomBefore')}
        </dd>
        <dt>{tx('dialogs.milestone')}</dt>
        <dd>{tx('dialogs.ontoMilestoneOrderOntoTab')}</dd>
        <dt>{tx('dialogs.group')}</dt>
        <dd>{tx('dialogs.ontoGroupOrder')}</dd>
        <dt>{tx('dialogs.release')}</dt>
        <dd>{tx('dialogs.dragByTheOntoRelease')}</dd>
      </dl>
    </Modal>
  );
}

/**
 * Ein Feld, das seinen Wert erst beim Verlassen oder mit Enter übernimmt –
 * sonst schickt jeder Tastendruck eine Änderung an den Server.
 */
function NameInput({
  value,
  onCommit,
  className = 'mk-in-name',
}: {
  value: string;
  onCommit: (next: string) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);

  const commit = (): void => {
    const next = draft.trim();
    if (next && next !== value) onCommit(next);
    else if (!next) setDraft(value);
  };

  return (
    <input
      className={className}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setDraft(value);
      }}
    />
  );
}
