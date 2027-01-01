import { track } from './dwell.js';
import { DwellPrompt } from './ui/DwellPrompt.js';
import { lazy, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, type Account, type ApiError } from './api.js';
import { keepApp } from './sealedFiles.js';
import { localCopy, soon } from './localCopy.js';
import { connectEvents } from './events.js';
import { connectLive } from './live.js';
import { DETACHED } from './detached.js';
import { notePath } from '@shared/notes.js';
import { FILE } from './file.js';
import { hideSplash } from './splash.js';
import { Login, oauthNews, resetToken } from './Login.js';
import { EncryptionDialog, LockedNote } from './ui/Encryption.js';
import { ShareDialog } from './ui/Share.js';
import { SharedSide } from './ui/SharedSide.js';
import { GITHUB_BACK, GithubDialog } from './ui/Github.js';
import { doneCandidates } from '@shared/outline.js';
import { archiveWorkspace, currentProjectId, flushed, forgetCopy, onlyTasks, pageAlone, partsOf, scopeProjectIds, shownNote, TABS, unsent, useStore, VIEW_LABEL, viewOnly, type View } from './store.js';
import { dropTarget, useDrag, useDraggedTask, useZone } from './ui/dnd.js';
import { DropPanel } from './ui/DropPanel.js';
import { ClashDialog } from './ui/ClashDialog.js';
import { HelpDialog, MarksDialog } from './ui/dialogs.js';
import { SettingsDialog, wantAgents } from './ui/Settings.js';
import { UpdatePrompt } from './ui/Updates.js';
import { useCanGoBack } from './back.js';
import { ARCHIVE_ICON, BACK_ICON, BIN_ICON, SIDE_ICON, STATUS_LABEL } from './ui/icons.js';
import { tagStyle } from './ui/rows.js';
import { Inspector } from './ui/Inspector.js';
import { Part } from './ui/Part.js';
import { NewThing } from './ui/NewThing.js';
import { BulkBar } from './ui/BulkBar.js';
import { BadgeDrawingEditor } from './ui/Drawings.js';
import { MultiDetail } from './ui/MultiDetail.js';
import { Sidebar } from './ui/Sidebar.js';
import { SideGrip } from './ui/SideGrip.js';
import { Gallery } from './ui/Gallery.js';
import { Timeline } from './ui/Timeline.js';
import { ArchiveBar, ArchiveView, TrashBar, TrashView } from './ui/archive.js';
import { useGlobalKeys } from './ui/keys.js';
import { Outline } from './ui/views.js';
import { HideDoneSwitch } from './ui/hideDone.js';
import { SearchButton, SearchPalette } from './ui/Search.js';
import { PeopleHere, PresentContext } from './ui/People.js';
import { usePresence } from './presence.js';
import { AskItem } from './ui/AskItem.js';
import { Diagrams } from './ui/Diagrams.js';
import { DrawingsPage } from './ui/DrawingsPage.js';
import { LinkCard } from './ui/LinkCard.js';
import { QuickAdd } from './ui/QuickAdd.js';
import { hasDesktopTabs, TabBar, useTabKeys } from './ui/TabBar.js';
import { useTabs } from './tabs.js';
import { useWheelScrollX } from './ui/wheelX.js';

/**
 * Der Inspektor gleitet herein und hinaus (Wunsch des Nutzers). Beim Schließen
 * bleibt er dafür noch einen Augenblick mit dem zuletzt Gezeigten stehen;
 * zwischen zwei Auswahlen bewegt sich nichts.
 */
function useDetailMotion(
  selected: string | null,
  many: boolean,
): { id: string | null; open: boolean; phase: 'enter' | 'leave' | null } {
  const open = !!selected || many;
  const last = useRef<string | null>(null);
  const [prev, setPrev] = useState(open);
  const [phase, setPhase] = useState<'enter' | 'leave' | null>(null);
  // Noch im selben Durchgang umstellen – sonst stünde einen Moment lang gar kein Inspektor da.
  if (prev !== open) {
    setPrev(open);
    setPhase(open ? 'enter' : last.current ? 'leave' : null);
  }
  useEffect(() => {
    if (!phase) return;
    const t = setTimeout(() => setPhase(null), phase === 'enter' ? 260 : 200);
    return () => clearTimeout(t);
  }, [phase]);
  const leaving = phase === 'leave' && !open;
  const id = selected ?? (leaving ? last.current : null);
  // Nur eine einzelne Auswahl gleitet hinaus, eine Mehrfachauswahl nicht.
  if (selected || many) last.current = many ? null : selected;
  return { id, open: open || leaving, phase };
}

/** Das Abhängigkeits-Board bringt React Flow mit – erst laden, wenn es aufgeht. */
const loadGraph = () => import('./ui/DepGraph.js');
const DepGraph = lazy(loadGraph);
/** Der Skill Tree ebenso. */
const loadTree = () => import('./ui/SkillTree.js');
const SkillTree = lazy(loadTree);
// Das Designbuch bringt seinen eigenen Editor (ProseMirror) mit – erst laden, wenn es gebraucht wird.
const loadDesign = () => import('./design/DesignBook.js');
const loadNotes = () => import('./notes/Notes.js');
const DesignBook = lazy(loadDesign);
const Notes = lazy(loadNotes);
import { LayoutSwitch } from './ui/Cards.js';
import { NewProject } from './ui/NewProject.js';
import { tx } from '../shared/i18n/index.js';
import { ProviderIcon } from './ProviderIcon.js';

/** To the place before, as the browser's own arrow; the desktop window has none. */
function BackButton() {
  const can = useCanGoBack();
  return (
    <button className="head-icon back-btn" disabled={!can} onClick={() => history.back()} title={tx('back.back')} aria-label={tx('back.back')}>
      {BACK_ICON}
    </button>
  );
}

export function App() {
  const [account, setAccount] = useState<Account | null>(null);
  const [ready, setReady] = useState(false);
  const [reset, setReset] = useState(resetToken);
  const [signIn, setSignIn] = useState(false);
  const me = account?.id ?? null;
  useLayoutEffect(() => useStore.setState({ me, guest: !me }), [me]);

  useEffect(() => {
    void (FILE ? Promise.resolve(null) : localCopy.lastAccount())
      .then((last) => (last ? soon(api.me()) : api.me()))
      .then(async (r) => {
        // A link to something that is in one's own lists leads there.
        if (FILE) {
          const own = await api.bootstrap(null);
          const note = own.notes.find((n) => n.id === FILE);
          if (note || own.projects.some((p) => p.id === FILE)) {
            location.replace(note ? `/${note.projectId}/notes/${note.id}` : `/${FILE}`);
            return new Promise<never>(() => {});
          }
        }
        void localCopy.signedIn(r.account);
        useStore.setState({ local: !!r.account?.local });
        setAccount(r.account);
        // How connecting an account elsewhere went; without anyone signed in, the sign-in screen says it.
        const news = oauthNews();
        // The dialog one left for GitHub from. Forgotten if one does not come back from there.
        const back = sessionStorage.getItem(GITHUB_BACK);
        sessionStorage.removeItem(GITHUB_BACK);
        if (news) {
          history.replaceState(null, '', location.pathname);
          useStore.getState().say(news);
          if (back) useStore.getState().showGithub(back);
        }
      })
      .catch(async (e: unknown) => {
        const gone = (e as Partial<ApiError>).status === 401;
        if (gone) void localCopy.signedIn(null);
        setAccount(gone || FILE ? null : await localCopy.lastAccount());
      })
      .finally(() => setReady(true));
  }, []);

  const door = ready && (!!reset || (!account && (!FILE || signIn)));
  useEffect(() => {
    if (door) void hideSplash();
  }, [door]);

  if (!ready) return <main className="boot" />;
  if (door) {
    return (
      <Login
        reset={reset}
        onDone={(a) => {
          setReset(null);
          // What one may do there depends on who one is.
          if (FILE) location.reload();
          else {
            void localCopy.signedIn(a);
            setAccount(a);
          }
        }}
      />
    );
  }
  // A fresh page, so that nothing of this person is left for the next one.
  return <Shell account={account} onAccount={setAccount} onLogout={() => location.assign('/')} onSignIn={() => setSignIn(true)} />;
}

function Shell({
  account,
  onAccount,
  onLogout,
  onSignIn,
}: {
  /** `null`: not signed in, and something is open by its link. */
  account: Account | null;
  onAccount: (a: Account) => void;
  onLogout: () => void;
  onSignIn: () => void;
}) {
  const state = useStore();
  const tabCount = useTabs((s) => s.tabs.length);
  const { ws, view, setView, selected, loading, error, toast, load, say, live, scope, multi } = state;
  const projectId = currentProjectId(state);
  // Der Dialog liegt im Speicher, weil ihn auch die Kontextmenüs öffnen.
  const { dialog, setDialog } = state;

  // Ein kurzer Aussetzer beim Verbinden ist normal und soll nichts melden.
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (live) {
      setOffline(false);
      return;
    }
    const t = setTimeout(() => setOffline(true), 3000);
    return () => clearTimeout(t);
  }, [live]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (account && !FILE) void useStore.getState().loadGithub();
  }, [account?.id]);
  // Again after a break in the connection: a request may have come in meanwhile.
  useEffect(() => {
    if (account && !FILE) void useStore.getState().loadAgents();
  }, [account?.id, live]);
  // The link that agents pass on to their person.
  useEffect(() => {
    const go = (): void => {
      if (account && !FILE && wantAgents()) setDialog('profile');
    };
    go();
    window.addEventListener('hashchange', go);
    return () => window.removeEventListener('hashchange', go);
  }, [account?.id]);

  // While developing the parts have other names. Loaded once, the big views are there without a connection too.
  useEffect(() => {
    if (account && import.meta.env.PROD) void keepApp().then(() => Promise.all([loadDesign(), loadNotes(), loadGraph(), loadTree(), import('./design/LiveText.js')])).catch(console.warn);
  }, [account?.id]);

  const waits = state.waiting + (offline ? state.waitingTexts : 0) + (offline ? state.waitingInk : 0);
  const answered = !!ws || !!error;
  useEffect(() => {
    if (answered) void hideSplash();
  }, [answered]);

  useEffect(() => track('view_opened', { view }, currentProjectId(useStore.getState())), [view]);

  // A project for notes only has no plan.
  const parts = partsOf(state);
  const missing = !!ws && onlyTasks(view) && !parts.tasks && parts.notes;
  useEffect(() => {
    if (missing) setView('notes');
  }, [missing, setView]);

  /**
   * Somebody who may only look: what is typed or dragged goes nowhere, instead of being
   * refused by the server afterwards. The server decides, this only spares the way there.
   */
  const looking = viewOnly(state);
  const access = projectId ? state.boot?.access[projectId] : undefined;
  useEffect(() => {
    if (!looking) return;
    const stop = (e: Event): void => {
      if (!(e.target as HTMLElement).closest?.('.help, .search, .notes-main, [type=search]')) e.preventDefault();
    };
    document.addEventListener('beforeinput', stop, true);
    document.addEventListener('dragstart', stop, true);
    return () => {
      document.removeEventListener('beforeinput', stop, true);
      document.removeEventListener('dragstart', stop, true);
    };
  }, [looking]);

  // Rückgängig und Escape gelten in jeder Ansicht.
  useGlobalKeys();
  useTabKeys();

  // Änderungen aus anderen Tabs und Geräten kommen über den Strom herein.
  const present = usePresence();
  const together = state.boot && !!state.boot.live;
  useEffect(() => (together === null ? undefined : together ? connectLive() : connectEvents()), [together]);

  // Kurzmeldungen verschwinden von selbst wieder.
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => say(null), 4000);
    return () => clearTimeout(t);
  }, [toast, say]);

  // Kürzel, die überall gelten: Suche, schnell ein Task, Hilfe und Seitenleiste.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const el = e.target as HTMLElement | null;
      // Zeichen-Editor und Abhängigkeits-Board haben ihre eigenen Tasten.
      const busy = !!el?.closest?.('.draw-modal') || !!useStore.getState().graphOpen;
      // Strg+K öffnet die Suche auch aus einem Textfeld heraus.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
        if (busy) return;
        e.preventDefault();
        const s = useStore.getState();
        s.setDialog(s.dialog === 'search' ? 'none' : 'search');
        return;
      }
      // Strg+N ebenso – ein neuer Task, egal wo man gerade ist.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'n' || e.key === 'N')) {
        if (busy) return;
        e.preventDefault();
        const s = useStore.getState();
        if (!viewOnly(s) && !pageAlone(s)) s.setDialog(s.dialog === 'quick' ? 'none' : 'quick');
        return;
      }
      if (el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === '/' && !busy) {
        e.preventDefault();
        useStore.getState().setDialog('search');
      }
      if (e.key === '?') {
        const s = useStore.getState();
        s.setDialog(s.dialog === 'help' ? 'none' : 'help');
      }
      if (e.key === '[') {
        e.preventDefault();
        useStore.getState().toggleSide();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Beim Ziehen einer Aufgabe in Plan und Backlog gleitet das Ablage-Panel herein.
  // Ist der Inspektor offen, macht er dem Panel nur mit gedrückter Shift-Taste
  // Platz – seine eigenen Ablagefelder bleiben so erreichbar (Wunsch des Nutzers).
  const dragged = useDraggedTask();
  const shift = useDrag((s) => s.shift);
  // Solange ein neuer Task seinen Namen bekommt, bleibt der Inspektor zu – ein Klick
  // hinein beendete sonst das Anlegen (Wunsch des Nutzers). Enter öffnet ihn dann.
  const naming = state.editingNew && state.editing === selected;
  // Im Designbuch zeigt das Kontextfeld den Abschnitt – kein Inspektor dafür (C4).
  const selTask = selected ? ws?.task(selected) : null;
  const designSection = view === 'design' && !!selTask && !!ws?.isDoc(selTask);
  // One pane: a selected task lies on top of the page that is open beside the view.
  const page = view === 'notes' ? null : (shownNote(state)?.id ?? null);
  const detail = useDetailMotion((naming || designSection ? null : selected) ?? page, multi.size > 1);
  const listDrag = dragged && view === 'plan' ? dragged : null;
  const panel = listDrag && (!detail.open || shift) ? listDrag : null;

  // Als eigenes Fenster heißt es wie der Eintrag, den es zeigt – so findet man es in der Taskleiste.
  const shown = selected ? (ws?.task(selected) ?? ws?.milestone(selected)) : null;
  const shownTitle = shown ? shown.title || tx('app.untitled') : null;
  useEffect(() => {
    if (DETACHED) document.title = shownTitle ? tx('app.tasker', shownTitle) : tx('app.tasker2');
  }, [shownTitle]);

  async function logout() {
    await flushed();
    const waiting = unsent() + state.clashes.length + useStore.getState().waitingTexts + useStore.getState().waitingInk;
    if (waiting && !confirm(tx('app.signOutWaiting', waiting))) return;
    await forgetCopy();
    await api.logout().catch(() => undefined);
    onLogout();
  }

  if (loading && !ws) return <main className="boot">{tx('app.loading')}</main>;
  if (error && FILE) {
    return (
      <main className="login">
        <div className="login-card">
          <div className="login-brand">
            <span className="mark" aria-hidden="true" />
            {tx('login.tasker')}
          </div>
          <h1>{tx('share.closed')}</h1>
          <p className="muted lead-sm">{account ? tx('share.closedAccount', account.email) : tx('share.closedGuest')}</p>
          {account ? (
            <a className="btn primary login-go" href="/">
              {tx('share.toMyProjects')}
            </a>
          ) : (
            <button className="btn primary login-go" onClick={onSignIn}>
              {tx('login.signIn')}
            </button>
          )}
        </div>
      </main>
    );
  }
  if (error) {
    return (
      <main className="boot">
        <p className="bad">{error}</p>
        <button className="btn" onClick={() => void load()}>
          {tx('app.tryAgain')}
        </button>
      </main>
    );
  }
  const toastBox = toast && (
    <div className="toast" role="status">
      <span>{toast}</span>
      {state.toastUndo && (
        <button onClick={() => void state.undo()} title={tx('app.undoCtrlZ')}>
          {tx('app.undo')}
        </button>
      )}
      {state.toastLink?.toast === toast && (
        <button
          onClick={() => {
            // Wie im Prototyp: die Meldung geht zu, dann geht es dorthin.
            const { run } = state.toastLink!;
            say(null);
            run();
          }}
        >
          {state.toastLink.label}
        </button>
      )}
    </div>
  );

  if (!ws || !projectId) {
    return (
      <main className="login">
        <div className="login-card first-project">
          <div className="login-brand">
            <span className="mark" aria-hidden="true" />
            {tx('login.tasker')}
          </div>
          <h1>{tx('app.noProjectYet')}</h1>
          <p className="muted lead-sm">{tx('app.createOneToGetStarted')}</p>
          <NewProject first />
          {state.github?.on && (
            <button className="btn gh-restore" onClick={() => state.showGithub('restore')}>
              <ProviderIcon of="github" /> {tx('githubUi.restore')}
            </button>
          )}
          <p className="login-other">
            {tx('app.signedInAs', account?.email ?? '')}{' '}
            {account && <button onClick={() => setDialog('profile')}>{tx('sidebar.profileAndSettings')}</button>}{' '}
            <button onClick={() => void logout()}>{tx('dialogs.signOut')}</button>
          </p>
        </div>
        {dialog === 'profile' && account && (
          <SettingsDialog account={account} onAccount={onAccount} onLogout={() => void logout()} onClose={() => setDialog('none')} />
        )}
        <GithubDialog />
        {toastBox}
      </main>
    );
  }

  const title = scope === 'all' ? tx('app.allProjects') : (notePath(ws.projects, scope).map((p) => p.name).join(' / ') || tx('app.project2'));


  // Der Inspektor als eigenes Fenster (`detached.ts`): nur er, dazu was aus ihm aufgeht.
  if (DETACHED) {
    return (
      <div className="app detached">
        {selected ? (
          <Inspector ws={(view === 'archive' && archiveWorkspace(state)) || ws} id={selected} />
        ) : (
          <main className="boot muted">{tx('app.nothingSelected')}</main>
        )}
        <BadgeDrawingEditor />
        <ClashDialog />
        {state.graphOpen && (
          <Part>
            <DepGraph />
          </Part>
        )}
        {dialog === 'search' && <SearchPalette ws={ws} onClose={() => setDialog('none')} />}
        {dialog === 'quick' && <QuickAdd ws={ws} onClose={() => setDialog('none')} />}
        <AskItem />
        <LinkCard />
        {toastBox}
      </div>
    );
  }

  // A link to a project with sub-projects shows them as a tree.
  const tree = FILE && !pageAlone(state) && (state.boot?.projects.length ?? 0) > 1 ? state.boot!.projects : null;
  const showWebTabBar = !hasDesktopTabs() && !pageAlone(state) && tabCount > 0;

  return (
    <PresentContext.Provider value={present}>
      <div className={`app-shell ${showWebTabBar ? 'with-tabbar' : ''}`}>
        <TabBar />
        <div
          className={[
            'app',
            detail.open ? 'with-detail' : '',
            detail.phase ? `detail-${detail.phase}` : '',
            panel ? 'drag-panel' : '',
            FILE && !tree ? 'alone' : '',
            looking ? 'looking' : '',
            state.sideCollapsed ? 'side-collapsed' : '',
            state.sideOpen ? 'side-open' : '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
        {account && !FILE && <Sidebar
          ws={ws}
          account={account}
          onProfile={() => setDialog('profile')}
          onManageMarks={() => state.openMarks()}
          onHelp={() => setDialog('help')}
        />}
        {tree && <SharedSide projects={tree} />}
        {((account && !FILE) || tree) && <SideGrip />}

        <main className="main">
          <header className="mhead">
            {/* Die CSS blendet ihn aus, solange die Seitenleiste am Desktop offen ist. */}
            {(!FILE || tree) && <button
              className="menu-btn"
              onClick={state.toggleSide}
              title={tx('app.expandSidebar')}
              aria-label={tx('app.expandSidebar2')}
            >
              {SIDE_ICON}
            </button>}

            {!pageAlone(state) && <BackButton />}

            {FILE && (
              <a className="mark" href="/" aria-label={tx('login.tasker')} />
            )}
            <h1>{pageAlone(state) ? tx('login.tasker') : view === 'trash' ? <>{BIN_ICON} {tx('archive.trash')}</> : title}</h1>
            {view === 'trash' && <span className="by">{title}</span>}
            {access?.owner && <span className="by">{tx('share.sharedBy', access.owner.name)}</span>}
            {looking && !pageAlone(state) && <span className="by">{tx('share.viewOnly')}</span>}

            {(offline || waits > 0) && (
              <span className="offline" title={tx(waits ? 'app.waitingHint' : 'app.changesFromOtherDevicesAre')}>
                {waits ? tx('app.waiting', waits) : tx('app.offline')}
              </span>
            )}

            {/* Who else is here. For a page shared alone `LiveBar` fills this. */}
            <span id="live-slot">{!pageAlone(state) && <PeopleHere />}</span>

            {/* Die Aktionen stehen als Icons rechts in der Titelzeile, die Reiter
                dazwischen – oder, wenn es eng wird, darunter in einer eigenen Zeile. */}
            {FILE &&
              (account ? (
                <a className="btn" href="/">
                  {tx('share.toMyProjects')}
                </a>
              ) : (
                <button className="btn" onClick={onSignIn}>
                  {tx('login.signIn')}
                </button>
              ))}
            {!pageAlone(state) && <span className="tab-actions">
              <SearchButton />
              <LayoutSwitch />
              <HideDoneSwitch />
              {!looking && <ArchiveDone ws={ws} />}
            </span>}

            {!pageAlone(state) && <Tabs view={view} tasks={parts.tasks} onSelect={setView} />}
          </header>

          <LockedNote />
          {!pageAlone(state) && <FilterBar ws={ws} />}

          {view === 'skilltree' && (
            <Part>
              <SkillTree ws={ws} />
            </Part>
          )}
          {view === 'design' && (
            <Part>
              <DesignBook ws={ws} />
            </Part>
          )}
          {view === 'notes' && (
            <Part>
              <Notes ws={ws} />
            </Part>
          )}
          {view === 'plan' && <Outline ws={ws} view="plan" />}
          {view === 'timeline' && <Timeline ws={ws} />}
          {view === 'diagrams' && <Diagrams />}
          {view === 'drawings' && <DrawingsPage />}
          {view === 'bilder' && <Gallery />}
          {view === 'archive' && <ArchiveView />}
          {view === 'trash' && <TrashView ws={ws} />}
        </main>

        {/* Bei mehreren Ausgewählten zeigt der Inspektor sie alle nebeneinander. */}
        {multi.size > 1 ? (
          <MultiDetail ws={ws} />
        ) : (
          detail.id &&
          (state.boot?.notes.some((n) => n.id === detail.id) ? (
            <aside className="detail page-pane" aria-label={tx('notes.title')}>
              <Part>
                <Notes ws={ws} beside={detail.id} />
              </Part>
            </aside>
          ) : (
            // Im Archiv sieht der Inspektor auch das Archivierte.
            <Inspector ws={(view === 'archive' && archiveWorkspace(state)) || ws} id={detail.id} />
          ))
        )}
        <DropPanel ws={ws} drag={panel} hint={!!listDrag && !panel} />

        <BulkBar ws={ws} />
        <BadgeDrawingEditor />
        {state.graphOpen && (
          <Part>
            <DepGraph />
          </Part>
        )}

        {dialog === 'marks' && (
          <MarksDialog
            ws={ws}
            projectId={(state.catProject && ws.project(state.catProject)?.id) || projectId}
            onClose={() => setDialog('none')}
          />
        )}
        {state.sharing && <ShareDialog key={state.sharing} id={state.sharing} onClose={() => state.setSharing(null)} />}
        {state.encryption && <EncryptionDialog id={state.encryption} onClose={() => state.showEncryption(null)} />}
        {dialog === 'profile' && account && (
          <SettingsDialog
            account={account}
            onAccount={onAccount}
            onLogout={() => void logout()}
            onClose={() => setDialog('none')}
          />
        )}
        {/* After the settings, which it can be opened from: it lies on top. */}
        <GithubDialog />
        {dialog === 'help' && <HelpDialog onClose={() => setDialog('none')} />}
        {dialog === 'search' && <SearchPalette ws={ws} onClose={() => setDialog('none')} />}
        {dialog === 'quick' && <QuickAdd ws={ws} onClose={() => setDialog('none')} />}
        <AskItem />
        <LinkCard />

        <ClashDialog />

        {account && <UpdatePrompt admin={account.admin} />}
        {account && !FILE && <DwellPrompt me={account.id} />}

        {toastBox}
        </div>
      </div>
      {/* Mobil: ein Tipp neben die offene Seitenleiste schließt sie. */}
      <div className="scrim" onClick={state.toggleSide} />
    </PresentContext.Provider>
  );
}

/** Was man auf einen Reiter ziehen kann – die Titel aus dem Prototyp. */
const TAB_DROP_TITLE: Partial<Record<View, string>> = {
  plan: tx('app.dragATaskHereBack'),
  design: tx('app.dragATaskHereAdd'),
  archive: tx('app.dragHereArchive'),
};

/**
 * Die Reiterleiste. Schmal lässt sie sich seitlich wischen; der aktive Reiter
 * wird dabei in den sichtbaren Bereich geschoben, auch wenn er von außen (Adresse,
 * Tastatur) gewechselt wird.
 */
function Tabs({
  view,
  tasks,
  onSelect,
}: {
  view: View;
  /** Whether the views of tasks are there. */
  tasks: boolean;
  onSelect: (v: View) => void;
}) {
  const nav = useRef<HTMLElement>(null);
  useWheelScrollX(nav);
  // Where the marker stands. Measured again when a tab changes its width (font, window).
  const [ink, setInk] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const el = nav.current;
    const measure = (): void => {
      const on = el?.querySelector<HTMLElement>('.tab.on');
      setInk(on ? { left: on.offsetLeft, width: on.offsetWidth } : null);
    };
    measure();
    const watch = new ResizeObserver(measure);
    for (const tab of el?.querySelectorAll('.tab') ?? []) watch.observe(tab);
    return () => watch.disconnect();
  }, [view, tasks]);
  useEffect(() => {
    const el = nav.current;
    const on = el?.querySelector<HTMLElement>('.tab.on');
    if (!el || !on || el.scrollWidth <= el.clientWidth) return;
    const box = el.getBoundingClientRect();
    const tab = on.getBoundingClientRect();
    if (tab.left < box.left || tab.right > box.right) {
      el.scrollBy({
        left: tab.left + tab.width / 2 - (box.left + box.width / 2),
        behavior: 'smooth',
      });
    }
  }, [view]);
  return (
    <nav className="tabs" aria-label={tx('app.view')} ref={nav}>
      {TABS.filter((v) => tasks || !onlyTasks(v)).map((v) => (
        <Tab key={v} view={v} on={view === v} onClick={() => onSelect(v)} />
      ))}
      {ink && (
        <span className="tab-ink" style={{ width: ink.width, transform: `translateX(${ink.left}px)` }} aria-hidden="true" />
      )}
    </nav>
  );
}

function Tab({ view, on, onClick }: { view: View; on: boolean; onClick: () => void }) {
  const target = { type: 'tab', view } as const;
  const zone = useZone(target);
  const title = TAB_DROP_TITLE[view];
  return (
    <button
      className={`tab ${on ? 'on' : ''} ${zone ? 'dz-on' : ''}`}
      onClick={onClick}
      {...(title ? { title } : {})}
      {...dropTarget(target)}
    >
      {VIEW_LABEL[view]}
    </button>
  );
}

/**
 * „Erledigte archivieren (n)“ neben den Reitern – nur im Plan, und nur wenn es überhaupt etwas Erledigtes gibt.
 */
function ArchiveDone({ ws }: { ws: import('@shared/workspace.js').Workspace }) {
  const state = useStore();
  const { view, archiveDone } = state;
  if (view !== 'plan') return null;

  const found = doneCandidates(ws, { projectIds: scopeProjectIds(state) });
  const n = found.milestones.length + found.tasks.length;
  if (!n) return null;

  return (
    <button
      className="head-icon"
      title={tx('app.archiveTheFinishedMilestonesAnd', n)}
      aria-label={tx('app.archiveFinished', n)}
      onClick={() => void archiveDone()}
    >
      {ARCHIVE_ICON}
      <span className="count">{n}</span>
    </button>
  );
}

/** Zeigt die gesetzten Filter als Chips, ein Klick nimmt sie zurück. */
function FilterBar({ ws }: { ws: import('@shared/workspace.js').Workspace }) {
  const { filter, setFilter, settings, setVelocity, view } = useStore();
  const mark = ws.mark(filter.markId ?? null);
  const any = filter.tag || mark || filter.status;

  if (view === 'archive') return <ArchiveBar />;
  if (view === 'trash') return <TrashBar ws={ws} />;
  // Der Skill Tree bringt seine eigene Leiste mit – die Filter der Seitenleiste gelten dort nicht.
  if (view === 'skilltree' || view === 'notes') return null;

  // Wie im Prototyp: über dem Zeitplan steht allein das Tempo, sonst die Filter.
  if (view === 'timeline') {
    return (
      <div className="toolbar">
        <label className="ctl" title={tx('app.tasksPerWeekTheBasis')}>
          {tx('app.velocity')}
          <input
            type="number"
            min={1}
            max={200}
            defaultValue={settings.velocity}
            key={settings.velocity}
            onBlur={(e) => void setVelocity(Number(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
          {tx('app.tasksWeek')}
        </label>
      </div>
    );
  }

  if (!any) return null;

  return (
    <div className="toolbar">
      <span className="sum">{tx('app.filtered')}</span>
      {filter.tag && (
        <button
          className="tag"
          style={tagStyle(filter.tag)}
          onClick={() => setFilter({ tag: null })}
          title={tx('app.removeFilter')}
        >
          #{filter.tag} ×
        </button>
      )}
      {mark && (
        <button className="tag filter-mark" onClick={() => setFilter({ markId: null })} title={tx('app.removeFilter')}>
          {mark.emoji} {mark.name} ×
        </button>
      )}
      {filter.status && (
        <button className="tag filter-mark" onClick={() => setFilter({ status: null })} title={tx('app.removeFilter')}>
          {STATUS_LABEL[filter.status]} ×
        </button>
      )}
    </div>
  );
}
