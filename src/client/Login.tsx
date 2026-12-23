import { useEffect, useState, type FormEvent } from 'react';
import { api, type Account, type Provider } from './api.js';
import { tx } from '../shared/i18n/index.js';

/** The token from a link for a new password. After `#`, so it never reaches the server's log. */
export const resetToken = (): string | null => /^#reset=([\w-]+)$/.exec(location.hash)?.[1] ?? null;

/** What went wrong at the other end, if one comes back from there. */
export function oauthError(): string | null {
  const found = /^#oauth-error=(.+)$/.exec(location.hash)?.[1];
  try {
    return found ? decodeURIComponent(found) : null;
  } catch {
    return null;
  }
}

type Mode = 'in' | 'up' | 'setup' | 'reset';

const TEXT = {
  in: { title: tx('login.signIn'), lead: tx('login.yourProjectsLiveOnYour'), go: tx('login.signIn'), failed: tx('login.signInFailed') },
  up: { title: tx('login.createAccount'), lead: tx('login.createAccountLead'), go: tx('login.createAccount'), failed: tx('login.signUpFailed') },
  setup: { title: tx('login.setUp'), lead: tx('login.setUpLead'), go: tx('login.createAccount'), failed: tx('login.signUpFailed') },
  reset: { title: tx('login.setNewPassword'), lead: tx('login.setNewPasswordLead'), go: tx('login.savePassword'), failed: tx('login.resetFailed') },
} satisfies Record<Mode, Record<string, string>>;

/** Übernimmt Aufbau und Gestaltung des Login-Screens aus dem Prototyp. */
export function Login({ reset, onDone }: { reset: string | null; onDone: (account: Account) => void }) {
  const [mode, setMode] = useState<Mode>(reset ? 'reset' : 'in');
  const [signupOpen, setSignupOpen] = useState(false);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [keep, setKeep] = useState(true);
  const [error, setError] = useState<string | null>(oauthError);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const text = TEXT[mode];

  useEffect(() => {
    if (oauthError()) history.replaceState(null, '', location.pathname);
    void api
      .signupOpen()
      .then((r) => {
        setSignupOpen(r.open);
        setProviders(r.providers);
        if (r.setup) setMode('setup');
      })
      .catch(() => undefined);
  }, []);

  function show(next: Mode): void {
    // The link is used up or not wanted; a reload must not bring it back.
    if (mode === 'reset') history.replaceState(null, '', location.pathname);
    setMode(next);
    setError(null);
    setSaved(false);
    setPassword('');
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
          : api.login(email, password, keep));
        onDone(account);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : text.failed);
      if (mode === 'in') setPassword('');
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
        <h1>{text.title}</h1>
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
              autoFocus={mode === 'in'}
            />
          </label>
        )}

        <label className="field">
          <span>{tx('login.password')}</span>
          <input
            type="password"
            autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
            placeholder={mode === 'in' ? '••••••••' : tx('login.atLeast8Characters')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus={mode === 'reset'}
          />
        </label>

        {error && (
          <p className="login-err" role="alert">
            {error}
          </p>
        )}

        {mode === 'in' && (
          <label className="check-row">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
            {tx('login.keepMeSignedIn')}
          </label>
        )}

        <button className="btn primary login-go" type="submit" disabled={busy}>
          {busy ? tx('login.oneMoment') : text.go}
        </button>

        {(mode === 'in' || mode === 'up') && providers.length > 0 && (
          <div className="login-with">
            <span>{tx('login.or')}</span>
            {providers.map((p) => (
              <a key={p} className="btn" href={`/api/oauth/${p}`}>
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
        {mode === 'reset' && (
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
