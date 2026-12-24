import { useEffect, useState, type FormEvent } from 'react';
import { api, type Account, type PendingSignIn, type Provider } from './api.js';
import { ProviderIcon } from './ProviderIcon.js';
import { tx } from '../shared/i18n/index.js';

/** The token from a link for a new password. After `#`, so it never reaches the server's log. */
export const resetToken = (): string | null => /^#reset=([\w-]+)$/.exec(location.hash)?.[1] ?? null;

/** The provider that was just connected to the account, if one comes back from there. */
export const oauthLinked = (): Provider | null => (/^#oauth-linked=(google|github|microsoft)$/.exec(location.hash)?.[1] as Provider | undefined) ?? null;

/** What to say to somebody signed in who comes back from there. */
export function oauthNews(): string | null {
  if (location.hash === '#backup-linked') return tx('backup.driveConnected');
  if (location.hash === '#github-connected') return tx('githubUi.connected');
  const linked = oauthLinked();
  return linked ? tx('oauth.linked', tx(`settings.provider.${linked}`)) : oauthError();
}

/** What went wrong at the other end, if one comes back from there. */
export function oauthError(): string | null {
  const found = /^#(?:oauth|backup)-error=(.+)$/.exec(location.hash)?.[1];
  try {
    return found ? decodeURIComponent(found) : null;
  } catch {
    return null;
  }
}

/** `link`: signed in elsewhere, and now it has to be known whose that is. */
type Mode = 'in' | 'up' | 'setup' | 'reset' | 'link';

const TEXT = {
  in: { title: tx('login.signIn'), lead: tx('login.yourProjectsLiveOnYour'), go: tx('login.signIn'), failed: tx('login.signInFailed') },
  up: { title: tx('login.createAccount'), lead: tx('login.createAccountLead'), go: tx('login.createAccount'), failed: tx('login.signUpFailed') },
  setup: { title: tx('login.setUp'), lead: tx('login.setUpLead'), go: tx('login.createAccount'), failed: tx('login.signUpFailed') },
  reset: { title: tx('login.setNewPassword'), lead: tx('login.setNewPasswordLead'), go: tx('login.savePassword'), failed: tx('login.resetFailed') },
  link: { title: '', lead: '', go: tx('login.connectAndSignIn'), failed: tx('login.signInFailed') },
} satisfies Record<Mode, Record<string, string>>;

/** Übernimmt Aufbau und Gestaltung des Login-Screens aus dem Prototyp. */
export function Login({ reset, onDone }: { reset: string | null; onDone: (account: Account) => void }) {
  const [mode, setMode] = useState<Mode>(reset ? 'reset' : 'in');
  const [signupOpen, setSignupOpen] = useState(false);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [pending, setPending] = useState<PendingSignIn | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [keep, setKeep] = useState(true);
  const [error, setError] = useState<string | null>(oauthError);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const elsewhere = pending ? tx(`settings.provider.${pending.provider}`) : '';
  const text =
    mode === 'link' && pending
      ? { ...TEXT.link, title: tx('login.whose', elsewhere), lead: pending.taken ? tx('login.whoseTaken', elsewhere) : tx('login.whoseLead', pending.email, elsewhere) }
      : TEXT[mode];

  useEffect(() => {
    if (oauthError()) history.replaceState(null, '', location.pathname);
    void api
      .signupOpen()
      .then((r) => {
        setSignupOpen(r.open);
        setProviders(r.providers);
        if (r.setup) setMode('setup');
        else if (r.pending && !reset) {
          setPending(r.pending);
          setMode('link');
          if (r.pending.taken) setEmail(r.pending.email);
        }
      })
      .catch(() => undefined);
  }, []);

  function show(next: Mode): void {
    // The link is used up or not wanted; a reload must not bring it back.
    if (mode === 'reset') history.replaceState(null, '', location.pathname);
    if (mode === 'link') void api.cancelPending().catch(() => undefined);
    setMode(next);
    setError(null);
    setSaved(false);
    setPassword('');
  }

  async function create() {
    setBusy(true);
    setError(null);
    try {
      onDone((await api.createPending()).account);
    } catch (err) {
      setError(err instanceof Error ? err.message : tx('login.signUpFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (mode !== 'reset' && !email.trim()) return setError(tx('login.pleaseEnterYourEmail'));
    if (!password) return setError(tx('login.pleaseEnterYourPassword'));

    setBusy(true);
    setError(null);
    try {
      if (mode === 'reset') {
        await api.resetPassword(reset ?? '', password);
        show('in');
        setSaved(true);
      } else {
        const { account } = await (mode === 'up' || mode === 'setup'
          ? api.signUp({ email, name: name.trim(), password })
          : mode === 'link'
            ? api.connectPending(email, password, keep)
            : api.login(email, password, keep));
        onDone(account);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : text.failed);
      if (mode === 'in' || mode === 'link') setPassword('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      {/* The key gives each form its own fields, so password managers do not mix them up. */}
      <form className="login-card" onSubmit={submit} key={mode} noValidate>
        <div className="login-brand">
          <span className="mark" aria-hidden="true" />
          {tx('login.tasker')}
        </div>
        <h1>
          {mode === 'link' && pending && <ProviderIcon of={pending.provider} />}
          {text.title}
        </h1>
        <p className="muted lead-sm">{text.lead}</p>

        {saved && (
          <p className="login-ok" role="status">
            {tx('login.passwordSaved')}
          </p>
        )}

        {(mode === 'up' || mode === 'setup') && (
          <label className="field">
            <span>{tx('login.name')}</span>
            <input
              autoComplete="name"
              placeholder={tx('login.yourName')}
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </label>
        )}

        {mode !== 'reset' && (
          <label className="field">
            <span>{tx('login.email')}</span>
            <input
              type="email"
              autoComplete="username"
              placeholder={tx('login.youExampleCom')}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoFocus={mode === 'in' || (mode === 'link' && !pending?.taken)}
            />
          </label>
        )}

        <label className="field">
          <span>{tx('login.password')}</span>
          <input
            type="password"
            autoComplete={mode === 'in' || mode === 'link' ? 'current-password' : 'new-password'}
            placeholder={mode === 'in' || mode === 'link' ? '••••••••' : tx('login.atLeast8Characters')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus={mode === 'reset' || (mode === 'link' && !!pending?.taken)}
          />
        </label>

        {error && (
          <p className="login-err" role="alert">
            {error}
          </p>
        )}

        {(mode === 'in' || mode === 'link') && (
          <label className="check-row">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
            {tx('login.keepMeSignedIn')}
          </label>
        )}

        <button className="btn primary login-go" type="submit" disabled={busy}>
          {busy ? tx('login.oneMoment') : text.go}
        </button>

        {mode === 'link' && signupOpen && !pending?.taken && (
          <div className="login-with">
            <span>{tx('login.or')}</span>
            <button type="button" className="btn" disabled={busy} onClick={() => void create()}>
              {tx('login.createWith')}
            </button>
          </div>
        )}

        {(mode === 'in' || mode === 'up') && providers.length > 0 && (
          <div className="login-with">
            <span>{tx('login.or')}</span>
            {providers.map((p) => (
              <a key={p} className="btn" href={`/api/oauth/${p}`}>
                <ProviderIcon of={p} />
                {tx(`login.with.${p}`)}
              </a>
            ))}
          </div>
        )}

        {mode === 'in' && signupOpen && (
          <p className="login-other">
            {tx('login.newHere')}{' '}
            <button type="button" onClick={() => show('up')}>
              {tx('login.createAccount')}
            </button>
          </p>
        )}
        {mode === 'in' && <p className="login-other">{tx('login.forgotAskAdministrator')}</p>}
        {mode === 'up' && (
          <p className="login-other">
            {tx('login.alreadyHaveAnAccount')}{' '}
            <button type="button" onClick={() => show('in')}>
              {tx('login.signIn')}
            </button>
          </p>
        )}
        {(mode === 'reset' || mode === 'link') && (
          <p className="login-other">
            <button type="button" onClick={() => show('in')}>
              {tx('login.backToSignIn')}
            </button>
          </p>
        )}
      </form>
    </div>
  );
}
