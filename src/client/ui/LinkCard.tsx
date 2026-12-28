import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Preview } from '@shared/links.js';
import { api } from '../api.js';
import './linkCard.css';

const WAIT_MS = 450;
const WIDTH = 320;
/** What was asked already, so that the same link does not ask again while the app is open. */
const known = new Map<string, Promise<Preview | null>>();
/** The server answers only a few at a time, and a page may be full of links. */
let running = 0;
const queue: (() => void)[] = [];
const inTurn = async <T,>(work: () => Promise<T>): Promise<T> => {
  if (running >= 4) await new Promise<void>((go) => queue.push(go));
  else running++;
  try {
    return await work();
  } finally {
    const next = queue.shift();
    if (next) next();
    else running--;
  }
};
const ask = (url: string): Promise<Preview | null> => {
  let p = known.get(url);
  if (!p) {
    p = inTurn(() => api.preview(url)).then((r) => r.preview);
    known.set(url, p);
    p.catch(() => known.delete(url));
  }
  return p;
};

/** Below a line that is only a link: what is behind it. Stays empty if the page tells nothing. */
export function cardBelow(url: string): HTMLElement {
  const box = document.createElement('div');
  box.className = 'link-below';
  box.contentEditable = 'false';
  if (new URL(url).origin === location.origin) return box;
  const fill = async (): Promise<void> => {
    // Left again, or still being typed.
    if (!box.isConnected) return;
    const card = await ask(url).catch(() => null);
    if (!card) return;
    const make = (tag: string, text: string): HTMLElement => Object.assign(document.createElement(tag), { textContent: text });
    const a = Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener noreferrer', draggable: false });
    const words = document.createElement('span');
    words.append(make('small', card.site), make('b', card.title));
    if (card.description) words.append(make('span', card.description));
    a.append(words);
    if (card.image) a.append(Object.assign(document.createElement('img'), { src: card.image, alt: '' }));
    box.replaceChildren(a);
  };
  window.setTimeout(() => void fill(), known.has(url) ? 0 : 700);
  return box;
}

/** The same in a text that is only read. Its HTML may be new or still the one from before. */
export function dressLinks(el: HTMLElement): void {
  for (const p of el.querySelectorAll('p')) {
    if (p.nextElementSibling?.matches('.link-below')) continue;
    const lines: Node[][] = [[]];
    for (const n of p.childNodes) if (n.nodeName === 'BR') lines.push([]);
    else lines.at(-1)!.push(n);
    const cards = lines.flatMap((line) => {
      const [a, more] = line.filter((n) => n.textContent!.trim() || n.nodeName !== '#text');
      return !more && a instanceof HTMLAnchorElement && /^https?:/i.test(a.getAttribute('href') ?? '') ? [cardBelow(a.href)] : [];
    });
    p.after(...cards);
  }
}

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
      // It is shown there already.
      if (link.closest('.link-below') || link.closest('p')?.nextElementSibling?.matches('.link-below:not(:empty)')) return;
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
