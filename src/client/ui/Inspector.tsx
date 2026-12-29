import { ProjectMark } from './ProjectMark.js';
import { Part } from './Part.js';
import { lazy, useEffect, useRef, useState } from 'react';
import { DETACHED, openDetached } from '../detached.js';
import { ownBlocked, removeBlockNote } from '@shared/blockNotes.js';
import { dependsOn, inheritedBlock } from '@shared/blocking.js';
import { checklist, checklistItems, convertibleItems, headingSections } from '@shared/checklist.js';
import { effectiveTags, inheritedTagLabel } from '@shared/inherit.js';
import { isArchived, isDone, type Milestone, type SetStatus, type Status, type Task } from '@shared/model.js';
import { numbered, sectionRows } from '@shared/design.js';
import { placeLabel } from '@shared/outline.js';
import { answerQuestion, hasOpenQuestion, questions, removeQuestion } from '@shared/questions.js';
import {
  allDone,
  doneCount,
  milestoneDone,
  milestoneStats,
  statusSegments,
  total,
} from '@shared/progress.js';
import { releaseLabel } from '@shared/release.js';
import { schedule } from '@shared/schedule.js';
import type { Workspace } from '@shared/workspace.js';
import { drawingsOf, imageMarkdown } from '../api.js';
import { Editable } from '../design/Editable.js';
import { useLivePage, useOthers } from '../live.js';
import { collapsedOf, mayAskAi, showsPreviews, shownNote, useStore } from '../store.js';
import { noteTitle } from './NotesNav.js';
import { PagesOf } from './PageLinks.js';
import { PeopleInPane } from './People.js';
import { Burnup } from './Burnup.js';
import { cellMenu } from './cellMenu.js';
import { CoverRow, Hierarchy, InspectorCover } from './Cards.js';
import { tagHue } from './colors.js';
import { dropTarget, useDrag, useZone } from './dnd.js';
import { DrawingEmbed, useDrawings } from './Drawings.js';
import {
  DEFAULT_MARK,
  DOC_ICON,
  MS_STATUS,
  PRIO_LABEL,
  PrioIcon,
  SegBar,
  STATUS_LABEL,
  StatusIcon,
  AI_ICON,
  CHEVRON_DOWN,
  CHEVRON_RIGHT,
  TOOL_ICON,
  WINDOW_ICON,
} from './icons.js';
import {
  appendMarkdown,
  hasFiles,
  insertAtCursor,
  refreshGallery,
  useFileOver,
  useUpload,
} from './imageDrop.js';
import { imagesIn } from './imageFile.js';
import { markdownParts, blockClick, checkboxClick, questionClick, subtaskClick } from './markdown.js';
import { focusAtEnd, insertCommand, useSmartEditor } from './editor.js';
import { replaceText } from './caretMenu.js';
import { useDictation } from './dictation.js';
import { dressLinks } from './LinkCard.js';
import { fillPreviews } from './previews.js';
import { LangChip } from './LangChip.js';
import { refClick, useRefResolver } from './refs.js';
import { dressCode } from '../design/editor/codeBlocks.js';
import { docMenu, markSub, milestoneMenu, releaseSub, taskMenu } from './rowMenu.js';
import { ReleaseDetail } from './Releases.js';
import { type MenuItem, PropButton, useMenu } from './Menu.js';
import { LOCALE, tx } from '../../shared/i18n/index.js';

/**
 * Ob der Inhalt bearbeitet wird – „question“: mit einer neuen Frage-Zeile
 * (Status „Unklar“), „blocked“: mit einem neuen Blockiert-Block.
 */
type Editing = boolean | 'title' | 'question' | 'blocked';

const LiveText = lazy(() => import('../design/LiveText.js'));

/** Fortschrittskette links, Sonderstatus rechts – zusammen eine Auswahl. */
const PROGRESS_CHAIN: Status[] = ['open', 'ready', 'progress', 'done'];
const SPECIAL: Status[] = ['unclear', 'blocked'];
const MS_KEYS: Status[] = ['open', 'progress', 'done'];

/**
 * Der Inspektor, Aufbau wie im Prototyp: oben der Pfad, darunter ein Raster
 * aus beschrifteten Werten, dann der Inhalt (Titel und Markdown in einem
 * Feld), die Abhängigkeiten und die Hierarchie.
 */
export function Inspector({ ws, id }: { ws: Workspace; id: string }) {
  const task = ws.task(id);
  const milestone = ws.milestone(id);
  const select = useStore((s) => s.select);
  const menu = useMenu();

  // Der Inhalt wird als Ganzes bearbeitet – beim Wechsel des Objekts zurück.
  // „question“ und „blocked“ öffnen den Editor mit einer neuen Frage oder einem Blockiert-Block.
  const [editing, setEditing] = useState<Editing>(false);
  useEffect(() => setEditing(false), [id]);

  // Fehlt einer Zeichnung das Bild für Godot (etwa nach dem Archiv), entsteht
  // es beim Öffnen im Hintergrund neu – nur für Aktives, nicht in der Archivansicht.
  const drawings = useStore((s) => s.boot?.drawings);
  useEffect(() => {
    const live = useStore.getState().ws;
    if (!live?.task(id) && !live?.milestone(id)) return;
    const missing = drawingsOf(drawings, id).filter((d) => !d.preview);
    if (missing.length) void fillPreviews(missing);
  }, [id, drawings]);

  if (!task && !milestone) {
    // Ein Release – sein Kopf im Plan öffnet es hier (Wunsch des Nutzers, 20.12.2026).
    const release = ws.release(id);
    if (!release) return null;
    return (
      <aside className="detail">
        <div className="d-top">
          <span className="kind rel-kind">{tx('inspector.release')}</span>
          <PeopleInPane />
          <button className="icon-btn" onClick={() => select(null)} aria-label={tx('inspector.closeDetails')}>
            ✕
          </button>
        </div>
        <BackToPage />
        <ReleaseDetail ws={ws} release={release} />
      </aside>
    );
  }
  const kind = task ? 'task' : 'milestone';
  const item = (task ?? milestone) as Task | Milestone;

  return (
    <aside
      className="detail"
      onMouseDown={(e) => {
        // The view swaps on the first click of a double click: the second lands beside the heading and must not take its focus.
        if (editing === 'title' && e.detail > 1 && !(e.target as HTMLElement).closest('[contenteditable="true"], a, button, input, textarea, select')) e.preventDefault();
      }}
    >
      {/* Das Titelbild liegt dezent im Hintergrund – in jeder Ansicht. */}
      <InspectorCover ws={ws} task={task} />
      <BackToPage />
      <div className="d-top">
        <Crumbs ws={ws} task={task} milestone={milestone} />
        <PeopleInPane />
        {!DETACHED && (
          <button
            className="icon-btn"
            title={tx('inspector.openInItsOwnWindow')}
            aria-label={tx('inspector.openInOwnWindow')}
            onClick={() => {
              if (!openDetached(item.projectId, item.id)) {
                useStore.getState().say(tx('inspector.theWindowWasBlockedAllow'));
              }
            }}
          >
            {WINDOW_ICON}
          </button>
        )}
        <button
          className="icon-btn"
          title={tx('inspector.moreActions')}
          aria-label={tx('inspector.moreActions')}
          aria-haspopup="menu"
          onClick={(e) => menu.openAt(e.currentTarget, moreMenu(ws, kind, item), e.detail === 0)}
        >
          ⋯
        </button>
        <button
          className="icon-btn"
          onClick={() => (DETACHED ? window.close() : select(null))}
          aria-label={DETACHED ? tx('inspector.closeWindow') : tx('inspector.closeDetails')}
        >
          ✕
        </button>
      </div>

      <ArchiveBanner ws={ws} kind={kind} item={item} />

      <div className="d-head">
        {task && <TaskHead ws={ws} task={task} menu={menu} onAsk={setEditing} />}
        {milestone && <MilestoneHead ws={ws} milestone={milestone} />}
      </div>

      <Content
        ws={ws}
        kind={kind}
        item={item}
        editing={editing}
        setEditing={setEditing}
        placeholder={task ? tx('inspector.untitled') : tx('inspector.newMilestone')}
      />

      <PagesOf ws={ws} item={item} />

      {milestone && <Burnup ws={ws} milestone={milestone} />}
      {milestone && <MilestoneChildren ws={ws} milestone={milestone} />}

      {/* Doku-Seiten haben wie im Prototyp keine Abhängigkeiten. */}
      {!(task && ws.isDoc(task)) && <Deps ws={ws} kind={kind} item={item} />}

      {/* Der ganze Baum ab der Wurzel am Ende, auch bei einer Unteraufgabe –
          und ohne Unteraufgaben nur mit dem Knopf zum Anlegen. */}
      {/* Die Godot-Leiste steht ganz unten im Fuß, unter dem Baum (Wunsch des Nutzers). */}
      {task && <Hierarchy ws={ws} id={id} menu={menu} after={<GodotRefine task={task} />} />}

      {menu.node}
    </aside>
  );
}

/** The task lies on top of a page: closing it leads back there. */
function BackToPage() {
  const page = useStore((s) => (s.view === 'notes' || DETACHED ? null : shownNote(s)));
  if (!page) return null;
  return (
    <button className="d-back" onClick={() => useStore.getState().select(null)} title={tx('notes.backTo', noteTitle(page))}>
      <span className="flip-rtl" aria-hidden="true">←</span> {page.icon} {noteTitle(page)}
    </button>
  );
}

/* ------------------------------------------------------------------ Pfad */

function Crumbs({
  ws,
  task,
  milestone,
}: {
  ws: Workspace;
  task: Task | null;
  milestone: Milestone | null;
}) {
  const select = useStore((s) => s.select);
  const projectId = (task ?? milestone)?.projectId ?? null;
  const project = ws.project(projectId);

  const link = (t: Task | Milestone, label: string) => (
    <button key={t.id} className="linkish" onClick={() => select(t.id)}>
      {label}
    </button>
  );

  const middle: React.ReactNode[] = [];
  if (milestone) {
    middle.push(<span key="plan">{milestone.planned ? tx('inspector.plan') : tx('inspector.backlog')}</span>);
    middle.push(
      <span key="kind" className="kind">
        {tx('inspector.milestone')}
      </span>,
    );
  } else if (task) {
    const root = ws.root(task);
    const ms = ws.milestone(root.milestoneId);
    if (ms) middle.push(link(ms, `◆ ${ms.title || tx('inspector.untitled')}`));
    // Wie im Prototyp als Text – das Symbol-Raster brach hier die Zeile um.
    else if (root.doc) middle.push(<span key="doc">{tx('inspector.documentation')}</span>);
    else {
      middle.push(<span key="bl">{tx('inspector.backlog')}</span>);
      middle.push(<span key="grp">{placeLabel(ws, root)}</span>);
    }
    for (const a of ws.ancestors(task)) middle.push(link(a, a.title || tx('inspector.untitled')));
  }

  return (
    <div className="crumbs">
      {project && (
        <>
          <ProjectMark of={project} />
          {project.name}
        </>
      )}
      {middle.map((node, i) => (
        <span key={i} className="crumb">
          <span aria-hidden="true">›</span> {node}
        </span>
      ))}
      {(task ?? milestone) && <RefNo item={(task ?? milestone) as Task | Milestone} />}
    </div>
  );
}

/** Die Verweis-Nummer; ein Klick kopiert `$142` zum Einfügen in einen anderen Text. */
function RefNo({ item }: { item: Task | Milestone }) {
  const say = useStore((s) => s.say);
  const text = `$${item.ref || '…'}`;
  return (
    <button
      className="ref-no"
      title={tx('inspector.referenceNumberInAText', text)}
      onClick={() =>
        void navigator.clipboard
          .writeText(text)
          .then(() => say(tx('inspector.copiedRef', text)))
          .catch(() => say(tx('inspector.couldNotCopyTheNumber', text)))
      }
    >
      {text}
    </button>
  );
}

/** Archiviertes bleibt sichtbar, sagt aber deutlich, dass es beiseitegelegt ist. */
function ArchiveBanner({
  ws,
  kind,
  item,
}: {
  ws: Workspace;
  kind: 'task' | 'milestone';
  item: Task | Milestone;
}) {
  const { unarchive, select } = useStore();

  if (isArchived(item)) {
    return (
      <div className="arch-banner">
        <span>{tx('inspector.archivedOn')}{' '}{new Date(item.archivedAt as string).toLocaleDateString(LOCALE)}</span>
        <button className="btn tiny" onClick={() => void unarchive(kind, item.id)}>
          {tx('inspector.restore')}
        </button>
      </div>
    );
  }

  // Nicht selbst archiviert, aber in etwas Archiviertem – dann zeigt der
  // Hinweis auf den Träger, sonst wirkt die Aufgabe grundlos verschwunden.
  if (kind !== 'task') return null;
  const task = item as Task;
  const holder =
    [...ws.ancestors(task)].reverse().find(isArchived) ??
    (ws.milestoneOf(task) && isArchived(ws.milestoneOf(task) as Milestone)
      ? ws.milestoneOf(task)
      : null);
  if (!holder) return null;

  return (
    <div className="arch-banner">
      <span>{tx('inspector.isInAnArchived')}{' '}{'planned' in holder ? tx('inspector.milestone2') : tx('inspector.task')}:</span>
      <button className="linkish" onClick={() => select(holder.id)}>
        {holder.title}
      </button>
    </div>
  );
}

/* ------------------------------------------------------------ Kopf: Task */

/**
 * „In Godot verfeinern“ (Wunsch des Nutzers): nur, solange für das Projekt ein
 * Godot-Addon verbunden ist. Die Leiste schickt die Aufgabe hin, auf Wunsch mit
 * einem eigenen Auftrag (getippt oder diktiert); das Addon nimmt einen
 * Schnappschuss des Editors, lässt Claude die Aufgabe überarbeiten und trägt
 * das Ergebnis selbst ein. Darunter steht, wie weit es ist – das dauert eine
 * halbe bis eine Minute.
 */
function GodotRefine({ task }: { task: Task }) {
  const editor = useStore((s) => s.addons.find((a) => a.projectId === task.projectId));
  const run = useStore((s) => s.refines[task.id]);
  const refine = useStore((s) => s.refineInGodot);
  const [prompt, setPrompt] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const dictation = useDictation((heard) => {
    const el = input.current;
    if (!el) return;
    const at = el.selectionStart ?? el.value.length;
    const before = el.value.slice(0, at);
    const add = (before && !/s$/.test(before) ? ' ' : '') + heard;
    setPrompt(before + add + el.value.slice(el.selectionEnd ?? at));
    requestAnimationFrame(() => el.setSelectionRange(at + add.length, at + add.length));
  });
  // Ein anderer Task, ein neues Feld.
  useEffect(() => setPrompt(''), [task.id]);
  if (!editor && !run) return null;

  const busy = !!run && (run.state === 'sent' || run.state === 'accepted' || run.state === 'working');
  const told = run?.message ? `: ${run.message}` : '';
  const text = !run
    ? null
    : run.state === 'sent'
      ? tx('inspector.sentToGodot')
      : run.state === 'accepted'
        ? tx('inspector.godotHasTakenOver')
        : run.state === 'working'
          ? tx('inspector.text', run.message ?? tx('inspector.godotIsWorking'))
          : run.state === 'done'
            ? tx('inspector.done', told)
            : tx('inspector.failed', told);

  const send = (): void => {
    if (busy || !editor) return;
    dictation.stop();
    void refine(task.id, prompt.trim() || undefined);
    setPrompt('');
  };

  return (
    <div className={`d-godot ${run?.state ?? ''} ${busy ? 'busy' : ''}`}>
      {editor && (
        <div className="d-godot-bar">
          <span className="d-godot-ai" title={tx('inspector.claudeIsReworkingTheTask')}>
            {AI_ICON}
          </span>
          <input
            ref={input}
            value={prompt}
            disabled={busy}
            placeholder={tx('inspector.whatShouldChangeOptional')}
            aria-label={tx('inspector.instructionForClaudeInGodot')}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                send();
              }
            }}
          />
          {dictation.supported && <LangChip />}
          {dictation.supported && (
            <button
              type="button"
              className={`d-tool ${dictation.active ? 'on' : ''}`}
              disabled={busy}
              title={dictation.active ? tx('inspector.stopDictating') : tx('inspector.dictateClickOrHold')}
              aria-label={dictation.active ? tx('inspector.stopDictating') : tx('inspector.dictate')}
              aria-pressed={dictation.active}
              onMouseDown={(e) => e.preventDefault()}
              {...dictation.press}
            >
              {TOOL_ICON.mic}
            </button>
          )}
          <button
            type="button"
            className="d-godot-go"
            disabled={busy}
            title={tx('inspector.sendToEnter', editor.name)}
            onClick={send}
          >
            {busy ? <span className="d-spin" aria-hidden /> : AI_ICON}
            {tx('inspector.refineInGodot')}
          </button>
        </div>
      )}
      {dictation.active && (
        <p className="d-dictation">
          <span className="d-dictation-dot" aria-hidden />
          {dictation.interim || tx('inspector.listening')}
        </p>
      )}
      {text && (
        <p className="d-godot-state" aria-live="polite">
          {text}
        </p>
      )}
    </div>
  );
}

function TaskHead({
  ws,
  task,
  menu,
  onAsk,
}: {
  ws: Workspace;
  task: Task;
  menu: ReturnType<typeof useMenu>;
  /** „Unklar“ oder „Blockiert“ gewählt: den Editor öffnen, mit neuer Frage oder neuem Block. */
  onAsk: (e: Editing) => void;
}) {
  const patch = useStore((s) => s.patch);
  const kids = ws.countedKids(task.id);
  const cl = checklist(task.desc);
  const mark = ws.mark(task.markId);
  const tags = effectiveTags(ws, task);

  // Wie im Prototyp hat eine Doku-Seite keinen Status, keinen Fortschritt und
  // keine Priorität – nur Markierung und Labels.
  const doc = ws.isDoc(task);

  // Erledigt geht erst, wenn alle Unteraufgaben und Checklisten-Punkte erledigt sind.
  const open = kids.filter((k) => !isDone(k)).length + cl.total - cl.done;
  const locked: Partial<Record<Status, string>> = open
    ? { done: tx('inspector.onlyDoneOnceEverythingBelow', open) }
    : {};

  return (
    <>
      {!doc && (
        // Rechts neben dem Status steht das Titelbild.
        <div className="status-line">
          <MetaRow k="status" label={tx('inspector.status')}>
            <StatusGroups
              kind="task"
              item={task}
              groups={[PROGRESS_CHAIN, SPECIAL]}
              labels={STATUS_LABEL}
              locked={locked}
              onAsk={onAsk}
            />
          </MetaRow>
          <CoverRow ws={ws} task={task} />
        </div>
      )}

      {/* Eine Doku-Seite hat keine Statuszeile – das Titelbild steht für sich. */}
      {doc && <CoverRow ws={ws} task={task} />}

      {!doc && (cl.total > 0 || kids.length > 0) && (
        <MetaRow k="prog" label={tx('inspector.progress')}>
          <SegBar segments={statusSegments(ws, task)} />
        </MetaRow>
      )}

      {!doc && (
        <MetaRow k="prio" label={tx('inspector.priority')}>
          <PropButton
            menu={menu}
            empty={!task.prio}
            title={tx('inspector.priority')}
            items={() =>
              ([0, 1, 2, 3] as const).map((v) => ({
                label: v ? `P${v} · ${PRIO_LABEL[v]}` : tx('inspector.none'),
                check: task.prio === v,
                onSelect: () => void patch('task', task.id, { prio: v }),
              }))
            }
          >
            {task.prio ? (
              <>
                <PrioIcon prio={task.prio} />
                {PRIO_LABEL[task.prio]}
              </>
            ) : (
              tx('inspector.none')
            )}
          </PropButton>
        </MetaRow>
      )}

      <MetaRow k="mark" label={tx('inspector.mark')}>
        <PropButton menu={menu} empty={!mark} title={tx('inspector.mark')} items={() => markSub(ws, task)}>
          {mark ? `${mark.emoji} ${mark.name}` : tx('inspector.none')}
        </PropButton>
      </MetaRow>

      {!doc && <DesignRow ws={ws} task={task} menu={menu} />}

      <MetaRow k="tags" label={tx('inspector.labels')}>
        {task.tags.map((tag) => (
          <span key={tag} className="tag" style={{ '--h': tagHue(tag) } as React.CSSProperties}>
            {tag}
            <button
              aria-label={tx('inspector.removeLabel', tag)}
              onClick={() =>
                void patch('task', task.id, { tags: task.tags.filter((g) => g !== tag) })
              }
            >
              ×
            </button>
          </span>
        ))}
        {tags.extra.map((x) => (
          <span
            key={x.tag}
            className="tag inherited-val"
            style={{ '--h': tagHue(x.tag) } as React.CSSProperties}
            title={tx('inspector.onlyShownHere', inheritedTagLabel(x))}
          >
            {x.tag}
          </span>
        ))}
        <TagInput task={task} menu={menu} />
      </MetaRow>

      {!doc && <ChangelogRow task={task} />}
    </>
  );
}

/**
 * Zu welchem Abschnitt im Designbuch die Aufgabe gehört (höchstens einer).
 * Das Menü verknüpft und löst, ↗ springt an die Stelle im Designbuch.
 * Ohne Designbuch im Projekt bleibt die Zeile weg.
 */
function DesignRow({ ws, task, menu }: { ws: Workspace; task: Task; menu: ReturnType<typeof useMenu> }) {
  const patch = useStore((s) => s.patch);
  const reveal = useStore((s) => s.reveal);
  const secs = numbered(sectionRows(ws, task.projectId));
  const cur = secs.find((s) => s.id === task.sectionId);
  if (!secs.length && !cur) return null;
  return (
    <MetaRow k="design" label={tx('inspector.design')}>
      <PropButton
        menu={menu}
        empty={!cur}
        title={tx('inspector.sectionInTheDesignBook')}
        items={() => [
          { filter: tx('inspector.searchSection') },
          { label: tx('inspector.none'), check: !cur, onSelect: () => void patch('task', task.id, { sectionId: null }) },
          { sep: true },
          ...secs.map((s) => ({
            label: `${'\u2002'.repeat(s.level - 1)}§${s.num} ${s.task.title || tx('inspector.untitled')}`,
            check: s.id === task.sectionId,
            onSelect: () => void patch('task', task.id, { sectionId: s.id }),
          })),
        ]}
      >
        {cur ? `§${cur.num} ${cur.task.title || tx('inspector.untitled')}` : tx('inspector.none')}
      </PropButton>
      {cur && (
        <button className="m-jump" title={tx('inspector.openInTheDesignBook')} aria-label={tx('inspector.openInTheDesignBook')} onClick={() => reveal(cur.id)}>
          ↗
        </button>
      )}
    </MetaRow>
  );
}

/**
 * Die Zeile fürs Changelog des Releases. Drei Zustände: leer heißt „noch nicht
 * entschieden“, ein Text ist der Eintrag, „Technisch“ heißt bewusst keiner.
 * Steht immer da, auch bevor die Aufgabe in einem Milestone und damit in einem Release ist.
 */
function ChangelogRow({ task }: { task: Task }) {
  const patch = useStore((s) => s.patch);
  const [text, setText] = useState(task.changelog);
  useEffect(() => setText(task.changelog), [task.id, task.changelog]);
  const commit = (): void => {
    const next = text.trim();
    if (next === task.changelog) return;
    // Wer eine Zeile schreibt, hat sich damit für einen Eintrag entschieden.
    void patch('task', task.id, { changelog: next, ...(next && task.changelogSkip ? { changelogSkip: false } : {}) });
  };
  return (
    <MetaRow k="changelog" label={tx('inspector.changelog')}>
      <input
        className={`cl-in ${task.changelogSkip ? 'off' : ''}`}
        value={text}
        placeholder={task.changelogSkip ? tx('inspector.noEntryTooTechnical') : tx('inspector.changelogLineNotDecidedYet')}
        aria-label={tx('inspector.changelogLine')}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      <button
        className={`prop ${task.changelogSkip ? '' : 'empty'}`}
        aria-pressed={task.changelogSkip}
        title={tx('inspector.noChangelogEntryForExample')}
        onClick={() => void patch('task', task.id, { changelogSkip: !task.changelogSkip })}
      >
        {tx('inspector.technical')}
      </button>
    </MetaRow>
  );
}

/** Dasselbe Label-Menü wie in der Liste: mehrere anklicken, es bleibt offen. */
function TagInput({ task, menu }: { task: Task; menu: ReturnType<typeof useMenu> }) {
  return (
    <button
      className="prop empty"
      title={tx('inspector.changeLabels')}
      aria-haspopup="menu"
      onClick={(e) => menu.openAt(e.currentTarget, cellMenu('tags', task.id), e.detail === 0)}
    >
      {tx('inspector.label')}
    </button>
  );
}

/* ------------------------------------------------------- Kopf: Milestone */

function MilestoneHead({ ws, milestone }: { ws: Workspace; milestone: Milestone }) {
  const { patch, settings, setMilestoneStatus } = useStore();
  const menu = useMenu();
  const release = ws.releaseOf(milestone);
  // Nicht zugeordnet, aber von einem Milestone des Releases benötigt – dann zählt er mit.
  const viaDeps = !!release && !milestone.releaseId;
  const stats = milestoneStats(ws, milestone);
  const plan = schedule(ws, { velocity: settings.velocity });
  const line = plan.byId.get(milestone.id) ?? null;
  const weeks = stats.open / Math.max(1, settings.velocity);

  const forecast = stats.isDone
    ? tx('inspector.done2')
    : milestone.planned && line && stats.open
      ? tx('inspector.forecast', formatWeeks(line.forecastEnd))
      : stats.open
        ? tx('inspector.weeks', weeks.toFixed(1))
        : tx('inspector.notEstimated');

  const forecastTitle = milestone.planned
    ? tx('inspector.positionInThePlan', line ? line.pos : '–', line && line.sharing > 1
          ? tx('inspector.sharesTasksWeekWith', settings.velocity, line.sharing - 1, line.sharing === 2 ? tx('inspector.otherActiveMilestone') : tx('inspector.otherActiveMilestones'))
          : tx('inspector.weeksAtTasksWeek', weeks.toFixed(1), settings.velocity), line?.late ? tx('inspector.isPastTheEndDate') : '')
    : tx('inspector.thereIsADateOnce');

  return (
    <>
      <MetaRow k="status" label={tx('inspector.status')}>
        <StatusGroups
          kind="milestone"
          item={milestone}
          groups={[MS_KEYS]}
          labels={MS_STATUS}
        />
        {stats.tasksDone && !stats.isDone && (
          <span className="hint ms-hint">
            {tx('inspector.allTasksDone')}{' '}
            <button
              className="linkish"
              onClick={() => void setMilestoneStatus(milestone.id, 'done')}
            >
              {tx('inspector.done3')}
            </button>
            ?
          </span>
        )}
      </MetaRow>

      <MetaRow k="prog" label={tx('inspector.progress')}>
        <SegBar segments={statusSegments(ws, milestone)} />
        <span className={`m-sub ${line?.late ? 'late' : ''}`} title={forecastTitle}>
          {forecast}
        </span>
      </MetaRow>

      <MetaRow k="span" label={tx('inspector.period')}>
        <DateProp
          value={milestone.startDate}
          label={tx('inspector.start')}
          title={tx('inspector.startDateSetAutomaticallyWhen')}
          onChange={(v) => void patch('milestone', milestone.id, { startDate: v })}
        />
        <span className="m-dash">–</span>
        <DateProp
          value={milestone.endDate}
          label={tx('inspector.end')}
          title={tx('inspector.endDateFromTheForecast')}
          onChange={(v) =>
            void patch('milestone', milestone.id, { endDate: v, ...(v ? {} : { endAuto: false }) })
          }
        />
      </MetaRow>

      {milestone.endChanges.length > 0 && (
        <MetaRow k="moved" label={tx('inspector.postponed')}>
          {milestone.endChanges.map((c) => (
            <span key={c.at} className="m-sub" title={tx('inspector.on', new Date(c.at).toLocaleDateString(LOCALE))}>
              {shortDay(c.from)} → {shortDay(c.to)}
            </span>
          ))}
        </MetaRow>
      )}

      <MetaRow k="release" label={tx('inspector.release2')}>
        <PropButton
          menu={menu}
          empty={!release || viaDeps}
          title={viaDeps ? tx('inspector.releaseCountsBecauseAMilestone') : tx('inspector.release2')}
          items={() => releaseSub(ws, milestone)}
        >
          {release ? (
            <span className={viaDeps ? 'inherited-val' : ''}>
              ✦ {releaseLabel(release)}
              {viaDeps ? tx('inspector.viaDependency') : ''}
            </span>
          ) : (
            tx('inspector.none')
          )}
        </PropButton>
      </MetaRow>
      {menu.node}
    </>
  );
}

/** „12.10.“ aus YYYY-MM-DD; ohne Datum ein Strich. */
const shortDay = (iso: string | null): string => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.` : '–');

function DateProp({
  value,
  label,
  title,
  onChange,
}: {
  value: string | null;
  label: string;
  title: string;
  onChange: (value: string | null) => void;
}) {
  return (
    <label className={`prop date ${value ? '' : 'empty'}`} title={title}>
      <input
        type="date"
        value={value ?? ''}
        aria-label={`${label}datum`}
        onChange={(e) => onChange(e.target.value || null)}
      />
      {value && (
        <button
          aria-label={tx('inspector.removeDate', label)}
          onClick={(e) => {
            e.preventDefault();
            onChange(null);
          }}
        >
          ×
        </button>
      )}
    </label>
  );
}

/* --------------------------------------------------------------- Inhalt */

/**
 * Titel und Beschreibung sind ein Feld: die erste Zeile ist der Titel. Das
 * spart den Wechsel zwischen zwei Eingaben und ist im Prototyp genauso.
 */
function Content({
  ws,
  kind,
  item,
  editing,
  setEditing,
  placeholder,
}: {
  ws: Workspace;
  kind: 'task' | 'milestone';
  item: Task | Milestone;
  editing: Editing;
  setEditing: (v: Editing) => void;
  placeholder: string;
}) {
  const patch = useStore((s) => s.patch);
  const saveText = useStore((s) => s.saveText);
  const together = useStore((s) => !!s.boot?.live);
  const live = useLivePage(together && item.version && !isArchived(item) ? item.id : null);
  const others = useOthers(live?.page ?? null);
  const mark = kind === 'task' ? ws.mark((item as Task).markId) : null;
  const drawings = useDrawings({ kind, id: item.id }, item.desc);
  const ref = useRef<HTMLTextAreaElement>(null);
  const resolve = useRefResolver();
  const picker = useSmartEditor(ws, ref, { projectId: item.projectId, self: item.id });
  const uploader = useUpload(item.projectId);
  // Diktiertes kommt an die Schreibmarke, mit Leerzeichen davor, wo es fehlt.
  const dictation = useDictation((text) => {
    const el = ref.current;
    if (!el) return;
    const before = el.value.slice(0, el.selectionStart);
    replaceText(el, el.selectionStart, el.selectionEnd, (before && !/s$/.test(before) ? ' ' : '') + text);
  });

  /**
   * Eingefügte oder hereingezogene Bilder. Im Editor kommt der Verweis an die
   * Cursorposition, auf der Karte ans Ende des Textes – da gibt es keinen
   * Cursor, und das Bild gehört unter das, was schon dasteht.
   */
  const take = async (files: FileList | File[] | null | undefined): Promise<void> => {
    const added = await uploader.upload(files);
    if (!added.length) return;
    const area = ref.current;
    if (editing && area) {
      for (const m of added) insertAtCursor(area, imageMarkdown(m));
      // Der Text ist noch nicht gespeichert – die Verwendung sieht die Galerie
      // erst nach „Fertig“.
      refreshGallery();
      return;
    }
    let desc = item.desc;
    for (const m of added) desc = appendMarkdown(desc, m);
    await patch(kind, item.id, { desc });
    refreshGallery();
  };

  /**
   * Zwei Arten von Ablage auf demselben Fleck: Dateien von außen und ein Bild
   * aus der Galerie. Was gezogen wird, steht im `dataTransfer` – Dateien gehen
   * den Weg übers Hochladen, alles andere an das gewöhnliche Ziehen weiter.
   */
  const descTarget = { type: 'desc', kind, item } as const;
  const descDrop = dropTarget(descTarget);
  const descZone = useZone(descTarget);
  /**
   * Sobald ein Bild gezogen wird, zeigt die Beschreibung sich als Ablage – man
   * soll nicht erst darüberfahren müssen, um zu sehen, dass sie eine ist.
   */
  const imageDrag = useDrag((s) => s.drag?.kind === 'image');
  // Dasselbe für eine Datei von außen – die kennt der Ziehzustand der App nicht.
  const fileOver = useFileOver();

  const imageEvents = {
    ...fileOver.events,
    onPaste: (e: React.ClipboardEvent) => {
      if (!imagesIn(e.clipboardData?.files).length) return;
      e.preventDefault();
      void take(e.clipboardData.files);
    },
    onDragOver: (e: React.DragEvent) => {
      if (hasFiles(e.dataTransfer)) {
        e.preventDefault();
        return;
      }
      descDrop.onDragOver(e);
    },
    onDrop: (e: React.DragEvent) => {
      if (!hasFiles(e.dataTransfer)) {
        descDrop.onDrop(e);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      void take(e.dataTransfer.files);
    },
  };

  /**
   * Offene Checkboxen einer Aufgabe lassen sich zu Unteraufgaben machen – eine
   * einzeln per Knopf neben ihr, alle über die Werkzeugleiste. Dasselbe gilt
   * für eine Überschrift samt ihrem Abschnitt, per Knopf neben ihr.
   */
  const toSubtasks = useStore((s) => s.checklistToSubtasks);
  const qMenu = useMenu();
  const previews = useStore((s) => showsPreviews(s, item.projectId));
  const canAsk = useStore((s) => !isArchived(item) && mayAskAi(s, item.projectId));
  const askAbout = (el: HTMLElement, about: 'title' | 'desc'): void => {
    const { left, top, bottom } = el.getBoundingClientRect();
    useStore.setState({ asksAi: { kind, id: item.id, about, place: { left, top, bottom } } });
  };
  const askMenu = (el: HTMLElement): void => {
    qMenu.openAt(el, [
      { label: tx(item.desc.trim() ? 'ai.aboutDesc' : 'ai.aboutEmpty'), onSelect: () => askAbout(el, 'desc') },
      { label: tx('ai.aboutTitle'), onSelect: () => askAbout(el, 'title'), disabled: !item.title.trim() },
    ]);
  };
  const fileInput = useRef<HTMLInputElement>(null);
  // Im Editor zählt der ungespeicherte Text: so viele Punkte würden umgewandelt.
  const [draftCount, setDraftCount] = useState(0);
  const canSubtask = kind === 'task' && !(item as Task).doc;
  const open = canSubtask ? checklistItems(item.desc).filter((it) => !it.done && (it.title || it.desc)) : [];
  const convertible = canSubtask ? convertibleItems(item.desc).length : 0;
  const { parts, embedded } = markdownParts(
    item.desc,
    drawings.list,
    resolve,
    new Set(open.map((it) => it.n)),
    canSubtask ? headingSections(item.desc).filter((h) => h.title) : [],
  );
  const loose = drawings.list.filter((d) => !embedded.has(d.id));

  useEffect(() => {
    if (!editing) return;
    base.current = { title: item.title.trim(), desc: item.desc };
    focusAtEnd(ref.current);
    if (typeof editing === 'string' && editing !== 'title' && ref.current) insertCommand(ref.current, editing);
    setDraftCount(convertibleItems(item.desc).length);
    // Nur beim Öffnen – danach zählt, was getippt wird.
  }, [editing]);

  /** What the writing began with, to tell one's own changes from those of others. */
  const base = useRef({ title: '', desc: '' });
  const commit = async (text: string): Promise<void> => {
    const [first = '', ...rest] = text.split('\n');
    const title = first.trim();
    const desc = rest.join('\n').replace(/^\n+/, '');
    setEditing(false);
    await saveText(kind, item.id, base.current, { title, desc });
  };

  /**
   * Die Werkzeugleiste der Beschreibung (Wunsch des Nutzers, anstelle von
   * „+ Zeichnung“ darunter wie im Prototyp): in der Ansicht oben rechts beim
   * Überfahren, im Editor immer über dem Feld – dort zusätzlich mit dem, was
   * nur beim Schreiben Sinn ergibt. Im Editor wird der ungespeicherte Text vor
   * dem Umwandeln übernommen.
   */
  const toolbar = (inEditor: boolean) => {
    const area = (): HTMLTextAreaElement | null => ref.current;
    const count = inEditor ? draftCount : convertible;
    const button = (label: string, icon: React.ReactNode, run: () => void, extra?: React.ReactNode, disabled = false) => (
      <button type="button" className="d-tool" title={label} aria-label={label} disabled={disabled} onClick={run}>
        {icon}
        {extra}
      </button>
    );
    const write = (f: (el: HTMLTextAreaElement) => void) => () => {
      const el = area();
      if (el) f(el);
    };
    return (
      <div
        className={`d-tools ${inEditor ? 'in-editor' : ''}`}
        role="toolbar"
        aria-label={tx('inspector.descriptionTools')}
        onClick={(e) => e.stopPropagation()}
        // Im Editor bleibt die Schreibmarke im Feld stehen.
        onMouseDown={(e) => inEditor && e.preventDefault()}
      >
        {inEditor && (
          <>
            {button(tx('inspector.checklist'), TOOL_ICON.todo, write((el) => insertCommand(el, 'todo')))}
            {button(tx('inspector.openQuestionMarksTheTask'), TOOL_ICON.question, write((el) => insertCommand(el, 'question')))}
            {button(tx('inspector.blockedReasonForItMarks'), TOOL_ICON.blocked, write((el) => insertCommand(el, 'blocked')))}
            {button(tx('inspector.list'), TOOL_ICON.list, write((el) => insertCommand(el, 'list')))}
            {button(tx('inspector.table'), TOOL_ICON.table, write((el) => insertCommand(el, 'table')))}
            {dictation.supported && <LangChip />}
            {dictation.supported && (
              <button
                type="button"
                className={`d-tool ${dictation.active ? 'on' : ''}`}
                title={
                  dictation.active
                    ? tx('inspector.stopDictating')
                    : tx('inspector.dictateClickOrHoldThe')
                }
                aria-label={dictation.active ? tx('inspector.stopDictating') : tx('inspector.dictate')}
                aria-pressed={dictation.active}
                {...dictation.press}
              >
                {TOOL_ICON.mic}
              </button>
            )}
            {button(
              tx('inspector.linkToTaskOrMilestone'),
              TOOL_ICON.ref,
              write((el) => {
                const before = el.value.slice(0, el.selectionStart);
                replaceText(el, el.selectionStart, el.selectionEnd, before && !/\s$/.test(before) ? ' $' : '$');
              }),
            )}
          </>
        )}
        {!inEditor && canAsk && (
          <button type="button" className="d-tool" title={tx('ai.ask')} aria-label={tx('ai.ask')} onClick={(e) => askMenu(e.currentTarget)}>
            {AI_ICON}
          </button>
        )}
        {button(tx('inspector.uploadImage'), TOOL_ICON.image, () => fileInput.current?.click())}
        {button(
          tx('inspector.embedNewDrawing'),
          TOOL_ICON.draw,
          () =>
            void drawings.add(
              inEditor
                ? (token) => {
                    const el = area();
                    if (el) insertAtCursor(el, token);
                  }
                : undefined,
            ),
          undefined,
          drawings.busy,
        )}
        {canSubtask && count > 0 && (
          <>
            <span className="d-tool-sep" />
            {button(
              tx('inspector.intoSubtasks', count === 1 ? tx('inspector.openCheckbox') : tx('inspector.openCheckboxes', count)),
              TOOL_ICON.subtasks,
              () =>
                void (async () => {
                  if (inEditor) await commit(area()?.value ?? '');
                  await toSubtasks(item.id);
                })(),
              <span className="d-tool-count">{count}</span>,
            )}
          </>
        )}
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            void take(e.target.files);
            e.target.value = '';
          }}
        />
      </div>
    );
  };

  // With a live server one writes in the same text as the others, and sees them write.
  if (live && (editing || others.some((p) => p.cursor))) {
    return (
      <>
        <Editable
          tag="h1"
          className="d-h"
          value={item.title}
          placeholder={placeholder}
          autoFocus={editing === 'title'}
          onSave={(title) => void patch(kind, item.id, { title: title.slice(0, 500) })}
        />
        <div
          onKeyDown={(e) => {
            if (e.defaultPrevented || !editing) return;
            if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
              e.preventDefault();
              setEditing(false);
            }
          }}
        >
          <Part>
            <LiveText
              key={item.id}
              page={{ kind, id: item.id, projectId: item.projectId, title: item.title, desc: item.desc, version: item.version }}
              live={live}
              focus={!!editing && editing !== 'title'}
              {...(editing === 'question' || editing === 'blocked' ? { start: editing === 'question' ? '- ? ' : '!> ' } : {})}
              // The line is there: the same button may begin another, and no remount writes it twice.
              onStarted={() => setEditing(true)}
            />
          </Part>
        </div>
        {editing && (
          <div className="d-editbar">
            <button className="btn tiny" title={tx('inspector.applyAlsoWithEscOr')} onClick={() => setEditing(false)}>
              {tx('inspector.done3')}
            </button>
          </div>
        )}
      </>
    );
  }

  if (editing) {
    return (
      <>
        {toolbar(true)}
        <textarea
          ref={ref}
          className={`d-content ${fileOver.over ? 'dz-on' : ''}`}
          spellCheck
          aria-label={tx('inspector.contentTheFirstLineIs')}
          defaultValue={item.title + (item.desc ? `\n\n${item.desc}` : '')}
          onInput={(e) => {
            picker.onInput();
            const v = e.currentTarget.value;
            // Die erste Zeile ist der Titel und zählt nicht mit.
            setDraftCount(canSubtask ? convertibleItems(v.slice(v.indexOf('\n') + 1 || v.length)).length : 0);
          }}
          onSelect={picker.onSelect}
          onBlur={picker.onBlur}
          {...imageEvents}
          onKeyDown={(e) => {
            if (picker.onKeyDown(e)) return;
            if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
              e.preventDefault();
              void commit(e.currentTarget.value);
            }
          }}
        />
        {picker.node}
        {dictation.active && (
          <p className="d-dictation" aria-live="polite">
            <span className="d-dictation-dot" aria-hidden /> {dictation.interim || tx('inspector.listening')}
          </p>
        )}
        <div className="d-editbar">
          <button className="btn tiny ghost" onClick={() => setEditing(false)} title={tx('inspector.discardChanges')}>
            {tx('inspector.cancel')}
          </button>
          <button
            className="btn tiny"
            title={tx('inspector.applyAlsoWithEscOr')}
            onClick={() => void commit(ref.current?.value ?? '')}
          >
            {tx('inspector.done3')}
          </button>
        </div>
        {drawings.editor}
      </>
    );
  }

  return (
    <>
      <div
        className={`d-card ${imageDrag || fileOver.over ? 'drop-ready' : ''} ${descZone || fileOver.over ? 'dz-on' : ''}`}
        role="button"
        tabIndex={0}
        aria-label={tx('inspector.editContent')}
        title={tx('inspector.clickToEdit')}
        {...imageEvents}
        onClick={(e) => {
          if (refClick(e)) return;
          const q = questionClick(e);
          if (q) {
            qMenu.openAt(q.el, questionMenu(kind, item.id, q.n));
            return;
          }
          const b = blockClick(e);
          if (b) {
            qMenu.openAt(b.el, blockMenu(kind, item.id, b.n));
            return;
          }
          const sub = subtaskClick(e);
          if (sub !== null) {
            void ('heading' in sub
              ? toSubtasks(item.id, undefined, [sub.heading])
              : toSubtasks(item.id, [sub.item]));
            return;
          }
          // Ein gewöhnlicher Link öffnet sein Ziel, nicht den Editor.
          if ((e.target as HTMLElement).closest('a[href], button')) return;
          const next = checkboxClick(e, item.desc);
          if (next !== null) {
            void patch(kind, item.id, { desc: next });
            return;
          }
          // Wer Text markiert, will kopieren und nicht in den Editor.
          if (window.getSelection()?.toString()) return;
          if ((e.target as HTMLElement).closest('.drawing-embed')) return;
          setEditing(live && (e.target as HTMLElement).closest('.d-h') ? 'title' : true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.target === e.currentTarget) setEditing(true);
        }}
      >
        {toolbar(false)}
        <h2 className="d-h">
          {mark && (
            <span className="mk-emoji" title={mark.name}>
              {mark.emoji}{' '}
            </span>
          )}
          {item.title || <em>{placeholder}</em>}
        </h2>
        <div className="md" data-previews={previews ? '' : undefined} ref={(el) => {
            if (!el) return;
            dressCode(el);
            if (previews) dressLinks(el);
          }}>
          {parts.length === 0 && <p className="hint">{tx('inspector.clickToWriteADescription')}</p>}
          {parts.length === 0 && canAsk && item.title.trim() && (
            <button type="button" className="btn tiny" onClick={(e) => askAbout(e.currentTarget, 'desc')}>
              {AI_ICON} {tx('ai.aboutEmpty')}
            </button>
          )}
          {parts.map((part, i) =>
            part.kind === 'html' ? (
              <div key={i} dangerouslySetInnerHTML={{ __html: part.html }} />
            ) : (
              <DrawingEmbed
                key={part.drawing.id}
                drawing={part.drawing}
                onOpen={() => drawings.open(part.drawing)}
              />
            ),
          )}
        </div>
      </div>

      {loose.length > 0 && (
        <div className="draw-loose">
          {loose.map((d) => (
            <DrawingEmbed key={d.id} drawing={d} onOpen={() => drawings.open(d)} />
          ))}
        </div>
      )}

      {drawings.editor}
      {qMenu.node}
    </>
  );
}

/**
 * Das Menü am Kästchen einer Frage (Wunsch des Nutzers): löschen oder eine
 * Antwort geben – die Antwort wie ein neues Label in einer Zeile im Menü. Eine
 * beantwortete Frage lässt sich wieder öffnen. Gelesen wird erst beim Klick,
 * das Menü kann schon länger offen sein.
 */
function questionMenu(kind: 'task' | 'milestone', id: string, n: number): MenuItem[] {
  const current = (): Task | Milestone | null | undefined => {
    const ws = useStore.getState().ws;
    return kind === 'task' ? ws?.task(id) : ws?.milestone(id);
  };
  const write = (f: (desc: string) => string): void => {
    const it = current();
    if (!it) return;
    const desc = f(it.desc);
    if (desc !== it.desc) void useStore.getState().patch(kind, id, { desc });
  };
  const q = questions(current()?.desc)[n];
  if (!q) return [];
  const answered = q.answerLine !== null;
  return [
    { label: tx('inspector.deleteQuestion'), danger: true, onSelect: () => write((d) => removeQuestion(d, n)) },
    ...(answered ? [{ label: tx('inspector.reopen'), onSelect: () => write((d) => answerQuestion(d, n, '')) }] : []),
    { sep: true },
    {
      input: answered ? tx('inspector.changeAnswer') : tx('inspector.answer'),
      value: q.answer ?? '',
      focus: true,
      onSubmit: (v: string) => write((d) => answerQuestion(d, n, v)),
    },
  ];
}

/**
 * Das Menü am Kopf eines Blockiert-Blocks: die Blockade aufheben, also den
 * Block löschen. Gelesen wird erst beim Klick.
 */
function blockMenu(kind: 'task' | 'milestone', id: string, n: number): MenuItem[] {
  return [
    {
      label: tx('inspector.liftBlock'),
      danger: true,
      onSelect: () => {
        const ws = useStore.getState().ws;
        const it = kind === 'task' ? ws?.task(id) : ws?.milestone(id);
        if (!it) return;
        const desc = removeBlockNote(it.desc, n);
        if (desc !== it.desc) void useStore.getState().patch(kind, id, { desc });
      },
    },
  ];
}

/* -------------------------------------------------------- Unteraufgaben */

function MilestoneChildren({ ws, milestone }: { ws: Workspace; milestone: Milestone }) {
  const roots = ws.msCounted(milestone);
  const add = useAddChild();

  return (
    <section className="d-section">
      <div className="h3row">
        <h3>
          {tx('inspector.tasks')}{' '}{roots.filter((t) => allDone(ws, t)).length}/{roots.length}
        </h3>
        <button
          className="linkish"
          onClick={() =>
            void add({ projectId: milestone.projectId, milestoneId: milestone.id }, milestone.id)
          }
        >
          {tx('inspector.task2')}
        </button>
      </div>
      {roots.length ? (
        <ChildList ws={ws} tasks={roots} doc={false} />
      ) : (
        <p className="hint" style={{ margin: 0 }}>
          {tx('inspector.noTasksYetDragSome')}
        </p>
      )}
    </section>
  );
}

/** Legt an, klappt den Träger auf und öffnet gleich den Titel in der Liste. */
function useAddChild(): (input: Record<string, unknown>, parentId: string) => Promise<void> {
  const { addTask, setCollapsed, edit } = useStore();
  return async (input, parentId) => {
    const id = await addTask({ title: '', ...input });
    if (!id) return;
    setCollapsed(parentId, false);
    edit(id);
  };
}

function ChildList({ ws, tasks, doc }: { ws: Workspace; tasks: Task[]; doc: boolean }) {
  const { select, reveal } = useStore();
  return (
    <>
      {tasks.map((k) => {
        const done = allDone(ws, k);
        const mark = ws.mark(k.markId);
        // Archiviertes liegt nicht im Arbeitsstand – es öffnet sich im Archiv.
        const archived = isArchived(k);
        return (
          <button
            key={k.id}
            className={`child ${done && !doc ? 'done' : ''}`}
            title={archived ? tx('inspector.archivedOpenInTheArchive') : undefined}
            onClick={() => (archived ? reveal(k.id) : select(k.id))}
          >
            {doc ? (
              <span className="doc-ico">{DOC_ICON}</span>
            ) : (
              <span className="minicheck">{done ? '✓' : ''}</span>
            )}
            <span>
              {mark && (
                <span className="mk-emoji" title={mark.name}>
                  {mark.emoji}
                </span>
              )}
              {k.title || <em>{tx('inspector.untitled')}</em>}
            </span>
            <span className="pts">
              {doc
                ? ws.kids(k.id).length || ''
                : ws.countedKids(k.id).length
                  ? `${doneCount(ws, k)}/${total(ws, k)}`
                  : ''}
            </span>
          </button>
        );
      })}
    </>
  );
}

/* ---------------------------------------------------- Abhängigkeiten */

/**
 * Bei Tasks und Milestones gleich aufgebaut: beide Richtungen untereinander,
 * darunter ein Suchfeld, das schon verknüpfte und zirkuläre Kandidaten
 * ausblendet.
 */
/** Ob die Abhängigkeiten zugeklappt sind – wie beim Baum ein Schalter für alle. */
const DEPS_KEY = 'inspector:deps';

function Deps({
  ws,
  kind,
  item,
}: {
  ws: Workspace;
  kind: 'task' | 'milestone';
  item: Task | Milestone;
}) {
  const { patch, select, openGraph } = useStore();
  // Solange eine Zeile gezogen wird, zeigt der Bereich seine beiden Ablagefelder.
  // Ein Bild gehört nicht hierher – dafür Felder anzubieten, wäre ein leeres Versprechen.
  // Was aus der Galerie kommt, ergibt hier keine Abhängigkeit – also auch keine Fläche.
  const dragging = useDrag((s) => !!s.drag && s.drag.kind !== 'image' && s.drag.kind !== 'folder');
  const isMs = kind === 'milestone';
  const [dir, setDir] = useState<'by' | 'blocks'>('by');
  // Wonach die Suche sucht, hängt an der Richtung: ein Milestone wartet nur auf
  // Milestones, warten dürfen auf ihn aber auch Tasks.
  const word = isMs
    ? dir === 'by'
      ? tx('inspector.milestone2')
      : tx('inspector.milestoneOrTask')
    : dir === 'by'
      ? tx('inspector.taskOrMilestone')
      : tx('inspector.task');
  const [query, setQuery] = useState('');
  // Zuklappen wie beim Baum (Wunsch des Nutzers) – gilt für alle Aufgaben.
  const open = useStore((s) => !collapsedOf(s)[DEPS_KEY]);
  const setCollapsed = useStore((s) => s.setCollapsed);

  useEffect(() => setQuery(''), [item.id]);

  // Ein Task kann auch auf einen ganzen Milestone warten; umgekehrt wartet ein
  // Milestone nur auf Milestones – auf ihn warten dürfen aber auch Tasks.
  const lookup = (id: string): Task | Milestone | null =>
    isMs ? ws.milestone(id) : (ws.task(id) ?? ws.milestone(id));
  const deps = item.deps.map(lookup).filter((x): x is Task | Milestone => !!x);
  const rev: (Task | Milestone)[] = isMs
    ? [...ws.milestones.filter((m) => m.deps.includes(item.id)), ...ws.blocks(item)]
    : ws.blocks(item);
  const inherited = isMs
    ? { deps: [], statusVia: null }
    : inheritedBlock(ws, item as Task);

  const finished = (x: Task | Milestone): boolean =>
    'planned' in x ? milestoneDone(ws, x) : isDone(x);

  const removeDep = (otherId: string): void => {
    void patch(kind, item.id, { deps: item.deps.filter((d) => d !== otherId) });
  };
  const kindOf = (x: Task | Milestone): 'task' | 'milestone' =>
    'planned' in x ? 'milestone' : 'task';
  const removeReverse = (other: Task | Milestone): void => {
    void patch(kindOf(other), other.id, { deps: other.deps.filter((d) => d !== item.id) });
  };

  const candidates = depCandidates(ws, item, isMs, dir, query);
  // Zugeklappt sagt die Überschrift, wie viele es sind.
  const count = deps.length + inherited.deps.length + rev.length;

  const addDep = (other: Task | Milestone): void => {
    if (dir === 'blocks') void patch(kindOf(other), other.id, { deps: [...other.deps, item.id] });
    else void patch(kind, item.id, { deps: [...item.deps, other.id] });
    setQuery('');
  };

  // Dasselbe Zeichen wie in der Trefferliste: ◆ für Milestones, sonst die Markierung.
  const glyph = (x: Task | Milestone) =>
    'planned' in x ? (
      <span className="ico ms" title={tx('inspector.milestone2')}>
        ◆
      </span>
    ) : (
      <MarkGlyph ws={ws} task={x} />
    );

  const row = (x: Task | Milestone, onRemove: () => void) => (
    <div key={x.id} className={`dep ${finished(x) ? 'ok' : ''}`}>
      <span className="st">{finished(x) ? '✓' : '●'}</span>
      {glyph(x)}
      <button className="linkish" onClick={() => select(x.id)}>
        {x.title || tx('inspector.untitled')}
      </button>
      {x.projectId !== item.projectId && (
        <span className="muted">· {ws.project(x.projectId)?.name}</span>
      )}
      <button className="x" aria-label={tx('inspector.removeDependency')} onClick={onRemove}>
        ×
      </button>
    </div>
  );

  return (
    <section className={`d-section deps-sec ${open || dragging ? '' : 'shut'}`}>
      <div className="h3row">
        <button
          className="hier-toggle"
          onClick={() => setCollapsed(DEPS_KEY, open)}
          aria-expanded={open}
          title={open ? tx('inspector.collapseDependencies') : tx('inspector.expandDependencies')}
        >
          {open ? CHEVRON_DOWN : CHEVRON_RIGHT}
          <h3>{count ? tx('inspector.dependencies', count) : tx('inspector.dependencies2')}</h3>
        </button>
        <button
          className="linkish"
          title={tx('inspector.editTheProjectSDependencies')}
          onClick={() => openGraph({ projectId: item.projectId, focusId: item.id })}
        >
          {tx('inspector.openGraph')}
        </button>
      </div>

      {/* Zugeklappt bleibt nur die Überschrift – beim Ziehen gehen die Ablagefelder trotzdem auf. */}
      {open && (deps.length > 0 || inherited.deps.length > 0 || inherited.statusVia) && (
        <>
          <div className="sub">{tx('inspector.requires')}</div>
          {deps.map((d) => row(d, () => removeDep(d.id)))}
          {inherited.deps.map((x) => (
            <div key={x.blocker.id} className="dep inherited">
              <span className="st">●</span>
              {glyph(x.blocker)}
              <button className="linkish" onClick={() => select(x.blocker.id)}>
                {x.blocker.title}
              </button>
              <span className="via">
                {tx('inspector.inheritedFrom')}{' '}
                <button className="linkish" onClick={() => select(x.via.id)}>
                  {x.via.title}
                </button>
              </span>
            </div>
          ))}
          {inherited.statusVia && (
            <div className="dep inherited">
              <span className="st">!</span>
              <span>
                {tx('inspector.parentTask')}{' '}
                <button className="linkish" onClick={() => select(inherited.statusVia!.id)}>
                  {inherited.statusVia.title}
                </button>{' '}
                {tx('inspector.isBlocked')}
              </span>
            </div>
          )}
        </>
      )}

      {open && rev.length > 0 && (
        <>
          <div className="sub">{tx('inspector.blocked')}</div>
          {rev.map((d) => row(d, () => removeReverse(d)))}
        </>
      )}

      {/*
        Während gezogen wird, nimmt der Bereich die Zeile entgegen – je Richtung
        ein Feld. Richtung und Suche treten so lange zurück: beim Ablegen steht
        beides ohnehin fest. Danach sind sie wieder da.
      */}
      {dragging ? (
        <div className="dep-drops">
          <DepDrop dir="by" item={item} />
          <DepDrop dir="blocks" item={item} />
        </div>
      ) : open ? (
        <div className="dep-add">
          <div className="seg small" role="radiogroup" aria-label={tx('inspector.directionOfTheNewDependency')}>
            <button
              className={dir === 'by' ? 'on' : ''}
              role="radio"
              aria-checked={dir === 'by'}
              title={tx('inspector.canOnlyStartOnceThe', word)}
              onClick={() => setDir('by')}
            >
              {tx('inspector.requires')}
            </button>
            <button
              className={dir === 'blocks' ? 'on' : ''}
              role="radio"
              aria-checked={dir === 'blocks'}
              title={tx('inspector.theChosenHasToWait', word)}
              onClick={() => setDir('blocks')}
            >
              {tx('inspector.blocks')}
            </button>
          </div>
          <input
            type="search"
            autoComplete="off"
            spellCheck={false}
            className="dep-q"
            placeholder={tx('inspector.search', word)}
            aria-label={tx('inspector.searchForDependency', word)}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && candidates[0]) {
                e.preventDefault();
                addDep(candidates[0]);
              }
            }}
          />
        </div>
      ) : null}

      {open && query.trim() && (
        <div className="dep-results" role="listbox">
          {candidates.length ? (
            candidates.map((x, i) => (
              <button
                key={x.id}
                className={`dep-res ${i === 0 ? 'hl' : ''}`}
                role="option"
                aria-selected={i === 0}
                onClick={() => addDep(x)}
              >
                <span className={`st ${finished(x) ? 'ok' : ''}`}>{finished(x) ? '✓' : '●'}</span>
                {glyph(x)}
                <span className="lab">{x.title || tx('inspector.untitled')}</span>
                <span className="where">{whereLabel(ws, x)}</span>
              </button>
            ))
          ) : (
            <p className="hint" style={{ margin: '6px 0 0' }}>
              {tx('inspector.noMatching')}{' '}{word}{' '}{tx('inspector.alreadyLinkedOrCircularOnes')}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Ein Feld, auf das sich eine Zeile aus der Liste ziehen lässt – eines je
 * Richtung, damit schon beim Ablegen feststeht, wer auf wen wartet.
 */
function DepDrop({ dir, item }: { dir: 'by' | 'blocks'; item: Task | Milestone }) {
  const target = { type: 'dep', dir, item } as const;
  const zone = useZone(target);
  return (
    <div className={`dep-drop ${zone ? 'on' : ''}`} {...dropTarget(target)}>
      {dir === 'by' ? tx('inspector.requires') : tx('inspector.blocks')}
    </div>
  );
}

function MarkGlyph({ ws, task }: { ws: Workspace; task: Task }) {
  const mark = ws.mark(task.markId);
  return <span className="mk-emoji">{mark ? mark.emoji : DEFAULT_MARK.emoji}</span>;
}

function depCandidates(
  ws: Workspace,
  item: Task | Milestone,
  isMs: boolean,
  dir: 'by' | 'blocks',
  query: string,
): (Task | Milestone)[] {
  const n = norm(query.trim());
  if (!n) return [];

  // Ein Task darf auf einen Milestone warten, ein Milestone nur auf Milestones.
  const tasks = (): Task[] => ws.tasks.filter((t) => ws.isActive(t));
  const milestones = (): Milestone[] => ws.milestones.filter((m) => !isArchived(m));
  const pool: (Task | Milestone)[] = isMs
    ? dir === 'by'
      ? milestones()
      : [...milestones(), ...tasks()]
    : dir === 'by'
      ? [...tasks(), ...milestones()]
      : tasks();

  return pool
    .filter((x) => {
      if (x.id === item.id || x.projectId !== item.projectId) return false;
      const circular =
        dir === 'by'
          ? item.deps.includes(x.id) || dependsOn(ws, x, item.id)
          : x.deps.includes(item.id) || dependsOn(ws, item, x.id);
      return !circular && norm(x.title).includes(n);
    })
    .sort(
      (a, b) =>
        Number(!norm(a.title).startsWith(n)) - Number(!norm(b.title).startsWith(n)) ||
        a.title.length - b.title.length,
    )
    .slice(0, 8);
}

/** Wo etwas liegt – kurz, für die Trefferliste. */
function whereLabel(ws: Workspace, x: Task | Milestone): string {
  if ('planned' in x) return `${MS_STATUS[x.status as 'open' | 'progress' | 'done'] ?? STATUS_LABEL[x.status]}${x.planned ? '' : tx('inspector.backlog2')}`;
  if (x.parentId) return tx('inspector.under', ws.task(x.parentId)?.title ?? '');
  const ms = ws.milestone(x.milestoneId);
  if (ms) return `in ◆ ${ms.title}${ms.planned ? '' : tx('inspector.backlog3')}`;
  if (x.doc) return tx('inspector.inDocumentation');
  return tx('inspector.inBacklog', placeLabel(ws, x));
}

/* ---------------------------------------------------------------- Teile */

function MetaRow({
  k,
  label,
  children,
}: {
  k: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="m-row" data-r={k}>
      <span className="m-lbl">{label}</span>
      <div className="m-val">{children}</div>
    </div>
  );
}

/**
 * Symbol immer, Beschriftung nur beim aktiven Status – so bleibt die Leiste
 * schmal und trotzdem lesbar.
 */
function StatusGroups({
  kind,
  item,
  groups,
  labels,
  locked = {},
  onAsk,
}: {
  kind: 'task' | 'milestone';
  item: Task | Milestone;
  groups: Status[][];
  labels: Record<string, string>;
  /** Gesperrte Status, mit dem Grund als Tooltip. */
  locked?: Partial<Record<Status, string>>;
  /**
   * „Unklar“ und „Blockiert“ werden nicht gesetzt: der Knopf öffnet den Editor mit
   * einer neuen Frage oder einem neuen Blockiert-Block (ist schon einer da, nur den Editor).
   */
  onAsk?: (e: Editing) => void;
}) {
  const patch = useStore((s) => s.patch);
  const setMilestoneStatus = useStore((s) => s.setMilestoneStatus);
  const choose = (s: Status): void => {
    if (s === 'unclear') onAsk?.('question');
    else if (s === 'blocked') onAsk?.(on('blocked') ? true : 'blocked');
    else if (kind === 'milestone') void setMilestoneStatus(item.id, s as 'open' | 'progress' | 'done');
    else void patch(kind, item.id, { status: s as SetStatus });
  };
  // Mit offener Frage leuchtet „Unklar“, mit einem Block „Blockiert“ – der gesetzte Status daneben bleibt sichtbar.
  const on = (s: Status): boolean =>
    s === 'unclear'
      ? item.status !== 'done' && hasOpenQuestion(item.desc)
      : s === 'blocked'
        ? ownBlocked(item)
        : item.status === s;
  const title = (s: Status): string =>
    locked[s] ??
    (s === 'unclear'
      ? tx('inspector.unclearWriteAnOpenQuestion')
      : s === 'blocked'
        ? tx('inspector.blockedWriteABlockedBlock')
        : (labels[s] ?? ''));

  return (
    <div className="status-groups" role="radiogroup" aria-label={tx('inspector.status')}>
      {groups.map((group, i) => (
        <div key={i} className="seg status-seg">
          {group.map((s) => (
            <button
              key={s}
              className={`st-${s} ${on(s) ? 'on' : ''}`}
              role="radio"
              aria-checked={on(s)}
              title={title(s)}
              aria-label={labels[s]}
              disabled={!!locked[s]}
              onClick={() => choose(s)}
            >
              <StatusIcon status={s} />
              <span>{labels[s]}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

/* ----------------------------------------------------------------- Menüs */

/**
 * Das „⋯“-Menü ist dasselbe wie der Rechtsklick auf die Zeile, nur ohne
 * „Details öffnen“ – die stehen ja schon offen. Genauso macht es der Prototyp.
 */
const moreMenu = (ws: Workspace, kind: 'task' | 'milestone', item: Task | Milestone): MenuItem[] =>
  (kind === 'milestone'
    ? milestoneMenu(ws, item as Milestone)
    : ws.isDoc(item as Task)
      ? docMenu(ws, item as Task)
      : taskMenu(ws, item as Task)
  ).slice(1);

/* --------------------------------------------------------------- Kleinkram */

const norm = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

const formatWeeks = (weeks: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + Math.round(weeks * 7));
  return d.toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit' });
};
