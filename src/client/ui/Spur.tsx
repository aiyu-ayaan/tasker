import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { inheritedBlock, isBlocked, ownBlockers } from '@shared/blocking.js';
import { checklist, checklistItems, toggleChecklistItem } from '@shared/checklist.js';
import { isDone, type Milestone, type Task } from '@shared/model.js';
import { implicitStatus } from '@shared/parentStatus.js';
import { doneCount, statusSegments, total } from '@shared/progress.js';
import {
  closedRoots,
  DONE_SHOWN,
  isLate,
  SIDE,
  spurLayout,
  spurMove,
  spurRefusal,
  spurStep,
  vorratKind,
  type SpurColumn,
  type SpurGroup,
  type SpurLayout,
} from '@shared/spur.js';
import { activeMilestones, doneRefusal, sidequestRoots } from '@shared/play.js';
import type { Workspace } from '@shared/workspace.js';
import { useStore } from '../store.js';
import { CardFace, coverOf } from './Cards.js';
import { CHECK_ICON, DRAW_ICON, LOCK_ICON, PrioIcon, SegBar } from './icons.js';
import { useMenu, type Menu } from './Menu.js';
import { StatusDot } from './rows.js';
import { rowMenu } from './rowMenu.js';
import { drawingsOf } from '../api.js';
import './spur.css';

/**
 * Die Spur (Wunsch des Nutzers, Konzept A des Kanban-Entwurfs in `mockups/kanban`):
 * Vorrat, Als Nächstes, Jetzt, Erledigt – jede Spalte in ihrer eigenen Form. Was wohin
 * gehört, steht in `@shared/spur.ts`. Die Kürzel in den Kommentaren (V5, N2 …) sind die
 * Punkte der Verhaltensliste, die der Nutzer abgehakt hat.
 *
 * Bedient wird wie im Entwurf: ein Klick markiert (`marked`), erst der Doppelklick öffnet
 * den Inspektor (T1, T2). Der Rechtsklick öffnet das Kontextmenü und wählt nichts aus (W7).
 */
export function Spur({ ws }: { ws: Workspace }) {
  const scope = useStore((s) => s.scope);
  const menu = useMenu();

  if (scope === 'all') {
    return (
      <div className="spur-view spur-empty">
        <p className="spur-empty-title">Das Board gehört zu einem Projekt</p>
        <p className="muted">Wähl links ein Projekt aus – dann liegt hier die Arbeit seiner aktiven Milestones.</p>
      </div>
    );
  }
  return (
    <>
      <SpurBoard key={scope} ws={ws} projectId={scope} menu={menu} />
      {menu.node}
    </>
  );
}

/** Den Filter merkt sich das Gerät je Projekt (W6). */
function useFilter(projectId: string): [Set<string>, (next: Set<string>) => void] {
  const key = `tasker.spurFilter.${projectId}`;
  const [filter, setFilter] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(key) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  const set = (next: Set<string>): void => {
    setFilter(next);
    try {
      localStorage.setItem(key, JSON.stringify([...next]));
    } catch {
      // Privates Fenster – dann eben nur für diese Sitzung.
    }
  };
  return [filter, set];
}

/** „Blockierte ausblenden“ merkt sich das Gerät je Projekt, wie den Filter (Wunsch des Nutzers). */
function useHideBlocked(projectId: string): [boolean, (next: boolean) => void] {
  const key = `tasker.spurHideBlocked.${projectId}`;
  const [hide, setHide] = useState(() => {
    try {
      return localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  });
  const set = (next: boolean): void => {
    setHide(next);
    try {
      if (next) localStorage.setItem(key, '1');
      else localStorage.removeItem(key);
    } catch {
      // Privates Fenster – dann eben nur für diese Sitzung.
    }
  };
  return [hide, set];
}

/**
 * Ausgeblendet wird, was blockiert ist und noch wartet – was schon in Arbeit ist, bleibt in
 * „Jetzt“ stehen, Erledigtes ist nie blockiert.
 */
const waitsBlocked = (ws: Workspace, t: Task): boolean => !isDone(t) && t.status !== 'progress' && isBlocked(ws, t);

/** Die blockierten Aufgaben ohne Unteraufgaben, die in den gewählten Gruppen warten. */
function blockedLeaves(ws: Workspace, l: SpurLayout): Set<string> {
  const ids = new Set<string>();
  for (const g of l.shown) {
    for (const r of g.roots) {
      for (const t of [r, ...ws.desc(r)]) {
        if (ws.kids(t.id).length === 0 && vorratKind(ws, t, g.id === SIDE) !== 'hidden' && waitsBlocked(ws, t)) ids.add(t.id);
      }
    }
  }
  return ids;
}

/** Dieselbe Spur ohne diese Aufgaben – „Vorrat n“ zählt dann auch nur, was zu sehen ist. */
function withoutBlocked(l: SpurLayout, hidden: Set<string>): SpurLayout {
  const queue = l.queue.filter((t) => !hidden.has(t.id));
  const openHidden = hidden.size - (l.queue.length - queue.length);
  return { ...l, queue, openCount: Math.max(0, l.openCount - openHidden) };
}

function SpurBoard({ ws, projectId, menu }: { ws: Workspace; projectId: string; menu: Menu }) {
  const ms = activeMilestones(ws, projectId);
  const side = sidequestRoots(ws, projectId);
  const [stored, setFilter] = useFilter(projectId);
  const [hideBlocked, setHideBlocked] = useHideBlocked(projectId);
  // Was es nicht mehr gibt (abgeschlossener Milestone), filtert nicht mehr.
  const known = new Set([...ms.map((m) => m.id), SIDE]);
  const filter = new Set([...stored].filter((id) => known.has(id)));
  const full = spurLayout(ws, ms, side, filter);
  const blocked = blockedLeaves(ws, full);
  const layout = hideBlocked ? withoutBlocked(full, blocked) : full;
  // Die Reihenfolge zählt über alle Gruppen und alle Aufgaben, auch die weggefilterten
  // und ausgeblendeten (D3).
  const live = useRef({ ws, all: full });
  live.current = { ws, all: filter.size ? spurLayout(ws, ms, side, new Set()) : full };

  const rootRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLDivElement>(null);
  const fly = useFlip(rootRef, [ws, [...filter].join(), hideBlocked]);
  useDrag(rootRef, markRef, live, fly);
  useKeys(rootRef, live);
  const spotRef = useRef<HTMLStyleElement>(null);
  useSpot(rootRef, spotRef);

  const toggle = (id: string | null): void => {
    if (id === null) return setFilter(new Set());
    const next = new Set(filter);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    // Machte der Klick alle an, gilt nur die angeklickte Gruppe – sonst spränge die Leiste
    // auf „Alle“, obwohl gerade eine Gruppe gewählt wurde (Wunsch des Nutzers). Wer eine
    // gewählte Gruppe abwählt, landet ohne Auswahl wieder bei „Alle“ (F2).
    setFilter(next.size === layout.groups.length && !filter.has(id) ? new Set([id]) : next);
  };

  const ctx: Ctx = { ws, layout, menu, hidden: hideBlocked ? blocked : NONE };
  const qpos = new Map(layout.queue.map((t, i) => [t.id, i + 1]));

  return (
    <div
      ref={rootRef}
      className="spur-view"
      onClick={(e) => {
        // Ein Klick ins Leere hebt die Markierung auf (T1).
        if (!(e.target as HTMLElement).closest('[data-id]')) useStore.getState().mark(null);
      }}
    >
      <FilterBar
        layout={layout}
        filter={filter}
        toggle={toggle}
        blocked={blocked.size}
        hideBlocked={hideBlocked}
        setHideBlocked={setHideBlocked}
      />
      <div className="spur">
        <section className="sp-col sp-vorrat" data-drop="open" data-mode="zone">
          <div className="colhead">
            Vorrat <span className="n">{layout.openCount}</span>
            <small>offen · nach Stapeln</small>
          </div>
          <div className="scroll" data-scroll="a-v">
            {layout.shown.map((g) => (
              <VGroup key={g.id} ctx={ctx} g={g} qpos={qpos} />
            ))}
          </div>
        </section>

        <section className="sp-col sp-queue" data-drop="next" data-mode="grid">
          <div className="colhead">
            Als Nächstes <span className="n">{layout.queue.length}</span>
            <small>deine Reihenfolge</small>
          </div>
          <div className="scroll" data-scroll="a-q">
            <div className="sp-grid">
              {layout.queue.length ? (
                layout.queue.map((t, i) => <SpurCard key={t.id} ctx={ctx} task={t} qn={i + 1} />)
              ) : (
                <div className="empty" style={{ width: '100%' }}>
                  Karten aus dem Vorrat hierher ziehen
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="sp-col sp-now" data-drop="progress" data-mode="list">
          <div className="colhead">
            Jetzt <span className="n">{layout.now.length}</span>
            <small>In Progress</small>
          </div>
          <div className="scroll" data-scroll="a-n">
            <div className="sp-nowlist">
              {layout.now.length ? (
                layout.now.map((t) => <SpurCard key={t.id} ctx={ctx} task={t} xl />)
              ) : (
                <div className="empty">
                  Nichts in Arbeit –<br />
                  zieh die ① hierher
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="sp-col sp-done" data-drop="done" data-mode="zone">
          <div className="colhead">
            Erledigt<small>zuletzt oben</small>
          </div>
          <div className="scroll" data-scroll="a-d">
            <DoneCol ctx={ctx} />
          </div>
        </section>
      </div>
      <div ref={markRef} className="sp-dropmark" />
      <style ref={spotRef} />
    </div>
  );
}

/** `hidden`: die ausgeblendeten blockierten Aufgaben (leer, solange sie zu sehen sind). */
type Ctx = { ws: Workspace; layout: SpurLayout; menu: Menu; hidden: ReadonlySet<string> };

const NONE: ReadonlySet<string> = new Set();

/* ------------------------------------------------------------ Filterleiste (F) */

function FilterBar({
  layout,
  filter,
  toggle,
  blocked,
  hideBlocked,
  setHideBlocked,
}: {
  layout: SpurLayout;
  filter: Set<string>;
  toggle: (id: string | null) => void;
  blocked: number;
  hideBlocked: boolean;
  setHideBlocked: (next: boolean) => void;
}) {
  return (
    <div className="sp-bar">
      <button className={`fchip ${filter.size ? '' : 'on'}`} onClick={() => toggle(null)}>
        Alle
      </button>
      {layout.groups.map((g) =>
        g.milestone ? (
          <MsChip key={g.id} g={g} m={g.milestone} on={filter.has(g.id)} toggle={toggle} />
        ) : (
          <button key={g.id} className={`fchip ${filter.has(g.id) ? 'on' : ''}`} onClick={() => toggle(g.id)}>
            ★ Nebenquests <span className="n">{g.total - g.done}</span>
          </button>
        ),
      )}
      <span className="bar-sep" />
      <button
        className={`fchip lockchip ${hideBlocked ? 'on' : ''}`}
        title={hideBlocked ? 'Blockierte Aufgaben wieder zeigen' : 'Blockierte Aufgaben ausblenden'}
        aria-pressed={hideBlocked}
        onClick={() => setHideBlocked(!hideBlocked)}
      >
        {LOCK_ICON}
        {hideBlocked ? 'Blockierte ausgeblendet' : 'Blockierte ausblenden'}
        <span className="n">{blocked}</span>
      </button>
      <span className="bar-hint">
        <span>
          <kbd>Ziehen</kbd> Status &amp; Reihenfolge
        </span>
        <span>
          <kbd>Leertaste</kbd> nächster Status (⇧ zurück)
        </span>
        <span>
          <kbd>Doppelklick</kbd> Inspektor
        </span>
      </span>
    </div>
  );
}

function MsChip({ g, m, on, toggle }: { g: SpurGroup; m: Milestone; on: boolean; toggle: (id: string) => void }) {
  const ws = useStore((s) => s.ws);
  const version = ws?.releaseOf(m)?.name;
  return (
    <button className={`fchip ${on ? 'on' : ''}`} onClick={() => toggle(g.id)}>
      <span className="dia">◆</span>
      {m.title || 'Ohne Titel'} {version && <span className="v">{version}</span>}
      <span className="mbar">
        <i style={{ width: `${g.total ? (g.done / g.total) * 100 : 0}%` }} />
      </span>
      <span className="n">
        {g.done}/{g.total}
      </span>
    </button>
  );
}

/* ------------------------------------------------------------ Vorrat (V) */

const today = (): string => new Date().toLocaleDateString('sv');
const dayMonth = (iso: string): string => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;

function VGroup({ ctx, g, qpos }: { ctx: Ctx; g: SpurGroup; qpos: Map<string, number> }) {
  const { ws } = ctx;
  const side = g.id === SIDE;
  const closed = closedRoots(ws, g);
  const m = g.milestone;
  const version = m ? ws.releaseOf(m)?.name : null;
  return (
    <div className="vgroup">
      <div className="vg-head">
        {m ? (
          <>
            <span className="dia">◆</span>
            {m.title || 'Ohne Titel'}
            {version && <span className="v">{version}</span>}
            {m.endDate && isLate(m, today()) && <span className="late">⚠ bis {dayMonth(m.endDate)}</span>}
            <span className="n">
              {g.done}/{g.total}
            </span>
          </>
        ) : (
          <>
            <span className="star">★</span> Nebenquests<span className="n">{g.total - g.done} offen</span>
          </>
        )}
      </div>
      <div className="vtree">
        {g.roots
          .filter((r) => !isDone(r))
          .map((r) => (
            <VNode key={r.id} ctx={ctx} t={r} side={side} qpos={qpos} />
          ))}
      </div>
      {closed.length > 0 && (
        <div className="vdone">
          {closed.map((t) => {
            const c = coverOf(ws, t);
            return (
              <span
                key={t.id}
                className="seal sm"
                style={{ ['--fam' as string]: famOf(ctx, t), ...(c ? { backgroundImage: `url(${c})` } : {}) }}
                title={t.title}
              />
            );
          })}
          <span>{closed.length} abgeschlossen</span>
        </div>
      )}
    </div>
  );
}

function VNode({ ctx, t, side, qpos }: { ctx: Ctx; t: Task; side: boolean; qpos: Map<string, number> }) {
  const { ws } = ctx;
  const kind = vorratKind(ws, t, side);
  if (kind === 'hidden' || ctx.hidden.has(t.id)) return null;
  // Ein Stapel, unter dem nur noch Ausgeblendetes wartet, fällt mit weg.
  if (kind === 'stack' && ctx.hidden.size) {
    const waiting = ws.desc(t).filter((l) => ws.kids(l.id).length === 0 && vorratKind(ws, l, side) !== 'hidden');
    if (waiting.every((l) => ctx.hidden.has(l.id))) return null;
  }
  if (kind === 'ref') return <VRef ctx={ctx} t={t} qpos={qpos} />;
  if (kind === 'strip') return <Strip ctx={ctx} t={t} />;
  return (
    <div className="vnode" style={{ ['--fam' as string]: famOf(ctx, t) }}>
      <Strip ctx={ctx} t={t} />
      <div className="vkids">
        {ws.kids(t.id).map((k) => (
          <VNode key={k.id} ctx={ctx} t={k} side={side} qpos={qpos} />
        ))}
      </div>
    </div>
  );
}

/** Verweis auf eine eingeplante Karte: ihre Nummer oder ▶ (V5). */
function VRef({ ctx, t, qpos }: { ctx: Ctx; t: Task; qpos: Map<string, number> }) {
  const marked = useStore((s) => s.marked);
  const now = t.status === 'progress';
  const n = qpos.get(t.id);
  const own = ownBlockers(ctx.ws, t).length;
  const mark = ctx.ws.mark(t.markId);
  return (
    <div
      className={`vref ${marked === t.id ? 'sel' : ''}`}
      {...ids(ctx, t, `v:${t.id}`)}
      data-drag={t.id}
      title={`${now ? 'In Arbeit' : `Platz ${n} in deiner Reihenfolge`} – Klick zeigt die Karte`}
      onClick={(e) => {
        e.stopPropagation();
        jump(t.id);
      }}
      onDoubleClick={() => useStore.getState().select(t.id)}
      onContextMenu={(e) => openMenu(ctx, t, e)}
    >
      {now ? <span className="qn sm now">▶</span> : <span className="qn sm">{n}</span>}
      <span className="t">
        {mark && <span className="mk">{mark.emoji}</span>}
        {t.title || 'Ohne Titel'}
      </span>
      {own > 0 && (
        <span className="lockb">
          {LOCK_ICON}
          {own}
        </span>
      )}
    </div>
  );
}

/** Die Karte in der Mitte ins Bild holen, kurz aufblitzen lassen und markieren (V5). */
function jump(id: string): void {
  const el = document.querySelector<HTMLElement>(`.spur [data-key="c:${CSS.escape(id)}"]`);
  if (el) {
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
  }
  useStore.getState().mark(id);
}

/* ------------------------------------------------------------ Leiste (V3, V4, E3) */

function Strip({ ctx, t, k }: { ctx: Ctx; t: Task; k?: string }) {
  const { ws } = ctx;
  const marked = useStore((s) => s.marked);
  const deck = ws.kids(t.id).length > 0;
  const implicit = implicitStatus(ws, t);
  const shown = implicit ?? t.status;
  const c = coverOf(ws, t);
  const path = ws.ancestors(t).map((a) => a.title || 'Ohne Titel');
  const mark = ws.mark(t.markId);
  // Offenes ist nur schnell angelegt, noch nicht fertig ausgefüllt – ausgegraut (Wunsch des Nutzers).
  const raw = !deck && t.status === 'open';
  const cls = ['strip', deck ? 'deck' : '', `stc-${shown}`, isDone(t) && !deck ? 'done' : '', raw ? 'raw' : '', marked === t.id ? 'sel' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div
      className={cls}
      {...ids(ctx, t, k ?? `${deck ? 'd' : 'c'}:${t.id}`)}
      data-drag={deck ? undefined : t.id}
      title={[...path, t.title || 'Ohne Titel'].join(' › ')}
      onClick={(e) => {
        e.stopPropagation();
        useStore.getState().mark(t.id);
      }}
      onDoubleClick={() => useStore.getState().select(t.id)}
      onContextMenu={(e) => openMenu(ctx, t, e)}
    >
      {c && <div className="cover" style={{ backgroundImage: `url(${c})` }} />}
      <div className="srow">
        <StatusDot task={t} implicit={implicit} />
        <span className="stitle">
          {mark && <span className="mk">{mark.emoji}</span>}
          {t.title || 'Ohne Titel'}
        </span>
        <Badges ws={ws} t={t} />
        <PrioIcon prio={t.prio} />
      </div>
      {deck && (
        <div className="sbar">
          <SegBar segments={statusSegments(ws, t)} />
        </div>
      )}
    </div>
  );
}

/** Schloss mit Anzahl (geerbt ohne), Checkliste, Zeichnung, bei Stapeln der Zähler (K4). */
function Badges({ ws, t }: { ws: Workspace; t: Task }) {
  const boot = useStore((s) => s.boot);
  const own = ownBlockers(ws, t).length;
  const inh = inheritedBlock(ws, t);
  const deck = ws.kids(t.id).length > 0;
  const cl = checklist(t.desc);
  const draw = drawingsOf(boot?.drawings, t.id).length > 0;
  const inherited = !own && (inh.deps.length > 0 || !!inh.statusVia);
  return (
    <span className="badges">
      {own > 0 ? (
        <span className="lockb" title={`Gesperrt: ${own} offene Voraussetzung${own > 1 ? 'en' : ''}`}>
          {LOCK_ICON}
          {own}
        </span>
      ) : (
        inherited && (
          <span className="lockb inh" title="Gesperrt über den Elternteil">
            {LOCK_ICON}
          </span>
        )
      )}
      {!deck && cl.total > 0 && (
        <span className={`clb ${cl.done === cl.total ? 'full' : ''}`} title="Checkliste in der Beschreibung">
          {CHECK_ICON}
          {cl.done}/{cl.total}
        </span>
      )}
      {draw && (
        <span className="drawb" title="Zeichnung">
          {DRAW_ICON}
        </span>
      )}
      {deck && (
        <span className="cnt" title="erledigt / gesamt (Aufgaben + Checkliste)">
          {doneCount(ws, t) + cl.done}/{total(ws, t) + cl.total}
        </span>
      )}
    </span>
  );
}

/* ------------------------------------------------------------ Karte (N, J, K) */

function SpurCard({ ctx, task, qn, xl = false }: { ctx: Ctx; task: Task; qn?: number; xl?: boolean }) {
  const { ws } = ctx;
  const marked = useStore((s) => s.marked);
  const locked = ownBlockers(ws, task).length > 0;
  const items = xl ? checklistItems(task.desc) : [];
  return (
    <div
      className={`sp-card ${xl ? 'xl' : 'n'} ${locked ? 'locked' : ''}`}
      {...ids(ctx, task, `c:${task.id}`)}
      data-drag={task.id}
      data-slot={task.id}
    >
      <div
        className={`tcard ${marked === task.id ? 'sel' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          useStore.getState().mark(task.id);
        }}
        onDoubleClick={() => useStore.getState().select(task.id)}
        onContextMenu={(e) => openMenu(ctx, task, e)}
      >
        <CardFace
          ws={ws}
          task={task}
          crumb
          beforeFoot={
            items.length > 0 && (
              <div className="xl-items">
                {items.map((it) => (
                  <div
                    key={it.n}
                    className={`xl-it ${it.done ? 'ok' : ''}`}
                    data-cb={it.n}
                    title={it.done ? 'Wieder öffnen' : 'Abhaken'}
                    onClick={(e) => {
                      // Abhaken direkt in der Karte (Wunsch des Nutzers) – wie im Inspektor.
                      e.stopPropagation();
                      void useStore.getState().patch('task', task.id, { desc: toggleChecklistItem(task.desc, it.n) });
                    }}
                    onDoubleClick={(e) => e.stopPropagation()}
                  >
                    <span className="bx" />
                    <span>{it.title}</span>
                  </div>
                ))}
              </div>
            )
          }
        />
      </div>
      {qn !== undefined && <span className="qn">{qn}</span>}
    </div>
  );
}

/* ------------------------------------------------------------ Erledigt (E) */

function DoneCol({ ctx }: { ctx: Ctx }) {
  const { ws, layout } = ctx;
  const { done, finished } = layout;
  return (
    <>
      <div className="done-count">
        <b>{done.length}</b>
        <span>erledigt</span>
      </div>
      {finished.length > 0 && (
        <div className="done-list" style={{ marginBottom: 12 }}>
          {finished.map((t) => (
            <div key={t.id} className="vfin">
              <Strip ctx={ctx} t={t} k={`df:${t.id}`} />
              <button className="btn-s" title="Stapel abschließen" onClick={() => void closeStack(ws, t)}>
                ✓
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="done-list">
        {done.slice(0, DONE_SHOWN).map((t) => (
          <Strip key={t.id} ctx={ctx} t={t} />
        ))}
      </div>
      {done.length > DONE_SHOWN && <div className="done-more">+ {done.length - DONE_SHOWN} ältere</div>}
    </>
  );
}

/** Einen Stapel abschließen – erst, wenn auch seine Checkliste abgehakt ist (E2, B5). */
async function closeStack(ws: Workspace, t: Task): Promise<void> {
  const store = useStore.getState();
  const why = doneRefusal(ws, t);
  if (why) return store.say(why);
  const name = `„${t.title || 'Ohne Titel'}“`;
  await store.runSteps(
    [{ op: 'patch', kind: 'task', id: t.id, version: t.version, changes: { status: 'done' } }],
    () => `${name} abgeschlossen`,
  );
}

/* ------------------------------------------------------------ gemeinsam */

/** Die Familie ist die oberste Aufgabe darüber (L1, L2). */
function famOf(ctx: Ctx, t: Task): string {
  return ctx.layout.famColor.get(ctx.ws.root(t).id) ?? 'var(--line-strong)';
}

/** Kennungen, an denen Vergleich, Leuchten und Bewegung die Elemente wiederfinden. */
function ids(ctx: Ctx, t: Task, key: string) {
  return {
    'data-id': t.id,
    'data-key': key,
    'data-fam': ctx.ws.root(t).id,
    style: { ['--fam' as string]: famOf(ctx, t) },
  };
}

function openMenu(ctx: Ctx, t: Task, e: React.MouseEvent): void {
  e.preventDefault();
  e.stopPropagation();
  ctx.menu.openAtPoint(e.clientX, e.clientY, rowMenu(ctx.ws, { type: 'task', id: t.id, task: t, depth: 0 }));
}


/* ------------------------------------------------------------ Bewegung (Z4, A1) */

/** Die abgelegte Kopie: von ihr aus fliegt die Karte an ihren neuen Platz (Z4). */
type Fly = { key: string; ghost: HTMLElement; tilt: number; src: HTMLElement };

/** Gleitet das Element gerade? Abblenden und Aufblitzen aus dem CSS zählen nicht. */
const running = (el: Element): boolean =>
  el.getAnimations().some((a) => a.playState === 'running' && !(a instanceof CSSTransition || a instanceof CSSAnimation));

/**
 * Alles gleitet von seinem alten an den neuen Platz, sobald sich der Stand oder der Filter
 * ändert (320 ms); was neu ist, blendet ein und wächst leicht (260 ms). Die abgelegte Karte
 * fliegt von der Kopie aus, mit deren Neigung (380 ms, leichtes Überschwingen).
 */
function useFlip(root: RefObject<HTMLElement | null>, deps: unknown[]): MutableRefObject<Fly | null> {
  const fly = useRef<Fly | null>(null);
  const rects = useRef<Map<string, DOMRect> | null>(null);
  const seen = useRef<unknown[] | null>(null);

  const measure = (keep: Map<string, DOMRect> | null): Map<string, DOMRect> => {
    const m = new Map<string, DOMRect>();
    root.current?.querySelectorAll<HTMLElement>('[data-key]').forEach((el) => {
      const key = el.dataset['key'] as string;
      // Mitten im Gleiten zählt das Ziel, nicht die Zwischenstellung.
      const old = keep?.get(key);
      m.set(key, old && running(el) ? old : el.getBoundingClientRect());
    });
    return m;
  };

  useLayoutEffect(() => {
    const changed = !seen.current || deps.some((d, i) => d !== seen.current?.[i]);
    const before = rects.current;
    seen.current = deps;
    if (!changed || !before) {
      rects.current = measure(before);
      return;
    }
    const f = fly.current;
    fly.current = null;
    const after = new Map<string, DOMRect>();
    root.current?.querySelectorAll<HTMLElement>('[data-key]').forEach((el) => {
      const key = el.dataset['key'] as string;
      const to = el.getBoundingClientRect();
      after.set(key, to);
      const flown = f?.key === key;
      const from = flown ? f.ghost.getBoundingClientRect() : before.get(key);
      if (!from) {
        el.animate([{ opacity: 0, transform: 'scale(0.94)' }, { opacity: 1, transform: 'none' }], {
          duration: 260,
          easing: 'ease-out',
        });
        return;
      }
      const dx = from.left - to.left;
      const dy = from.top - to.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      el.animate(
        [{ transform: `translate(${dx}px, ${dy}px)${flown ? ` rotate(${f.tilt}deg)` : ''}` }, { transform: 'none' }],
        { duration: flown ? 380 : 320, easing: flown ? 'cubic-bezier(.34,1.3,.64,1)' : 'cubic-bezier(.2,.8,.2,1)' },
      );
    });
    rects.current = after;
    if (f) {
      f.ghost.remove();
      f.src.classList.remove('sp-dragging');
    }
  });

  // Rollen und Fenstergröße verschieben alles – das ist kein Umzug, der gleiten soll. Gerollt
  // wird auch außerhalb der Spur (der Hauptbereich um sie herum): sonst gälten danach alte
  // Plätze, und beim nächsten Abhaken glitte jede Karte um die Rollweite nach.
  useEffect(() => {
    const again = (): void => {
      rects.current = measure(rects.current);
    };
    window.addEventListener('scroll', again, true);
    window.addEventListener('resize', again);
    return () => {
      window.removeEventListener('scroll', again, true);
      window.removeEventListener('resize', again);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return fly;
}

/* ------------------------------------------------------------ Ziehen (Z, N5, J4, V9, E4, E5) */

type Live = MutableRefObject<{ ws: Workspace; all: SpurLayout }>;
type Target = { to: SpurColumn; before: string | null; bad: string | null };
type DragState = {
  id: string;
  src: HTMLElement;
  x0: number;
  y0: number;
  on: boolean;
  lastX: number;
  tilt: number;
  dx: number;
  dy: number;
  g: HTMLElement | null;
  target: Target | null;
};

/**
 * Ziehen mit dem Zeiger wie im Entwurf: ab 6 px folgt eine kippende Kopie, die Spalte darunter
 * leuchtet, die Marke zeigt den Platz. Gezogen werden nur Aufgaben ohne Unteraufgaben (Z6).
 */
function useDrag(root: RefObject<HTMLElement | null>, markRef: RefObject<HTMLElement | null>, live: Live, fly: MutableRefObject<Fly | null>): void {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let D: DragState | null = null;
    let swallow = false;

    const clearZones = (): void => {
      el.querySelectorAll('.dz-on, .dz-bad').forEach((z) => z.classList.remove('dz-on', 'dz-bad'));
    };
    const hideMark = (): void => {
      if (markRef.current) markRef.current.style.display = 'none';
    };

    const down = (e: PointerEvent): void => {
      if (e.button !== 0) return;
      const t = e.target as HTMLElement;
      const src = t.closest<HTMLElement>('[data-drag]');
      if (!src || t.closest('button, [data-cb]')) return;
      D = { id: src.dataset['drag'] as string, src, x0: e.clientX, y0: e.clientY, on: false, lastX: e.clientX, tilt: 0, dx: 0, dy: 0, g: null, target: null };
    };

    const begin = (d: DragState, e: PointerEvent): void => {
      d.on = true;
      const r = d.src.getBoundingClientRect();
      d.dx = e.clientX - r.left;
      d.dy = e.clientY - r.top;
      const g = d.src.cloneNode(true) as HTMLElement;
      g.classList.add('sp-ghost');
      g.classList.remove('flash');
      g.style.width = `${r.width}px`;
      g.style.height = `${r.height}px`;
      // In die Spur gehängt, damit ihre Regeln für die Kopie gelten.
      (el.querySelector('.spur') ?? el).appendChild(g);
      d.g = g;
      d.src.classList.add('sp-dragging');
      document.body.classList.add('spur-drag');
      // Während des Ziehens leuchtet keine Familie (Z8).
      el.dispatchEvent(new CustomEvent('spur-spot-off'));
    };

    const follow = (d: DragState, e: PointerEvent): void => {
      const vx = e.clientX - d.lastX;
      d.lastX = e.clientX;
      d.tilt = d.tilt * 0.82 + Math.max(-12, Math.min(12, vx * 1.1)) * 0.18;
      if (d.g) d.g.style.transform = `translate(${e.clientX - d.dx}px, ${e.clientY - d.dy}px) rotate(${d.tilt}deg)`;
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      const zone = hit && el.contains(hit) ? hit.closest<HTMLElement>('[data-drop]') : null;
      clearZones();
      const w = zone ? where(zone, e.clientX, e.clientY, d.id) : null;
      d.target = w?.target ?? null;
      if (!zone || !w) return hideMark();
      zone.classList.add(w.target.bad ? 'dz-bad' : 'dz-on');
      const m = markRef.current;
      if (!m) return;
      if (w.mark && !w.target.bad) {
        Object.assign(m.style, {
          display: 'block',
          left: `${w.mark.x}px`,
          top: `${w.mark.y}px`,
          width: `${w.mark.w}px`,
          height: `${w.mark.h}px`,
        });
      } else hideMark();
    };

    /** Wohin die Aufgabe fiele: Spalte, Platz und die Marke dafür. */
    const where = (zone: HTMLElement, x: number, y: number, id: string) => {
      const { ws } = live.current;
      const t = ws.task(id);
      if (!t) return null;
      const to = zone.dataset['drop'] as SpurColumn;
      const bad = spurRefusal(ws, t, to);
      const mode = zone.dataset['mode'] ?? 'zone';
      if (mode === 'zone') return { target: { to, before: null, bad }, mark: null };
      const items = [...zone.querySelectorAll<HTMLElement>('[data-slot]')].filter((s) => s.dataset['slot'] !== id);
      let before: HTMLElement | null = null;
      for (const s of items) {
        const r = s.getBoundingClientRect();
        const hit = mode === 'grid' ? y < r.top || (y <= r.bottom && x < r.left + r.width / 2) : y < r.top + r.height / 2;
        if (hit) {
          before = s;
          break;
        }
      }
      let mark: { x: number; y: number; w: number; h: number } | null = null;
      const last = items[items.length - 1];
      if (mode === 'grid') {
        if (before) {
          const r = before.getBoundingClientRect();
          mark = { x: r.left - 9, y: r.top, w: 3, h: r.height };
        } else if (last) {
          const r = last.getBoundingClientRect();
          mark = { x: r.right + 6, y: r.top, w: 3, h: r.height };
        }
      } else if (before) {
        const r = before.getBoundingClientRect();
        mark = { x: r.left, y: r.top - 9, w: r.width, h: 3 };
      } else if (last) {
        const r = last.getBoundingClientRect();
        mark = { x: r.left, y: r.bottom + 5, w: r.width, h: 3 };
      }
      return { target: { to, before: before?.dataset['slot'] ?? null, bad }, mark };
    };

    /** Zurück an den Ursprung, nichts ändert sich (Z5). */
    const back = (d: DragState): void => {
      const g = d.g;
      if (!g) return;
      const r = d.src.isConnected ? d.src.getBoundingClientRect() : null;
      const done = (): void => {
        g.remove();
        d.src.classList.remove('sp-dragging');
      };
      if (!r) return done();
      g.animate([{ transform: g.style.transform }, { transform: `translate(${r.left}px, ${r.top}px) rotate(0deg)` }], {
        duration: 240,
        easing: 'cubic-bezier(.2,.8,.2,1)',
      }).onfinish = done;
    };

    const end = async (d: DragState): Promise<void> => {
      hideMark();
      clearZones();
      document.body.classList.remove('spur-drag');
      const tg = d.target;
      const store = useStore.getState();
      const { ws, all } = live.current;
      const t = ws.task(d.id);
      if (!tg || !t || !d.g) return back(d);
      if (tg.bad) {
        store.say(tg.bad);
        return back(d);
      }
      const r = spurMove(ws, all, t, tg.to, tg.before);
      if (r === 'same') return back(d);
      if ('refusal' in r) {
        store.say(r.refusal);
        return back(d);
      }
      const f: Fly = { key: `c:${d.id}`, ghost: d.g, tilt: d.tilt, src: d.src };
      fly.current = f;
      await store.runSteps(r.steps, null);
      // Kam kein neuer Stand, liegt die Karte wieder, wo sie war.
      if (fly.current === f) {
        fly.current = null;
        back(d);
      }
    };

    const move = (e: PointerEvent): void => {
      if (!D) return;
      if (!D.on) {
        if (Math.hypot(e.clientX - D.x0, e.clientY - D.y0) < 6) return;
        begin(D, e);
      }
      follow(D, e);
    };
    const up = (): void => {
      const d = D;
      D = null;
      if (!d?.on) return;
      // Der Klick, der dem Loslassen folgt, markiert nichts.
      swallow = true;
      setTimeout(() => (swallow = false), 0);
      void end(d);
    };
    const cancel = (): void => {
      const d = D;
      D = null;
      if (!d?.on) return;
      d.target = null;
      void end(d);
    };
    const click = (e: MouseEvent): void => {
      if (!swallow) return;
      swallow = false;
      e.stopPropagation();
      e.preventDefault();
    };

    el.addEventListener('pointerdown', down);
    el.addEventListener('click', click, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('click', click, true);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      document.body.classList.remove('spur-drag');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/* ------------------------------------------------------------ Tasten (T1, T3–T5) */

/**
 * Die Leertaste schaltet die Aufgabe unter dem Zeiger weiter, liegt er auf keiner, die
 * markierte (sonst die im Inspektor); Umschalt schaltet zurück. Gehalten schaltet sie nur
 * einmal (B2). Esc hebt die Markierung auf – ist der Inspektor offen, schließt Esc erst ihn.
 */
function useKeys(root: RefObject<HTMLElement | null>, live: Live): void {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let hover: string | null = null;
    const over = (e: MouseEvent): void => {
      hover = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset['id'] ?? null;
    };
    const leave = (): void => {
      hover = null;
    };
    const key = (e: KeyboardEvent): void => {
      const store = useStore.getState();
      const target = e.target as HTMLElement | null;
      if (store.graphOpen || store.dialog !== 'none' || target?.closest?.('.draw-modal')) return;
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
      if (e.key === 'Escape') {
        // Läuft vor der Esc-Taste der App (Capture): die schließt einen offenen Inspektor.
        if (!store.selected && !store.multi.size && store.marked) store.mark(null);
        return;
      }
      if (e.key !== ' ' || e.ctrlKey || e.metaKey || e.altKey) return;
      // Ein Knopf außerhalb der Spur (Inspektor, Seitenleiste) behält seine Leertaste.
      if (target?.closest?.('button, a, [role="button"]') && !el.contains(target)) return;
      const { ws, all } = live.current;
      const id = hover ?? store.marked ?? store.selected;
      const t = id ? ws.task(id) : null;
      if (!t) return;
      e.preventDefault();
      if (e.repeat) return;
      const r = spurStep(ws, all, t, e.shiftKey ? -1 : 1);
      if (r === 'same') return;
      if ('refusal' in r) return store.say(r.refusal);
      const stack = ws.kids(t.id).length > 0;
      void store.runSteps(r.steps, stack ? () => `„${t.title || 'Ohne Titel'}“ abgeschlossen` : null);
    };
    el.addEventListener('mouseover', over);
    el.addEventListener('mouseleave', leave);
    window.addEventListener('keydown', key, true);
    return () => {
      el.removeEventListener('mouseover', over);
      el.removeEventListener('mouseleave', leave);
      window.removeEventListener('keydown', key, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/* ------------------------------------------------------------ Familie (L1, W5, Z8) */

/**
 * Zeigst du 160 ms auf eine Karte, Leiste oder einen Verweis, treten alle Elemente anderer
 * Familien zurück (28 % Deckkraft, entsättigt); weg davon endet es nach 220 ms. Eine Familie
 * ist alles unter derselben obersten Aufgabe (`data-fam`). Immer an (W5), nie beim Ziehen (Z8).
 */
function useSpot(root: RefObject<HTMLElement | null>, sheet: RefObject<HTMLStyleElement | null>): void {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let fam: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const set = (f: string | null): void => {
      fam = f;
      el.classList.toggle('spotting', !!f);
      if (sheet.current) {
        sheet.current.textContent = f
          ? `.spur-view.spotting [data-fam]:not([data-fam="${CSS.escape(f)}"]){opacity:.28;filter:saturate(.3)}`
          : '';
      }
    };
    const over = (e: MouseEvent): void => {
      if (document.body.classList.contains('spur-drag')) return;
      // Die Filterleiste liegt im Entwurf außerhalb der Spalten: dort endet das Leuchten sofort.
      if ((e.target as HTMLElement).closest('.sp-bar')) return off();
      const f = (e.target as HTMLElement).closest<HTMLElement>('[data-fam]')?.dataset['fam'] ?? null;
      clearTimeout(timer);
      if (f === fam) return;
      timer = setTimeout(() => set(f), f ? 160 : 220);
    };
    const off = (): void => {
      clearTimeout(timer);
      set(null);
    };
    el.addEventListener('mouseover', over);
    el.addEventListener('mouseleave', off);
    el.addEventListener('spur-spot-off', off);
    return () => {
      clearTimeout(timer);
      el.removeEventListener('mouseover', over);
      el.removeEventListener('mouseleave', off);
      el.removeEventListener('spur-spot-off', off);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
