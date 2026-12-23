import { useEffect, useState, type FormEvent } from 'react';
import type { ShareInfo, ShareLevel, ShareRole } from '@shared/api.js';
import { withSubProjects } from '@shared/projectMode.js';
import { api } from '../api.js';
import { linkTo } from '../file.js';
import { linkWith } from '../keyring.js';
import { sealer } from '../sealer.js';
import { useStore } from '../store.js';
import { Modal } from './dialogs.js';
import { noteTitle } from './NotesNav.js';
import { tx } from '../../shared/i18n/index.js';

const LEVELS: Record<ShareLevel, { label: string; hint: string }> = {
  restricted: { label: tx('share.restricted'), hint: tx('share.restrictedHint') },
  account: { label: tx('share.account'), hint: tx('share.accountHint') },
  everyone: { label: tx('share.everyone'), hint: tx('share.everyoneHint') },
};

/** Of an encrypted project the link carries the key. */
export async function copyLink(id: string): Promise<void> {
  const { boot, me, say } = useStore.getState();
  const projects = boot?.projects.some((p) => p.id === id) ? withSubProjects(boot.projects, id) : [sealer.homeOf(id) ?? ''];
  const sealed = projects.filter((p) => sealer.isSealed(p));
  const link = linkTo(id) + (sealed.length ? await linkWith(me, sealed).catch(() => '') : '');
  if (sealed.length && !link.includes('#')) return say(tx('sealing.needsKey'));
  await navigator.clipboard.writeText(link).then(
    () => say(tx(sealed.length ? 'sealing.linkCopied' : 'share.linkCopied')),
    () => say(link),
  );
}

function RolePick({ value, onChange, label }: { value: ShareRole; onChange: (role: ShareRole) => void; label: string }) {
  return (
    <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value as ShareRole)}>
      <option value="view">{tx('share.canView')}</option>
      <option value="edit">{tx('share.canEdit')}</option>
    </select>
  );
}

/** Who may open a project or a page. Only its owner gets here. */
export function ShareDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const boot = useStore((s) => s.boot);
  const say = useStore((s) => s.say);
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<ShareRole>('edit');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const note = boot?.notes.find((n) => n.id === id);
  const title = note ? noteTitle(note) : (boot?.projects.find((p) => p.id === id)?.name ?? '');

  useEffect(() => {
    void api
      .share(id)
      .then(setInfo)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : tx('share.failed')));
  }, [id]);

  /** Shows what the server has now; the marks in the sidebar follow. */
  const run = async (change: Promise<ShareInfo>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      setInfo(await change);
      void useStore.getState().load();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : tx('share.failed'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  async function add(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (email.trim() && (await run(api.sharePerson(id, email, role)))) setEmail('');
  }

  return (
    <Modal title={tx('share.title', title)} sub={note ? tx('share.subPage') : tx('share.subProject')} onClose={onClose}>
      <form className="share-add" onSubmit={(e) => void add(e)}>
        <label className="field">
          <span>{tx('share.addByEmail')}</span>
          <input type="email" value={email} placeholder={tx('login.youExampleCom')} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <RolePick value={role} onChange={setRole} label={tx('share.roleForNew')} />
        <button className="btn primary" disabled={busy || !email.trim()}>
          {tx('share.add')}
        </button>
      </form>
      {error && (
        <p className="login-err" role="alert">
          {error}
        </p>
      )}

      {info && (
        <>
          {info.people.length > 0 && (
            <ul className="tk-list">
              {info.people.map((p) => (
                <li key={p.id}>
                  <span className="tk-name">
                    {p.avatar} {p.name || p.email}
                  </span>
                  <span className="tk-meta">{p.name ? p.email : ''}</span>
                  <RolePick
                    value={p.role}
                    label={tx('share.roleOf', p.name || p.email)}
                    onChange={(r) => void run(api.sharePerson(id, p.email, r))}
                  />
                  <button
                    className="btn tiny ghost"
                    disabled={busy}
                    aria-label={tx('share.removePerson', p.name || p.email)}
                    onClick={() => void run(api.unsharePerson(id, p.id))}
                  >
                    {tx('share.remove')}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <h3>{tx('share.generalAccess')}</h3>
          <div className="share-link">
            <select
              value={info.level}
              disabled={busy}
              aria-label={tx('share.generalAccess')}
              onChange={(e) => void run(api.setShareLink(id, e.target.value as ShareLevel, info.role))}
            >
              {(Object.keys(LEVELS) as ShareLevel[]).map((l) => (
                <option key={l} value={l}>
                  {LEVELS[l].label}
                </option>
              ))}
            </select>
            {info.level !== 'restricted' && (
              <RolePick
                value={info.role}
                label={tx('share.roleOfLink')}
                onChange={(r) => void run(api.setShareLink(id, info.level, r))}
              />
            )}
            <button className="btn" onClick={() => void copyLink(id)}>
              {tx('share.copyLink')}
            </button>
          </div>
          <p className="pf-hint">{LEVELS[info.level].hint}</p>
          {sealer.projectOf(id) && <p className="pf-hint">{tx('sealing.factShare')}</p>}
          {info.level === 'everyone' && info.role === 'edit' && <p className="share-warn">{tx('share.everyoneEditWarning')}</p>}
          {info.inherited.length > 0 && (
            <p className="pf-hint">
              {tx('share.alsoThrough')}{' '}
              {info.inherited.map((x, i) => (
                <span key={x.id}>
                  {i > 0 && ', '}
                  <button className="linkish" onClick={() => useStore.getState().setSharing(x.id)}>
                    {x.title || tx('notes.untitled')}
                  </button>
                </span>
              ))}
            </p>
          )}
        </>
      )}
      {!info && !error && <p className="pf-hint">{tx('app.loading')}</p>}
    </Modal>
  );
}
