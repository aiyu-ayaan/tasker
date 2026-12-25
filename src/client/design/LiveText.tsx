import { useEffect, useRef } from 'react';
import { updateYFragment, yXmlFragmentToProseMirrorRootNode } from 'y-prosemirror';
import { LIVE_FIELD } from '@shared/live.js';
import type { LivePage } from '../live.js';
import { LiveBar } from '../notes/LiveBar.js';
import { useStore } from '../store.js';
import { useBook } from './data.js';
import { parseMarkdown, serializeMarkdown, withTrailingLine } from './editor/markdown.js';
import { schema } from './editor/schema.js';
import { SectionEditor, type EditorPage } from './SectionEditor.js';
import './design.css';
import '../notes/notes.css';

/** The description of a task, milestone or release, as several people write in it. */
export default function LiveText({
  page,
  live,
  start,
  focus,
}: {
  page: Omit<EditorPage, 'num'>;
  live: LivePage;
  /** A line to begin with, as Markdown. */
  start?: string;
  focus?: boolean;
}) {
  const book = useBook(page.projectId);
  const box = useRef<HTMLDivElement>(null);
  const begun = useRef(false);
  const ready = !!live.doc && live.canWrite && !!book;
  useEffect(() => {
    if (!ready || begun.current) return;
    begun.current = true;
    if (start && live.doc) {
      const doc = live.doc;
      const root = doc.getXmlFragment(LIVE_FIELD);
      const text = serializeMarkdown(yXmlFragmentToProseMirrorRootNode(root, schema)).trimEnd();
      const next = withTrailingLine(parseMarkdown(text ? `${text}\n\n${start}` : start));
      doc.transact(() => updateYFragment(doc, root, next, { mapping: new Map(), isOMark: new Map() }));
    }
    // It may take a while to be ready: whoever writes somewhere else by then stays there.
    if (!focus || (document.activeElement as HTMLElement | null)?.closest('[contenteditable="true"], input, textarea')) return;
    const el = box.current?.querySelector<HTMLElement>('.pm');
    if (!el) return;
    el.focus({ preventScroll: true });
    const caret = window.getSelection();
    caret?.selectAllChildren(el);
    caret?.collapseToEnd();
  }, [ready]);
  return (
    <div className="live-text" ref={box}>
      <LiveBar page={live.page} full={live.full} />
      {book && (
        <SectionEditor
          live={live}
          page={{ ...page, num: '' }}
          book={book}
          reading={false}
          onJump={(id) => useStore.getState().reveal(id)}
        />
      )}
    </div>
  );
}
