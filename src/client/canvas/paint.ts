import type { CanvasItem, Ink } from '@shared/canvas.js';
import { arrowHead, corners, outline, type Pt } from '@shared/ink.js';

/** Draws ink and shapes. Texts, pictures and cards are elements of the page below them. */

export type Drawn = Extract<CanvasItem, { t: 'ink' | 'shape' }>;
export const isDrawn = (i: CanvasItem): i is Drawn => i.t === 'ink' || i.t === 'shape';

const paths = new WeakMap<Ink, Path2D>();
export function inkPath(ink: Ink): Path2D {
  let path = paths.get(ink);
  if (path) return path;
  path = new Path2D();
  const { rings, dots } = outline(ink);
  for (const ring of rings) {
    ring.forEach((p, i) => (i ? path!.lineTo(p.x, p.y) : path!.moveTo(p.x, p.y)));
    path.closePath();
  }
  for (const d of dots) {
    path.moveTo(d.x + d.r, d.y);
    path.arc(d.x, d.y, d.r, 0, Math.PI * 2);
  }
  paths.set(ink, path);
  return path;
}

const grains = new Map<string, CanvasPattern | null>();
/** The paper shows through what a pencil draws. The same speckles every time. */
function grain(ctx: CanvasRenderingContext2D, color: string): CanvasPattern | string {
  let g = grains.get(color);
  if (g === undefined) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 64;
    const t = tile.getContext('2d')!;
    t.fillStyle = color;
    let seed = 7;
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 64; x++) {
        seed = (seed * 48271) % 2147483647;
        t.globalAlpha = 0.35 + 0.65 * (seed / 2147483647);
        t.fillRect(x, y, 1, 1);
      }
    grains.set(color, (g = ctx.createPattern(tile, 'repeat')));
    g?.setTransform(new DOMMatrix().scale(0.5));
  }
  return g ?? color;
}

export function paint(ctx: CanvasRenderingContext2D, item: Drawn, ink: string): void {
  const color = item.color || ink;
  if (item.t === 'ink') {
    ctx.globalAlpha = item.tool === 'marker' ? 0.38 : 1;
    ctx.fillStyle = item.tool === 'pencil' ? grain(ctx, color) : color;
    ctx.fill(inkPath(item));
    ctx.globalAlpha = 1;
    return;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = item.size;
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.beginPath();
  corners(item).forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  if (item.kind === 'arrow') {
    const [a, b] = arrowHead(item);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(item.x2, item.y2);
    ctx.lineTo(b.x, b.y);
  } else if (item.kind !== 'line') ctx.closePath();
  if (item.fill && item.kind !== 'line' && item.kind !== 'arrow') {
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = color;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.stroke();
}

export function loopPath(points: Pt[]): Path2D {
  const path = new Path2D();
  points.forEach((p, i) => (i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)));
  path.closePath();
  return path;
}
