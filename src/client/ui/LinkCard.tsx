import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Preview } from '@shared/links.js';
import { api } from '../api.js';
import './linkCard.css';

const WAIT_MS = 450;
const WIDTH = 320;
/** What was asked already, so that the same link does not ask again while the app is open. */
const known = new Map<string, Promise<Preview | null>>();
const ask = (url: string): Promise<Preview | null> => {
  let p = known.get(url);
  if (!p) {
    p = api.preview(url).then((r) => r.preview);
    known.set(url, p);
    p.catch(() => known.delete(url));
  }
  return p;
};

/**
 * Shows what is behind a link while the mouse rests on it. Only inside `data-previews`: texts of
 * encrypted projects do not have it, because the server would learn the address.
 */
export function LinkCard() {
  const [shown, setShown] = useState<{ card: Preview; at: DOMRect } | null>(null);
  useEffect(() => {
    let on: Element | null = null;
    let timer = 0;
    const hide = (): void => {
      window.clearTimeout(timer);
      on = null;
      setShown(null);
    };
    const over = (e: MouseEvent): void => {
      const link = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-previews] :is(a[href], [data-url])') : null;
      if (link === on) return;
      hide();
      const url = link && (link.dataset['url'] ?? (link as HTMLAnchorElement).href);
      if (!link || !url || !/^https?:/i.test(url) || new URL(url).origin === location.origin) return;
      on = link;
      timer = window.setTimeout(() => {
        ask(url).then(
          (card) => card && on === link && link.isConnected && setShown({ card, at: link.getBoundingClientRect() }),
          () => undefined,
        );
      }, WAIT_MS);
    };
    document.addEventListener('mouseover', over);
    document.addEventListener('scroll', hide, true);
    document.addEventListener('pointerdown', hide);
    document.addEventListener('keydown', hide);
    return () => {
      hide();
      document.removeEventListener('mouseover', over);
      document.removeEventListener('scroll', hide, true);
      document.removeEventListener('pointerdown', hide);
      document.removeEventListener('keydown', hide);
    };
  }, []);
  if (!shown) return null;
  const { card, at } = shown;
  const left = Math.max(8, Math.min(at.left, window.innerWidth - WIDTH - 8));
  const place = at.bottom > window.innerHeight * 0.55 ? { bottom: window.innerHeight - at.top + 6 } : { top: at.bottom + 6 };
  return createPortal(
    <div className="link-card" role="tooltip" style={{ left, width: WIDTH, ...place }}>
      {card.image && <img src={card.image} alt="" />}
      <div>
        <small>{card.site}</small>
        <b>{card.title}</b>
        {card.description && <p>{card.description}</p>}
      </div>
    </div>,
    document.body,
  );
}
