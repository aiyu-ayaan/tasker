import { z } from 'zod';
import { text } from './api.js';

/**
 * A canvas: a page that is an endless surface instead of text. It holds items, each stored and sent by itself, so that
 * several people can draw at once. If two change the same item, the later change counts. `Canvas.kt` holds the same rules.
 */

/** Lengths are in canvas units, one of which is a CSS pixel at 100 %. */
const place = z.number().min(-1e8).max(1e8);
const length = z.number().min(0).max(1e6);
/** `''`: the colour of the text, which follows the theme. */
const color = z.string().regex(/^(#[0-9a-f]{6})?$/i);
const words = z.string().max(20_000);
const box = { x: place, y: place, w: length, h: length };
/** What lies above what. */
const z0 = { z: z.number().min(-1e12).max(1e15) };

export const INK_TOOLS = ['pen', 'pencil', 'marker'] as const;
export const SHAPES = ['line', 'arrow', 'rect', 'ellipse', 'triangle', 'diamond'] as const;
export const PAPERS = ['blank', 'dots', 'grid', 'lines'] as const;

export const canvasItem = z.discriminatedUnion('t', [
  /** `pts`: x, y and width factor (0 to 100) one after the other, whole numbers; x and y in parts of a unit (`per`, tenths without it), after the first point as the way from the one before. */
  z.object({ t: z.literal('ink'), ...z0, tool: z.enum(INK_TOOLS), color, size: length, per: z.union([z.literal(10), z.literal(100)]).optional(), pts: z.array(z.number().int()).min(3).max(60_000).refine((p) => p.length % 3 === 0) }),
  /** From one corner or end to the other. */
  z.object({ t: z.literal('shape'), ...z0, kind: z.enum(SHAPES), x: place, y: place, x2: place, y2: place, color, size: length, fill: z.boolean() }),
  z.object({ t: z.literal('text'), ...z0, ...box, text: words, color, size: length }),
  z.object({ t: z.literal('sticky'), ...z0, ...box, text: words, color }),
  z.object({ t: z.literal('image'), ...z0, ...box, src: z.string().regex(/^\/api\/bilder\/[\w-]{1,64}$/) }),
  /** Shows a task (`$142`) or a page (`/s/<id>`). */
  z.object({ t: z.literal('card'), ...z0, ...box, to: z.string().regex(/^(\$[1-9]\d{0,9}|\/s\/[\w-]{1,64})$/) }),
  /** With the id `paperId`. A copied canvas brings its own id along, so the uppermost counts and is the one to change. */
  z.object({ t: z.literal('paper'), ...z0, kind: z.enum(PAPERS) }),
]);
export type CanvasItem = z.infer<typeof canvasItem>;
export type Ink = Extract<CanvasItem, { t: 'ink' }>;

/** An item as it is stored: `data` is the item as JSON, or that sealed; `null` removes it. */
export type CanvasRow = { id: string; data: string };
export type CanvasChange = { id: string; data: string | null };

const MAX_ITEM = 400_000;
export const canvasBody = z.object({
  items: z.array(z.object({ id: z.string().regex(/^i[\w-]{12}$/), data: z.string().min(1).max(MAX_ITEM).nullable() })).max(2000),
  /** The words on it, see `canvasText`. */
  text: text(200_000).optional(),
});
export type CanvasBody = z.infer<typeof canvasBody>;

/** Everybody who sets the paper sets the same item. */
export const paperId = (noteId: string): string => `i${noteId.slice(1)}`;

/** What cannot be read is `null`: from a newer version, or damaged. */
export function readItem(data: string): CanvasItem | null {
  try {
    return canvasItem.safeParse(JSON.parse(data)).data ?? null;
  } catch {
    return null;
  }
}

/** The words on a canvas from top to bottom, as the text of its page: for the search, links to tasks and pages, and pictures. */
export function canvasText(items: Iterable<CanvasItem>): string {
  const out: { x: number; y: number; md: string }[] = [];
  for (const i of items) {
    if (i.t === 'text' || i.t === 'sticky') out.push({ x: i.x, y: i.y, md: i.text.trim() });
    if (i.t === 'image') out.push({ x: i.x, y: i.y, md: `![](${i.src})` });
    if (i.t === 'card') out.push({ x: i.x, y: i.y, md: i.to.startsWith('$') ? i.to : `[…](${i.to})` });
  }
  let md = '';
  for (const o of out.sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (!o.md) continue;
    const next = md ? `${md}\n\n${o.md}` : o.md;
    // As long as a page may be; the items themselves are all there.
    if (next.length > 190_000) break;
    md = next;
  }
  return md;
}

/* ---------------------------------------------------------------------- Ink */

export type InkPoint = { x: number; y: number; w: number };

/** So fine that nothing of it shows at the largest zoom. */
const PER = 100;
/** The fields of a stroke that hold its points. */
export function packPoints(points: InkPoint[]): { per: 100; pts: number[] } {
  const out: number[] = [];
  let [px, py] = [0, 0];
  for (const p of points) {
    const [x, y] = [Math.round(p.x * PER), Math.round(p.y * PER)];
    out.push(x - px, y - py, Math.round(Math.min(1, Math.max(0, p.w)) * 100));
    [px, py] = [x, y];
  }
  return { per: PER, pts: out };
}

export function unpackPoints({ pts, per = 10 }: { pts: number[]; per?: number }): InkPoint[] {
  const out: InkPoint[] = [];
  let [x, y] = [0, 0];
  for (let i = 0; i + 2 < pts.length; i += 3) {
    x += pts[i]!;
    y += pts[i + 1]!;
    out.push({ x: x / per, y: y / per, w: pts[i + 2]! / 100 });
  }
  return out;
}
