import { useEffect, useRef } from 'react';
import type { LivePage } from '../live.js';
import { LiveBar } from '../notes/LiveBar.js';
import { useStore } from '../store.js';
import { useBook } from './data.js';
import { SectionEditor, type EditorPage } from './SectionEditor.js';
import './design.css';
import '../notes/notes.css';

/** The description of a task, milestone or release, as several people write in it. */
export default function LiveText({
  page,
  live,
  start,
  onStarted,
  focus,
}: {
  page: Omit<EditorPage, 'num'>;
  live: LivePage;
  /** A line to begin with, as Markdown. */
  start?: string;
  onStarted?: () => void;
  focus?: boolean;
}) {
  const book = useBook(page.projectId);
  const box = useRef<HTMLDivElement>(null);
  /** The `start` that was last written in; `null` until the text was ready. */
  const begun = useRef<string | null>(null);
  const begin = useRef<((start: string) => void) | null>(null);
  const ready = !!live.doc && live.canWrite && !!book;
  useEffect(() => {
    if (!ready || begun.current === (start ?? '')) return;
    const first = begun.current === null;
    begun.current = start ?? '';
    if (start) {
      begin.current?.(start);
      onStarted?.();
      return;
    }
    // It may take a while to be ready: whoever writes somewhere else by then stays there.
    if (!first || !focus || (document.activeElement as HTMLElement | null)?.closest('[contenteditable="true"], input, textarea')) return;
    const el = box.current?.querySelector<HTMLElement>('.pm');
    if (!el) return;
    el.focus({ preventScroll: true });
    const caret = window.getSelection();
    caret?.selectAllChildren(el);
    caret?.collapseToEnd();
  }, [ready, start]);
  return (
    <div className="live-text" ref={box}>
      <LiveBar page={live.page} full={live.full} />
      {book && (
        <SectionEditor
          live={live}
          beginRef={begin}
          page={{ ...page, num: '' }}
          book={book}
          reading={false}
          onJump={(id) => useStore.getState().reveal(id)}
        />
      )}
    </div>
  );
}
