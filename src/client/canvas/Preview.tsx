import { useEffect, useRef, useState } from 'react';
import { boxOf, boxOfAll } from '@shared/ink.js';
import type { CanvasItem } from '@shared/canvas.js';
import { imageUrl } from '../api.js';
import { useStore } from '../store.js';
import { CanvasDoc } from './doc.js';
import { isDrawn, paint } from './paint.js';

const PAD = 14;
const pictures = new Map<string, HTMLImageElement>();

function lines(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  return text.split('\n').flatMap((row) => {
    const out = [''];
    for (const word of row.split(' ')) {
      const longer = out.at(-1) ? `${out.at(-1)} ${word}` : word;
      if (out.at(-1) && ctx.measureText(longer).width > width) out.push(word);
      else out[out.length - 1] = longer;
    }
    return out;
  });
}

/** What lies below the ink, in the same places as on the canvas itself. */
function under(ctx: CanvasRenderingContext2D, i: CanvasItem, ink: string, again: () => void): void {
  if (i.t === 'image') {
    let img = pictures.get(i.src);
    if (!img) {
      pictures.set(i.src, (img = new Image()));
      img.src = imageUrl(i.src.slice('/api/bilder/'.length));
    }
    if (img.complete && img.naturalWidth) ctx.drawImage(img, i.x, i.y, i.w, i.h);
    else img.addEventListener('load', again, { once: true });
  }
  if (i.t === 'sticky' || i.t === 'card') {
    ctx.fillStyle = i.t === 'sticky' ? i.color || '#ffe08a' : ink;
    ctx.globalAlpha = i.t === 'sticky' ? 1 : 0.14;
    ctx.fillRect(i.x, i.y, i.w, i.h);
    ctx.globalAlpha = 1;
  }
  if (i.t !== 'text' && i.t !== 'sticky') return;
  const size = i.t === 'text' ? i.size : i.w / 11;
  const by = i.t === 'text' ? 0 : size * 0.7;
  ctx.font = `${size}px ${getComputedStyle(ctx.canvas).fontFamily}`;
  ctx.fillStyle = i.t === 'text' ? i.color || ink : '#2b2b2b';
  ctx.textBaseline = 'top';
  lines(ctx, i.text, i.w - 2 * by).forEach((l, n) => ctx.fillText(l, i.x + by, i.y + by + n * size * 1.4));
}

/** A canvas in small, with everything on it. Fetched once it comes into view, and it follows what others draw. */
export function CanvasPreview({ id }: { id: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const theme = useStore((s) => s.settings.theme);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const watch = new IntersectionObserver((all) => all.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: '200px' });
    watch.observe(ref.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    const el = ref.current!;
    if (!seen) return;
    const doc = CanvasDoc.join(id);
    let frame = 0;
    const draw = (): void => {
      frame = 0;
      const [w, h, dpr] = [el.clientWidth, el.clientHeight, devicePixelRatio];
      el.width = w * dpr;
      el.height = h * dpr;
      const items = doc.list.map(([, i]) => i).filter((i) => i.t !== 'paper');
      if (!items.length || !w) return;
      const ctx = el.getContext('2d')!;
      const ink = getComputedStyle(el).color;
      const b = boxOfAll(items.map(boxOf));
      const k = Math.min(1, (w - 2 * PAD) / Math.max(1, b.w), (h - 2 * PAD) / Math.max(1, b.h));
      ctx.setTransform(k * dpr, 0, 0, k * dpr, (w / 2 - (b.x + b.w / 2) * k) * dpr, (h / 2 - (b.y + b.h / 2) * k) * dpr);
      const marker = (i: CanvasItem): boolean => i.t === 'ink' && i.tool === 'marker';
      for (const i of items) if (!isDrawn(i)) under(ctx, i, ink, soon);
      for (const first of [true, false]) for (const i of items) if (isDrawn(i) && marker(i) === first) paint(ctx, i, ink);
    };
    const soon = (): void => void (frame ||= requestAnimationFrame(draw));
    const off = doc.subscribe(soon);
    const size = new ResizeObserver(soon);
    size.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      frame = -1;
      size.disconnect();
      off();
      doc.leave();
    };
  }, [id, seen, theme]);
  return <canvas ref={ref} className="cv-preview" aria-hidden />;
}
