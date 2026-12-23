import { useEffect, useRef, useState } from 'react';
import { chipRows, outline, type OutlineView } from '@shared/outline.js';
import { schedule } from '@shared/schedule.js';
import type { Workspace } from '@shared/workspace.js';
import { collapsedOf, currentProjectId, scopeProjectIds, shownCollapsed, useStore } from '../store.js';
import { bulkMenu } from './BulkBar.js';
import { useDropFlip } from './dropFlip.js';
import { useHideDone } from './hideDone.js';
import { useKeys } from './keys.js';
import { useMenu } from './Menu.js';
import { listMenu, rowMenu } from './rowMenu.js';
import { TaskRow } from './rows.js';
import { CardGrid, cardRows, cardsOn, chunkCards, useCardsOpen } from './Cards.js';
import { StackBar, StackList } from './StackList.js';
import { tx } from '../../shared/i18n/index.js';

/* ----------------------------------------------------- Plan, Backlog, Docs */

/**
 * Die drei Arbeitsansichten teilen sich eine Zeilenfolge (`outline`), damit
 * Anzeige, Tastatur und Drag & Drop dieselbe Reihenfolge sehen.
 */
export function Outline({ ws, view }: { ws: Workspace; view: OutlineView }) {
  const state = useStore();
  const { settings, filter } = state;
  const projectIds = scopeProjectIds(state);
  // Plan und Backlog sind die Stapelliste (mockups/tabelle), die Doku bleibt die alte Liste (W9).
  const stack = view !== 'docs';
  const shown = stack ? shownCollapsed(state) : collapsedOf(state);
  // Archivierte Releases auf Wunsch (Link an der Überschrift „Releases“) – nicht gemerkt.
  const [archivedReleases, setArchivedReleases] = useState(false);
  // Filter-Chips der Stapelliste: nicht gemerkt, nach Reiter- oder Projektwechsel wieder „Alle“ (W6).
  const chipKey = `${view}:${projectIds.join(',')}`;
  const [chipState, setChips] = useState<{ key: string; set: Set<string> }>({ key: '', set: new Set() });
  const chips = chipState.key === chipKey ? chipState.set : new Set<string>();
  // The open project: its chips stay when its sub-projects stand below it.
  const single = state.scope === 'all' ? null : state.scope;
  // A chip names a compartment of the open project, so only that one is listed while one is on.
  const listed = stack && single && chips.size ? [single] : projectIds;
  const full = outline(ws, { view, projectIds: listed, collapsed: shown, filter, archivedReleases });
  const all = useHideDone(full, view === 'plan' && state.hideDone);
  // Auch nach Plan → Backlog → Plan wieder „Alle“: jeder Wechsel vergisst die Auswahl.
  useEffect(() => setChips({ key: chipKey, set: new Set() }), [chipKey]);
  // Karten: nur die Wurzeln; die Tastatur läuft zusätzlich durch die offenen Schubladen.
  const cardsOpen = useCardsOpen();
  const cards = cardsOn(state) ? cardRows(ws, all, cardsOpen.open) : null;
  const rows = cards ? cards.keys : stack && single ? chipRows(all, chips) : all;
  const menu = useMenu();
  useKeys(ws, rows, menu, cards ? cardsOpen : null);

  // Auswahl und Tastatur brauchen dieselbe Reihenfolge, die hier gezeichnet wird.
  const { setVisible } = state;
  useEffect(() => {
    setVisible(rows.filter((r) => r.type === 'task').map((r) => r.id));
  });

  const plan = view === 'plan' ? schedule(ws, { velocity: settings.velocity }) : null;

  // Nach dem Ablegen gleiten Zeilen und Karten an ihren neuen Platz.
  const listRef = useRef<HTMLDivElement>(null);
  useDropFlip(listRef, ws);

  // Rechtsklick auf die freie Fläche: das Menü der Ansicht.
  const openListMenu = (e: React.MouseEvent): void => {
    const projectId = currentProjectId(state);
    if (!projectId || (e.target as HTMLElement).closest('input, textarea, button, a')) return;
    e.preventDefault();
    state.clearMulti();
    menu.openAtPoint(e.clientX, e.clientY, listMenu(view, projectId));
  };

  // Rechtsklick auf eine Zeile: ihr Menü (bzw. das der Auswahl), sonst das der Ansicht.
  const onContext = (e: React.MouseEvent): void => {
    const el = e.target as HTMLElement;
    // Die freie Fläche eines Kartenrasters gilt als ihre Kopfzeile (`data-area`).
    const hit = el.closest('[data-row], [data-area]');
    const id = hit?.getAttribute('data-row') ?? hit?.getAttribute('data-area');
    if (!id) {
      openListMenu(e);
      return;
    }
    if (el.closest('input, textarea')) return;
    e.preventDefault();

    // Rechtsklick auf eine ausgewählte Zeile gilt der ganzen Auswahl,
    // sonst nur dieser einen – so wie im Prototyp.
    if (state.multi.has(id)) {
      menu.openAtPoint(e.clientX, e.clientY, bulkMenu(ws));
      return;
    }
    const row = rows.find((r) => r.id === id);
    if (!row) return;
    // Anders als im Prototyp wählt der Rechtsklick nichts aus (Wunsch des Nutzers).
    state.clearMulti();
    menu.openAtPoint(e.clientX, e.clientY, rowMenu(ws, row));
  };

  if (stack) {
    return (
      <div className="stl-view">
        <StackBar
          ws={ws}
          view="plan"
          projectId={single}
          chips={chips}
          onChips={(set) => setChips({ key: chipKey, set })}
        />
        <div
          ref={listRef}
          className={`list stl ${state.multi.size ? 'has-multi' : ''}`}
          onContextMenu={(e) => onContext(e)}
        >
          <StackList
            ws={ws}
            view={view}
            rows={rows}
            menu={menu}
            shown={shown}
            plan={plan}
            archivedReleases={archivedReleases}
            onArchivedReleases={() => setArchivedReleases((v) => !v)}
          />
        </div>
        {menu.node}
      </div>
    );
  }

  // Die Doku: die alte Liste, wahlweise als Karten (W9).
  if (!rows.length) {
    return (
      <>
        <div className="list" onContextMenu={openListMenu}>
          <Empty>{tx('views.noDocumentsInThisProject')}</Empty>
          <KbdHint />
        </div>
        {menu.node}
      </>
    );
  }

  return (
    <>
      <div
        ref={listRef}
        className={`list ${state.multi.size ? 'has-multi' : ''} ${cards ? 'cards' : ''}`}
        onContextMenu={(e) => onContext(e)}
      >
        {(cards ? chunkCards(cards.shown) : rows).map((row) => {
          if (Array.isArray(row)) {
            return <CardGrid key={`cards:${row[0]?.id}`} ws={ws} tasks={row} view={view} menu={menu} />;
          }
          if (row.type === 'task') {
            return <TaskRow key={row.id} ws={ws} task={row.task} depth={row.depth} doc menu={menu} />;
          }
          if (row.type === 'project') {
            return (
              <div key={row.id} className="phead">
                <span className="dot" style={{ background: row.project.color }} aria-hidden="true" />
                {row.project.name}
              </div>
            );
          }
          return null;
        })}
        <KbdHint />
      </div>
      {menu.node}
    </>
  );
}

/** Die Kürzelleiste am Fuß der Liste, wie im Prototyp. */
function KbdHint() {
  return (
    <div className="kbd-hint">
      <span>
        <kbd>{tx('views.enter')}</kbd>{' '}{tx('views.sameLevel')}
      </span>
      <span>
        <kbd>{tx('views.tab')}</kbd>{' '}{tx('views.indent')}
      </span>
      <span>
        <kbd>{tx('views.space')}</kbd>{' '}{tx('views.nextStatus')}
      </span>
      <span>
        <kbd>?</kbd>{' '}{tx('views.allShortcuts')}
      </span>
    </div>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => (
  <div className="empty-state">{children}</div>
);
