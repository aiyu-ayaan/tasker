import { arrowHead, boxOf, boxOfAll, corners, outline, type Pt } from '../shared/ink.js';
import type { CanvasItem } from '../shared/canvas.js';

/** A canvas as a picture for places that only show pictures: the readable copy on GitHub. */

/** More than this is no picture to look at any more. */
const MAX = 5_000_000;
const INK = '#1f2328';
const xml = (s: string): string => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const n = (v: number): string => String(Math.round(v * 100) / 100);
const path = (p: Pt[], closed: boolean): string => `M${p.map((q) => `${n(q.x)} ${n(q.y)}`).join('L')}${closed ? 'Z' : ''}`;

/** shortcut: lines break by a guess at the width of a letter; measure if texts run out of their notes. */
function words(text: string, x: number, y: number, w: number, size: number, color: string): string {
  const most = Math.max(1, Math.floor(w / (size * 0.52)));
  const lines = text.split('\n').flatMap((line) => {
    const out = [''];
    for (const word of line.split(' ')) {
      if (out.at(-1) && out.at(-1)!.length + word.length + 1 > most) out.push(word);
      else out[out.length - 1] += `${out.at(-1) ? ' ' : ''}${word}`;
    }
    return out;
  });
  return `<text fill="${color}" font-family="sans-serif" font-size="${n(size)}">${lines.map((l, i) => `<tspan x="${n(x)}" y="${n(y + size * (1.05 + 1.4 * i))}">${xml(l)}</tspan>`).join('')}</text>`;
}

function draw(i: CanvasItem, titleOf: (to: string) => string): string {
  switch (i.t) {
    case 'ink': {
      const { rings, dots } = outline(i);
      const d = rings.map((r) => path(r, true)).join('') + dots.map((o) => `M${n(o.x + o.r)} ${n(o.y)}a${n(o.r)} ${n(o.r)} 0 1 1 ${n(-2 * o.r)} 0a${n(o.r)} ${n(o.r)} 0 1 1 ${n(2 * o.r)} 0`).join('');
      return `<path fill="${i.color || INK}"${i.tool === 'marker' ? ' opacity=".38"' : ''} d="${d}"/>`;
    }
    case 'shape': {
      const open = i.kind === 'line' || i.kind === 'arrow';
      const [a, b] = arrowHead(i);
      const d = path(corners(i), !open) + (i.kind === 'arrow' ? path([a, { x: i.x2, y: i.y2 }, b], false) : '');
      const c = i.color || INK;
      return `<path stroke="${c}" stroke-width="${n(i.size)}" stroke-linecap="round" stroke-linejoin="round" fill="${i.fill && !open ? c : 'none'}" fill-opacity=".18" d="${d}"/>`;
    }
    case 'text':
      return words(i.text, i.x, i.y, i.w, i.size, i.color || INK);
    case 'sticky': {
      const size = 16;
      return `<rect x="${n(i.x)}" y="${n(i.y)}" width="${n(i.w)}" height="${n(i.h)}" rx="3" fill="${i.color || '#ffe08a'}"/>${words(i.text, i.x + size * 0.7, i.y + size * 0.7, i.w - size * 1.4, size, '#2b2b2b')}`;
    }
    // A picture in a picture is not loaded there. It stands below, in the text of the page.
    case 'image':
      return `<rect x="${n(i.x)}" y="${n(i.y)}" width="${n(i.w)}" height="${n(i.h)}" rx="4" fill="#eaeef2" stroke="#d0d7de"/>`;
    case 'card':
      return `<rect x="${n(i.x)}" y="${n(i.y)}" width="${n(i.w)}" height="${n(i.h)}" rx="10" fill="#fff" stroke="#d0d7de"/>${words(titleOf(i.to), i.x + 14, i.y + i.h / 2 - 11, i.w * 4, 15, INK)}`;
    default:
      return '';
  }
}

export function canvasSvg(items: CanvasItem[], titleOf: (to: string) => string): string | null {
  const all = items.filter((i) => i.t !== 'paper').sort((a, b) => a.z - b.z);
  if (!all.length) return null;
  const b = boxOfAll(all.map(boxOf));
  const by = 24;
  // As on the screen: things, then highlighters, then all other ink.
  const rank = (i: CanvasItem): number => (i.t === 'ink' ? (i.tool === 'marker' ? 1 : 2) : i.t === 'shape' ? 2 : 0);
  let body = '';
  for (const i of all.sort((x, y) => rank(x) - rank(y) || x.z - y.z)) {
    body += draw(i, titleOf);
    if (body.length > MAX) return null;
  }
  const [w, h] = [b.w + 2 * by, b.h + 2 * by];
  const k = Math.min(1, 1600 / Math.max(w, h));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w * k)}" height="${n(h * k)}" viewBox="${n(b.x - by)} ${n(b.y - by)} ${n(w)} ${n(h)}"><rect x="${n(b.x - by)}" y="${n(b.y - by)}" width="100%" height="100%" fill="#fff"/>${body}</svg>\n`;
}
