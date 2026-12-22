import { useState, type FormEvent } from 'react';
import { api, type Account } from './api.js';
import { tx } from '../shared/i18n/index.js';

/** Übernimmt Aufbau und Gestaltung des Login-Screens aus dem Prototyp. */
export function Login({ onDone }: { onDone: (account: Account) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [keep, setKeep] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!email.trim()) return setError(tx('login.pleaseEnterYourEmail'));
    if (!password) return setError(tx('login.pleaseEnterYourPassword'));

    setBusy(true);
    setError(null);
    try {
      const { account } = await api.login(email, password, keep);
      onDone(account);
    } catch (err) {
      setError(err instanceof Error ? err.message : tx('login.signInFailed'));
      setPassword('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <div className="login-brand">
          <span className="mark" aria-hidden="true" />
          {tx('login.tasker')}
        </div>
        <h1>{tx('login.signIn')}</h1>
        <p className="muted lead-sm">{tx('login.yourProjectsLiveOnYour')}</p>

        <label className="field">
          <span>{tx('login.email')}</span>
          <input
            type="email"
            autoComplete="username"
            placeholder={tx('login.youExampleCom')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoFocus
          />
        </label>

        <label className="field">
          <span>{tx('login.password')}</span>
          <input
            type="password"
            autoComplete="current-password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>

        {error && (
          <p className="login-err" role="alert">
            {error}
          </p>
        )}

        <label className="check-row">
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
          {tx('login.keepMeSignedIn')}
        </label>

        <button className="btn primary login-go" type="submit" disabled={busy}>
          {busy ? tx('login.oneMoment') : tx('login.signIn')}
        </button>
      </form>
    </div>
  );
}
