import { Face } from '../Face.js';
import { useEffect, useState } from 'react';
import { api, type Account, type Person } from '../api.js';
import { Code, message, Row } from '../ui/setParts.js';
import { tx } from '../../shared/i18n/index.js';
import type { Say } from './Admin.js';

/** Everybody with an account. There is no mail server, so the administrator passes on the link for a password. */
export function People({ me, say, onHandedOver }: { me: Account; say: Say; onHandedOver: () => void }) {
  const [people, setPeople] = useState<Person[]>([]);
  const [email, setEmail] = useState('');
  const [newAdmin, setNewAdmin] = useState('');
  const [link, setLink] = useState<{ id: string; url: string } | null>(null);
  /** Who is about to get the server. */
  const [heir, setHeir] = useState<string | null>(null);
  const linkOf = (id: string, token: string): void => setLink({ id, url: `${location.origin}/#reset=${token}` });

  const load = (): Promise<void> => api.users().then((r) => setPeople(r.users));
  /** Every change here ends with the list as it is then. */
  const act = (what: () => Promise<unknown>): void => {
    void what()
      .then(load)
      .catch((e: unknown) => say(message(e, tx('settings.loadFailed'))));
  };
  useEffect(() => act(async () => undefined), []);

  const role = (p: Person): string => (p.owner ? ` · ${tx('admin.owner')}` : p.admin ? ` · ${tx('settings.admin')}` : '');

  return (
    <>
      <div className="admin-grid">
        {me.owner && (
          <div>
            <h3>{tx('admin.addAdmin')}</h3>
            <form
              className="set-line"
              onSubmit={(e) => {
                e.preventDefault();
                const wanted = newAdmin.trim().toLowerCase();
                const there = people.find((p) => p.email.toLowerCase() === wanted);
                act(async () => {
                  const made = there ? null : await api.createUser(wanted);
                  if (made) linkOf(made.id, made.token);
                  await api.setAdmin(there?.id ?? made!.id, true);
                  setNewAdmin('');
                  say(tx('admin.isAdmin', there?.name ?? wanted));
                });
              }}
            >
              <input type="email" required list="not-admins" aria-label={tx('dialogs.email')} placeholder={tx('login.youExampleCom')} value={newAdmin} onChange={(e) => setNewAdmin(e.target.value)} />
              <datalist id="not-admins">
                {people.map((p) => !p.admin && <option key={p.id} value={p.email} label={p.name} />)}
              </datalist>
              <button className="btn primary">{tx('settings.makeAdmin')}</button>
            </form>
            <p className="pf-hint">{tx('admin.addAdminHint')}</p>
          </div>
        )}

        <div>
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

        </div>
      </div>

      <h3>{tx('settings.people')}</h3>
      <div className="admin-grid">
        {people.map((p) => (
          <div key={p.id}>
            <Row
              icon={<Face avatar={p.avatar} />}
              label={` ${p.name}${p.id === me.id ? ` (${tx('settings.you')})` : ''}${role(p)}`}
              hint={tx('settings.personMeta', p.email, p.projects, p.lastSeenAt ? new Date(p.lastSeenAt).toLocaleDateString() : tx('settings.never'))}
            >
              {/* The server refuses the rest: administrators leave the owner and each other alone. */}
              {(p.id === me.id || me.owner || !p.admin) && (
                <button className="btn tiny ghost" onClick={() => act(async () => linkOf(p.id, (await api.createResetToken(p.id)).token))}>
                  {tx('dialogs.newPasswordLink')}
                </button>
              )}
              {me.owner && p.id !== me.id && (
                <>
                  <button className="btn tiny ghost" onClick={() => act(() => api.setAdmin(p.id, !p.admin))}>
                    {p.admin ? tx('settings.endAdmin') : tx('settings.makeAdmin')}
                  </button>
                  <button className="btn tiny ghost" aria-expanded={heir === p.id} onClick={() => setHeir(heir === p.id ? null : p.id)}>
                    {tx('admin.handOver')}
                  </button>
                </>
              )}
              {p.id !== me.id && (me.owner || !p.admin) && (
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
              )}
            </Row>
            {heir === p.id && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const password = String(new FormData(e.currentTarget).get('password'));
                  act(async () => {
                    await api.handOver(p.id, password);
                    setHeir(null);
                    say(tx('admin.handedOver', p.name));
                    onHandedOver();
                  });
                }}
              >
                <p className="pf-hint">{tx('admin.handOverHint', p.name)}</p>
                <div className="set-line">
                  <input name="password" type="password" required autoFocus autoComplete="current-password" aria-label={tx('admin.yourPassword')} placeholder={tx('admin.yourPassword')} />
                  <button className="btn primary">{tx('admin.handOverTo', p.name)}</button>
                </div>
              </form>
            )}
            {link?.id === p.id && (
              <div role="status">
                <p className="pf-hint">{tx('dialogs.newPasswordLinkHint', p.name)}</p>
                <Code lang="link" code={link.url} />
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
