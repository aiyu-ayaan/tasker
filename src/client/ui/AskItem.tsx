import { lazy, useCallback } from 'react';
import type { Milestone, Task } from '@shared/model.js';
import type { RefLook } from '../design/editor/views.js';
import { useStore } from '../store.js';
import { Part } from './Part.js';
import { refLabel, useRefResolver } from './refs.js';
import { tx } from '../../shared/i18n/index.js';

// It brings the editor along, which the list does not need.
const AskAi = lazy(() => import('../design/AskAi.js').then((m) => ({ default: m.AskAi })));

/** Asks the AI about the title or the description of a task or milestone from anywhere, also while neither is being edited. */
export function AskItem() {
  const asks = useStore((s) => s.asksAi);
  const resolve = useRefResolver();
  const close = useCallback(() => useStore.setState({ asksAi: null }), []);
  if (!asks) return null;
  const { kind, id, about, place } = asks;
  const now = (): Task | Milestone | null | undefined => {
    const ws = useStore.getState().ws;
    return kind === 'task' ? ws?.task(id) : ws?.milestone(id);
  };
  const look: RefLook = (n) => {
    const t = resolve?.(n);
    return { label: t ? refLabel(t) : `$${n}`, className: t ? 'ref' : 'ref missing', title: '' };
  };
  const write = (fields: { title: string } | { desc: string }): void => {
    void useStore.getState().patch(kind, id, fields);
    close();
  };
  return (
    <Part>
      <AskAi
        key={`${id}${about}`}
        id={id}
        mode={about === 'title' ? 'title' : now()?.desc.trim() ? 'page' : 'empty'}
        place={place}
        look={look}
        textFor={() => (about === 'title' ? now()?.title : now()?.desc) ?? ''}
        onReplace={(md) => {
          const title = md.replace(/\s+/g, ' ').trim().slice(0, 500);
          if (!title || !now()) return false;
          write({ title });
          return true;
        }}
        onInsert={(md) => {
          const desc = now()?.desc;
          if (desc === undefined) return useStore.getState().say(tx('ai.itemGone'));
          write({ desc: desc.trim() ? `${desc.trimEnd()}\n\n${md}` : md });
        }}
        onClose={close}
      />
    </Part>
  );
}
