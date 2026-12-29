import { track } from '../dwell.js';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { AI_CODE, AI_EMPTY, AI_LANGUAGES, AI_PAGE, AI_SELECTION, AI_TEXT_MAX, AI_TITLE, AI_TONES, type AiAction } from '@shared/ai.js';
import { askAi } from '../api.js';
import { copy } from '../copy.js';
import { useStore } from '../store.js';
import { equations } from './editor/blocks.js';
import { codeBlocks } from './editor/codeBlocks.js';
import { parseMarkdown } from './editor/markdown.js';
import { applyDoc } from './editor/plugins.js';
import { DecisionView, QuestionView, RefView, type RefLook } from './editor/views.js';
import { tx } from '../../shared/i18n/index.js';
import './askAi.css';

const ACTIONS = { selection: AI_SELECTION, code: AI_CODE, page: AI_PAGE, empty: AI_EMPTY, title: AI_TITLE };
type Asked = { action: AiAction; more: string };

/**
 * Asks the AI about the selected text or the page. The answer appears here word by word, and the
 * text stays as it is until the person takes it over.
 */
export function AskAi({
  id,
  mode,
  place,
  look,
  textFor,
  onReplace,
  onInsert,
  onClose,
}: {
  id: string;
  mode: keyof typeof ACTIONS;
  /** Where the text it is about begins and ends on the screen. */
  place: { left: number; top: number; bottom: number };
  look: RefLook;
  textFor: (action: AiAction) => string;
  /** `false`: what was selected is gone or was changed. */
  onReplace: (markdown: string) => boolean;
  onInsert: (markdown: string) => void;
  onClose: () => void;
}) {
  const left = useStore((s) => s.boot?.ai?.left ?? null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [answer, setAnswer] = useState('');
  const [state, setState] = useState<'idle' | 'running' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [wants, setWants] = useState<'tone' | 'translate' | null>(null);
  const [typed, setTyped] = useState('');
  const running = useRef<AbortController | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => () => running.current?.abort(), []);
  // The buttons change with every step. The focus stays in here, so that Escape works.
  useEffect(() => {
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
  }, [state, wants]);
  useEffect(() => {
    if (state !== 'idle') return;
    const away = (e: PointerEvent): void => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [state, onClose]);

  const ask = async (what: Asked): Promise<void> => {
    const text = textFor(what.action);
    if (text.length > AI_TEXT_MAX) return setError(tx('ai.tooLong'));
    const mine = new AbortController();
    running.current?.abort();
    running.current = mine;
    setAsked(what);
    setAnswer('');
    setError(null);
    setGone(false);
    setWants(null);
    setState('running');
    track('ai_used', { action: what.action });
    try {
      const { cut } = await askAi({ id, ...what, text }, (piece) => !mine.signal.aborted && setAnswer((a) => a + piece), mine.signal);
      if (cut) setError(tx('ai.cut'));
    } catch (e) {
      if (!mine.signal.aborted) setError(e instanceof Error ? e.message : tx('ai.failed'));
    }
    if (running.current === mine) setState('done');
  };
  const [whole, replaces] = [mode === 'page' || mode === 'empty', mode === 'selection' || mode === 'title'];
  const free = (e: FormEvent): void => {
    e.preventDefault();
    if (typed.trim()) void ask({ action: 'ask', more: typed.trim() });
  };

  const width = Math.min(460, window.innerWidth - 16);
  const above = place.bottom > window.innerHeight * 0.6;
  const style = {
    width,
    left: Math.max(8, Math.min(place.left, window.innerWidth - width - 8)),
    ...(above ? { bottom: Math.max(8, window.innerHeight - place.top + 8), maxHeight: Math.max(200, place.top - 24) } : { top: Math.max(8, place.bottom + 8), maxHeight: window.innerHeight - place.bottom - 24 }),
  };
  const choices = wants === 'tone' ? AI_TONES.map((t) => [t, tx(`ai.tone.${t}`)] as const) : AI_LANGUAGES.map((l) => [l, l] as const);

  return createPortal(
    <div
      ref={box}
      className="ask-ai"
      role="dialog"
      aria-label={tx('ai.ask')}
      tabIndex={-1}
      style={style}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') (wants ? setWants(null) : onClose());
      }}
    >
      {state === 'idle' ? (
        wants ? (
          <div className="ask-ai-list">
            <button type="button" onClick={() => setWants(null)}>
              <span className="flip-rtl" aria-hidden="true">←</span> {tx('ai.back')}
            </button>
            {choices.map(([value, label]) => (
              <button key={value} type="button" onClick={() => void ask({ action: wants, more: value })}>
                {label}
              </button>
            ))}
          </div>
        ) : (
          <>
            <form onSubmit={free}>
              <input autoFocus value={typed} maxLength={4000} placeholder={tx(whole ? 'ai.askPage' : mode === 'title' ? 'ai.askTitle' : 'ai.askSelection')} aria-label={tx('ai.ask')} onChange={(e) => setTyped(e.target.value)} />
              <button className="btn primary" disabled={!typed.trim() || left === 0}>
                {tx('ai.send')}
              </button>
            </form>
            <div className="ask-ai-list">
              {ACTIONS[mode].map((a) => (
                <button key={a} type="button" disabled={left === 0} onClick={() => (a === 'tone' || a === 'translate' ? setWants(a) : void ask({ action: a, more: '' }))}>
                  {tx(mode === 'page' && a === 'summarize' ? 'ai.do.summarizePage' : `ai.do.${a}`)}
                  {(a === 'tone' || a === 'translate') && ' ›'}
                </button>
              ))}
            </div>
          </>
        )
      ) : (
        <div className="ask-ai-answer" aria-busy={state === 'running'}>
          {answer ? <Answer markdown={answer} look={look} /> : state === 'running' && <p className="muted">{tx('ai.thinking')}</p>}
        </div>
      )}
      {error && (
        <p className="login-err" role="alert">
          {error}
        </p>
      )}
      {gone && <p role="alert">{tx('ai.gone')}</p>}
      {state === 'running' && (
        <div className="ask-ai-do">
          <button type="button" className="btn" onClick={() => running.current?.abort()}>
            {tx('ai.stop')}
          </button>
        </div>
      )}
      {state === 'done' && (
        <div className="ask-ai-do">
          {answer && replaces && !gone && (
            <button type="button" className="btn primary" onClick={() => !onReplace(answer) && setGone(true)}>
              {tx(mode === 'title' ? 'ai.replaceTitle' : 'ai.replace')}
            </button>
          )}
          {answer && (
            <>
              {mode !== 'title' && (
                <button type="button" className={replaces && !gone ? 'btn' : 'btn primary'} onClick={() => onInsert(answer)}>
                  {tx(whole ? 'ai.insert' : 'ai.insertBelow')}
                </button>
              )}
              <button type="button" className="btn" onClick={() => void copy(answer).then(() => useStore.getState().say(tx('dialogs.copied')), () => useStore.getState().say(tx('code.copyFailed')))}>
                {tx('settings.copy')}
              </button>
            </>
          )}
          <button type="button" className="btn" disabled={left === 0} onClick={() => asked && void ask(asked)}>
            {tx('ai.again')}
          </button>
          <button type="button" className="btn ghost" onClick={onClose}>
            {tx('ai.discard')}
          </button>
        </div>
      )}
      <p className="ask-ai-left" role="status">
        {left === 0 ? tx('ai.nothingLeft') : left !== null && tx('ai.left', left)}
      </p>
    </div>,
    document.body,
  );
}

/** Drawn by the editor itself, so that it looks as it will in the text. */
function Answer({ markdown, look }: { markdown: string; look: RefLook }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  useLayoutEffect(() => {
    if (!host.current) return;
    const v = new EditorView(host.current, {
      state: EditorState.create({ doc: parseMarkdown(''), plugins: [equations, codeBlocks()] }),
      attributes: { class: 'pm body-text' },
      editable: () => false,
      nodeViews: {
        question: (node, on, getPos) => new QuestionView(node, on, getPos),
        decision: (node) => new DecisionView(node),
        ref: (node) => new RefView(node, () => look),
      },
    });
    view.current = v;
    return () => v.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    if (view.current) applyDoc(view.current, parseMarkdown(markdown));
  }, [markdown]);
  return <div ref={host} />;
}
