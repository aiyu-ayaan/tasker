import { useLayoutEffect, useRef } from 'react';
import { useStore, viewOnly } from '../store.js';
import { plain, typed } from './typed.js';

function caretToEnd(el: HTMLElement): void {
  const caret = window.getSelection();
  caret?.selectAllChildren(el);
  caret?.collapseToEnd();
}

/** Ein Feld, das man direkt anklickt und beschreibt (Titel, Säulen, Glossar). */
export function Editable({
  value,
  onSave,
  placeholder,
  single = true,
  className,
  tag = 'div',
  field,
  locked,
  autoFocus,
}: {
  value: string;
  onSave: (v: string) => void;
  placeholder?: string;
  single?: boolean;
  className?: string;
  tag?: 'div' | 'span' | 'h1';
  field?: string;
  /** Cannot be written in; without it, as the open project allows. */
  locked?: boolean;
  /** Puts the cursor at its end when it appears. */
  autoFocus?: boolean;
}) {
  const looking = useStore(viewOnly);
  const ref = useRef<HTMLElement>(null);
  /** What was last put in from outside. */
  const shown = useRef('');
  // Nur von außen setzen, solange niemand darin schreibt.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const focused = document.activeElement === el;
    if (focused && typed(el.innerText, shown.current)) return;
    shown.current = value;
    if (el.textContent === value) return;
    el.textContent = value;
    if (focused) caretToEnd(el);
  }, [value]);
  useLayoutEffect(() => {
    if (!autoFocus || !ref.current) return;
    ref.current.focus();
    caretToEnd(ref.current);
  }, []);
  const Tag = tag as 'div';
  return (
    <Tag
      ref={ref as React.RefObject<HTMLDivElement>}
      className={className}
      contentEditable={!(locked ?? looking)}
      suppressContentEditableWarning
      spellCheck={false}
      data-ph={placeholder}
      data-field={field}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && single) {
          e.preventDefault();
          (e.target as HTMLElement).blur();
        }
        if (e.key === 'Escape') {
          (e.target as HTMLElement).textContent = value;
          (e.target as HTMLElement).blur();
        }
      }}
      onPaste={(e) => {
        // Nur Text – sonst landet fremdes HTML im Titel.
        e.preventDefault();
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s*\n\s*/g, single ? ' ' : '\n'));
      }}
      onBlur={(e) => {
        const el = e.target as HTMLElement;
        const v = plain(el.innerText);
        if (!v) el.textContent = '';
        if (v !== value && typed(v, shown.current)) onSave(v);
        else {
          shown.current = value;
          if (el.textContent !== value) el.textContent = value;
        }
      }}
    />
  );
}
