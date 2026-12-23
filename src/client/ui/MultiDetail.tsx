import { useEffect, useRef, useState } from 'react';
import type { Task } from '@shared/model.js';
import { placeLabel } from '@shared/outline.js';
import { implicitStatus } from '@shared/parentStatus.js';
import type { Workspace } from '@shared/workspace.js';
import { useStore } from '../store.js';
import { PrioIcon } from './icons.js';
import { markdownHtml } from './markdown.js';
import { dressCode } from '../design/editor/codeBlocks.js';
import { focusAtEnd, useSmartEditor } from './editor.js';
import { refClick, useRefResolver } from './refs.js';
import { ChecklistBadge, StatusDot } from './rows.js';
import { Hierarchy } from './Cards.js';
import { useMenu } from './Menu.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * Der Inspektor bei einer Mehrfachauswahl: eine Karte je Aufgabe mit ihrer
 * Beschreibung. Aus dem Prototyp – gedacht zum Vergleichen und zum Kopieren
 * von Text zwischen Aufgaben, deshalb sind die Beschreibungen hier alle offen.
 */
export function MultiDetail({ ws }: { ws: Workspace }) {
  const { multi, visible, clearMulti, select, anchor, selected } = useStore();
  const menu = useMenu();
  const order = (id: string): number => {
    const i = visible.indexOf(id);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const tasks = [...multi]
    .sort((a, b) => order(a) - order(b))
    .map((id) => ws.task(id))
    .filter((t): t is Task => !!t);

  return (
    <aside className="detail">
      <div className="d-top">
        <div className="crumbs">
          <b className="multi-head">{tasks.length}{' '}{tx('multiDetail.tasksSelected')}</b>
        </div>
        <button
          className="icon-btn"
          title={tx('multiDetail.clearSelectionEsc')}
          aria-label={tx('multiDetail.clearSelection')}
          onClick={clearMulti}
        >
          ✕
        </button>
      </div>
      {/* Karten: der Baum bleibt stehen, auch wenn darin mehrere ausgewählt sind. */}
      <Hierarchy ws={ws} id={anchor ?? selected} menu={menu} />
      {menu.node}

      <p className="hint multi-hint">
        {tx('multiDetail.selectAndCopyTextThen')}
      </p>

      {tasks.map((t) => (
        <Card
          key={t.id}
          ws={ws}
          task={t}
          onOpen={() => {
            clearMulti();
            select(t.id);
          }}
        />
      ))}
    </aside>
  );
}

function Card({ ws, task, onOpen }: { ws: Workspace; task: Task; onOpen: () => void }) {
  const patch = useStore((s) => s.patch);
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const resolve = useRefResolver();
  const picker = useSmartEditor(ws, ref, { projectId: task.projectId, self: task.id });

  useEffect(() => {
    if (editing) focusAtEnd(ref.current);
  }, [editing]);

  const implicit = implicitStatus(ws, task);

  const commit = (text: string): void => {
    setEditing(false);
    if (text !== task.desc) void patch('task', task.id, { desc: text });
  };

  return (
    <article className="mcard">
      <header className="mcard-h">
        <StatusDot task={task} implicit={implicit} />
        {ws.mark(task.markId) && (
          <span className="mk-emoji" title={ws.mark(task.markId)?.name}>
            {ws.mark(task.markId)?.emoji}
          </span>
        )}
        <button className="mcard-title" title={tx('multiDetail.openOnlyThisTask')} onClick={onOpen}>
          {task.title || <em>{tx('multiDetail.untitled')}</em>}
        </button>
        <PrioIcon prio={task.prio} />
        <ChecklistBadge desc={task.desc} />
        <span className="mcard-where">{whereShort(ws, task)}</span>
      </header>

      {editing && picker.node}
      {editing ? (
        <textarea
          ref={ref}
          className="mcard-desc"
          spellCheck
          placeholder={tx('multiDetail.markdown')}
          aria-label={tx('multiDetail.descriptionOf', task.title)}
          defaultValue={task.desc}
          onInput={picker.onInput}
          onSelect={picker.onSelect}
          onBlur={(e) => {
            picker.onBlur();
            commit(e.currentTarget.value);
          }}
          onKeyDown={(e) => {
            if (picker.onKeyDown(e)) return;
            if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
              e.preventDefault();
              commit(e.currentTarget.value);
            }
          }}
        />
      ) : (
        <div
          className="mcard-md md"
          role="button"
          tabIndex={0}
          title={tx('multiDetail.clickToEditSelectText')}
          aria-label={tx('multiDetail.editDescriptionOf', task.title)}
          onClick={(e) => {
            if (refClick(e) || (e.target as HTMLElement).closest('a[href], button')) return;
            setEditing(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.target === e.currentTarget) setEditing(true);
          }}
          ref={(el) => {
            if (el) dressCode(el);
          }}
          {...(task.desc
            ? { dangerouslySetInnerHTML: { __html: markdownHtml(task.desc, resolve) } }
            : {
                children: (
                  <p className="hint mcard-empty">{tx('multiDetail.noDescriptionClickToWrite')}</p>
                ),
              })}
        />
      )}
    </article>
  );
}

/** Wo die Aufgabe liegt – kurz, ohne den Zusatz hinter dem Mittelpunkt. */
function whereShort(ws: Workspace, t: Task): string {
  if (t.parentId) return tx('multiDetail.under', ws.task(t.parentId)?.title ?? '');
  const ms = ws.milestone(t.milestoneId);
  if (ms) return `◆ ${ms.title}`;
  if (t.doc) return tx('multiDetail.documentation');
  return placeLabel(ws, t);
}
