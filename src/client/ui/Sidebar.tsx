import { pendingIn } from './Agents.js';
import { ProjectMark } from './ProjectMark.js';
import { Face } from '../Face.js';
import { useEffect, useRef, useState } from 'react';
import { withSubProjects } from '@shared/projectMode.js';
import { effectiveTags } from '@shared/inherit.js';
import { isDone, SHOWN_STATUS, type Project, type ProjectMode, type Task } from '@shared/model.js';
import { isLooseRoot, marksOf } from '@shared/outline.js';
import { ownStatus } from '@shared/parentStatus.js';
import { noteTree, type TreeNode } from '@shared/notes.js';
import type { Workspace } from '@shared/workspace.js';
import { imageUrl, type Account } from '../api.js';
import { archiveWorkspace, currentProjectId, mayEdit, partsOf, scopeProjectIds, shownNote, useStore } from '../store.js';
import { tagHue } from './colors.js';
import { dragSource, dropTarget, useZone, type Target } from './dnd.js';
import { CHEVRON_RIGHT, DOC_ICON, SHARED_ICON, SIDE_ICON, STATUS_LABEL, StatusIcon, THEME_ICON, THEME_LABEL } from './icons.js';
import { useMenu } from './Menu.js';
import { ModePick } from './ModePick.js';
import { newNoteItems, PageTree } from './NotesNav.js';
import { projectMenu } from './rowMenu.js';
import { bookLabels, setCover } from './Cards.js';
import { ProviderIcon } from '../ProviderIcon.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * Die Seitenleiste, Aufbau und Verhalten wie im Prototyp: Projekte mit „Alle
 * Projekte“, darunter Status, Markierungen und Labels als Filter, unten
 * Konto und Fußzeile.
 *
 * Die Zahlen beziehen sich auf die aktuelle Ansicht, nicht auf den gesamten
 * Bestand – sonst sagen sie im Backlog etwas anderes aus als im Plan.
 */
export function Sidebar({
  ws,
  account,
  onProfile,
  onManageMarks,
  onHelp,
}: {
  ws: Workspace;
  account: Account;
  onProfile: () => void;
  onManageMarks: () => void;
  onHelp: () => void;
}) {
  const state = useStore();
  const menu = useMenu();
  const { scope, setScope, filter, setFilter, view, setView, settings, cycleTheme, toggleSide } =
    state;
  const projectId = currentProjectId(state);
  const parts = partsOf(state);
  const asks = pendingIn(state.agents).length;

  const shownIds = new Set(scopeProjectIds(state));
  // The book stays per project: it shows the open one alone.
  const ofScope = (t: Task): boolean =>
    scope === 'all' || (view === 'design' ? t.projectId === scope : shownIds.has(t.projectId));
  // Im Archiv zählt, was dort geladen ist – dafür braucht es die archivierten Aufgaben.
  const vws = (view === 'archive' && archiveWorkspace(state)) || ws;
  const inView = (t: Task): boolean => {
    if (!ofScope(t)) return false;
    // Wie im Prototyp zählt jede Ansicht, was auf ihr steht: das Archiv das
    // Archivierte, das Designbuch seine Abschnitte.
    if (view === 'archive') return !vws.isActive(t);
    if (view === 'design') return ws.isActive(t) && ws.isDoc(t);
    if (!ws.isActive(t) || ws.isDoc(t)) return false;
    const ms = ws.milestoneOf(t);
    const inPlan = !!ms?.planned;
    // Der Zeitplan zeigt nur geplante Milestones, zählt also wie der Plan.
    if (view === 'plan' || view === 'timeline') return inPlan;
    return !inPlan;
  };

  const viewTasks = vws.tasks.filter(inView);
  const countBy = (f: (t: Task) => boolean): number => viewTasks.filter(f).length;
  const openOf = (pid: string): number =>
    ws.tasks.filter(
      (t) => t.projectId === pid && !isDone(t) && !ws.kids(t.id).length && ws.isActive(t) && !ws.isDoc(t),
    ).length;

  // Labels: alle des Bereichs, sortiert nach Häufigkeit in dieser Ansicht.
  const tagCount = new Map<string, number>();
  for (const t of ws.tasks) {
    if (ofScope(t) && ws.isActive(t)) for (const g of t.tags) if (!tagCount.has(g)) tagCount.set(g, 0);
  }
  for (const t of viewTasks) {
    for (const g of effectiveTags(vws, t).tags) tagCount.set(g, (tagCount.get(g) ?? 0) + 1);
  }
  const tags = [...tagCount.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  const marks = projectId ? marksOf(ws, projectId) : [];
  // Labels an Abschnitten des Designbuchs nehmen ein Bild an – je Projekt im Bereich.
  const bookProjects = ws.projects.filter((p) => shownIds.has(p.id));

  const foreign = ws.projects.filter((p) => state.boot?.access[p.id]?.owner);
  const notes = state.boot?.notes ?? [];
  const openPage = shownNote(state);
  const trashCount = state.trash?.length ?? 0;

  // One row is marked: the open page if there is one, else the project or "All projects".
  const chosen = openPage ? null : scope;

  const projectRow = ({ note: p, kids }: TreeNode<Project>, depth: number): React.ReactNode => {
    const pages = notes.some((n) => n.projectId === p.id);
    const current = scope === p.id;
    const canAdd = (pages || p.mode !== 'tasks') && mayEdit(state, p.id);
    const addPage = (e: React.MouseEvent<HTMLElement>): void => menu.openAt(e.currentTarget, newNoteItems({ projectId: p.id }), e.detail === 0);
    // Until somebody folds or unfolds it, a project shows its pages while it is the one at hand.
    const unfolded = !(state.collapsed[p.id] ?? !(current || kids.length > 0 || openPage?.projectId === p.id));
    const below = kids.length > 0 || pages || (current && canAdd);
    const style = { '--d': depth } as React.CSSProperties;
    return (
      <div key={p.id}>
        <div className="nav-row proj-row" style={style}>
          {state.editProject === p.id ? (
            <ProjectNameEdit id={p.id} name={p.name} />
          ) : (
            <>
              <ProjectItem
                project={p}
                owner={state.boot?.access[p.id]?.owner?.name ?? null}
                on={chosen === p.id}
                open={withSubProjects(ws.projects, p.id).reduce((n, id) => n + openOf(id), 0)}
                onClick={() => setScope(p.id)}
                onDoubleClick={() => state.setEditProject(p.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  menu.openAtPoint(e.clientX, e.clientY, projectMenu(ws, p));
                }}
              />
              {below && (
                <button
                  className="note-caret"
                  aria-expanded={unfolded}
                  aria-label={unfolded ? tx('sidebar.foldProject', p.name) : tx('sidebar.unfoldProject', p.name)}
                  onClick={() => state.setCollapsed(p.id, unfolded)}
                >
                  {CHEVRON_RIGHT}
                </button>
              )}
              <button
                className="nav-more"
                title={tx('sidebar.editProject')}
                aria-label={tx('sidebar.editProject2', p.name)}
                aria-haspopup="menu"
                onClick={(e) => menu.openAt(e.currentTarget, () => projectMenu(ws, p), e.detail === 0)}
              >
                ⋯
              </button>
              {canAdd && (
                <button
                  className="nav-more note-add"
                  title={tx('notes.newPageIn', p.name)}
                  aria-label={tx('notes.newPageIn', p.name)}
                  aria-haspopup="menu"
                  onClick={addPage}
                >
                  +
                </button>
              )}
            </>
          )}
        </div>
        {below && (
          <div className="fold note-kids" inert={!unfolded} style={style}>
            <div>
              {/* Sub-projects first: below a long list of pages nobody would find them. */}
              {kids.map((k) => projectRow(k, depth + 1))}
              {pages && <PageTree projectId={p.id} depth={depth} />}
              {!pages && canAdd && (
                // At the depth of the pages it makes.
                <button className="nav-i muted page-new" style={{ '--d': depth + 1 } as React.CSSProperties} aria-haspopup="menu" onClick={addPage}>
                  <span className="note-ico" aria-hidden="true">
                    +
                  </span>
                  <span>{tx('notes.newPage')}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <nav className="side">
      <div className="brand">
        <span className="mark" aria-hidden="true" />
        {tx('sidebar.tasker')}
        <div className="brand-actions">
          <button
            className="icon-btn"
            onClick={() => void cycleTheme()}
            title={tx('sidebar.appearanceClickToSwitch', THEME_LABEL[settings.theme])}
            aria-label={tx('sidebar.switchAppearance')}
          >
            {THEME_ICON[settings.theme]}
          </button>
          <button
            className="icon-btn side-close"
            onClick={toggleSide}
            title={tx('sidebar.collapseSidebar')}
            aria-label={tx('sidebar.collapseSidebar2')}
          >
            {SIDE_ICON}
          </button>
        </div>
      </div>

      {/* Everything between the head and the account scrolls together. */}
      <div className="side-scroll">
      <div className="nav nav-tree" aria-label={tx('sidebar.projects')}>
        <div className="nav-h">{tx('sidebar.projects')}</div>
        <button
          className={`nav-i ${chosen === 'all' ? 'on' : ''}`}
          onClick={() => setScope('all')}
          title={tx('sidebar.openTasks')}
        >
          <span className="dot all" />
          <span>{tx('sidebar.allProjects')}</span>
          <span className="n">{ws.projects.reduce((n, p) => n + openOf(p.id), 0)}</span>
        </button>

        {noteTree(ws.projects.filter((p) => !foreign.includes(p))).map((n) => projectRow(n, 0))}

        {/* Wie im Prototyp gleich ein Feld: Enter legt an, leer passiert nichts. */}
        <NewProject />
        {state.github?.on && (
          <button className="nav-i" onClick={() => state.showGithub('restore')}>
            <ProviderIcon of="github" />
            <span>{tx('githubUi.restore')}</span>
          </button>
        )}
      </div>

      {(foreign.length > 0 || !!state.boot?.sharedNotes.length) && (
        <div className="nav nav-tree" aria-label={tx('share.sharedWithMe')}>
          <div className="nav-h">{tx('share.sharedWithMe')}</div>
          {noteTree(foreign).map((n) => projectRow(n, 0))}
          {/* A page alone opens like for everybody else who has its link. */}
          {state.boot?.sharedNotes.map((n) => (
            <a className="nav-i" key={n.id} href={`/s/${n.id}`} title={tx('share.sharedBy', n.owner)}>
              <span className="note-ico">{n.icon || DOC_ICON}</span>
              <span className={n.title ? '' : 'muted'}>{n.title || tx('notes.untitled')}</span>
            </a>
          ))}
        </div>
      )}

      {/* These filter tasks; in the notes they would do nothing. */}
      {view !== 'notes' && parts.tasks && (
      <>
      {/* Nach dem eigenen Status filtern (Wunsch des Nutzers) – der geerbte zählt nicht. */}
      <div className="nav" aria-label={tx('sidebar.status')}>
        <div className="nav-h">{tx('sidebar.status')}</div>
        {SHOWN_STATUS.map((st) => {
          // „Unklar“ zählt die Aufgaben mit eigenen offenen Fragen.
          const n = countBy((t) => ownStatus(t) === st);
          return (
            <button
              key={st}
              className={`nav-i ${filter.status === st ? 'on' : ''}`}
              onClick={() => setFilter({ status: filter.status === st ? null : st })}
            >
              <span className={`hash mk st-nav st-${st}`}>
                <StatusIcon status={st} />
              </span>
              <span>{STATUS_LABEL[st]}</span>
              <span className={n ? 'n' : 'n zero'}>{n}</span>
            </button>
          );
        })}
      </div>

      {projectId && scope !== 'all' && (
        <div className="nav" aria-label={tx('sidebar.marks')}>
          <div className="nav-h nav-h-row">
            {tx('sidebar.marks')}
            <button className="linkish" onClick={onManageMarks}>
              {tx('sidebar.manage')}
            </button>
          </div>
          {marks.map((k) => (
            <FilterItem
              key={k.id}
              target={{ type: 'mark', mark: k }}
              on={filter.markId === k.id}
              n={countBy((t) => t.markId === k.id)}
              onClick={() => setFilter({ markId: filter.markId === k.id ? null : k.id })}
              icon={k.emoji}
              label={k.name}
            />
          ))}
          {!marks.length && (
            <button className="nav-i muted" onClick={onManageMarks}>
              {tx('sidebar.createMark')}
            </button>
          )}
        </div>
      )}

      <div className="nav" aria-label={tx('sidebar.labels')}>
        <div className="nav-h">{tx('sidebar.labels')}</div>
        {tags.map(([g, n]) => {
          const books = bookProjects.filter((p) => bookLabels(ws, p.id).includes(g));
          return books.length ? (
            <BookLabelItem
              key={g}
              target={{ type: 'label', tag: g, projects: books }}
              on={filter.tag === g}
              n={n}
              onClick={() => setFilter({ tag: filter.tag === g ? null : g })}
              onMenu={(x, y) =>
                menu.openAtPoint(x, y, [
                  {
                    label: tx('sidebar.removeImage'),
                    disabled: !books.some((p) => p.labelCovers[g]),
                    onSelect: () => {
                      for (const p of books) if (p.labelCovers[g]) void setCover({ kind: 'label', item: p, tag: g }, null);
                    },
                  },
                ])
              }
            />
          ) : (
            <button
              key={g}
              className={`nav-i ${filter.tag === g ? 'on' : ''}`}
              onClick={() => setFilter({ tag: filter.tag === g ? null : g })}
            >
              <span className="hash" style={{ color: `hsl(${tagHue(g)} 45% 50%)` }}>
                #
              </span>
              <span>{g}</span>
              <span className={n ? 'n' : 'n zero'}>{n}</span>
            </button>
          );
        })}
        {!tags.length && <p className="side-hint">{tx('sidebar.noLabelsYet')}</p>}
      </div>
      </>
      )}
      </div>

      <button className="side-user" onClick={onProfile} title={tx('sidebar.profileAndSettings')}>
        <span className="avatar">
          <Face avatar={account.avatar} />
        </span>
        <span className="su-name">{account.name || tx('sidebar.account')}</span>
        {asks > 0 && (
          <span className="ask-n" title={tx('agents.waiting', asks)} aria-label={tx('agents.waiting', asks)}>
            {asks}
          </span>
        )}
      </button>

      <div className="side-foot">
        <button onClick={onHelp}>
          {tx('sidebar.keyboardShortcuts')}{' '}<kbd>?</kbd>
        </button>
        <button onClick={() => setView('trash')}>
          {tx('sidebar.trash')}{trashCount ? ` (${trashCount})` : ''}
        </button>
      </div>
      {menu.node}
    </nav>
  );
}

/** The field for a new project; while it is in use, the choice of what the project is for stands above it. */
function NewProject() {
  const [mode, setMode] = useState<ProjectMode>('both');
  return (
    <div className="new-proj-box">
      <ModePick value={mode} onChange={setMode} />
      <input
        className="new-proj"
        placeholder={tx('sidebar.newProject')}
        aria-label={tx('sidebar.createNewProject')}
        autoComplete="off"
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          const input = e.currentTarget;
          const name = input.value.trim();
          if (!name) return;
          input.value = '';
          input.blur();
          setMode('both');
          void useStore.getState().addProject(name, mode);
        }}
      />
    </div>
  );
}

/**
 * Ein Projekt in der Seitenleiste. Wie im Prototyp zieht man es zum Sortieren,
 * und eine hierher gezogene Aufgabe landet im Backlog dieses Projekts.
 */
function ProjectItem({
  project,
  owner,
  on,
  open,
  onClick,
  onDoubleClick,
  onContextMenu,
}: {
  project: Project;
  /** Whose it is, if somebody else shared it; then it can only be opened. */
  owner: string | null;
  on: boolean;
  open: number;
  onClick: () => void;
  onDoubleClick: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}) {
  const target = { type: 'project', project } as const;
  const zone = useZone(target);
  const shared = useStore((s) => !!s.boot?.shared.includes(project.id));
  return (
    <button
      className={`nav-i ${on ? 'on' : ''} ${zone ? (zone === 'into' ? 'dz-on' : `dz-${zone}`) : ''}`}
      onClick={onClick}
      onContextMenu={onContextMenu}
      {...(owner === null
        ? { onDoubleClick, title: tx('sidebar.openTasksDragToSort'), ...dragSource('project', project.id), ...dropTarget(target) }
        : { title: tx('share.sharedBy', owner) })}
    >
      <ProjectMark of={project} />
      <span>{project.name}</span>
      {shared && SHARED_ICON}
      <span className="n">{open}</span>
    </button>
  );
}

/**
 * Markierung als Filter. Ein Galeriebild, hierher gezogen, wird
 * ihr Kartenbild (Wunsch des Nutzers).
 */
function FilterItem({
  target,
  on,
  n,
  onClick,
  icon,
  label,
}: {
  target: Extract<Target, { type: 'mark' }>;
  on: boolean;
  n: number;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  const zone = useZone(target);
  return (
    <button
      className={`nav-i ${on ? 'on' : ''} ${zone ? 'dz-on' : ''}`}
      onClick={onClick}
      title={tx('sidebar.filterDragAnImageHere')}
      {...dropTarget(target)}
    >
      <span className="hash mk">{icon}</span>
      <span>{label}</span>
      <span className={n ? 'n' : 'n zero'}>{n}</span>
    </button>
  );
}

/**
 * Ein Label, das an Abschnitten des Designbuchs hängt: „§“ statt „#“, und ein
 * Galeriebild, hierher gezogen, wird sein Bild (Wunsch des Nutzers). Es gilt
 * für alle Aufgaben dieser Abschnitte ohne eigenes oder Abschnittsbild.
 */
function BookLabelItem({
  target,
  on,
  n,
  onClick,
  onMenu,
}: {
  target: Extract<Target, { type: 'label' }>;
  on: boolean;
  n: number;
  onClick: () => void;
  onMenu: (x: number, y: number) => void;
}) {
  const zone = useZone(target);
  const g = target.tag;
  const image = target.projects.map((p) => p.labelCovers[g]).find(Boolean);
  return (
    <button
      className={`nav-i ${on ? 'on' : ''} ${zone ? 'dz-on' : ''}`}
      onClick={onClick}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e.clientX, e.clientY);
      }}
      title={tx('sidebar.labelFromTheDesignBook')}
      {...dropTarget(target)}
    >
      <span className="hash" style={{ color: `hsl(${tagHue(g)} 45% 50%)` }}>
        §
      </span>
      <span>{g}</span>
      {image && <img className="lbl-pic" src={imageUrl(image, 'klein')} alt="" />}
      <span className={n ? 'n' : 'n zero'}>{n}</span>
    </button>
  );
}

/** Der Projektname als Feld in der Zeile: Enter übernimmt, Escape bricht ab. */
function ProjectNameEdit({ id, name }: { id: string; name: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  const finish = (value: string, cancel = false): void => {
    if (done.current) return;
    done.current = true;
    const store = useStore.getState();
    if (cancel) store.setEditProject(null);
    else void store.renameProject(id, value);
  };

  return (
    <input
      ref={ref}
      className="new-proj proj-edit"
      defaultValue={name}
      aria-label={tx('sidebar.projectName')}
      autoComplete="off"
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(e.currentTarget.value);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish('', true);
        }
      }}
    />
  );
}
