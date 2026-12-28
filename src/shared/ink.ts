import type { CanvasItem, Ink, InkPoint } from './canvas.js';
import { packPoints, unpackPoints } from './canvas.js';

/** The geometry of a canvas, without any drawing. `Ink.kt` holds the same rules. */

export type Pt = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };

export const dist = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y);
/** How far a point is from a stretch. */
export function distTo(p: Pt, a: Pt, b: Pt): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
export const overlap = (a: Box, b: Box): boolean => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
export const inBox = (p: Pt, b: Box, by = 0): boolean => p.x >= b.x - by && p.x <= b.x + b.w + by && p.y >= b.y - by && p.y <= b.y + b.h + by;
export function around(points: Pt[], by = 0): Box {
  let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of points) {
    x1 = Math.min(x1, p.x);
    y1 = Math.min(y1, p.y);
    x2 = Math.max(x2, p.x);
    y2 = Math.max(y2, p.y);
  }
  return points.length ? { x: x1 - by, y: y1 - by, w: x2 - x1 + 2 * by, h: y2 - y1 + 2 * by } : { x: 0, y: 0, w: 0, h: 0 };
}
export const boxOfAll = (boxes: Box[]): Box => around(boxes.flatMap((b) => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }]));

/** Points between those a slow mouse gives, on a curve through all of them (Catmull-Rom). */
export function smooth(points: InkPoint[], step = 3): InkPoint[] {
  if (points.length < 3) return points;
  const out: InkPoint[] = [points[0]!];
  for (let i = 0; i + 1 < points.length; i++) {
    const [p0, p1, p2, p3] = [points[i - 1] ?? points[i]!, points[i]!, points[i + 1]!, points[i + 2] ?? points[i + 1]!];
    const n = Math.min(24, Math.ceil(dist(p1, p2) / step));
    for (let k = 1; k < n; k++) {
      const t = k / n;
      const at = (a: number, b: number, c: number, d: number): number => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
      out.push({ x: at(p0.x, p1.x, p2.x, p3.x), y: at(p0.y, p1.y, p2.y, p3.y), w: p1.w + (p2.w - p1.w) * t });
    }
    out.push(p2);
  }
  return out;
}

/** The radius of the ink at a point. A marker is as wide everywhere. */
export const radius = (i: Pick<Ink, 'tool' | 'size'>, w: number): number => (i.size / 2) * (i.tool === 'marker' ? 1 : 0.25 + 0.75 * w);

/** The corners of the line of shapes, closed unless it is a line or an arrow. An ellipse has none. */
export function corners(s: Extract<CanvasItem, { t: 'shape' }>): Pt[] {
  const [l, r, t, b] = [Math.min(s.x, s.x2), Math.max(s.x, s.x2), Math.min(s.y, s.y2), Math.max(s.y, s.y2)];
  const [cx, cy] = [(l + r) / 2, (t + b) / 2];
  switch (s.kind) {
    case 'rect':
      return [{ x: l, y: t }, { x: r, y: t }, { x: r, y: b }, { x: l, y: b }];
    case 'triangle':
      return [{ x: cx, y: t }, { x: r, y: b }, { x: l, y: b }];
    case 'diamond':
      return [{ x: cx, y: t }, { x: r, y: cy }, { x: cx, y: b }, { x: l, y: cy }];
    case 'ellipse':
      return Array.from({ length: 48 }, (_, i) => ({ x: cx + ((r - l) / 2) * Math.cos((i * Math.PI) / 24), y: cy + ((b - t) / 2) * Math.sin((i * Math.PI) / 24) }));
    default:
      return [{ x: s.x, y: s.y }, { x: s.x2, y: s.y2 }];
  }
}
/** The two ends of the head of an arrow. */
export function arrowHead(s: { x: number; y: number; x2: number; y2: number; size: number }): [Pt, Pt] {
  const a = Math.atan2(s.y2 - s.y, s.x2 - s.x);
  const len = Math.min(8 + s.size * 3, Math.hypot(s.x2 - s.x, s.y2 - s.y) / 2);
  return [a + 2.6, a - 2.6].map((b) => ({ x: s.x2 + len * Math.cos(b), y: s.y2 + len * Math.sin(b) })) as [Pt, Pt];
}

/** What is asked again and again of an item that stays as it is. */
const boxes = new WeakMap<CanvasItem, Box>();
const lines = new WeakMap<CanvasItem, InkPoint[]>();
export function pointsOf(i: Ink): InkPoint[] {
  let p = lines.get(i);
  if (!p) lines.set(i, (p = unpackPoints(i.pts)));
  return p;
}
/** Where an item lies. The paper lies nowhere. */
export function boxOf(i: CanvasItem): Box {
  let b = boxes.get(i);
  if (!b) {
    b = i.t === 'ink' ? around(pointsOf(i), i.size / 2) : i.t === 'shape' ? around([{ x: i.x, y: i.y }, { x: i.x2, y: i.y2 }], i.size / 2) : i.t === 'paper' ? { x: 0, y: 0, w: 0, h: 0 } : { x: i.x, y: i.y, w: i.w, h: i.h };
    boxes.set(i, b);
  }
  return b;
}

/** Whether something is at this place, as good as a finger or a pen can aim (`by`). */
export function hits(i: CanvasItem, p: Pt, by: number): boolean {
  if (i.t === 'paper' || !inBox(p, boxOf(i), by)) return false;
  const line = i.t === 'ink' ? pointsOf(i) : i.t === 'shape' ? corners(i) : null;
  if (!line) return true;
  if (i.t === 'shape' && i.fill && within(p, line)) return true;
  const reach = by + (i as Ink).size / 2;
  if (line.length === 1) return dist(p, line[0]!) <= reach;
  const closed = i.t === 'shape' && i.kind !== 'line' && i.kind !== 'arrow';
  return line.some((a, k) => (k + 1 < line.length || closed) && distTo(p, a, line[(k + 1) % line.length]!) <= reach);
}

/** Whether a point is inside a loop. */
export function within(p: Pt, loop: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [a, b] = [loop[i]!, loop[j]!];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
/** Whether the lasso caught it: most of a stroke, or the middle of anything else. */
export function caught(i: CanvasItem, loop: Pt[]): boolean {
  if (i.t === 'paper') return false;
  if (i.t === 'ink') {
    const p = pointsOf(i);
    return p.filter((x) => within(x, loop)).length >= p.length * 0.6;
  }
  const b = boxOf(i);
  return within({ x: b.x + b.w / 2, y: b.y + b.h / 2 }, loop);
}

/** What stays of a stroke when the eraser goes from `a` to `b`: `null` if it did not touch it. */
export function rub(i: Ink, a: Pt, b: Pt, r: number): Ink[] | null {
  const reach = r + i.size / 2;
  const path = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
  const box = boxOf(i);
  if (!overlap(box, { x: path.x - r, y: path.y - r, w: path.w + 2 * r, h: path.h + 2 * r })) return null;
  // Closer together than the eraser is wide, so that it cannot slip between two points.
  const points = smooth(pointsOf(i), Math.max(1, r / 2));
  const parts: InkPoint[][] = [[]];
  let touched = false;
  for (const p of points) {
    if (distTo(p, a, b) <= reach) {
      touched = true;
      if (parts.at(-1)!.length) parts.push([]);
    } else parts.at(-1)!.push(p);
  }
  return touched ? parts.filter((p) => p.length > 1).map((p) => ({ ...i, pts: packPoints(p) })) : null;
}

/** Moves by `dx`, `dy` and then makes it larger or smaller by `k`, seen from `from`. */
export function moved(i: CanvasItem, dx: number, dy: number, k = 1, from: Pt = { x: 0, y: 0 }): CanvasItem {
  const x = (v: number): number => from.x + (v + dx - from.x) * k;
  const y = (v: number): number => from.y + (v + dy - from.y) * k;
  switch (i.t) {
    case 'paper':
      return i;
    case 'ink':
      return { ...i, size: i.size * k, pts: packPoints(pointsOf(i).map((p) => ({ x: x(p.x), y: y(p.y), w: p.w }))) };
    case 'shape':
      return { ...i, x: x(i.x), y: y(i.y), x2: x(i.x2), y2: y(i.y2), size: i.size * k };
    default: {
      const to = { ...i, x: x(i.x), y: y(i.y), w: i.w * k, h: i.h * k };
      return to.t === 'text' ? { ...to, size: to.size * k } : to;
    }
  }
}

/** Leaves out points that say nothing new (Douglas-Peucker). */
export function simplify<P extends Pt>(points: P[], off: number): P[] {
  if (points.length < 3) return points;
  const keep = new Set([0, points.length - 1]);
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop()!;
    let [far, at] = [off, -1];
    for (let i = from + 1; i < to; i++) {
      const d = distTo(points[i]!, points[from]!, points[to]!);
      if (d > far) [far, at] = [d, i];
    }
    if (at > 0) {
      keep.add(at);
      stack.push([from, at], [at, to]);
    }
  }
  return points.filter((_, i) => keep.has(i));
}

export type Found = { kind: 'line' | 'rect' | 'ellipse' | 'triangle' | 'diamond'; x: number; y: number; x2: number; y2: number };
/** The shape somebody meant with a stroke, or `null`: then it stays as it was drawn. */
export function shapeOf(points: Pt[]): Found | null {
  const box = around(points);
  const size = Math.hypot(box.w, box.h);
  if (points.length < 3 || size < 16) return null;
  const [a, b] = [points[0]!, points.at(-1)!];
  if (dist(a, b) > size * 0.8 && points.every((p) => distTo(p, a, b) < size * 0.05)) return { kind: 'line', x: a.x, y: a.y, x2: b.x, y2: b.y };
  if (dist(a, b) > size * 0.25) return null;
  const whole = { x: box.x, y: box.y, x2: box.x + box.w, y2: box.y + box.h };
  // Which of them has its line closest to all that was drawn, and nothing of its line far from it?
  let best: Found | null = null;
  let least = 0.045;
  for (const kind of ['ellipse', 'rect', 'triangle', 'diamond'] as const) {
    const line = corners({ t: 'shape', z: 0, kind, ...whole, color: '', size: 1, fill: false });
    const off = points.reduce((sum, p) => sum + Math.min(...line.map((c, i) => distTo(p, c, line[(i + 1) % line.length]!))), 0) / points.length / size;
    const missed = kind !== 'ellipse' && line.some((c) => Math.min(...points.map((p) => dist(p, c))) > size * 0.16);
    if (!missed && off < least) [best, least] = [{ kind, ...whole }, off];
  }
  return best;
}

/** The point on a ruler next to `p`, or `null` if it is not close enough to it. `at` is the middle, `half` half its width. */
export function alongRuler(p: Pt, ruler: { x: number; y: number; angle: number }, half: number, near: number): ((q: Pt) => Pt) | null {
  const [c, s] = [Math.cos(ruler.angle), Math.sin(ruler.angle)];
  const off = (q: Pt): number => (q.y - ruler.y) * c - (q.x - ruler.x) * s;
  const d = off(p);
  if (Math.abs(Math.abs(d) - half) > near) return null;
  const edge = d < 0 ? -half : half;
  return (q) => {
    const k = edge - off(q);
    return { x: q.x - k * s, y: q.y + k * c };
  };
}
