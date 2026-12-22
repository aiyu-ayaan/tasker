import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../store.js';
import { useDrag } from './dnd.js';

/** Drawn this far above and below what can be seen, so that scrolling does not run into gaps. */
const MARGIN = 900;
/** `--rowh` in stacklist.css, for rows that were never drawn. */
const ROW = 33;

/**
 * Part of a long list. Away from the visible part it is only an empty block of the same height:
 * a plan with a thousand tasks would otherwise be more than 50,000 elements, and every click
 * and every movement of the mouse would have to go through them all.
 */
export function LazyRows({ ids, children }: { ids: string[]; children: () => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  /** Rows are higher where they wrap, so the real height is kept while they are away. */
  const measured = useRef({ rows: 0, height: 0 });
  const count = useRef(ids.length);
  count.current = ids.length;
  // What the keyboard is at has to be there to scroll to it, and what is being written in must not vanish.
  const needed = useStore((s) => [s.selected, s.editing, s.anchor].some((id) => id !== null && ids.includes(id)));

  useLayoutEffect(() => {
    const el = ref.current as HTMLDivElement;
    const { top, bottom } = el.getBoundingClientRect();
    // At once instead of after the first picture.
    if (bottom > -MARGIN && top < innerHeight + MARGIN) setNear(true);
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)?.isIntersecting) return setNear(true);
        // The browser ends a drag silently when its row is removed.
        if (useDrag.getState().drag || el.contains(document.activeElement)) return;
        measured.current = { rows: count.current, height: el.offsetHeight };
        setNear(false);
      },
      { root: el.closest('.list'), rootMargin: `${MARGIN}px 0px` },
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const drawn = near || needed;
  const { rows, height } = measured.current;
  return (
    <div ref={ref} style={drawn ? undefined : { height: rows === ids.length && height ? height : ids.length * ROW }}>
      {drawn && children()}
    </div>
  );
}
