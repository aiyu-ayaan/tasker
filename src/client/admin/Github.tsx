import { useEffect, useState } from 'react';
import type { GithubAdmin } from '@shared/github.js';
import { api, type ServerInfo } from '../api.js';
import { Code, message, Row } from '../ui/setParts.js';
import { tx } from '../../shared/i18n/index.js';
import type { Say } from './Admin.js';
import { ProviderForm } from './SignIn.js';

/** Whether people may keep their projects on GitHub, and what it takes. */
export function Github({ say, alone = false }: { say: Say; alone?: boolean }) {
  const [info, setInfo] = useState<GithubAdmin | null>(null);
  const [server, setServer] = useState<ServerInfo | null>(null);
  useEffect(() => {
    void Promise.all([api.githubAdmin(), api.server()]).then(
      ([g, s]) => {
        setInfo(g);
        setServer(s);
      },
      (e: unknown) => say(message(e, tx('settings.loadFailed'))),
    );
  }, [say]);
  const app = server?.providers.find((p) => p.provider === 'github');
  if (!info || !app) return null;

  const failed = (e: unknown): void => say(message(e, tx('dialogs.savingFailed')));
  const save = (patch: Parameters<typeof api.updateServer>[0]): void => {
    void api
      .updateServer(patch)
      .then(async (s) => {
        setServer(s);
        setInfo(await api.githubAdmin());
        say(tx('settings.saved'));
      })
      .catch(failed);
  };

  return (
    <>
      {info.ready && !alone ? (
        <p className="pf-hint">
          {tx('admin.githubReady')} <a href="#signIn">{tx('admin.githubChange')}</a>
        </p>
      ) : (
        <section className="admin-grid">
          <div>
            <h3>{tx('admin.githubFirst')}</h3>
            <p className="pf-hint">{tx('admin.githubFirstHint')}</p>
            <ol>
              {([1, 2, 3, 4] as const).map((n) => (
                <li key={n}>{tx(`admin.githubStep${n}`)}</li>
              ))}
            </ol>
          </div>
          <div className="set-provider">
            <ProviderForm key={app.clientId} provider="github" clientId={app.clientId} hasSecret={app.hasSecret} save={save}>
              <Code lang={tx('admin.githubHomepage')} code={location.origin} />
            </ProviderForm>
          </div>
        </section>
      )}
      <Row label={tx(alone ? 'settings.githubAloneOn' : 'admin.githubOn')} hint={tx(info.ready ? (alone ? 'settings.githubAloneHint' : 'admin.githubOnHint') : 'admin.githubOnBlocked')}>
        <input
          type="checkbox"
          role="switch"
          className="set-switch"
          aria-label={tx(alone ? 'settings.githubAloneOn' : 'admin.githubOn')}
          checked={info.on && info.ready}
          disabled={!info.ready}
          onChange={(e) => void api.turnGithub(e.target.checked).then((now) => {
            setInfo(now);
            if (alone) say(tx('settings.saved'));
          }, failed)}
        />
      </Row>
      {!alone && <div className="admin-grid">
        <section className="admin-card">
          <h3>{tx('admin.githubMeans')}</h3>
          <ul>
            {([1, 2, 3, 4, 5] as const).map((n) => (
              <li key={n}>{tx(`admin.githubMeans${n}`)}</li>
            ))}
          </ul>
        </section>
        <section className="admin-card">
          <h3>{tx('admin.githubNumbers')}</h3>
          {(
            [
              ['admin.githubPeople', info.people],
              ['admin.githubProjects', info.projects],
              ['admin.githubFailing', info.failing],
            ] as const
          ).map(([label, n]) => (
            <Row key={label} label={tx(label)}>
              <span className={label === 'admin.githubFailing' && n ? 'bad' : 'muted'}>{n}</span>
            </Row>
          ))}
        </section>
      </div>}
    </>
  );
}
