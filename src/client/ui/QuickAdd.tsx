import { useEffect, useRef, useState } from 'react';
import type { Workspace } from '@shared/workspace.js';
import { useBackClose } from '../back.js';
import { mayAskAi, projectFor, useStore } from '../store.js';
import { useDictation } from './dictation.js';
import { LangChip } from './LangChip.js';
import { AI_ICON, TOOL_ICON } from './icons.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * Strg+N aus jeder Ansicht: ein Feld für den Titel, und der Task liegt im
 * Backlog des aktuellen Projekts unter „Unsortiert“ – man bleibt, wo man war.
 * Diktieren geht auch hier. Ist ein Godot zum Projekt verbunden, schickt
 * Strg+Enter den neuen Task gleich zum Verfeinern hin.
 */
export function QuickAdd({ ws, onClose }: { ws: Workspace; onClose: () => void }) {
  const projectId = useStore((s) => projectFor(s, 'tasks'));
  const project = projectId ? ws.project(projectId) : undefined;
  const canAsk = useStore((s) => mayAskAi(s, projectId));
  const card = useRef<HTMLDivElement>(null);
  const godot = useStore((s) => s.addons.find((a) => a.projectId === projectId));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const dictation = useDictation((heard) => {
    const el = input.current;
    if (!el) return;
    const at = el.selectionStart ?? el.value.length;
    const before = el.value.slice(0, at);
    const add = (before && !/\s$/.test(before) ? ' ' : '') + heard;
    setText(before + add + el.value.slice(el.selectionEnd ?? at));
    requestAnimationFrame(() => el.setSelectionRange(at + add.length, at + add.length));
  });

  useBackClose(onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const create = async (then: 'refine' | 'ask' | null): Promise<void> => {
    const title = text.trim();
    if (!title || !project || busy) return;
    setBusy(true);
    const s = useStore.getState();
    const id = await s.addTask({ title, projectId: project.id });
    setBusy(false);
    if (!id) return;
    const place = card.current?.getBoundingClientRect();
    onClose();
    if (then === 'ask' && place) {
      s.reveal(id);
      useStore.setState({ asksAi: { kind: 'task', id, about: 'desc', place: { left: place.left, top: place.top, bottom: place.top } } });
    } else if (then === 'refine' && godot) {
      await s.refineInGodot(id);
      s.say(tx('quickAdd.isInBacklogUnsortedAnd', title, godot.name));
    } else {
      s.say(tx('quickAdd.isInBacklogUnsorted', title));
    }
  };

  return (
    <div className="search" onClick={onClose}>
      <div ref={card} className="search-card quick" role="dialog" aria-label={tx('quickAdd.newTask')} onClick={(e) => e.stopPropagation()}>
        <div className="search-field">
          <input
            ref={input}
            autoFocus
            value={text}
            placeholder={project ? tx('quickAdd.newTaskIn', project.name) : tx('quickAdd.noProjectYet')}
            aria-label={tx('quickAdd.titleOfTheNewTask')}
            autoComplete="off"
            disabled={busy || !project}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              void create(e.ctrlKey || e.metaKey ? 'refine' : null);
            }}
          />
          {dictation.supported && <LangChip />}
          {dictation.supported && (
            <button
              type="button"
              className={`d-tool ${dictation.active ? 'on' : ''}`}
              title={dictation.active ? tx('quickAdd.stopDictating') : tx('quickAdd.dictateClickOrHold')}
              aria-label={dictation.active ? tx('quickAdd.stopDictating') : tx('quickAdd.dictate')}
              aria-pressed={dictation.active}
              // Der Fokus bleibt im Feld, dorthin kommt der Text.
              onMouseDown={(e) => e.preventDefault()}
              {...dictation.press}
            >
              {TOOL_ICON.mic}
            </button>
          )}
          <kbd>{tx('quickAdd.esc')}</kbd>
        </div>
        {dictation.active && (
          <p className="d-dictation quick-dictation">
            <span className="d-dictation-dot" aria-hidden />
            {dictation.interim || tx('quickAdd.listening')}
          </p>
        )}
        <div className="quick-foot">
          <span className="muted">
            <kbd>{tx('quickAdd.enter')}</kbd>{' '}{tx('quickAdd.toBacklogUnsorted')}
          </span>
          {canAsk && (
            <button className="btn tiny" disabled={busy || !text.trim()} onClick={() => void create('ask')}>
              {AI_ICON} {tx('ai.createAndAsk')}
            </button>
          )}
          {godot && (
            <button
              className="btn tiny"
              disabled={busy || !text.trim()}
              title={tx('quickAdd.createAndSendTo', godot.name)}
              onClick={() => void create('refine')}
            >
              {tx('quickAdd.createAndRefineInGodot')}{' '}<kbd>{tx('quickAdd.ctrl')}</kbd>+<kbd>{tx('quickAdd.enter')}</kbd>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
