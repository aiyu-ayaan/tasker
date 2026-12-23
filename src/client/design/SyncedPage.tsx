import { useEffect, useRef } from 'react';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { useStore } from '../store.js';
import { parseMarkdown } from './editor/markdown.js';
import { equations } from './editor/blocks.js';
import { applyDoc, decorationsPlugin, type EditorEnv } from './editor/plugins.js';
import { codeBlocks } from './editor/codeBlocks.js';
import { schema } from './editor/schema.js';
import { DecisionView, QuestionView, RefView, type RefLook } from './editor/views.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * The text of another page, read only, as it is now. It is drawn by the editor itself, because
 * `markdown.tsx` knows neither toggles nor columns. A synced block in it stays a link.
 */
export function SyncedPage({ id, env, look, onRef }: { id: string; env: EditorEnv; look: RefLook; onRef: (n: number) => void }) {
  const desc = useStore((s) => s.boot?.notes.find((n) => n.id === id)?.desc ?? '');
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const absorbing = useRef(false);
  const latest = useRef({ look, onRef });
  latest.current = { look, onRef };

  useEffect(() => {
    if (!host.current) return;
    const inner: EditorEnv = { ...env, terms: () => [], guide: () => tx('sectionEditor.syncedEmpty') };
    delete inner.synced;
    const v: EditorView = new EditorView(host.current, {
      state: EditorState.create({ doc: parseMarkdown(desc), plugins: [decorationsPlugin(inner), equations, codeBlocks()] }),
      attributes: { class: 'pm body-text' },
      editable: () => false,
      nodeViews: {
        question: (node, view, getPos) => new QuestionView(node, view, getPos),
        decision: (node) => new DecisionView(node),
        ref: (node) => new RefView(node, () => latest.current.look),
        embed: (node) => {
          const dom = document.createElement('div');
          dom.className = 'fig';
          dom.textContent = tx('sectionEditor.openToSee', node.attrs['name'] as string);
          return { dom };
        },
      },
      handleClickOn: (_v, _pos, node) => {
        if (node.type !== schema.nodes.ref) return false;
        latest.current.onRef(node.attrs['n'] as number);
        return true;
      },
      // Buttons of questions do not ask whether the text can be edited.
      dispatchTransaction: (tr) => {
        if (!tr.docChanged || absorbing.current) v.updateState(v.state.apply(tr));
      },
    });
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (!view.current) return;
    absorbing.current = true;
    applyDoc(view.current, parseMarkdown(desc));
    absorbing.current = false;
  }, [desc]);

  return <div ref={host} className="synced-view" />;
}
