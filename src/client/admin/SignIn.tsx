import { useEffect, useState } from 'react';
import { api, type Connections, type Provider, type ServerInfo } from '../api.js';
import { Code, message, Row } from '../ui/setParts.js';
import { ProviderIcon } from '../ProviderIcon.js';
import { tx } from '../../shared/i18n/index.js';
import type { Say } from './Admin.js';

/** Where an OAuth app is made. */
export const CONSOLE: Record<Provider, string> = {
  google: 'https://console.cloud.google.com/apis/credentials',
  github: 'https://github.com/settings/applications/new',
  microsoft: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade',
};

/** Who may join, and with which accounts from elsewhere. */
export function SignIn({ say }: { say: Say }) {
  const [info, setInfo] = useState<ServerInfo | null>(null);
  useEffect(() => {
    void api.server().then(setInfo, (e: unknown) => say(message(e, tx('settings.loadFailed'))));
  }, [say]);
  const [mine, setMine] = useState<Connections | null>(null);
  useEffect(() => void api.connections().then(setMine, () => undefined), [info]);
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
      <div className="admin-grid">
        {info.providers.map(({ provider: p, clientId, hasSecret }) => (
          <details key={p} className="set-provider">
            <summary>
              <b>
                <ProviderIcon of={p} />
                {tx(`settings.provider.${p}`)}
              </b>
              <span className="muted">{clientId && hasSecret ? tx('settings.on') : tx('settings.off')}</span>
            </summary>
            <ProviderForm provider={p} clientId={clientId} hasSecret={hasSecret} save={save} />
            {clientId && hasSecret && mine && (
              <Row
                label={tx('settings.connectMine')}
                hint={mine.connected.some((c) => c.provider === p) ? tx('settings.connectedAs', mine.connected.filter((c) => c.provider === p).map((c) => c.email).join(', ')) : tx('settings.connectHint')}
              >
                {!mine.connected.some((c) => c.provider === p) && (
                  <a className="btn" href={`/api/oauth/${p}?link=1&admin=1`}>
                    {tx('settings.connect')}
                  </a>
                )}
              </Row>
            )}
          </details>
        ))}
      </div>
    </>
  );
}

/** The app made at a provider: where to make it, the address it has to know, and what it gives back. */
export function ProviderForm({ provider: p, clientId, hasSecret, save, children }: {
  provider: Provider;
  clientId: string;
  hasSecret: boolean;
  save: (patch: Parameters<typeof api.updateServer>[0]) => void;
  children?: React.ReactNode;
}) {
  return (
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
      {children}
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
  );
}
