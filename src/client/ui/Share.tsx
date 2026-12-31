import { track } from '../dwell.js';
import { Face } from '../Face.js';
import { Fragment, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { Project } from '@shared/model.js';
import { noteTree, type TreeNode } from '@shared/notes.js';
import { ProjectMark } from './ProjectMark.js';
import type { ShareInfo, ShareLevel, ShareRole } from '@shared/api.js';
import { withSubProjects } from '@shared/projectMode.js';
import { api } from '../api.js';
import { linkTo } from '../file.js';
import { useStore } from '../store.js';
import { Modal } from './dialogs.js';
import { noteTitle } from './NotesNav.js';
import { tx } from '../../shared/i18n/index.js';

const LEVELS: Record<ShareLevel, { label: string; hint: string }> = {
  restricted: { label: tx('share.restricted'), hint: tx('share.restrictedHint') },
  account: { label: tx('share.account'), hint: tx('share.accountHint') },
  everyone: { label: tx('share.everyone'), hint: tx('share.everyoneHint') },
};

export async function copyLink(id: string): Promise<void> {
  const { say } = useStore.getState();
  const link = linkTo(id);
  await navigator.clipboard.writeText(link).then(
    () => say(tx('share.linkCopied')),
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

/** Takes the link and the people away again, after asking. */
export async function makePrivate(id: string): Promise<ShareInfo | null> {
  if (!confirm(tx('share.makePrivateAsk'))) return null;
  const info = await api.unshare(id);
  void useStore.getState().load();
  return info;
}

/** The sub-projects of a link, ticked one by one: what stands under an unticked one is closed with it. */
function SubPick({ tree, subs, busy, onChange }: { tree: TreeNode<Project>[]; subs: Set<string>; busy: boolean; onChange: (subs: string[]) => void }) {
  const all = (nodes: TreeNode<Project>[]): string[] => nodes.flatMap((n) => [n.note.id, ...all(n.kids)]);
  const row = ({ note: p, kids }: TreeNode<Project>, depth: number, open: boolean): ReactNode => (
    <Fragment key={p.id}>
      <label className="share-sub" style={{ paddingInlineStart: depth * 18 }}>
        <input
          type="checkbox"
          checked={open && subs.has(p.id)}
          disabled={busy || !open}
          onChange={(e) => {
            const gone = new Set([p.id, ...all(kids)]);
            onChange(e.target.checked ? [...subs, p.id] : [...subs].filter((id) => !gone.has(id)));
          }}
        />
        <ProjectMark of={p} />
        <span>{p.name}</span>
        {p.sealed && <span className="pf-hint">{tx('share.encryptedSub')}</span>}
      </label>
      {kids.map((k) => row(k, depth + 1, open && subs.has(p.id)))}
    </Fragment>
  );
  const ids = all(tree);
  return (
    <section>
      <div className="share-subs-head">
        <h3>{tx('share.subsTitle')}</h3>
        <span className="pf-hint">{tx('share.subsCount', ids.filter((id) => subs.has(id)).length, ids.length)}</span>
        <button className="btn tiny ghost" disabled={busy} onClick={() => onChange(ids)}>
          {tx('share.subsAll')}
        </button>
        <button className="btn tiny ghost" disabled={busy} onClick={() => onChange([])}>
          {tx('share.subsNone')}
        </button>
      </div>
      <div className="share-subs">{tree.map((n) => row(n, 0, true))}</div>
      <p className="pf-hint">{tx('share.subsHint')}</p>
    </section>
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
  const tree = note || !boot ? [] : (noteTree(boot.projects).flatMap(function find(n): TreeNode<Project>[] {
    return n.note.id === id ? n.kids : n.kids.flatMap(find);
  }));
  // Below this one and open by a link of their own: making this private does not close them.
  const own = note || !boot ? [] : withSubProjects(boot.projects, id).slice(1).filter((p) => boot.shared.includes(p));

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

  async function shareLink(level: ShareLevel): Promise<void> {
    if ((await run(api.setShareLink(id, level, info?.role ?? 'view'))) && level !== 'restricted') track('share_made', { level }, id);
  }

  async function add(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!email.trim() || !(await run(api.sharePerson(id, email, role)))) return;
    setEmail('');
    track('share_made', { level: 'person' }, id);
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
                    <Face avatar={p.avatar} /> {p.name || p.email}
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
              onChange={(e) => void shareLink(e.target.value as ShareLevel)}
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
          {info.level === 'everyone' && info.role === 'edit' && <p className="share-warn">{tx('share.everyoneEditWarning')}</p>}
          {info.level !== 'restricted' && tree.length > 0 && (
            <SubPick tree={tree} subs={new Set(info.subs)} busy={busy} onChange={(subs) => void run(api.setShareLink(id, info.level, info.role, subs))} />
          )}
          {info.people.length > 0 && tree.length > 0 && <p className="pf-hint">{tx('share.peopleSeeAll')}</p>}
          {own.length > 0 && (
            <p className="pf-hint">
              {tx('share.ownLinks')}{' '}
              {own.map((x, i) => (
                <span key={x}>
                  {i > 0 && ', '}
                  <button className="linkish" onClick={() => useStore.getState().setSharing(x)}>
                    {boot?.projects.find((p) => p.id === x)?.name}
                  </button>
                </span>
              ))}
            </p>
          )}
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
          {(info.level !== 'restricted' || info.people.length > 0) && (
            <p className="share-private">
              <button className="btn danger-solid" disabled={busy} onClick={() => void run(makePrivate(id).then((done) => done ?? info))}>
                {tx('share.makePrivate')}
              </button>
              <span className="pf-hint">{tx('share.makePrivateHint')}</span>
            </p>
          )}
        </>
      )}
      {!info && !error && <p className="pf-hint">{tx('app.loading')}</p>}
    </Modal>
  );
}
