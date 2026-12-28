import { canvasText, readItem, type CanvasChange, type CanvasItem, type CanvasRow } from '@shared/canvas.js';
import { tx } from '@shared/i18n/index.js';
import { api, unanswered } from '../api.js';
import { localCopy } from '../localCopy.js';
import { sealer } from '../sealer.js';
import { mayCopy, useStore } from '../store.js';
import { newKey } from '../work.js';

/**
 * What lies on a canvas, on this device: shown at once, kept in the browser, and sent a moment later. Of an item that was
 * changed here and there, the change that arrives last at the server counts.
 */

const SEND_MS = 350;
const AGAIN_MS = 5000;
/** As much as goes in one request. The server takes 2000 items and 64 MB. */
const MAX_ITEMS = 500;
const MAX_CHARS = 4_000_000;
const MAX_UNDO = 200;

export const itemId = (): string => `i${newKey().slice(0, 12)}`;

/** `null`: gone. */
export type Edit = Map<string, CanvasItem | null>;
type Step = { before: Edit; after: Edit };

const open = new Map<string, CanvasDoc>();
const waiting = new Set<string>();

export class CanvasDoc {
  readonly items = new Map<string, CanvasItem>();
  /** What is being drawn, moved or rubbed out right now. */
  private draft: Edit = new Map();
  /** As they are stored, also those this version cannot read. */
  private rows = new Map<string, string>();
  private pending = new Map<string, string | null>();
  private listeners = new Set<() => void>();
  private undone: Step[] = [];
  private done: Step[] = [];
  private users = 0;
  private started: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sending: Promise<void> | null = null;
  private text: string | null = null;
  private shown: [string, CanvasItem][] | null = null;
  /** Counted up with every change, for React. */
  version = 0;
  state: 'loading' | 'ready' | 'locked' | 'failed' = 'loading';

  private constructor(readonly id: string) {}

  /** One for each canvas, however many show it. Has to be left again. */
  static join(id: string): CanvasDoc {
    let doc = open.get(id);
    if (!doc) {
      open.set(id, (doc = new CanvasDoc(id)));
      doc.started = doc.start();
    }
    doc.users++;
    return doc;
  }
  leave(): void {
    if (--this.users) return;
    void this.started.then(() => this.flush()).then(() => {
      // Somebody may have come back; what could not be sent is tried again as long as the page is open.
      if (this.users || this.pending.size) return;
      clearTimeout(this.timer);
      if (open.get(this.id) === this) open.delete(this.id);
    });
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  private changed(): void {
    this.version++;
    this.shown = null;
    for (const fn of this.listeners) fn();
  }

  /** From the lowest to the uppermost, with what is being changed right now. */
  get list(): [string, CanvasItem][] {
    if (this.shown) return this.shown;
    const all = new Map(this.items);
    for (const [id, item] of this.draft) {
      if (item) all.set(id, item);
      else all.delete(id);
    }
    return (this.shown = [...all].sort(([a, x], [b, y]) => x.z - y.z || (a < b ? -1 : 1)));
  }
  get top(): number {
    return this.list.reduce((n, [, i]) => Math.max(n, i.z), 0) + 1;
  }

  /* ------------------------------------------------------------- Changing */

  /** Shows it without keeping it. */
  preview(draft: Edit): void {
    this.draft = draft;
    this.changed();
  }
  /** One step that can be undone. */
  edit(after: Edit): void {
    this.draft = new Map();
    if (!after.size) return this.changed();
    const before: Edit = new Map([...after.keys()].map((id) => [id, this.items.get(id) ?? null]));
    this.done.push({ before, after });
    if (this.done.length > MAX_UNDO) this.done.shift();
    this.undone = [];
    this.write(after);
  }
  get canUndo(): boolean {
    return this.done.length > 0;
  }
  get canRedo(): boolean {
    return this.undone.length > 0;
  }
  undo(): void {
    this.back(this.done, this.undone, 'before');
  }
  redo(): void {
    this.back(this.undone, this.done, 'after');
  }
  private back(from: Step[], to: Step[], side: keyof Step): void {
    const step = from.pop();
    if (!step) return;
    to.push(step);
    this.write(step[side]);
  }

  private write(edit: Edit): void {
    for (const [id, item] of edit) this.put(id, item && JSON.stringify(item), item);
    for (const id of edit.keys()) this.pending.set(id, this.rows.get(id) ?? null);
    this.changed();
    this.keepPending();
    this.soon(SEND_MS);
  }
  private put(id: string, data: string | null, item = data === null ? null : readItem(data)): void {
    if (data === null) this.rows.delete(id);
    else this.rows.set(id, data);
    if (item) this.items.set(id, item);
    else this.items.delete(id);
  }

  /* -------------------------------------------------------------- Keeping */

  private get sealed(): boolean {
    // Not known where it belongs, it counts as encrypted.
    return sealer.any && (!!sealer.projectOf(this.id) || !sealer.homeOf(this.id));
  }
  private keepPending(): void {
    if (this.pending.size) waiting.add(this.id);
    else waiting.delete(this.id);
    useStore.setState({ waitingInk: waiting.size });
    if (mayCopy()) void localCopy.keepCanvas(this.id, [...this.pending].map(([id, data]) => ({ id, data })), true, this.sealed);
  }
  private keepAll(): void {
    if (mayCopy() && this.state === 'ready') void localCopy.keepCanvas(this.id, [...this.rows].map(([id, data]) => ({ id, data })), false, this.sealed);
  }

  /* ---------------------------------------------------- Coming and going */

  private async start(): Promise<void> {
    if (mayCopy()) {
      const [kept, ink] = [await localCopy.readCanvas(this.id), await localCopy.takeInk(this.id)];
      for (const { id, data } of ink) if (!this.pending.has(id)) this.pending.set(id, data);
      if (kept) this.take(kept as CanvasRow[]);
      if (ink.length) this.keepPending();
    }
    await this.fetch();
    if (this.pending.size) this.soon(0);
  }

  /** The whole canvas as somebody else has it; what waits here lies on top. */
  private take(rows: CanvasRow[]): void {
    this.rows.clear();
    // Those that did not change stay the same objects, so that nothing about them has to be found out again.
    const known = new Map(this.items);
    const text = new Map([...known].map(([id, item]) => [id, JSON.stringify(item)]));
    this.items.clear();
    for (const { id, data } of rows) this.put(id, data, text.get(id) === data ? known.get(id)! : readItem(data));
    for (const [id, data] of this.pending) this.put(id, data);
    const project = sealer.projectOf(this.id);
    this.state = project && !sealer.keyOf(project) ? 'locked' : 'ready';
    this.changed();
  }

  async fetch(): Promise<void> {
    // Not yet on the server: there is only what is here.
    if (useStore.getState().boot?.notes.find((n) => n.id === this.id)?.version === 0) return this.take([]);
    try {
      this.take((await api.canvas(this.id)).items);
      this.keepAll();
    } catch (e) {
      if (this.state === 'ready') return;
      this.state = unanswered(e) ? 'loading' : 'failed';
      this.changed();
    }
  }

  heard(items: CanvasChange[] | undefined): void {
    if (!items) return void this.fetch();
    if (this.state !== 'ready') return;
    // What waits here arrives later, so it counts.
    for (const { id, data } of items) if (!this.pending.has(id)) this.put(id, data);
    this.changed();
  }

  private soon(ms: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), ms);
  }
  flush(): Promise<void> {
    clearTimeout(this.timer);
    return (this.sending ??= this.send().finally(() => (this.sending = null)));
  }
  private async send(): Promise<void> {
    // The words come from all of it, so it has to be there first.
    if (this.pending.size && this.state !== 'ready') await this.fetch();
    if (this.pending.size && this.state !== 'ready') {
      if (this.state === 'loading') this.soon(AGAIN_MS);
      return;
    }
    while (this.pending.size) {
      const batch: [string, string | null][] = [];
      let chars = 0;
      for (const [id, data] of this.pending) {
        if (batch.length === MAX_ITEMS || (batch.length && chars + (data?.length ?? 0) > MAX_CHARS)) break;
        batch.push([id, data]);
        chars += data?.length ?? 0;
      }
      const text = canvasText(this.items.values());
      try {
        await api.changeCanvas(this.id, { items: batch.map(([id, data]) => ({ id, data })), ...(text === this.text ? {} : { text }) });
        this.text = text;
      } catch (e) {
        const { status, message } = e as { status?: number; message?: string };
        if (unanswered(e) || status === 401 || status === 429) return this.soon(AGAIN_MS);
        // It will never be taken: shown is again what the server has.
        useStore.getState().say(message ?? tx('canvas.notSaved'));
        for (const [id, data] of batch) if (this.pending.get(id) === data) this.pending.delete(id);
        this.done = [];
        this.undone = [];
        this.keepPending();
        return this.fetch();
      }
      // Changed again while it was on its way, it goes once more.
      for (const [id, data] of batch) if (this.pending.get(id) === data) this.pending.delete(id);
      this.keepPending();
    }
    this.keepAll();
  }

  get unsent(): boolean {
    return this.pending.size > 0;
  }
}

/** News from others. */
export const canvasHeard = (noteId: string, items: CanvasChange[] | undefined): void => open.get(noteId)?.heard(items);

/** Everything was loaded anew: something may have been missed, or a key has come. What the last time left goes out. */
export function canvasesAgain(): void {
  for (const doc of open.values()) void doc.fetch();
  if (!mayCopy()) return;
  void localCopy.waitingInk().then((ids) => {
    for (const id of ids) if (!open.has(id)) CanvasDoc.join(id).leave();
  });
}

if (typeof document !== 'undefined') {
  window.addEventListener('online', () => open.forEach((d) => d.unsent && void d.flush()));
  document.addEventListener('visibilitychange', () => document.hidden && open.forEach((d) => d.unsent && void d.flush()));
  window.addEventListener('beforeunload', (e) => {
    if ([...open.values()].some((d) => d.unsent)) e.preventDefault();
  });
}
