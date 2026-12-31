import { useEffect } from 'react';
import { isDone, type Milestone, type Task } from '@shared/model.js';
import { placeLabel } from '@shared/outline.js';
import { allDone } from '@shared/progress.js';
import type { Workspace } from '@shared/workspace.js';
import { imageUrl, type ArchiveEntry, type TrashEntry } from '../api.js';
import { archiveWorkspace, scopeProjectIds, useStore } from '../store.js';
import { BIN_ICON, CHEVRON_DOWN, CHEVRON_RIGHT } from './icons.js';
import { useMenu, type Menu, type MenuItem } from './Menu.js';
import { FILE } from '../file.js';
import { LOCALE, tx } from '../../shared/i18n/index.js';

/* ----------------------------------------------------------------- Archiv */

/**
 * Das Archiv wie im Prototyp (`archiveHtml`): nach Monaten, neueste zuerst,
 * mit Herkunft, aufklappbar bis in die Unteraufgaben. Ausgewähltes öffnet den
 * Inspektor. Die Daten holt der Server seitenweise (PHASE-2.md, Abschnitt 4).
 */
export function ArchiveView() {
  const state = useStore();
  const { archive, archiveFor, archiveQuery, scope, loadArchive, archOpen, setArchOpen, selected, select } =
    state;
  const key = `${scope}|${archiveQuery.trim()}`;
  const menu = useMenu();

  useEffect(() => {
    if (!archive || archiveFor !== key) void loadArchive();
  }, [archive, archiveFor, key, loadArchive]);

  const ws = archiveWorkspace(state);
  const ids: string[] = [];
  useArchiveKeys(ws, ids, menu);

  if (!archive || !ws) return <div className="list" />;
  if (!archive.entries.length) {
    return (
      <div className="list">
        <div className="empty-state">
          {archiveQuery.trim() ? (
            tx('archive.nothingInTheArchiveMatches')
          ) : (
            <>
              {tx('archive.theArchiveIsEmptySend')}{' '}<kbd>A</kbd>{' '}
              {tx('archive.orByDraggingItOnto')}
            </>
          )}
        </div>
      </div>
    );
  }

  const out: React.ReactNode[] = [];
  const several = scopeProjectIds(state).length > 1;
  const pre = (projectId: string): string => (several ? `${ws.project(projectId)?.name ?? ''} · ` : '');

  // Einzeln Archiviertes steht zweimal da – als Eintrag und im Baum darüber –, daher der Pfad im Schlüssel.
  const child = (t: Task, d: number, path: string): void => {
    ids.push(t.id);
    const kids = ws.allKids(t.id);
    const open = !!archOpen[t.id];
    out.push(
      <div
        key={`${path}/${t.id}`}
        data-row={t.id}
        className={`row task-row arch-child ${selected === t.id ? 'sel' : ''} ${allDone(ws, t) ? 'done' : ''}`}
        style={{ '--d': d } as React.CSSProperties}
        onClick={() => select(t.id)}
      >
        <Caret open={open} has={kids.length > 0} onToggle={() => setArchOpen(t.id, !open)} />
        <span className="check static" aria-hidden="true">
          {isDone(t) ? '✓' : ''}
        </span>
        <MarkEmoji ws={ws} task={t} />
        <span className="title">{t.title || <em>{tx('archive.untitled')}</em>}</span>
        {t.archivedAt && <span className="from">{tx('archive.archivedIndividually')}</span>}
      </div>,
    );
    if (open) kids.forEach((k) => child(k, d + 1, `${path}/${t.id}`));
  };

  let month = '';
  for (const e of archive.entries) {
    const x = e.kind === 'milestone' ? ws.milestone(e.id) : ws.task(e.id);
    if (!x) continue;
    const mo = new Date(e.archivedAt).toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' });
    if (mo !== month) {
      month = mo;
      out.push(
        <div key={`mo-${e.id}`} className="sec">
          {mo}
        </div>,
      );
    }
    const isMs = e.kind === 'milestone';
    const open = !!archOpen[e.id];
    const kids = isMs ? msTasks(ws, e.id) : ws.allKids(e.id);
    ids.push(e.id);
    out.push(
      <div
        key={e.id}
        data-row={e.id}
        className={`row arch-row ${isMs ? 'ms-row' : 'task-row'} ${selected === e.id ? 'sel' : ''} ${isMs || allDone(ws, x as Task) ? 'done' : ''}`}
        style={{ '--d': 0 } as React.CSSProperties}
        onClick={() => select(e.id)}
      >
        <Caret open={open} has={kids.length > 0} onToggle={() => setArchOpen(e.id, !open)} />
        {isMs ? (
          <span className="ico ms">◆</span>
        ) : (
          <span className="check static" aria-hidden="true">
            {isDone(x as Task) ? '✓' : ''}
          </span>
        )}
        {!isMs && <MarkEmoji ws={ws} task={x as Task} />}
        <span className="title">{x.title || <em>{tx('archive.untitled')}</em>}</span>
        <span className="from">{pre(e.projectId) + from(ws, e, x)}</span>
        <span className="eta" title={tx('archive.archivedOn', fmtDate(e.archivedAt))}>
          {fmtD(e.archivedAt)}
        </span>
        {!FILE && <span className="row-actions">
          <button
            title={tx('archive.restore')}
            aria-label={tx('archive.restore')}
            onClick={(ev) => {
              ev.stopPropagation();
              void restoreItem(ws, e.id);
            }}
          >
            ↩
          </button>
          <button
            title={tx('archive.moveToTrash')}
            aria-label={tx('archive.moveToTrash')}
            onClick={(ev) => {
              ev.stopPropagation();
              void purgeItem(ws, e.id);
            }}
          >
            ✕
          </button>
        </span>}
      </div>,
    );
    if (open) kids.forEach((k) => child(k, 1, e.id));
  }

  const more = archive.total - archive.entries.length;

  return (
    <>
      <div
        className="list"
        onContextMenu={(ev) => {
          const el = ev.target as HTMLElement;
          const id = el.closest('[data-row]')?.getAttribute('data-row');
          if (!id) return;
          ev.preventDefault();
          menu.openAtPoint(ev.clientX, ev.clientY, archMenu(ws, id));
        }}
      >
        {out}
        {more > 0 && (
          // Der Prototyp hält alles im Speicher; hier kommt das Archiv seitenweise.
          <div className="hint-row">
            <button className="linkish" onClick={() => void loadArchive(true)}>
              {more}{' '}{tx('archive.loadMore')}
            </button>
          </div>
        )}
      </div>
      {menu.node}
    </>
  );
}

/** Die Wurzelaufgaben eines Milestones – auch einzeln archivierte, wie im Prototyp. */
const msTasks = (ws: Workspace, id: string): Task[] =>
  ws.tasks.filter((t) => !t.parentId && t.milestoneId === id).sort((a, b) => a.order - b.order);

/** Woher ein Eintrag kam – `from` im Prototyp. */
function from(ws: Workspace, e: ArchiveEntry, x: Task | Milestone): string {
  if ('planned' in x) return tx('archive.fromTasks', x.planned ? tx('archive.plan') : tx('archive.backlog'), msTasks(ws, x.id).length);
  if (x.parentId) return tx('archive.from', e.parentTitle ?? '?');
  if (x.milestoneId) return tx('common.fromMilestone', e.milestoneTitle ?? '?');
  return tx('archive.fromBacklog', placeLabel(ws, x));
}

function archMenu(ws: Workspace, id: string): MenuItem[] {
  const x = ws.milestone(id) ?? ws.task(id);
  const top = !!x?.archivedAt;
  const open: MenuItem = { label: tx('archive.openDetails'), onSelect: () => useStore.getState().select(id) };
  // By a link the archive is only read.
  if (FILE) return [open];
  return [
    open,
    { label: tx('archive.restore'), kbd: 'A', disabled: !top, onSelect: () => void restoreItem(ws, id) },
    { sep: true },
    {
      label: tx('archive.moveToTrash'),
      kbd: tx('archive.del'),
      danger: true,
      disabled: !top,
      onSelect: () => void purgeItem(ws, id),
    },
    {
      label: tx('archive.deletePermanently'),
      danger: true,
      disabled: !top,
      onSelect: () => void useStore.getState().destroy(kindOf(ws, id), id),
    },
  ];
}

const kindOf = (ws: Workspace, id: string): 'task' | 'milestone' =>
  ws.milestone(id) ? 'milestone' : 'task';

/** Nur der archivierte Eintrag selbst lässt sich zurückholen, nicht was darin liegt. */
function restoreItem(ws: Workspace, id: string): Promise<void> | void {
  const x = ws.milestone(id) ?? ws.task(id);
  if (!x) return;
  if (!x.archivedAt) {
    useStore.getState().say(tx('archive.isInAnArchivedEntry'));
    return;
  }
  return useStore.getState().unarchive(kindOf(ws, id), id);
}

/** Löschen aus dem Archiv: ebenfalls in den Papierkorb. */
function purgeItem(ws: Workspace, id: string): Promise<void> | void {
  const x = ws.milestone(id) ?? ws.task(id);
  if (!x?.archivedAt) return;
  return useStore.getState().remove(kindOf(ws, id), id, tx('archive.movedToTrash'));
}

/**
 * Die Tasten im Archiv (Prototyp, `u.view === 'archive'`): Pfeile wandern,
 * `A` holt zurück, `Entf` legt in den Papierkorb, ←/→ klappen zu und auf.
 */
function useArchiveKeys(ws: Workspace | null, ids: string[], menu: Menu): void {
  const { selected } = useStore();

  useEffect(() => {
    if (!ws) return;
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      const typing =
        !!target &&
        (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable);
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      const inList = !target || target === document.body || !!target.closest('.list');
      if (!inList) return;

      // Die Zeilenfolge füllt sich erst beim Zeichnen – gelesen wird sie beim Tastendruck.
      const list = ids;
      const i = list.indexOf(selected ?? '');
      const go = (id: string | undefined): void => {
        if (!id) return;
        useStore.getState().select(id);
        document.querySelector(`[data-row="${id}"]`)?.scrollIntoView({ block: 'nearest' });
      };
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        go(list[Math.min(list.length - 1, i + 1)] ?? list[0]);
        return;
      }
      if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        go(list[Math.max(0, i - 1)] ?? list[0]);
        return;
      }
      if (!selected || !(ws.milestone(selected) ?? ws.task(selected))) return;

      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        e.preventDefault();
        const r = document.querySelector(`[data-row="${selected}"]`)?.getBoundingClientRect();
        if (r) menu.openAtPoint(r.left + 40, r.bottom, archMenu(ws, selected), true);
      } else if (!FILE && (e.key === 'a' || e.key === 'A')) {
        void restoreItem(ws, selected);
      } else if (!FILE && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        void purgeItem(ws, selected);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        useStore.getState().setArchOpen(selected, e.key === 'ArrowRight');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ws, ids, selected, menu]);
}

/* ------------------------------------------------------------ Papierkorb */

/**
 * Sichtbar wie im Prototyp (`trashInView`): Einträge der gewählten Projekte,
 * gelöschte Projekte selbst und alles aus gelöschten Projekten.
 */
export function trashInView(ws: Workspace, entries: TrashEntry[], projectIds: string[]): TrashEntry[] {
  return entries.filter(
    (e) => e.kind === 'project' || !ws.project(e.projectId) || projectIds.includes(e.projectId ?? ''),
  );
}

export function TrashView({ ws }: { ws: Workspace }) {
  const state = useStore();
  const { trash, trashDays, loadTrash, restoreTrash, purgeTrash } = state;

  useEffect(() => {
    if (!trash) void loadTrash();
  }, [trash, loadTrash]);

  if (!trash) return <div className="list" />;
  const list = trashInView(ws, trash, scopeProjectIds(state)).sort((a, b) =>
    b.deletedAt.localeCompare(a.deletedAt),
  );
  if (!list.length) {
    return (
      <div className="list">
        <div className="empty-state">{tx('archive.theTrashIsEmpty')}</div>
      </div>
    );
  }

  return (
    <div className="list">
      {list.map((e) => {
        const ago = Math.floor((Date.now() - new Date(e.deletedAt).getTime()) / 864e5);
        const left = Math.max(0, trashDays - ago);
        const subs = e.kind === 'task' ? e.taskCount - 1 : e.taskCount;
        const where =
          e.kind === 'project'
            ? tx('archive.projectMilestones', e.milestoneCount)
            : e.imageId
              ? tx('archive.imageTheDataIsGone')
              : e.where;
        const extra = [
          subs
            ? `${subs} ${e.kind === 'task' ? tx('archive.subtask', subs === 1 ? '' : 's') : tx('archive.task', subs === 1 ? '' : 's')}`
            : '',
          e.noteCount ? tx('archive.pages', e.noteCount, e.noteCount === 1 ? '' : 's') : '',
          e.drawingCount ? tx('archive.drawing', e.drawingCount, e.drawingCount === 1 ? '' : 's') : '',
        ]
          .filter(Boolean)
          .join(' · ');
        const pre =
          e.kind !== 'project' && scopeProjectIds(state).length > 1
            ? `${ws.project(e.projectId)?.name || tx('archive.deletedProject')} · `
            : '';
        return (
          <div key={e.id} className="row trash-row" style={{ '--d': 0 } as React.CSSProperties}>
            {e.kind === 'project' ? (
              <span className="dot" style={{ background: e.color ?? undefined }} />
            ) : e.imageId ? (
              // Bei einem Bild sagt die Vorschau mehr als jedes Symbol.
              <img className="trash-thumb" src={imageUrl(e.imageId, 'klein')} alt="" />
            ) : (
              <span className={`ico ${e.kind === 'milestone' ? 'ms' : ''}`}>
                {e.kind === 'milestone' ? '◆' : '·'}
              </span>
            )}
            <span className="title">{e.title || <em>{tx('archive.untitled')}</em>}</span>
            <span className="from">
              {pre}
              {where}
              {extra ? tx('archive.suffixIncl', extra) : ''}
            </span>
            <span className={`eta ${left <= 3 ? 'late' : ''}`} title={tx('archive.deletedOn', fmtDate(e.deletedAt))}>
              {ago ? tx('archive.ago', ago, ago === 1 ? tx('archive.day') : tx('archive.days')) : tx('archive.today')}{' '}{tx('archive.text')}{' '}{left}{' '}
              {left === 1 ? tx('archive.dayLeft') : tx('archive.daysLeft')}
            </span>
            <button className="btn tiny" onClick={() => void restoreTrash(e.id)}>
              {tx('archive.restore')}
            </button>
            <button
              className="icon-btn"
              title={tx('archive.deletePermanently')}
              aria-label={tx('archive.deletePermanently')}
              onClick={() => void purgeTrash(e.id)}
            >
              ✕
            </button>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------- Kopfleisten */

/** Über dem Archiv: die Suche und der Hinweis auf die Tasten. */
export function ArchiveBar() {
  const { archiveQuery, setArchiveQuery } = useStore();
  return (
    <div className="toolbar">
      <label className="ctl" htmlFor="f-arch">
        {tx('archive.search')}
        <input
          type="search"
          id="f-arch"
          value={archiveQuery}
          placeholder={tx('archive.title')}
          autoComplete="off"
          onChange={(e) => setArchiveQuery(e.target.value)}
        />
      </label>
      <span className="spacer" />
      <span className="sum">
        {tx('archive.restoreWith')}{' '}<kbd>A</kbd>{' '}{tx('archive.orRightClick')}
      </span>
    </div>
  );
}

/** Über dem Papierkorb: Frist und „Papierkorb leeren“ mit Rückfrage. */
export function TrashBar({ ws }: { ws: Workspace }) {
  const state = useStore();
  const { trash, trashDays, trashConfirm, setTrashConfirm, emptyTrash } = state;
  const inView = trash ? trashInView(ws, trash, scopeProjectIds(state)) : [];
  const n = inView.length;
  const bilder = inView.filter((e) => e.imageId).length;
  return (
    <div className="toolbar">
      <b className="trash-title">{tx('archive.entries', n, n === 1 ? tx('store.entry') : tx('store.entries'))}</b>
      <span className="sum">{tx('archive.entriesArePermanentlyRemoved')}{' '}{trashDays}{' '}{tx('archive.daysAfterDeletion')}</span>
      <span className="spacer" />
      {n > 0 &&
        (trashConfirm ? (
          <>
            <span className="sum">
              {tx('archive.permanentlyDeleteAll')}{' '}{n}{' '}{tx('archive.text2')}
              {/* Bei Bildern fallen die Daten mit – das lässt sich nicht zurücknehmen. */}
              {bilder > 0 && tx('archive.goneForGoodAfterwards', bilder === 1 ? tx('archive.theImageIs') : tx('archive.theImagesAre', bilder))}
            </span>
            <button className="btn ghost" onClick={() => setTrashConfirm(false)}>
              {tx('archive.cancel')}
            </button>
            <button className="btn danger-solid" onClick={() => void emptyTrash(inView.map((e) => e.id))}>
              {tx('archive.yesDeletePermanently')}
            </button>
          </>
        ) : (
          <button className="btn danger-solid" onClick={() => setTrashConfirm(true)}>
            {BIN_ICON} {tx('archive.emptyTrash')}
          </button>
        ))}
    </div>
  );
}

/* ---------------------------------------------------------------- Teile */

function Caret({ open, has, onToggle }: { open: boolean; has: boolean; onToggle: () => void }) {
  if (!has) return <span className="caret" />;
  return (
    <button
      className="caret"
      aria-label={open ? tx('archive.collapse') : tx('archive.expand')}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      {open ? CHEVRON_DOWN : CHEVRON_RIGHT}
    </button>
  );
}

/** `markHtml` im Prototyp: nur eine eigene Markierung, keine Standard-Markierung. */
function MarkEmoji({ ws, task }: { ws: Workspace; task: Task }) {
  const mark = ws.mark(task.markId);
  return mark ? (
    <span className="mk-emoji" title={mark.name}>
      {mark.emoji}
    </span>
  ) : null;
}

const fmtDate = (iso: string): string =>
  new Date(iso).toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric' });

const fmtD = (iso: string): string =>
  new Date(iso).toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit' });
