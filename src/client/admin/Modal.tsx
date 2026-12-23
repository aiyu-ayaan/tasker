import { useEffect, useRef, type ReactNode } from 'react';
import { tx } from '../../shared/i18n/index.js';

/** A window over the page. The browser keeps the focus in it and closes it with Escape. */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    box.current?.showModal();
    // The browser would begin with the button that closes it.
    box.current?.querySelector<HTMLElement>('input')?.focus();
  }, []);
  return (
    <dialog ref={box} className="admin-modal" aria-label={title} onClose={onClose}>
      <header>
        <h2>{title}</h2>
        <button type="button" className="btn tiny ghost" aria-label={tx('admin.close')} onClick={onClose}>
          ✕
        </button>
      </header>
      {children}
    </dialog>
  );
}
