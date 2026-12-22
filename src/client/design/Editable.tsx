import { useLayoutEffect, useRef } from 'react';
import { useStore, viewOnly } from '../store.js';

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
}) {
  const looking = useStore(viewOnly);
  const ref = useRef<HTMLElement>(null);
  // Nur von außen setzen, solange niemand darin schreibt.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && document.activeElement !== el && el.textContent !== value) el.textContent = value;
  }, [value]);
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
        const v = (e.target as HTMLElement).innerText.replace(/ /g, ' ').trim();
        if (!v) (e.target as HTMLElement).textContent = '';
        if (v !== value) onSave(v);
      }}
    />
  );
}
