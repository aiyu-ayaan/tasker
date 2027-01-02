import { useEffect, useState } from 'react';
import { marksOf } from '@shared/outline.js';
import type { Workspace } from '@shared/workspace.js';
import { api } from '../api.js';
import { useBackClose } from '../back.js';
import { make, useStore } from '../store.js';
import { CoverSlot, IconPicks } from './Cards.js';
import { IconSearch } from './IconSearch.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * Die Dialoge aus dem Prototyp: Markierungen und die
 * Tastenkürzel-Hilfe; die Einstellungen stehen in Settings.tsx. Alle liegen als Überlagerung über der Anwendung, Klick
 * daneben und Escape schließen.
 */
export function Modal({
  title,
  sub,
  onClose,
  children,
  wide = false,
  closeLabel = tx('dialogs.done'),
  blocked = false,
}: {
  title: string;
  sub?: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
  /** Die Hilfe schließt im Prototyp mit „Schließen“, die übrigen Dialoge mit „Fertig“. */
  closeLabel?: string;
  /** Something has to be done here before it closes. */
  blocked?: boolean;
}) {
  const close = blocked ? () => undefined : onClose;
  useBackClose(close);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close]);

  return (
    <div className="help" onClick={close}>
      <div
        className={`help-card ${wide ? 'wide' : ''}`}
        role="dialog"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>{title}</h2>
        {sub && <p className="muted dlg-sub">{sub}</p>}
        {children}
        <p className="dlg-foot">
          <button className="btn" disabled={blocked} onClick={close}>
            {closeLabel}
          </button>
        </p>
      </div>
    </div>
  );
}

/* --------------------------------------------------------- Markierungen */

const EMOJI_PICKS = ['🐞', '🔧', '✨', '📐', '🎨', '🎧', '🚀', '📌', '🧪', '📝', '🔒', '⚡'];

export function MarksDialog({
  ws,
  projectId,
  onClose,
}: {
  ws: Workspace;
  projectId: string;
  onClose: () => void;
}) {
  const { patch, remove, say, load } = useStore();
  const project = ws.project(projectId);
  const marks = marksOf(ws, projectId);
  const [emoji, setEmoji] = useState('');
  const [name, setName] = useState('');

  async function add(): Promise<void> {
    if (!emoji.trim() || !name.trim()) {
      say(tx('dialogs.enterEmojiAndName'));
      return;
    }
    make('mark', { projectId, emoji: emoji.trim(), name: name.trim() });
    setEmoji('');
    setName('');
  }

  return (
    <Modal
      title={tx('dialogs.iconCoverMarks')}
      sub={tx('dialogs.forTheProjectTheEmoji', project?.name ?? '')}
      onClose={onClose}
    >
      {project && (
        <>
          <div className="mk-row cover-default">
            <CoverSlot owner={{ kind: 'icon', item: project }} />
            <span className="hint">{tx('dialogs.iconOfTheProject')}</span>
          </div>
          <IconPicks project={project} />
          <IconSearch project={project} />
        </>
      )}
      {project && (
        <div className="mk-row cover-default">
          <CoverSlot owner={{ kind: 'project', item: project }} />
          <span className="hint">
            {tx('dialogs.coverImageOfTheProject')}
          </span>
        </div>
      )}
      <p className="hint">
        {tx('dialogs.theImageOnTheRight')}
      </p>
      <h3>{tx('dialogs.existing')}</h3>
      {marks.length ? (
        <div className="mk-list">
          {marks.map((k) => (
            <div className="mk-row" key={k.id}>
              <NameInput
                className="mk-in-emoji"
                value={k.emoji}
                onCommit={(next) => void patch('mark', k.id, { emoji: next })}
              />
              <NameInput value={k.name} onCommit={(next) => void patch('mark', k.id, { name: next })} />
              <span className="mk-count">
                {ws.tasks.filter((t) => t.markId === k.id).length}{' '}{tx('dialogs.tasks')}
              </span>
              <CoverSlot owner={{ kind: 'mark', item: k }} />
              <button
                className="icon-btn"
                title={tx('dialogs.delete')}
                aria-label={tx('dialogs.deleteMark', k.name)}
                onClick={() => void remove('mark', k.id)}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="hint">{tx('dialogs.noMarksYet')}</p>
      )}

      <h3>{tx('dialogs.newMark')}</h3>
      <div className="mk-row">
        <input
          className="mk-in-emoji"
          placeholder="🙂"
          aria-label={tx('dialogs.emojiForNewMark')}
          maxLength={8}
          value={emoji}
          onChange={(e) => setEmoji(e.target.value)}
        />
        <input
          className="mk-in-name"
          placeholder={tx('dialogs.nameEGFeature')}
          aria-label={tx('dialogs.nameOfTheNewMark')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void add();
          }}
        />
        <button className="btn" onClick={() => void add()}>
          {tx('dialogs.add')}
        </button>
      </div>
      <div className="mk-picks">
        {EMOJI_PICKS.map((e) => (
          <button key={e} aria-label={tx('dialogs.apply', e)} onClick={() => setEmoji(e)}>
            {e}
          </button>
        ))}
      </div>
      <p className="hint">
        {tx('dialogs.tipOnWindows')}{' '}<kbd>{tx('dialogs.win')}</kbd>+<kbd>.</kbd>{' '}{tx('dialogs.opensTheEmojiPicker')}
      </p>
    </Modal>
  );
}

/* ----------------------------------------------------------------- Hilfe */

export function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal
      title={tx('dialogs.keyboardShortcutsQuickCapture')}
      sub={tx('dialogs.shortcutsWorkWhenTheList')}
      onClose={onClose}
      closeLabel={tx('dialogs.close')}
      wide
    >
      <Shortcuts />
    </Modal>
  );
}

export function Shortcuts() {
  return (
    <>
      <h3>{tx('dialogs.list')}</h3>
      <dl>
        <dt>
          <kbd>↑</kbd> <kbd>↓</kbd>
        </dt>
        <dd>{tx('dialogs.select')}</dd>
        <dt>
          <kbd>←</kbd> <kbd>→</kbd>
        </dt>
        <dd>{tx('dialogs.collapseExpand')}</dd>
        <dt>
          <kbd>{tx('dialogs.enter')}</kbd>
        </dt>
        <dd>
          {tx('dialogs.newTaskOnTheSame')}
        </dd>
        <dt>
          <kbd>{tx('dialogs.shift')}</kbd>+<kbd>{tx('dialogs.enter')}</kbd>
        </dt>
        <dd>{tx('dialogs.newSubtask')}</dd>
        <dt>
          <kbd>{tx('dialogs.tab')}</kbd> / <kbd>{tx('dialogs.shift')}</kbd>+<kbd>{tx('dialogs.tab')}</kbd>
        </dt>
        <dd>{tx('dialogs.indentOutdent')}</dd>
        <dt>
          <kbd>{tx('dialogs.alt')}</kbd>+<kbd>↑</kbd> <kbd>↓</kbd>
        </dt>
        <dd>{tx('dialogs.moveMilestonesToo')}</dd>
        <dt>
          <kbd>{tx('dialogs.space')}</kbd> / <kbd>{tx('dialogs.shift')}</kbd>+<kbd>{tx('dialogs.space')}</kbd>
        </dt>
        {/* Abweichung vom Prototyp, auf Wunsch: Unklar und Blockiert hängen an der Beschreibung. */}
        <dd>{tx('dialogs.statusForwardBackOpenIn')}</dd>
        <dt>
          <kbd>F2</kbd> / <kbd>E</kbd>
        </dt>
        <dd>{tx('dialogs.editTitle')}</dd>
        <dt>
          <kbd>B</kbd>
        </dt>
        <dd>{tx('dialogs.taskToBacklogUnsorted')}</dd>
        <dt>
          <kbd>M</kbd>
        </dt>
        <dd>{tx('dialogs.moveTaskTo')}</dd>
        <dt>
          <kbd>A</kbd>
        </dt>
        <dd>{tx('dialogs.archiveInTheArchiveRestore')}</dd>
        <dt>
          <kbd>{tx('dialogs.del')}</kbd>
        </dt>
        <dd>{tx('dialogs.delete')}</dd>
        <dt>
          <kbd>{tx('dialogs.ctrl')}</kbd>{tx('dialogs.click')}
        </dt>
        <dd>{tx('dialogs.addTaskToRemoveFrom')}</dd>
        <dt>
          <kbd>{tx('dialogs.shift')}</kbd>{tx('dialogs.click')}
        </dt>
        <dd>{tx('dialogs.selectRange')}</dd>
        <dt>
          <kbd>{tx('dialogs.shift')}</kbd>+<kbd>↑</kbd> <kbd>↓</kbd>
        </dt>
        <dd>{tx('dialogs.extendSelection')}</dd>
        <dt>
          <kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>A</kbd>
        </dt>
        <dd>{tx('dialogs.selectAllVisibleTasks')}</dd>
        <dt>
          <kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>G</kbd>
        </dt>
        <dd>{tx('dialogs.combineSelectionUnderANew')}</dd>
        <dt>
          {tx('dialogs.rightClick')}{' '}<kbd>{tx('dialogs.shift')}</kbd>+<kbd>F10</kbd>
        </dt>
        <dd>{tx('dialogs.contextMenuForTaskMilestone')}</dd>
        <dt>
          <kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>Z</kbd>
        </dt>
        <dd>{tx('dialogs.undo')}</dd>
        <dt>
          <kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>N</kbd>
        </dt>
        <dd>
          {tx('dialogs.quickTaskFromAnyView')}{' '}
          <kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>{tx('dialogs.enter')}</kbd>{' '}{tx('dialogs.sendsItStraightToRefinement')}
        </dd>
        <dt>
          <kbd>/</kbd>{' '}{tx('dialogs.or')}{' '}<kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>K</kbd>
        </dt>
        <dd>
          {tx('dialogs.searchAllTabsTitleDescription')}{' '}<code>$142</code>{' '}{tx('dialogs.forANumber')}{' '}
          <code>{tx('dialogs.bug')}</code>{' '}{tx('dialogs.forALabel')}
        </dd>
        <dt>
          <kbd>[</kbd>
        </dt>
        <dd>{tx('dialogs.collapseExpandSidebar')}</dd>
        <dt>{tx('dialogs.drawing')}</dt>
        {/* Der Editor ist Excalidraw: dort gehört Esc dem Editor, fertig ist man mit „Fertig“. */}
        <dd>
          {tx('dialogs.drawingInTheDetailPanel')}{' '}<kbd>P</kbd>{' '}{tx('dialogs.pen')}{' '}<kbd>R</kbd>{' '}{tx('dialogs.rectangle')}{' '}
          <kbd>O</kbd>{' '}{tx('dialogs.ellipse')}{' '}<kbd>A</kbd>{' '}{tx('dialogs.arrow')}{' '}<kbd>T</kbd>{' '}{tx('dialogs.text3')}{' '}<kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>Z</kbd>{tx('dialogs.doneCloses')}
        </dd>
      </dl>

      <h3>{tx('dialogs.description')}</h3>
      <dl>
        <dt>
          <kbd>{tx('dialogs.enter')}</kbd>
        </dt>
        <dd>
          {tx('dialogs.inAList')}<code>- </code>, <code>1. </code>, <code>- [ ] </code>{tx('dialogs.startTheNextItemIn')}
        </dd>
        <dt>
          <kbd>{tx('dialogs.shift')}</kbd>+<kbd>{tx('dialogs.enter')}</kbd>
        </dt>
        <dd>{tx('dialogs.newLineWithoutANew')}</dd>
        <dt>
          <kbd>{tx('dialogs.tab')}</kbd> / <kbd>{tx('dialogs.shift')}</kbd>+<kbd>{tx('dialogs.tab')}</kbd>
        </dt>
        <dd>{tx('dialogs.indentOutdentListItem')}</dd>
        <dt>
          <kbd>$</kbd>
        </dt>
        <dd>{tx('dialogs.linkToTaskOrMilestone')}</dd>
        <dt>
          <kbd>/</kbd>
        </dt>
        <dd>{tx('dialogs.commandsTodolistList')}</dd>
      </dl>

      <h3>{tx('dialogs.quickCapture')}</h3>
      <dl>
        <dt>
          <code>{tx('dialogs.code')}</code>
        </dt>
        <dd>{tx('dialogs.label')}</dd>
        <dt>
          <code>!1</code>{' '}{tx('dialogs.text4')}{' '}<code>!3</code>
        </dt>
        <dd>{tx('dialogs.priority')}</dd>
        <dt>
          <code>{tx('dialogs.bug2')}</code>
        </dt>
        <dd>
          {tx('dialogs.markNameOrItsStart')}{' '}
          <code>{tx('dialogs.crashOnLoading')}</code>
        </dd>
        <dt>
          <code>{tx('dialogs.progress')}</code>
        </dt>
        <dd>
          {tx('dialogs.status')}<code>~o</code>{' '}{tx('dialogs.open')}{' '}<code>~p</code>{' '}{tx('dialogs.inProgress')}{' '}
          <code>~e</code>{' '}{tx('dialogs.done2')}
        </dd>
        <dt>
          <code>{tx('dialogs.gtDemo')}</code>
        </dt>
        <dd>
          {tx('dialogs.intoMilestoneBacklogGroupOr')}{' '}
          <code>{tx('dialogs.gtNiceTo')}</code>)
        </dd>
        <dt>
          <code>{tx('dialogs.afterHitbox')}</code>
        </dt>
        <dd>{tx('dialogs.dependsOnThisTask')}</dd>
        <dt>
          <code>{tx('dialogs.web')}</code>
        </dt>
        <dd>{tx('dialogs.intoThisProject')}</dd>
      </dl>
      <p className="muted" style={{ fontSize: 13 }}>
        {tx('dialogs.without')}{' '}<code>{tx('dialogs.gt')}</code>{' '}{tx('dialogs.aNewTaskLandsIn')}
      </p>

      <h3>{tx('dialogs.dragAmpDrop')}</h3>
      <dl>
        <dt>{tx('dialogs.task2')}</dt>
        <dd>
          {tx('dialogs.ontoTaskTopBottomBefore')}
        </dd>
        <dt>{tx('dialogs.milestone')}</dt>
        <dd>{tx('dialogs.ontoMilestoneOrderOntoTab')}</dd>
        <dt>{tx('dialogs.group')}</dt>
        <dd>{tx('dialogs.ontoGroupOrder')}</dd>
        <dt>{tx('dialogs.release')}</dt>
        <dd>{tx('dialogs.dragByTheOntoRelease')}</dd>
      </dl>

      <h3>{tx('tabs.section')}</h3>
      <dl>
        <dt>
          <kbd>{tx('dialogs.alt')}</kbd>+<kbd>T</kbd> / <kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>T</kbd>
        </dt>
        <dd>{tx('tabs.newTab')}</dd>
        <dt>
          <kbd>{tx('dialogs.alt')}</kbd>+<kbd>W</kbd> / <kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>W</kbd>
        </dt>
        <dd>{tx('tabs.closeTab')}</dd>
        <dt>
          <kbd>{tx('dialogs.alt')}</kbd>+<kbd>{tx('dialogs.shift')}</kbd>+<kbd>T</kbd>
        </dt>
        <dd>{tx('tabs.reopenClosed')}</dd>
        <dt>
          <kbd>{tx('dialogs.alt')}</kbd>+<kbd>[</kbd> <kbd>]</kbd> / <kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>{tx('dialogs.tab')}</kbd>
        </dt>
        <dd>{tx('tabs.prevTab')} / {tx('tabs.nextTab')}</dd>
        <dt>
          <kbd>{tx('dialogs.alt')}</kbd>+<kbd>1</kbd>–<kbd>9</kbd> / <kbd>{tx('dialogs.ctrl')}</kbd>+<kbd>1</kbd>–<kbd>9</kbd>
        </dt>
        <dd>{tx('tabs.switchTab')}</dd>
      </dl>
    </>
  );
}

/**
 * Ein Feld, das seinen Wert erst beim Verlassen oder mit Enter übernimmt –
 * sonst schickt jeder Tastendruck eine Änderung an den Server.
 */
export function NameInput({
  value,
  onCommit,
  className = 'mk-in-name',
}: {
  value: string;
  onCommit: (next: string) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);

  const commit = (): void => {
    const next = draft.trim();
    if (next && next !== value) onCommit(next);
    else if (!next) setDraft(value);
  };

  return (
    <input
      className={className}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setDraft(value);
      }}
    />
  );
}
