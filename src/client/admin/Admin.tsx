import { useCallback, useEffect, useState } from 'react';
import { api, type Account } from '../api.js';
import { Login, oauthNews } from '../Login.js';
import { applyFont, applyTheme } from '../theme.js';
import { tx } from '../../shared/i18n/index.js';
import { Ai } from './Ai.js';
import { Backup } from './Backup.js';
import { Dwell } from './Dwell.js';
import { Github } from './Github.js';
import { Images } from './Images.js';
import { Overview } from './Overview.js';
import { People } from './People.js';
import { SignIn } from './SignIn.js';
import '../ui/settings.css';
import './admin.css';

export type Say = (text: string) => void;

const SECTIONS = ['overview', 'people', 'signIn', 'ai', 'images', 'backup', 'github', 'dwell'] as const;
type Section = (typeof SECTIONS)[number];

/** The open section stands in the address, so that a reload and going back keep it. */
const opened = (): Section => SECTIONS.find((s) => location.hash === `#${s}`) ?? (location.hash.startsWith('#oauth-') ? 'signIn' : location.hash.startsWith('#backup-') ? 'backup' : SECTIONS[0]);

/** On a phone the sections are a strip that scrolls sideways. */
const inView = (el: HTMLElement | null): void => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

/** The administration of the server: a page of its own, with the same accounts and sessions as the app. */
export function Admin() {
  const [account, setAccount] = useState<Account | null>();
  const [section, setSection] = useState(opened);
  const [toast, setToast] = useState<string | null>(null);
  const say = useCallback<Say>((text) => setToast(text), []);

  const load = useCallback(() => void api.me().then((r) => setAccount(r.account), () => setAccount(null)), []);
  useEffect(() => {
    document.title = tx('app.tasker', tx('admin.title'));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    if (account) {
      void api.settings().then((s) => {
        applyTheme(s.theme);
        applyFont(s.font);
      }, () => undefined);
    }
  }, [account?.id]);
  useEffect(() => {
    const news = account && oauthNews();
    if (!news) return;
    history.replaceState(null, '', `#${opened()}`);
    say(news);
  }, [account, say]);
  useEffect(() => {
    const onHash = (): void => setSection(opened());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), Math.max(4000, toast.length * 60));
    return () => clearTimeout(t);
  }, [toast]);

  if (account === undefined) return <main className="boot" />;
  if (!account) return <Login reset={null} onDone={setAccount} />;
  if (!account.admin) {
    return (
      <main className="admin-refused">
        <h1>{tx('admin.refused')}</h1>
        <p>{tx('admin.refusedHint', account.email)}</p>
        <a className="btn primary" href="/">
          {tx('admin.back')}
        </a>
      </main>
    );
  }

  return (
    <div className="set admin">
      <nav className="set-nav" aria-label={tx('admin.title')}>
        <h2>{tx('admin.title')}</h2>
        {SECTIONS.map((s) => (
          <a key={s} href={`#${s}`} aria-current={section === s ? 'page' : undefined} ref={section === s ? inView : undefined}>
            {tx(`settings.${s}`)}
          </a>
        ))}
        <a className="admin-back" href="/">
          <span className="flip-rtl" aria-hidden="true">←</span> {tx('admin.back')}
        </a>
      </nav>
      <main className="set-pane" key={section}>
        <div className="admin-width">
          <header>
            <h1>{tx(`settings.${section}`)}</h1>
            <p className="muted">{tx(`settings.${section}Sub`)}</p>
          </header>
          {section === 'overview' && <Overview say={say} />}
          {section === 'people' && <People me={account} say={say} onHandedOver={load} />}
          {section === 'signIn' && <SignIn say={say} />}
          {section === 'ai' && <Ai say={say} />}
          {section === 'images' && <Images say={say} />}
          {section === 'backup' && <Backup me={account} say={say} />}
          {section === 'github' && <Github say={say} />}
          {section === 'dwell' && <Dwell say={say} />}
        </div>
      </main>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
