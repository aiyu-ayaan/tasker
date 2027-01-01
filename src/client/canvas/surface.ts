import { packPoints, SHAPES, type CanvasItem, type Ink, type InkPoint } from '@shared/canvas.js';
import { alongRuler, boxOf, boxOfAll, caught, dist, even, hits, inBox, moved, overlap, rub, shapeOf, type Box, type Pt } from '@shared/ink.js';
import { itemId, type CanvasDoc, type Edit } from './doc.js';
import type { Sign } from './others.js';
import { isDrawn, loopPath, paint, type Drawn } from './paint.js';

/** Everything between the pen and the canvas: which contact counts, what it does, and how the canvas is seen. */

export type InkTool = Ink['tool'];
export type Tool = InkTool | 'eraser' | 'select' | 'hand' | 'shape' | 'text' | 'sticky';
export type Style = { color: string; size: number };
/** Where the tools stand. */
export const BARS = ['left', 'right', 'bottom'] as const;
export type Settings = {
  tool: Tool;
  bar: (typeof BARS)[number];
  styles: Record<InkTool | 'shape', Style>;
  eraser: { part: boolean; size: number };
  shape: { kind: (typeof SHAPES)[number]; fill: boolean };
  sticky: string;
  inkToShape: boolean;
  /** `null`: until a pen is used for the first time a finger draws, from then on it moves the view. */
  touchDraws: boolean | null;
  penSeen: boolean;
  ruler: boolean;
};
export const START: Settings = {
  tool: 'pen',
  // At the lower edge the hand that writes lies on them.
  bar: 'left',
  styles: { pen: { color: '', size: 3 }, pencil: { color: '', size: 4 }, marker: { color: '#ffd43b', size: 18 }, shape: { color: '', size: 3 } },
  eraser: { part: false, size: 16 },
  shape: { kind: 'rect', fill: false },
  sticky: '#ffe08a',
  inkToShape: false,
  touchDraws: null,
  penSeen: false,
  ruler: false,
};

export type View = { x: number; y: number; k: number };
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 8;
export const RULER_HALF = 32;
const RULER_NEAR = 26;

/** A hand that rests while the pen writes: nothing it does counts, and nothing in the moment after. */
const PALM_MS = 500;
/** A contact as large as this is no fingertip. In CSS pixels. */
const PALM_SIZE = 70;
const TAP = 5;
/** A pen held still this long opens the ring of tools. */
const HOLD_MS = 500;
/** How far the head of an arrow and the edge of the ink reach beyond the box of an item. */
const BEYOND = 40;
/** As much as the server takes in one stroke. */
const MAX_POINTS = 20_000;

export type Events = {
  view: (v: View) => void;
  selected: (ids: ReadonlySet<string>) => void;
  /** A new text or note here, or one that is there already. */
  write: (at: Pt, id: string | null) => void;
  open: (id: string) => void;
  penSeen: () => void;
  /** The ring of tools opens here, in the window; `null`: something else has begun. */
  ring: (at: Pt | null) => void;
  /** Where the pointer is, for the others here, and the stroke it draws. */
  tell: (sign: Partial<Sign>) => void;
  /** Whether a drag is currently panning the view. */
  panning?: (on: boolean) => void;
};

type Contact = { x: number; y: number; w: number; t: number; id: number; type: string; shift: boolean };
/** What one contact does from going down to coming up. */
type Action = { move: (all: Contact[], guess: Contact[]) => void; up: () => void; cancel: () => void };

const NO_ACTION: Action = { move: () => {}, up: () => {}, cancel: () => {} };

export class Surface {
  view: View = { x: 0, y: 0, k: 1 };
  settings: Settings = START;
  private _mayWrite = false;
  get mayWrite(): boolean {
    return this._mayWrite;
  }
  set mayWrite(on: boolean) {
    if (this._mayWrite === on) return;
    this._mayWrite = on;
    if (!on) {
      clearTimeout(this.holding);
      this.still = null;
      this.rubber = null;
      this.draws = null;
      this.loop = null;
      for (const a of this.actions.values()) a.cancel();
      this.actions.clear();
      if (this.selected.size) this.select([]);
      this.look('live');
    }
  }
  /** What others are drawing right now. */
  drawing: () => Ink[] = () => [];
  ruler: { x: number; y: number; angle: number } | null = null;
  selected: ReadonlySet<string> = new Set();
  private ink = '#000';
  private accent = '#000';
  private width = 1;
  private height = 1;
  private frame = 0;
  private stale = { base: true, live: true };
  /** What is drawn on the upper canvas until it is finished. */
  private draws: Drawn | null = null;
  private loop: Pt[] | null = null;
  private rubber: { at: Pt; r: number } | null = null;

  private actions = new Map<number, Action>();
  private touches = new Map<number, Pt>();
  /** Touches of which nothing comes any more. */
  private dead = new Set<number>();
  private pen: number | null = null;
  private penAt = -Infinity;
  /** Where the pen came down, as long as it has not moved. */
  private still: Pt | null = null;
  private holding: ReturnType<typeof setTimeout> | undefined;
  private pinch: { d: number; mid: Pt; view: View } | null = null;
  private readonly base: CanvasRenderingContext2D;
  private readonly live: CanvasRenderingContext2D;
  private readonly off: (() => void)[] = [];
  private _space = false;
  get space(): boolean {
    return this._space;
  }
  set space(on: boolean) {
    if (this._space === on) return;
    this._space = on;
    if (on && this.rubber) {
      this.rubber = null;
      this.look('live');
    }
  }
  /** What has just begun leaves the selection as it is. */
  private keeps = false;

  constructor(
    private readonly box: HTMLElement,
    base: HTMLCanvasElement,
    live: HTMLCanvasElement,
    readonly doc: CanvasDoc,
    private readonly tell: Events,
  ) {
    this.base = base.getContext('2d')!;
    this.live = live.getContext('2d')!;
    const on = <K extends keyof HTMLElementEventMap>(name: K, fn: (e: HTMLElementEventMap[K]) => void): void => {
      live.addEventListener(name, fn, { passive: false });
      this.off.push(() => live.removeEventListener(name, fn));
    };
    on('pointerdown', (e) => this.down(e));
    on('pointermove', (e) => this.move(e));
    on('pointerup', (e) => this.up(e, false));
    on('pointercancel', (e) => this.up(e, true));
    on('pointerleave', () => this.hover(null));
    on('contextmenu', (e) => e.preventDefault());
    on('dblclick', (e) => this.twice(this.world(this.local(e))));
    // Safari would begin to select text or scroll although `touch-action` says no.
    on('touchstart', (e) => e.preventDefault());
    const wheel = (e: WheelEvent): void => this.wheel(e);
    box.addEventListener('wheel', wheel, { passive: false });
    const size = new ResizeObserver(() => this.resize());
    size.observe(box);
    this.off.push(() => box.removeEventListener('wheel', wheel), () => size.disconnect(), doc.subscribe(() => this.look()));
    this.resize();
  }
  destroy(): void {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.holding);
    for (const a of this.actions.values()) a.cancel();
    this.off.forEach((f) => f());
  }

  /* --------------------------------------------------------------- Seeing */

  world = (p: Pt): Pt => ({ x: p.x / this.view.k + this.view.x, y: p.y / this.view.k + this.view.y });
  private local(e: { clientX: number; clientY: number }): Pt {
    const r = this.box.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  get middle(): Pt {
    return this.world({ x: this.width / 2, y: this.height / 2 });
  }
  private resize(): void {
    const { width, height } = this.box.getBoundingClientRect();
    [this.width, this.height] = [Math.max(1, width), Math.max(1, height)];
    const dpr = window.devicePixelRatio || 1;
    for (const c of [this.base.canvas, this.live.canvas]) {
      c.width = Math.round(this.width * dpr);
      c.height = Math.round(this.height * dpr);
    }
    this.drawn = null;
    this.themed();
  }
  /** The colours may be others now. */
  themed(): void {
    const style = getComputedStyle(this.box);
    this.ink = style.getPropertyValue('--ink').trim() || '#000';
    this.accent = style.getPropertyValue('--accent').trim() || '#36c';
    this.look();
  }
  look(what: 'both' | 'live' = 'both'): void {
    this.stale.live = true;
    if (what === 'both') this.stale.base = true;
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      if (this.stale.base) this.drawBase();
      if (this.stale.live) this.drawLive();
      this.stale = { base: false, live: false };
    });
  }
  private clear(ctx: CanvasRenderingContext2D): void {
    const { x, y, k } = this.view;
    const s = ctx.canvas.width / this.width;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.setTransform(s * k, 0, 0, s * k, -x * k * s, -y * k * s);
  }
  /** What the lower canvas shows, so that only what became different is drawn. `x`, `y`: where it begins, in its own pixels. */
  private drawn: { x: number; y: number; k: number; w: number; h: number; ink: string; items: Map<string, Drawn> } | null = null;
  private drawBase(): void {
    const { width: w, height: h } = this.base.canvas;
    const { k } = this.view;
    const s = (w / this.width) * k;
    // Whole pixels, so that what is there can be moved along with the view.
    const [x, y] = [Math.round(this.view.x * s), Math.round(this.view.y * s)];
    const items = new Map(this.doc.list.filter((e): e is [string, Drawn] => isDrawn(e[1])));
    const was = this.drawn;
    this.drawn = { x, y, k, w, h, ink: this.ink, items };
    if (!was || was.k !== k || was.w !== w || was.h !== h || was.ink !== this.ink) return this.drawPart(0, 0, w, h);
    const [dx, dy] = [was.x - x, was.y - y];
    if (Math.abs(dx) >= w || Math.abs(dy) >= h) return this.drawPart(0, 0, w, h);
    if (dx || dy) {
      this.base.setTransform(1, 0, 0, 1, 0, 0);
      this.base.globalCompositeOperation = 'copy';
      this.base.drawImage(this.base.canvas, dx, dy);
      this.base.globalCompositeOperation = 'source-over';
      if (dx) this.drawPart(dx > 0 ? 0 : w + dx, 0, Math.abs(dx), h);
      if (dy) this.drawPart(0, dy > 0 ? 0 : h + dy, w, Math.abs(dy));
    }
    const other: Box[] = [];
    for (const [id, i] of items) if (was.items.get(id) !== i) other.push(boxOf(i));
    for (const [id, i] of was.items) if (items.get(id) !== i) other.push(boxOf(i));
    if (!other.length) return;
    const b = boxOfAll(other);
    const [l, t] = [Math.max(0, Math.floor((b.x - BEYOND) * s - x)), Math.max(0, Math.floor((b.y - BEYOND) * s - y))];
    const [r, u] = [Math.min(w, Math.ceil((b.x + b.w + BEYOND) * s - x)), Math.min(h, Math.ceil((b.y + b.h + BEYOND) * s - y))];
    if (r > l && u > t) this.drawPart(l, t, r - l, u - t);
  }
  /** Draws a part of the lower canvas anew, given in its pixels. */
  // shortcut: a zoom draws all strokes in view anew with every frame; keep them as tiles if that gets slow with many thousands.
  private drawPart(l: number, t: number, w: number, h: number): void {
    const { x, y, items } = this.drawn!;
    const s = (this.base.canvas.width / this.width) * this.view.k;
    this.base.setTransform(1, 0, 0, 1, 0, 0);
    this.base.save();
    this.base.beginPath();
    this.base.rect(l, t, w, h);
    this.base.clip();
    this.base.clearRect(l, t, w, h);
    this.base.setTransform(s, 0, 0, s, -x, -y);
    const seen: Box = { x: (x + l) / s - BEYOND, y: (y + t) / s - BEYOND, w: w / s + 2 * BEYOND, h: h / s + 2 * BEYOND };
    const all = [...items.values()].filter((i) => overlap(boxOf(i), seen));
    const marker = (i: Drawn): boolean => i.t === 'ink' && i.tool === 'marker';
    // A highlighter never covers what is written.
    for (const i of all) if (marker(i)) paint(this.base, i, this.ink);
    for (const i of all) if (!marker(i)) paint(this.base, i, this.ink);
    this.base.restore();
  }
  private drawLive(): void {
    const ctx = this.live;
    const { k } = this.view;
    this.clear(ctx);
    for (const i of this.drawing()) paint(ctx, i, this.ink);
    if (this.draws) paint(ctx, this.draws, this.ink);
    ctx.lineWidth = 1.5 / k;
    ctx.strokeStyle = this.accent;
    if (this.loop) {
      ctx.setLineDash([6 / k, 5 / k]);
      ctx.stroke(loopPath(this.loop));
      ctx.setLineDash([]);
    }
    const box = this.selection;
    if (box) {
      ctx.strokeRect(box.x, box.y, box.w, box.h);
      if (this.mayWrite) {
        const h = this.handle(box);
        ctx.fillStyle = this.accent;
        ctx.beginPath();
        ctx.arc(h.x, h.y, 6 / k, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (this.rubber) {
      ctx.strokeStyle = this.ink;
      ctx.lineWidth = 1 / k;
      ctx.beginPath();
      ctx.arc(this.rubber.at.x, this.rubber.at.y, this.rubber.r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  setView(v: View): void {
    this.view = { ...v, k: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.k)) };
    this.tell.view(this.view);
    this.look();
  }
  /** What lies under `at` (in the window) stays there. */
  zoom(k: number, at: Pt = { x: this.width / 2, y: this.height / 2 }): void {
    const w = this.world(at);
    const to = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
    this.setView({ k: to, x: w.x - at.x / to, y: w.y - at.y / to });
  }
  /** Brings a place into the middle. */
  goTo(p: Pt): void {
    this.setView({ ...this.view, x: p.x - this.width / 2 / this.view.k, y: p.y - this.height / 2 / this.view.k });
  }
  showAll(): void {
    const all = this.doc.list.filter(([, i]) => i.t !== 'paper').map(([, i]) => boxOf(i));
    if (!all.length) return this.setView({ x: -this.width / 2, y: -this.height / 2, k: 1 });
    const b = boxOfAll(all);
    // Nothing lies below the tools.
    const side = this.settings.bar === 'bottom' ? 60 : Math.min(230, this.width / 2);
    const k = Math.min(1, (this.width - side) / Math.max(1, b.w), (this.height - 140) / Math.max(1, b.h));
    const to = Math.max(MIN_ZOOM, k);
    this.setView({ k: to, x: b.x + b.w / 2 - this.width / 2 / to, y: b.y + b.h / 2 - this.height / 2 / to });
  }
  private wheel(e: WheelEvent): void {
    if ((e.target as Element).closest('.cv-bar, .cv-top, .cv-ring, .cv-ruler, textarea')) return;
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? this.height : 1;
    const [dx, dy] = [e.deltaX * unit, e.deltaY * unit];
    if (e.ctrlKey || e.metaKey) return this.zoom(this.view.k * Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.008), this.local(e));
    const [x, y] = e.shiftKey && !dx ? [dy, 0] : [dx, dy];
    this.setView({ ...this.view, x: this.view.x + x / this.view.k, y: this.view.y + y / this.view.k });
  }

  /* ----------------------------------------------------------- Selecting */

  select(ids: Iterable<string>): void {
    this.selected = new Set(ids);
    this.tell.selected(this.selected);
    this.look('live');
  }
  get selection(): Box | null {
    if (!this.selected.size) return null;
    const boxes = this.doc.list.filter(([id]) => this.selected.has(id)).map(([, i]) => boxOf(i));
    if (!boxes.length) return null;
    const [b, by] = [boxOfAll(boxes), 6 / this.view.k];
    return { x: b.x - by, y: b.y - by, w: b.w + 2 * by, h: b.h + 2 * by };
  }
  private handle = (b: Box): Pt => ({ x: b.x + b.w, y: b.y + b.h });
  private find(p: Pt, by: number): string | null {
    const all = this.doc.list;
    // Ink lies above everything else, so it is found first.
    for (const drawn of [true, false]) for (let n = all.length - 1; n >= 0; n--) if (isDrawn(all[n]![1]) === drawn && hits(all[n]![1], p, by)) return all[n]![0];
    return null;
  }
  private twice(p: Pt): void {
    const id = this.find(p, 6 / this.view.k);
    const item = id && this.doc.items.get(id);
    if (!item) return;
    if ((item.t === 'text' || item.t === 'sticky') && this.mayWrite) this.tell.write(p, id);
    if (item.t === 'card') this.tell.open(id);
  }

  /* ------------------------------------------------------- Which contact */

  private contact(e: PointerEvent): Contact {
    const p = this.world(this.local(e));
    return { ...p, w: this.weight(e), t: e.timeStamp, id: e.pointerId, type: e.pointerType, shift: e.shiftKey };
  }
  private weight(e: PointerEvent): number {
    if (e.pointerType !== 'pen') return 0.5;
    const flat = Math.min(1, Math.hypot(e.tiltX, e.tiltY) / 60);
    // A pencil held flat draws with its side.
    return this.settings.tool === 'pencil' ? Math.min(1, e.pressure * 0.7 + flat * 0.6) : e.pressure || 0.5;
  }
  private get touchDraws(): boolean {
    return this.settings.touchDraws ?? !this.settings.penSeen;
  }
  /** The hand that holds the pen, not a finger that means something. */
  palm(e: PointerEvent): boolean {
    return e.pointerType === 'touch' && (this.pen !== null || e.timeStamp - this.penAt < PALM_MS || (Math.max(e.width, e.height) > PALM_SIZE && this.settings.penSeen));
  }
  /** Everything a finger or a palm has begun is taken back. */
  private dropTouches(): void {
    for (const id of this.touches.keys()) {
      this.actions.get(id)?.cancel();
      this.actions.delete(id);
      this.dead.add(id);
    }
    this.touches.clear();
    this.pinch = null;
  }

  private down(e: PointerEvent): void {
    e.preventDefault();
    this.box.focus({ preventScroll: true });
    const at = this.local(e);
    if (e.pointerType === 'touch') {
      if (this.palm(e)) return void this.dead.add(e.pointerId);
      this.touches.set(e.pointerId, at);
      if (this.touches.size === 2) {
        for (const id of this.touches.keys()) {
          this.actions.get(id)?.cancel();
          this.actions.delete(id);
        }
        const [a, b] = [...this.touches.values()] as [Pt, Pt];
        this.pinch = { d: Math.max(1, dist(a, b)), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, view: this.view };
      }
      if (this.touches.size > 1) return;
    } else if (this.actions.size) {
      // A pen counts more than a finger that is already there; a second button does not.
      if (e.pointerType !== 'pen' || this.pen !== null) return;
      this.dropTouches();
    }
    if (e.pointerType === 'pen') {
      this.dropTouches();
      this.pen = e.pointerId;
      if (!this.settings.penSeen) this.tell.penSeen();
    }
    this.live.canvas.setPointerCapture(e.pointerId);
    this.tell.ring(null);
    if (e.pointerType === 'mouse' && e.button === 2 && this.mayWrite) return this.tell.ring(at);
    this.actions.set(e.pointerId, this.begin(e, at));
    if (e.pointerType === 'pen' && this.mayWrite) {
      this.still = at;
      clearTimeout(this.holding);
      this.holding = setTimeout(() => this.held(), HOLD_MS);
    }
    this.look('live');
  }

  /** What the pen has begun is taken back, and nothing more comes of it until it is lifted. */
  private held(): void {
    if (this.pen === null || !this.still) return;
    this.actions.get(this.pen)?.cancel();
    this.actions.set(this.pen, NO_ACTION);
    this.tell.ring(this.still);
    this.still = null;
    this.look('live');
  }

  private begin(e: PointerEvent, at: Pt): Action {
    this.keeps = false;
    const action = this.starts(e, at);
    // What the button of the pen had selected stays only until something else is begun.
    if (!this.keeps && this.selected.size) this.select([]);
    return action;
  }
  private starts(e: PointerEvent, at: Pt): Action {
    const { tool } = this.settings;
    if (e.button === 1 || this.space || (e.pointerType === 'touch' && !this.touchDraws) || tool === 'hand' || !this.mayWrite) return this.pans(at);
    const c = this.contact(e);
    // The other end of the pen, and the button at its side.
    if (e.button === 5 || e.buttons & 32) return this.erases(c);
    if (e.pointerType === 'pen' && (e.button === 2 || e.buttons & 2)) return this.selects(c);
    if (e.button !== 0) return NO_ACTION;
    switch (tool) {
      case 'eraser':
        return this.erases(c);
      case 'select':
        return this.selects(c);
      case 'shape':
        return this.shapes(c);
      case 'text':
      case 'sticky':
        return this.writes(c);
      default:
        return this.inks(c, tool);
    }
  }

  private move(e: PointerEvent): void {
    if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId, this.local(e));
    if (this.pinch && this.touches.size >= 2) {
      const [a, b] = [...this.touches.values()] as [Pt, Pt];
      const { d, mid, view } = this.pinch;
      const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (view.k * dist(a, b)) / d));
      return this.setView({ k, x: mid.x / view.k + view.x - (a.x + b.x) / 2 / k, y: mid.y / view.k + view.y - (a.y + b.y) / 2 / k });
    }
    // Also above the canvas: the hand lies down before the pen does.
    if (e.pointerType === 'pen') this.penAt = e.timeStamp;
    const action = this.actions.get(e.pointerId);
    if (!action) return e.pointerType === 'touch' ? undefined : this.hover(this.world(this.local(e)));
    if (this.still && e.pointerId === this.pen && dist(this.local(e), this.still) > TAP) this.still = null;
    this.tell.tell({ at: this.world(this.local(e)) });
    const all = e.getCoalescedEvents?.() ?? [];
    action.move((all.length ? all : [e]).map((x) => this.contact(x)), (e.getPredictedEvents?.() ?? []).slice(0, 2).map((x) => this.contact(x)));
  }

  private up(e: PointerEvent, lost: boolean): void {
    this.touches.delete(e.pointerId);
    this.dead.delete(e.pointerId);
    if (this.touches.size < 2 && this.pinch) {
      this.pinch = null;
      // The finger that is left does not begin to draw.
      for (const id of this.touches.keys()) this.dead.add(id);
      this.touches.clear();
    }
    if (e.pointerId === this.pen) {
      this.pen = null;
      this.still = null;
      this.penAt = e.timeStamp;
    }
    const action = this.actions.get(e.pointerId);
    this.actions.delete(e.pointerId);
    // The system takes a touch away when it was a palm. What a pen wrote stays.
    if (lost && e.pointerType === 'touch') action?.cancel();
    else action?.up();
    this.look('live');
  }
  private hover(p: Pt | null): void {
    this.tell.tell({ at: p });
    const rubber = p && this.mayWrite && !this._space && this.settings.tool === 'eraser' ? { at: p, r: this.reach } : null;
    if (!rubber && !this.rubber) return;
    this.rubber = rubber;
    this.look('live');
  }

  /* --------------------------------------------------------- What it does */

  private pans(from: Pt): Action {
    this.keeps = true;
    this.tell.panning?.(true);
    const view = this.view;
    let far = 0;
    const id = this.find(this.world(from), 4 / view.k);
    const stop = (): void => this.tell.panning?.(false);
    return {
      move: ([...all]) => {
        const c = all.at(-1)!;
        // Back to the window, which does not move along.
        const at = { x: (c.x - this.view.x) * this.view.k, y: (c.y - this.view.y) * this.view.k };
        far = Math.max(far, dist(at, from));
        if (far > TAP) this.setView({ ...view, x: view.x - (at.x - from.x) / view.k, y: view.y - (at.y - from.y) / view.k });
      },
      up: () => {
        stop();
        if (far <= TAP && id && this.doc.items.get(id)?.t === 'card') this.tell.open(id);
      },
      cancel: () => {
        stop();
        this.setView(view);
      },
    };
  }

  private inks(first: Contact, tool: InkTool): Action {
    const style = this.settings.styles[tool];
    const z = this.doc.top;
    const { k } = this.view;
    const snap = this.ruler && alongRuler(first, this.ruler, RULER_HALF / k, RULER_NEAR / k);
    const points: InkPoint[] = [];
    const id = itemId();
    let last = first;
    const add = (c: Contact, to = points): void => {
      const p = snap ? snap(c) : c;
      const before = to.at(-1);
      let { w } = c;
      if (c.type !== 'pen') {
        // Without pressure the speed makes the line alive: fast is a little thinner.
        const speed = c === first ? 0 : (dist(c, last) * k) / Math.max(1, c.t - last.t);
        w = Math.max(0.4, 0.7 - speed * 0.1);
      }
      if (!before || dist(p, before) * k >= 0.8) to.push({ x: p.x, y: p.y, w });
    };
    // A mouse gives whole pixels, a pen much finer steps.
    const soft = (first.type === 'pen' ? 1.6 : first.type === 'mouse' ? 4.5 : 2.6) / k;
    const item = (p: InkPoint[]): Ink => ({ t: 'ink', z, tool, ...style, ...packPoints(even(p, 3 / k, soft).slice(0, MAX_POINTS)) });
    add(first);
    this.draws = item(points);
    return {
      move: (all, guess) => {
        for (const c of all) {
          add(c);
          last = c;
        }
        // Where the pen will be when the picture is on the screen. It is not kept.
        const ahead = guess.length ? [...points] : points;
        for (const c of guess) add(c, ahead);
        this.draws = item(ahead);
        this.tell.tell({ stroke: { id, ink: this.draws as Ink } });
        this.look('live');
      },
      up: () => {
        this.draws = null;
        this.tell.tell({ stroke: null });
        if (points.length > 1 && !snap && dist(last, points.at(-1)!)) points.push({ x: last.x, y: last.y, w: points.at(-1)!.w });
        const found = this.settings.inkToShape && tool !== 'marker' ? shapeOf(points) : null;
        this.doc.edit(new Map([[id, found ? { t: 'shape', z, ...found, ...style, fill: false } : item(points)]]));
      },
      cancel: () => {
        this.draws = null;
        this.tell.tell({ stroke: null });
        this.look('live');
      },
    };
  }

  private shapes(first: Contact): Action {
    const { shape, styles } = this.settings;
    const z = this.doc.top;
    let to: Pt = first;
    const make = (): Drawn => ({ t: 'shape', z, kind: shape.kind, x: first.x, y: first.y, x2: to.x, y2: to.y, ...styles.shape, fill: shape.fill });
    return {
      move: (all) => {
        const c = all.at(-1)!;
        to = c;
        if (c.shift) {
          const [dx, dy] = [c.x - first.x, c.y - first.y];
          if (shape.kind === 'line' || shape.kind === 'arrow') {
            const a = (Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * Math.PI) / 12;
            to = { x: first.x + Math.hypot(dx, dy) * Math.cos(a), y: first.y + Math.hypot(dx, dy) * Math.sin(a) };
          } else {
            const s = Math.max(Math.abs(dx), Math.abs(dy));
            to = { x: first.x + s * Math.sign(dx || 1), y: first.y + s * Math.sign(dy || 1) };
          }
        }
        this.draws = make();
        this.look('live');
      },
      up: () => {
        this.draws = null;
        if (dist(first, to) * this.view.k > TAP) this.doc.edit(new Map([[itemId(), make()]]));
      },
      cancel: () => {
        this.draws = null;
        this.look('live');
      },
    };
  }

  private get reach(): number {
    return this.settings.eraser.size / 2 / this.view.k;
  }
  private erases(first: Contact): Action {
    const edit: Edit = new Map();
    let last: Pt = first;
    const go = (to: Pt): void => {
      const before = edit.size;
      const now = [...this.doc.items, ...[...edit].filter(([id, i]) => i && !this.doc.items.has(id))] as [string, CanvasItem][];
      let touched = false;
      for (const [id, item] of now) {
        if (edit.get(id) === null || !isDrawn(item)) continue;
        if (item.t === 'ink') {
          const left = rub(item, last, to, this.reach);
          if (!left) continue;
          edit.set(id, null);
          touched = true;
          if (this.settings.eraser.part) for (const part of left) edit.set(itemId(), part);
        } else if (hits(item, to, this.reach) || hits(item, last, this.reach)) {
          edit.set(id, null);
          touched = true;
        }
      }
      last = to;
      this.rubber = { at: to, r: this.reach };
      if (touched || edit.size !== before) this.doc.preview(new Map(edit));
      else this.look('live');
    };
    go(first);
    const over = (): void => void (this.rubber = null);
    return {
      move: (all) => all.forEach(go),
      up: () => {
        over();
        // Pieces that came and went again were never there.
        for (const [id, i] of edit) if (!i && !this.doc.items.has(id)) edit.delete(id);
        this.doc.edit(edit);
      },
      cancel: () => {
        over();
        this.doc.preview(new Map());
      },
    };
  }

  private selects(first: Contact): Action {
    this.keeps = true;
    const { k } = this.view;
    const near = (first.type === 'touch' ? 14 : 7) / k;
    const box = this.selection;
    if (box && dist(first, this.handle(box)) < near + 8 / k) return this.drags(first, { x: box.x, y: box.y }, box);
    const id = this.find(first, near);
    if (box && inBox(first, box) && !(first.shift && id)) return this.drags(first, null, box, id);
    if (id) {
      const had = this.selected.has(id);
      this.select(first.shift ? (had ? [...this.selected].filter((x) => x !== id) : [...this.selected, id]) : [id]);
      return this.drags(first, null, this.selection ?? { ...first, w: 0, h: 0 });
    }
    const loop: Pt[] = [first];
    return {
      move: (all) => {
        for (const c of all) if (dist(c, loop.at(-1)!) * k > 3) loop.push({ x: c.x, y: c.y });
        this.loop = loop;
        this.look('live');
      },
      up: () => {
        this.loop = null;
        const got = loop.length > 3 ? this.doc.list.filter(([, i]) => caught(i, loop)).map(([x]) => x) : [];
        this.select(first.shift ? [...this.selected, ...got] : got);
      },
      cancel: () => {
        this.loop = null;
        this.look('live');
      },
    };
  }

  /** Moves what is selected, or with `from` makes it larger and smaller, seen from there. `tapped`: what a tap picks out of several. */
  private drags(first: Contact, from: Pt | null, box: Box, tapped: string | null = null): Action {
    const all = [...this.selected].flatMap((id) => (this.doc.items.has(id) ? [[id, this.doc.items.get(id)!] as const] : []));
    let edit: Edit = new Map();
    let far = 0;
    return {
      move: (cs) => {
        const c = cs.at(-1)!;
        far = Math.max(far, dist(c, first) * this.view.k);
        if (far <= TAP) return;
        const k = from ? Math.max(0.05, Math.hypot(c.x - from.x, c.y - from.y) / Math.max(1, Math.hypot(box.w, box.h))) : 1;
        edit = new Map(all.map(([id, i]) => [id, from ? moved(i, 0, 0, k, from) : moved(i, c.x - first.x, c.y - first.y)]));
        this.doc.preview(edit);
      },
      up: () => {
        if (edit.size) this.doc.edit(edit);
        else if (!from && !first.shift && this.selected.size > 1) this.select(tapped ? [tapped] : []);
      },
      cancel: () => this.doc.preview(new Map()),
    };
  }

  private writes(first: Contact): Action {
    let far = 0;
    return {
      move: (all) => void (far = Math.max(far, dist(all.at(-1)!, first) * this.view.k)),
      up: () => {
        if (far > 3 * TAP) return;
        const id = this.find(first, 0);
        const t = id && this.doc.items.get(id)?.t;
        this.tell.write(first, t === 'text' || t === 'sticky' ? id : null);
      },
      cancel: () => {},
    };
  }
}

/** The ring of tools around the pen: its size, and the two circles its buttons stand on. */
export const RING = { size: 148, tools: 119, options: 68 };
/** The middle of the ring as near to `at` as the window allows. */
export const ringAt = (at: Pt, width: number, height: number): Pt => {
  const fit = (v: number, room: number): number => (room < 2 * RING.size ? room / 2 : Math.min(room - RING.size, Math.max(RING.size, v)));
  return { x: fit(at.x, width), y: fit(at.y, height) };
};
/** Smaller where the window is too low or too narrow for it. */
export const ringScale = (width: number, height: number): number => Math.min(1, Math.min(width, height) / (2 * RING.size));
/** The place of one of `n` buttons, seen from the middle; the first stands on top. */
export const onRing = (i: number, n: number, r: number): Pt => {
  const a = (i / n) * 2 * Math.PI - Math.PI / 2;
  return { x: r * Math.cos(a), y: r * Math.sin(a) };
};
/** Whether pressing Space on `target` should switch to the hand tool instead of typing or activating another control. */
export const isSpacePanTarget = (target: EventTarget | null, box: Node | null): boolean => {
  if (!target || typeof target !== 'object') return true;
  const el = target as Partial<Element>;
  if (typeof el.closest !== 'function') return true;
  if (el.closest('textarea, input, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"], .menu')) return false;
  if (box && typeof box.contains === 'function' && box.contains(target as Node)) return true;
  return el.tagName === 'BODY' || el.tagName === 'HTML';
};
/** Which tool is active on screen right now. */
export const activeTool = (tool: Tool, mayWrite: boolean, space: boolean): Tool => (!mayWrite || space ? 'hand' : tool);
