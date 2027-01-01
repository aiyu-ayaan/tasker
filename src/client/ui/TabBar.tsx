import { useEffect, useMemo, useRef, useState } from 'react';
import { DETACHED } from '../detached.js';
import { pageAlone, useStore } from '../store.js';
import { describeTab, useTabs, type TabAction } from '../tabs.js';
import { DOC_ICON } from './icons.js';
import { useMenu, type MenuItem } from './Menu.js';
import { useWheelScrollX } from './wheelX.js';
import { tx } from '../../shared/i18n/index.js';
import './tabbar.css';

const MIME = 'application/x-tasker-tab';

type DesktopTabItem = {
  id: string;
  title: string;
  subtitle: string | null;
  icon: string | null;
  color: string | null;
  kind: string;
  active: boolean;
};

type DesktopTabsBridge = {
  sync(payload: {
    tabs: DesktopTabItem[];
    labels: { newTab: string; closeTab: string; bar: string };
  }): void;
  onAction(listen: (action: TabAction) => void): () => void;
};

const desktopTabs = (): DesktopTabsBridge | undefined =>
  (globalThis as { desktop?: { tabs?: DesktopTabsBridge } }).desktop?.tabs;

/** Ob die Desktop-App die Reiterleiste selbst in ihrer Titelleiste zeichnet. */
export const hasDesktopTabs = (): boolean => !!desktopTabs();

/**
 * Reiterleiste für geöffnete Aufgaben, Seiten und Ansichten.
 * Im Browser zeichnet sie sich selbst über der Anwendung; in der Desktop-App
 * übernimmt die eigene Titelleiste (`electron/titlebar.html`) die Darstellung,
 * diese Komponente hält sie dann nur auf dem laufenden.
 */
export function TabBar() {
  const state = useStore();
  const ws = state.ws;
  const boot = state.boot;
  const headingTitles = state.settings.headingTitles;
  const alone = DETACHED || pageAlone(state);

  const tabs = useTabs((s) => s.tabs);
  const activeId = useTabs((s) => s.activeId);
  const closedCount = useTabs((s) => s.closed.length);
  const select = useTabs((s) => s.select);
  const close = useTabs((s) => s.close);
  const openNew = useTabs((s) => s.openNew);
  const duplicate = useTabs((s) => s.duplicate);
  const closeOthers = useTabs((s) => s.closeOthers);
  const closeRight = useTabs((s) => s.closeRight);
  const reopenClosed = useTabs((s) => s.reopenClosed);
  const move = useTabs((s) => s.move);

  const bridge = desktopTabs();
  const listRef = useRef<HTMLDivElement>(null);
  useWheelScrollX(listRef);
  const menu = useMenu();
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const items = useMemo(
    () =>
      tabs.map((tab) => {
        const meta = describeTab(tab, ws, boot, headingTitles);
        return {
          tab,
          meta,
          active: tab.id === activeId,
        };
      }),
    [tabs, activeId, ws, boot, headingTitles],
  );

  // Desktop-Brücke: Aktionen aus Titelleiste und Menü empfangen.
  useEffect(() => {
    if (!bridge || alone) return;
    return bridge.onAction((action) => useTabs.getState().dispatch(action));
  }, [bridge, alone]);

  // Desktop-Brücke: aktuellen Reiter-Stand an die Titelleiste schicken.
  useEffect(() => {
    if (!bridge) return;
    bridge.sync({
      tabs: alone
        ? []
        : items.map(({ tab, meta, active }) => ({
            id: tab.id,
            title: meta.title,
            subtitle: meta.subtitle,
            icon: meta.icon,
            color: meta.color,
            kind: meta.kind,
            active,
          })),
      labels: {
        newTab: tx('tabs.newTab'),
        closeTab: tx('tabs.closeTab'),
        bar: tx('tabs.bar'),
      },
    });
  }, [bridge, alone, items]);

  // Aktiven Reiter im Web-Streifen in den sichtbaren Bereich rollen.
  useEffect(() => {
    const el = listRef.current;
    const on = el?.querySelector<HTMLElement>('.tabbar-tab.on');
    if (!el || !on || el.scrollWidth <= el.clientWidth) return;
    const box = el.getBoundingClientRect();
    const tab = on.getBoundingClientRect();
    if (tab.left < box.left || tab.right > box.right) {
      el.scrollBy({
        left: tab.left + tab.width / 2 - (box.left + box.width / 2),
        behavior: 'smooth',
      });
    }
  }, [activeId, tabs.length]);

  if (bridge || alone || tabs.length === 0) return null;

  const tabMenu = (id: string, idx: number): MenuItem[] => [
    { label: tx('tabs.duplicate'), onSelect: () => duplicate(id) },
    { label: tx('tabs.reopenClosed'), disabled: closedCount === 0, onSelect: () => reopenClosed() },
    { sep: true },
    { label: tx('tabs.closeTab'), onSelect: () => close(id) },
    { label: tx('tabs.closeOther'), disabled: tabs.length <= 1, onSelect: () => closeOthers(id) },
    { label: tx('tabs.closeRight'), disabled: idx >= tabs.length - 1, onSelect: () => closeRight(id) },
  ];

  return (
    <div className="tabbar" role="tablist" aria-label={tx('tabs.bar')}>
      <div className="tabbar-list" ref={listRef}>
        {items.map(({ tab, meta, active }, idx) => (
          <div
            key={tab.id}
            role="tab"
            tabIndex={active ? 0 : -1}
            aria-selected={active}
            className={`tabbar-tab ${active ? 'on' : ''} ${over === tab.id && dragging !== tab.id ? 'over' : ''}`}
            title={meta.subtitle ? `${meta.title} — ${meta.subtitle}` : meta.title}
            onClick={() => select(tab.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                select(tab.id);
              }
            }}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                close(tab.id);
              }
            }}
            onMouseDown={(e) => {
              // Mittelklick im Browser nicht als Auto-Scroll starten.
              if (e.button === 1) e.preventDefault();
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              menu.openAtPoint(e.clientX, e.clientY, tabMenu(tab.id, idx));
            }}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(MIME, tab.id);
              e.dataTransfer.effectAllowed = 'move';
              setDragging(tab.id);
            }}
            onDragEnd={() => {
              setDragging(null);
              setOver(null);
            }}
            onDragOver={(e) => {
              if (!dragging || dragging === tab.id) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (over !== tab.id) setOver(tab.id);
            }}
            onDrop={(e) => {
              if (!dragging || dragging === tab.id) return;
              e.preventDefault();
              move(dragging, tab.id);
              setDragging(null);
              setOver(null);
            }}
          >
            <span className="tabbar-ico" aria-hidden="true">
              {meta.icon ? (
                meta.icon
              ) : meta.kind === 'note' ? (
                DOC_ICON
              ) : meta.color ? (
                <span className="tabbar-dot" style={{ background: meta.color }} />
              ) : (
                <span className="tabbar-dot all" />
              )}
            </span>
            <span className="tabbar-title">{meta.title}</span>
            <button
              type="button"
              className="tabbar-close"
              tabIndex={-1}
              title={tx('tabs.closeTab')}
              aria-label={tx('tabs.closeTab')}
              onClick={(e) => {
                e.stopPropagation();
                close(tab.id);
              }}
            >
              ×
            </button>
          </div>
        ))}
        <button
          type="button"
          className="tabbar-add"
          title={tx('tabs.newTab')}
          aria-label={tx('tabs.newTab')}
          onClick={() => openNew()}
        >
          +
        </button>
      </div>
      {menu.node}
    </div>
  );
}

const isTyping = (target: HTMLElement | null): boolean =>
  !!target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable);

/**
 * Tastenkürzel für Reiter im Browser (`Alt+…`, um die Browser-eigenen `Strg+T`/`Strg+W` nicht zu stören).
 * In der Desktop-App übernimmt Electron zusätzlich `Strg/Cmd+T`, `Strg/Cmd+W`, `Strg+Tab` und `Strg/Cmd+1–9`.
 */
export function useTabKeys(): void {
  useEffect(() => {
    if (DETACHED) return;
    const onKey = (e: KeyboardEvent): void => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      const store = useStore.getState();
      if (pageAlone(store) || target?.closest?.('.draw-modal') || store.graphOpen || isTyping(target)) return;

      const tabs = useTabs.getState();
      if (!tabs.ready) return;

      const key = e.key.toLowerCase();
      if (key === 't' && !e.shiftKey) {
        e.preventDefault();
        tabs.openNew();
        return;
      }
      if (key === 't' && e.shiftKey) {
        e.preventDefault();
        tabs.reopenClosed();
        return;
      }
      if (key === 'w' && !e.shiftKey) {
        e.preventDefault();
        tabs.close();
        return;
      }
      if ((e.key === ']' || e.key === 'PageDown') && !e.shiftKey) {
        e.preventDefault();
        tabs.step(1);
        return;
      }
      if ((e.key === '[' || e.key === 'PageUp') && !e.shiftKey) {
        e.preventDefault();
        tabs.step(-1);
        return;
      }
      if (!e.shiftKey && e.key >= '1' && e.key <= '9') {
        e.preventDefault();
        tabs.selectIndex(Number(e.key));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
