import { useLayoutEffect, useRef, useState } from 'react';
import { tx } from '../../shared/i18n/index.js';

const KEY = 'tasker.side.width';
const MIN = 200;
const MAX = 560;

/** The edge of the sidebar: drag it or use the arrow keys, double-click for the width of the window. Kept per device. */
export function SideGrip() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(() => Number(localStorage.getItem(KEY)) || null);
  const set = (w: number | null): void => {
    const next = w === null ? null : Math.round(Math.min(MAX, Math.max(MIN, w)));
    if (next === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(next));
    setWidth(next);
  };
  // On the shell, so that the columns and everything placed beside the sidebar follow.
  useLayoutEffect(() => {
    const app = ref.current?.parentElement;
    if (width === null) app?.style.removeProperty('--side-w');
    else app?.style.setProperty('--side-w', `${width}px`);
  }, [width]);
  const now = (): number => ref.current?.parentElement?.querySelector<HTMLElement>(':scope > .side')?.offsetWidth ?? MIN;
  const rtl = (): boolean => document.documentElement.dir === 'rtl';

  return (
    <div
      ref={ref}
      className="side-grip"
      role="separator"
      aria-orientation="vertical"
      aria-label={tx('app.sidebarWidth')}
      aria-valuemin={MIN}
      aria-valuemax={MAX}
      aria-valuenow={width ?? undefined}
      tabIndex={0}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.parentElement?.classList.add('side-sizing');
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          set(rtl() ? window.innerWidth - e.clientX : e.clientX);
        }
      }}
      onLostPointerCapture={(e) => e.currentTarget.parentElement?.classList.remove('side-sizing')}
      onDoubleClick={() => set(null)}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        // The keys of the lists stay where they are.
        e.stopPropagation();
        const step = e.key === 'ArrowLeft' ? -16 : 16;
        set(now() + (rtl() ? -step : step));
      }}
    />
  );
}
