import { useEffect, useRef, useState } from 'react';
import { inheritedBlock, ownBlockers } from '@shared/blocking.js';
import { checklist } from '@shared/checklist.js';
import { effectiveTags, inheritedTagLabel } from '@shared/inherit.js';
import { isDone, type Status, type Task } from '@shared/model.js';
import { implicitStatus, implicitWhy, ownImplicit } from '@shared/parentStatus.js';
import { doneCount, progressPct, total } from '@shared/progress.js';
import type { Workspace } from '@shared/workspace.js';
import { drawingsOf } from '../api.js';
import { collapsedOf, mayAskAi, useStore } from '../store.js';
import { tagHue } from './colors.js';
import { dragSource, dropTarget, useDragging, useZone } from './dnd.js';
import { addChild, indent, outdent } from './actions.js';
import { cellMenu, type CellKind } from './cellMenu.js';
import { useDictation } from './dictation.js';
import { LangChip } from './LangChip.js';
import {
  AI_ICON,
  CHECK_ICON,
  CHEVRON_DOWN,
  CHEVRON_RIGHT,
  DEFAULT_MARK,
  DOC_ICON,
  DRAW_ICON,
  LOCK_ICON,
  PrioIcon,
  statusMark,
  STATUS_LABEL,
  TOOL_ICON,
} from './icons.js';
import type { Menu } from './Menu.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * Die Zeilen der Liste, Aufbau wie im Prototyp: links die festen Spalten
 * (Markierung, Priorität), dann der eingerückte Baum, danach die Labels
 * und rechts der Zähler mit Fortschrittsbalken.
 */
export function TaskRow({
  ws,
  task,
  depth,
  doc = false,
  menu,
  fixed = false,
  compact = false,
  noEdit = false,
}: {
  ws: Workspace;
  task: Task;
  depth: number;
  doc?: boolean;
  /** Das Menü der Liste – die Zellen öffnen darin ihre Auswahl. */
  menu?: Menu;
  /** Karten: die Wurzel im Baum des Inspektors lässt sich nicht zuklappen. */
  fixed?: boolean;
  /** Baum im Inspektor: ohne Labels, damit der Titel Platz hat. */
  compact?: boolean;
  /**
   * Die Zeile steht zugleich in der Liste und wird dort bearbeitet. Zwei
   * Eingabefelder für denselben Titel nähmen sich den Fokus weg – das
   * verlassene hielte sich für leer abgebrochen und verwürfe die neue Aufgabe.
   */
  noEdit?: boolean;
}) {
  const { selected, select, toggle, editing, multi, toggleMulti, rangeMulti, clearMulti } = useStore();
  const collapsed = useStore(collapsedOf);
  const kids = ws.kids(task.id);
  const open = !collapsed[task.id];
  const mark = ws.mark(task.markId);
  const target = { type: 'task', task } as const;
  const zone = useZone(target);
  const dragging = useDragging(task.id);
  const tot = total(ws, task);
  const done = doneCount(ws, task);
  const cl = checklist(task.desc);
  // Zähler und Balken zählen erledigt Archiviertes mit (siehe `countedKids`).
  const counted = ws.countedKids(task.id).length;
  const showBar = counted > 0 || cl.total > 0;

  // Klick auf eine Zelle öffnet ihr Menü darunter, statt die Zeile auszuwählen.
  const cell =
    (kind: CellKind) =>
    (e: React.MouseEvent<HTMLElement>): void => {
      e.stopPropagation();
      menu?.openAt(e.currentTarget, cellMenu(kind, task.id));
    };

  // Was die Unteraufgaben am Elternteil zeigen: in Arbeit, blockiert, unklar.
  const implicit = implicitStatus(ws, task);

  return (
    <div
      data-row={task.id}
      className={[
        'row task-row',
        doc ? 'doc-row' : 'prio-left',
        multi.has(task.id) ? 'multi' : '',
        selected === task.id && !multi.size ? 'sel' : '',
        isDone(task) ? 'done' : '',
        kids.length ? 'has-kids' : '',
        dragging ? 'dragging' : '',
        zone ? `dz-${zone}` : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={{ '--d': depth } as React.CSSProperties}
      onClick={(e) => {
        // Strg wählt einzeln dazu, Umschalt den Bereich – sonst gilt nur diese Zeile.
        if (e.ctrlKey || e.metaKey) toggleMulti(task.id);
        else if (e.shiftKey) rangeMulti(task.id);
        else {
          clearMulti();
          select(task.id);
        }
      }}
      {...dragSource('task', task.id, !editing)}
      {...dropTarget(target)}
    >
      {doc ? (
        <>
          <Caret open={open} hasKids={kids.length > 0} onToggle={() => toggle(task.id)} />
          <span className="doc-ico">{DOC_ICON}</span>
          {mark && (
            <span className="mk-emoji" title={mark.name}>
              {mark.emoji}
            </span>
          )}
        </>
      ) : (
        <>
          <span
            className="mark-gut cell"
            role="button"
            tabIndex={-1}
            title={tx('rows.clickToChange', mark ? mark.name : tx('rows.taskNoMarkOfIts'))}
            onClick={cell('mark')}
          >
            <span className={`mk-emoji ${mark ? '' : 'mk-default'}`}>
              {mark ? mark.emoji : DEFAULT_MARK.emoji}
            </span>
          </span>
          <span className="prio-gut cell" role="button" tabIndex={-1} onClick={cell('prio')}>
            <PrioIcon prio={task.prio} cell />
          </span>
          <Caret open={open} hasKids={kids.length > 0 && !fixed} onToggle={() => toggle(task.id)} />
          <StatusDot task={task} implicit={implicit} />
        </>
      )}

      {editing === task.id && !noEdit ? (
        <TitleEdit kind="task" id={task.id} title={task.title} />
      ) : (
        <span className="title" onDoubleClick={() => useStore.getState().edit(task.id)}>
          {task.title || <em>{doc ? tx('rows.newPage') : tx('rows.untitled')}</em>}
        </span>
      )}

      <ChecklistBadge desc={task.desc} />
      <DrawingBadge ownerId={task.id} />
      {!doc && <LockBadge ws={ws} task={task} />}

      {!compact && <TagCell ws={ws} task={task} onClick={cell('tags')} />}

      <span className="meta">
        {doc ? (
          <span className="pts" title={tx('rows.subpages', kids.length)}>
            {kids.length || ''}
          </span>
        ) : (
          <>
            <span className="pts sum" title={tx('rows.ofTasksDone', done, tot)}>
              {counted ? `${done}/${tot}` : ''}
            </span>
            <span
              className={`bar ${showBar ? '' : 'empty'}`}
              {...(showBar
                ? {
                    title: `${tx('common.countDone', `${progressPct(ws, task)} %`)}${cl.total ? tx('rows.inclChecklist') : ''}`,
                  }
                : {})}
            >
              {showBar && <i style={{ width: `${progressPct(ws, task)}%` }} />}
            </span>
          </>
        )}
      </span>
    </div>
  );
}

/** Abschnittsüberschrift im Backlog, rechts daneben die passende Handlung. */
export function SectionRow({ title, action }: { title: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="sec">
      {title}
      {action}
    </div>
  );
}

/* ---------------------------------------------------------------- Teile */

function Caret({
  open,
  hasKids,
  onToggle,
}: {
  open: boolean;
  hasKids: boolean;
  onToggle: () => void;
}) {
  if (!hasKids) return <span className="caret" />;
  return (
    <button
      className="caret"
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      aria-label={open ? tx('rows.collapse') : tx('rows.expand')}
    >
      {open ? CHEVRON_DOWN : CHEVRON_RIGHT}
    </button>
  );
}

/**
 * Statuspunkt; ein von den Unteraufgaben geerbter Status erscheint gestrichelt.
 * „Unklar“ und „Blockiert“ aus der eigenen Beschreibung sind der eigene Status und bleiben durchgezogen.
 */
export function StatusDot({ task, implicit }: { task: Task; implicit: Status | null }) {
  const shown = implicit ?? task.status;
  const why = implicitWhy(task, implicit);
  const inherited = implicit && !ownImplicit(task, implicit);
  const label = why ? `${STATUS_LABEL[task.status]} · ${why}` : STATUS_LABEL[task.status];
  return (
    <span
      className={`check status-dot st-${shown} ${inherited ? `implicit implicit-${implicit}` : ''}`}
      role="img"
      title={tx('rows.spaceNextStatusWithShift', label)}
      aria-label={tx('rows.status', STATUS_LABEL[task.status], why ? `, ${why}` : '')}
    >
      {statusMark(shown)}
    </span>
  );
}

/** Checklisten in der Beschreibung zählen mit – als kleines Kästchen mit Zahl. */
export function ChecklistBadge({ desc }: { desc: string }) {
  const c = checklist(desc);
  if (!c.total) return null;
  return (
    <span
      className={`cl-count ${c.done === c.total ? 'full' : ''}`}
      title={tx('rows.checklistInTheDescriptionOf', c.done, c.total)}
    >
      {CHECK_ICON}
      {c.done}/{c.total}
    </span>
  );
}

/** Zeigt an, dass an der Aufgabe oder dem Milestone eine Zeichnung hängt. */
export function DrawingBadge({ ownerId }: { ownerId: string }) {
  const { boot, openDrawing } = useStore();
  const drawings = drawingsOf(boot?.drawings, ownerId);
  const first = drawings[0];
  if (!first) return null;
  const names = drawings.map((d) => d.name).join(', ');
  // Wie im Prototyp öffnet das Abzeichen die (erste) Zeichnung direkt.
  return (
    <button
      className="draw-badge"
      title={
        drawings.length === 1
          ? tx('rows.openDrawing', first.name)
          : tx('rows.drawingsOpens', drawings.length, names, first.name)
      }
      aria-label={tx('rows.openDrawing2')}
      onClick={(e) => {
        e.stopPropagation();
        openDrawing({
          owner: first.taskId ? { kind: 'task', id: first.taskId } : { kind: 'milestone', id: ownerId },
          id: first.id,
        });
      }}
    >
      {DRAW_ICON}
      {drawings.length > 1 ? drawings.length : ''}
    </button>
  );
}

/** Schloss, wenn die Aufgabe blockiert ist – eigene und geerbte Gründe im Titel. */
export function LockBadge({ ws, task }: { ws: Workspace; task: Task }) {
  const own = ownBlockers(ws, task);
  const inherited = inheritedBlock(ws, task);
  const reasons = [
    own.length ? tx('rows.blockedBy', own.map((b) => b.title).join(', ')) : '',
    ...inherited.deps.map((x) => tx('rows.inheritedFrom', x.via.title, x.blocker.title)),
    inherited.statusVia ? tx('rows.isBlocked', inherited.statusVia.title) : '',
  ].filter(Boolean);

  if (!reasons.length) return null;
  return (
    <span className={`lock ${own.length ? '' : 'inherited'}`} title={reasons.join('\n')}>
      {LOCK_ICON}
    </span>
  );
}

type CellClick = (e: React.MouseEvent<HTMLElement>) => void;

/** Eigene Spalte: Labels, die aus Unteraufgaben stammen, stehen blass dahinter. */
function TagCell({ ws, task, onClick }: { ws: Workspace; task: Task; onClick: CellClick }) {
  const tags = effectiveTags(ws, task);
  return (
    <span
      className="tags cell"
      role="button"
      tabIndex={-1}
      title={
        tags.extra.length
          ? tx('rows.fadedLabelsComeFromThe')
          : tx('rows.changeLabels')
      }
      onClick={onClick}
    >
      {!tags.own.length && !tags.extra.length && <span className="cell-empty">{tx('rows.label')}</span>}
      {tags.own.map((tag) => (
        <span key={tag} className="tag" style={tagStyle(tag)}>
          {tag}
        </span>
      ))}
      {tags.extra.map((x) => (
        <span
          key={x.tag}
          className="tag inherited-val"
          style={tagStyle(x.tag)}
          title={inheritedTagLabel(x)}
        >
          {x.tag}
        </span>
      ))}
    </span>
  );
}

/**
 * Titel direkt in der Zeile bearbeiten – Tasten wie im Prototyp (`edit-title`):
 * `Enter` bestätigt nur – anders als im Prototyp legt es keine nächste Aufgabe
 * an, die Aufgabe bleibt im Inspektor offen –, `⇧ Enter` legt eine
 * Unteraufgabe an, `Tab`/`⇧ Tab` rückt beim Tippen ein und aus, `Escape` verwirft.
 * Eine eben angelegte Zeile, die leer bleibt oder abgebrochen wird, verschwindet.
 *
 * Beim Anlegen eines Tasks ist das Feld mehrzeilig (Wunsch des Nutzers):
 * `Strg+Enter` bricht die Zeile um, die erste Zeile wird der Titel, der Rest
 * die Beschreibung.
 */

/** Erste Zeile mit Text: der Titel; alles danach: die Beschreibung. */
function splitTitle(value: string): { title: string; desc: string } {
  const lines = value.split('\n');
  const at = lines.findIndex((l) => l.trim());
  if (at < 0) return { title: '', desc: '' };
  return { title: lines[at]!.trim(), desc: lines.slice(at + 1).join('\n').trim() };
}

/** Ein mehrzeiliges Feld wächst mit seinem Text. */
function fit(el: HTMLInputElement | HTMLTextAreaElement | null): void {
  if (!(el instanceof HTMLTextAreaElement)) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}
export function TitleEdit({
  kind,
  id,
  title,
  boxed = false,
}: {
  kind: 'task' | 'group' | 'milestone';
  id: string;
  title: string;
  /**
   * Stapelliste (Plan, Backlog): das Feld steht als Kasten mit „DE“ und Mikrofon da –
   * auch beim Umbenennen (Entscheidung W4 b); „In Godot verfeinern“ nur beim Anlegen.
   */
  boxed?: boolean;
}) {
  const ref = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  // Nach Enter, Escape oder Tab kommt noch ein Blur hinterher – der darf nichts mehr tun.
  const closed = useRef(false);
  // Beim Anlegen eines Tasks gibt es Diktat und „In Godot verfeinern“ gleich mit
  // (Wunsch des Nutzers) – beim Umbenennen nicht.
  const [fresh] = useState(() => kind === 'task' && useStore.getState().editingNew);
  const godot = useStore((s) => {
    if (!fresh) return undefined;
    const projectId = s.boot?.tasks.find((t) => t.id === id)?.projectId;
    return s.addons.find((a) => a.projectId === projectId);
  });
  const canAsk = useStore((s) => fresh && mayAskAi(s, s.boot?.tasks.find((t) => t.id === id)?.projectId));
  const dictation = useDictation((heard) => {
    const el = ref.current;
    if (!el) return;
    const at = el.selectionStart ?? el.value.length;
    const before = el.value.slice(0, at);
    const add = (before && !/s$/.test(before) ? ' ' : '') + heard;
    el.value = before + add + el.value.slice(el.selectionEnd ?? at);
    el.setSelectionRange(at + add.length, at + add.length);
    fit(el);
  });

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  /** Beendet die Bearbeitung; gibt den Titel zurück, der danach gilt (leer = keiner). */
  const finish = async (value: string, cancel = false): Promise<string> => {
    if (closed.current) return '';
    closed.current = true;
    const store = useStore.getState();
    const { title: next, desc } = splitTitle(value);
    const isNew = store.editingNew;
    store.edit(null);
    if (isNew && (cancel || !next)) {
      await store.discard(kind, id);
      return '';
    }
    // Ein geleertes Feld lässt den alten Titel stehen, wie im Prototyp.
    if (!cancel && next && (next !== title || desc)) {
      await store.patch(kind, id, { title: next, ...(desc ? { desc } : {}) });
    }
    return cancel || !next ? title : next;
  };

  const next = async (child: boolean, value: string): Promise<void> => {
    // Enter bestätigt nur: die Aufgabe bleibt ausgewählt und im Inspektor offen,
    // statt gleich die nächste anzulegen (Wunsch des Nutzers). Der Fokus geht an
    // die Liste zurück: noch ein Enter legt dann die nächste an.
    const kept = await finish(value);
    const ws = useStore.getState().ws;
    const t = ws?.task(id);
    if (kind !== 'task' || !kept || !ws || !t || !child) return;
    await addChild(t);
  };

  /** Anlegen und gleich an Godot schicken – wie Enter, nur mit Auftrag hinterher. */
  const refine = async (value: string): Promise<void> => {
    dictation.stop();
    const kept = await finish(value);
    if (kept && godot) await useStore.getState().refineInGodot(id);
  };

  /** Keeps the task and asks the AI for its description. */
  const ask = async (el: HTMLElement): Promise<void> => {
    dictation.stop();
    const { left, top, bottom } = el.getBoundingClientRect();
    if (await finish(ref.current?.value ?? '')) useStore.setState({ asksAi: { kind: 'task', id, about: 'desc', place: { left, top, bottom } } });
  };

  const shift = async (out: boolean, value: string): Promise<void> => {
    closed.current = true;
    const store = useStore.getState();
    const { title: text, desc } = splitTitle(value);
    if (text && (text !== title || desc)) await store.patch('task', id, { title: text, ...(desc ? { desc } : {}) });
    const ws = useStore.getState().ws;
    const t = ws?.task(id);
    if (ws && t) await (out ? outdent(ws, t) : indent(ws, t));
    // Weiter tippen an der neuen Stelle; die Zeile gilt jetzt nicht mehr als neu.
    useStore.getState().edit(id);
    closed.current = false;
    ref.current?.focus();
  };

  const props = {
    className: boxed ? 'title-edit tedit' : 'title-edit',
    defaultValue: title,
    'aria-label': tx('rows.name'),
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
    onBlur: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      dictation.stop();
      void finish(e.target.value);
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const value = e.currentTarget.value;
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && fresh) {
        // Zeilenumbruch: was nach der ersten Zeile kommt, wird die Beschreibung.
        e.preventDefault();
        const el = e.currentTarget;
        el.setRangeText('\n', el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, 'end');
        fit(el);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        void next(e.shiftKey, value);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        void finish(value, true);
      } else if (e.key === 'Tab' && kind === 'task') {
        e.preventDefault();
        void shift(e.shiftKey, value);
      }
    },
  };
  const input = fresh ? (
    <textarea
      ref={(el) => {
        ref.current = el;
      }}
      rows={1}
      onInput={(e) => fit(e.currentTarget)}
      {...props}
    />
  ) : (
    <input
      ref={(el) => {
        ref.current = el;
      }}
      {...props}
    />
  );
  if (!boxed && (!fresh || (!dictation.supported && !godot && !canAsk))) return input;
  const dictate = dictation.supported && (fresh || boxed);

  // Die Knöpfe nehmen dem Feld den Fokus nicht – sonst wäre die Bearbeitung vorbei.
  return (
    <span
      className={boxed ? 'title-edit-wrap tedit-w' : 'title-edit-wrap'}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.target !== ref.current && e.preventDefault()}
    >
      {input}
      {dictate && <LangChip />}
      {dictate && (
        <button
          type="button"
          className={`d-tool ${dictation.active ? 'on' : ''}`}
          title={dictation.active ? tx('rows.stopDictating') : tx('rows.dictateClickOrHold')}
          aria-label={dictation.active ? tx('rows.stopDictating') : tx('rows.dictate')}
          aria-pressed={dictation.active}
          {...dictation.press}
        >
          {TOOL_ICON.mic}
        </button>
      )}
      {canAsk && (
        <button type="button" className="title-edit-ai" title={tx('ai.createAndAsk')} onClick={(e) => void ask(e.currentTarget)}>
          {AI_ICON}
          {tx('ai.ask')}
        </button>
      )}
      {godot && (
        <button
          type="button"
          className="title-edit-ai"
          title={tx('rows.createAndSendTo', godot.name)}
          onClick={() => void refine(ref.current?.value ?? '')}
        >
          {AI_ICON}
          {tx('rows.refineInGodot')}
        </button>
      )}
    </span>
  );
}

/** Dieselbe Farbableitung wie im Prototyp: gleicher Name, gleicher Farbton. */
export function tagStyle(tag: string): React.CSSProperties {
  return { '--h': tagHue(tag) } as React.CSSProperties;
}
