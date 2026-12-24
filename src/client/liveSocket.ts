import * as Y from 'yjs';
import type { Bytes } from '../shared/sealed.js';
import { tx } from '../shared/i18n/index.js';
import type { Sealing } from './sealedLive.js';

/**
 * The connection to the live server (`live/`): pages that several people write in, their
 * cursors, and the messages about changes. Knows nothing of the app, so that tests and the
 * load test use the very same code. What is said on the wire stands in `live/src/wire.rs`.
 */

const OPEN = 1;
const EDIT = 2;
const CLOSE = 3;
const SYNC = 1;
const ACK = 4;
const GONE = 5;
const ROLE = 6;
/** Documents of encrypted projects. */
const SEALED_SYNC = 7;
const JOB = 8;
const SEALED_EDIT = 9;
const SEALED_OPEN = 10;
const DONE = 11;
const HOLD = 12;
/** Flags of a result. */
const FULL = 1;
const FAILED = 2;

/** Somebody who came only to hand in a text others left behind stays at most this long. */
const HELP_MS = 15_000;

/** Typing is collected this long before it is sent. */
const SEND_MS = 40;
const CURSOR_MS = 100;
const RETRY_MIN_MS = 500;
const RETRY_MAX_MS = 15_000;
/** Without a word for this long the connection is dead; the server pings, but browsers do not show that. */
const OPENING_MS = 10_000;

/** A cursor that comes this soon after an edit belongs to whoever wrote it. */
const WROTE_MS = 1000;
/** Without another letter for this long somebody is no longer writing. */
export const IDLE_MS = 4000;

/** `wroteAt`: when they last wrote, 0 if they have not since one is here. */
export type Person = { id: number; name: string; avatar: string; guest: boolean; cursor: string | null; wroteAt: number };

/** Guests choose their name themselves, so it says that they are one. */
export const nameOf = (p: Person): string =>
  !p.guest ? p.name || tx('live.somebody') : p.name ? tx('live.namedGuest', p.name) : tx('live.guest', p.id);

type Said =
  | { ready: number }
  | { full: { doc: string; on: boolean } }
  | { help: string }
  | { people: { doc: string; all?: true; set: [number, string, string, boolean][]; at: [number, string | null][]; left: number[] } };

/** A page as it lies on the device. In an encrypted project (`project`) both states are sealed. */
export type KeptPage = { project: string | null; epoch: Uint8Array; role: 'view' | 'edit'; state: Uint8Array; confirmed: Uint8Array | null };
/** Keeps opened pages on the device. `waits`: something in it is not confirmed by the server. */
export type Pages = {
  /** The last state, or everything that waits, in any number of tabs. */
  read: (id: string) => Promise<{ page: KeptPage; waits: boolean }[]>;
  /** True once it is there. Without `waits`, what was read or kept as waiting goes. */
  keep: (id: string, page: KeptPage, waits: boolean) => Promise<boolean>;
};
/** Written down this long after a change. shortcut: the whole page each time; only the updates when pages of megabytes stutter. */
const KEEP_MS = 400;

const text = new TextEncoder();
const frame = (kind: number, id: string, ...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const name = text.encode(id);
  const out = new Uint8Array(2 + name.length + parts.reduce((n, p) => n + p.length, 0));
  out.set([kind, name.length]);
  out.set(name, 2);
  let at = 2 + name.length;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const number = (n: number): Uint8Array => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n);
  return b;
};

const sized = (part: Uint8Array): Uint8Array[] => [number(part.length), part];
/** Parts with their lengths in front, from `at` on. */
function* partsOf(data: Bytes, at: number): Generator<Bytes, undefined> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  while (at < data.length) {
    const to = at + 4 + view.getUint32(at);
    yield data.subarray(at + 4, to);
    at = to;
  }
}

/** One page. `doc` is replaced when the server built the page anew or took back the right to write. */
export class LiveDoc {
  doc = new Y.Doc();
  /** Whether the text has arrived; until then `doc` is empty. */
  synced = false;
  role: 'view' | 'edit' = 'view';
  /** The server no longer lets one open it. */
  gone = false;
  /** Too long to be stored as a page. */
  full = false;
  people = new Map<number, Person>();
  users = 0;
  /** Called before something from others gets into `doc`. */
  beforeRemote: (() => void) | null = null;

  /** Brings the place of a cursor into view; set by the editor that shows the page. */
  jumpTo: ((cursor: string) => void) | null = null;

  /** Set in an encrypted project. */
  private sealing: Sealing | null = null;
  /** `doc` was made here from the text, only to be read: there is no shared document, or an outdated one. */
  private local = false;
  /** Sealing and opening take a moment; everything keeps its order. */
  private incoming: Promise<void> = Promise.resolve();
  private outgoing: Promise<void> = Promise.resolve();
  /** Opened only to do a job. */
  helping = false;

  private heardAt = 0;
  private epoch: Uint8Array = new Uint8Array(8);
  private out: Uint8Array[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private seq = 0;
  private acked = 0;
  private cursor: string | null = null;
  private cursorTimer: ReturnType<typeof setTimeout> | undefined;
  private listeners = new Set<() => void>();
  /** Until the device has answered, nothing is asked of the server. */
  looked = false;
  /** Lies on the device, but the key is missing. */
  private closed: Awaited<ReturnType<Pages['read']>> = [];
  /** The kept page holds something the server may not have. */
  private unsent = false;
  /** The page at a moment when the server had all of it. */
  private confirmed: Uint8Array | null = null;
  /** Written here in a document the server has replaced: what that began with, and how it ended. */
  private owed: { base: Uint8Array; mine: Uint8Array } | null = null;
  private keeping: ReturnType<typeof setTimeout> | undefined;
  private writes = 0;
  private stored = 0;

  constructor(
    readonly id: string,
    private socket: LiveSocket,
  ) {
    this.watch();
    if (!socket.pages) this.looked = true;
    else
      void socket.pages.read(id).then(async (found) => {
        this.closed = found;
        await this.recall();
        this.looked = true;
        this.tell();
        if (socket.open) this.hello();
        socket.settled(this);
      });
  }

  /** Shows the page as it was kept, until the server has one. */
  private async recall(): Promise<void> {
    const found = this.closed;
    const sealing = this.socket.sealingFor(this.id);
    if (!found.length || this.synced) return;
    const opened = await Promise.all(
      found.map(async ({ page, waits }) => {
        if (!page.project) return { ...page, waits };
        if (sealing === 'locked' || sealing?.project !== page.project) return null;
        return { ...page, waits, state: await sealing.open(page.state as Bytes), confirmed: page.confirmed && (await sealing.open(page.confirmed as Bytes)) };
      }),
    ).catch(() => []);
    const first = opened.find((p) => !!p);
    if (!first) return;
    this.closed = [];
    this.unsent = first.waits;
    this.confirmed = first.confirmed;
    // It has been encrypted since: nothing of that document fits any more, only its text.
    const same = sealing !== 'locked' && (sealing?.project ?? null) === first.project;
    this.epoch = same ? first.epoch : new Uint8Array(8);
    this.role = first.role;
    if (sealing !== 'locked') this.sealing = sealing;
    for (const p of opened) if (p && p.epoch.every((b, i) => b === first.epoch[i])) Y.applyUpdate(this.doc, p.state, this);
    this.synced = true;
  }

  private keepSoon(): void {
    this.writes++;
    if (this.socket.pages) this.keeping ??= setTimeout(() => void this.keep(), KEEP_MS);
  }
  /** Writes it down. Not a document made only to be read, and not over one whose text is still to be brought in. */
  async keep(): Promise<void> {
    clearTimeout(this.keeping);
    this.keeping = undefined;
    const { pages } = this.socket;
    if (!pages || !this.synced || this.local || this.owed || this.outdated || this.socket.sealingFor(this.id) === 'locked') return;
    const { sealing, epoch, role, pending, writes } = this;
    const state = Y.encodeStateAsUpdate(this.doc);
    if (!pending) this.confirmed = state;
    const { confirmed } = this;
    const shut = async (b: Uint8Array): Promise<Uint8Array> => (sealing ? sealing.seal(b as Bytes) : b);
    const page = { project: sealing?.project ?? null, epoch, role, state: await shut(state), confirmed: confirmed && (await shut(confirmed)) };
    if (await pages.keep(this.id, page, pending)) this.stored = Math.max(this.stored, writes);
  }
  /** Whether closing the page loses nothing. */
  get safe(): boolean {
    return !this.pending || (!!this.socket.pages && this.stored === this.writes);
  }

  /** The document at the server is another one now. */
  private owe(): void {
    if (this.owed || !this.pending || !this.confirmed || !this.synced) return;
    void this.keep();
    this.owed = { base: this.confirmed, mine: Y.encodeStateAsUpdate(this.doc) };
  }
  private async pay(): Promise<void> {
    const { owed } = this;
    if (!owed) return;
    // Loaded when needed: it brings the whole editor along.
    const { bringIn } = await import('./liveText.js');
    if (this.owed !== owed || !this.synced || this.role !== 'edit') return;
    bringIn(this.doc, owed.base, owed.mine);
    this.owed = null;
    this.keepSoon();
    this.tell();
    this.socket.settled(this);
  }

  /** Whether something written here has not been confirmed yet. */
  get pending(): boolean {
    return this.out.length > 0 || this.acked < this.seq || this.unsent || !!this.owed;
  }

  get others(): Person[] {
    return [...this.people.values()].filter((p) => p.id !== this.socket.me);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private tell(): void {
    for (const l of [...this.listeners]) l();
  }

  private watch(): void {
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      this.keepSoon();
      // Whoever may only read has nothing to send, even if the editor tidies up.
      if (origin === this || this.role === 'view') return;
      this.out.push(update);
      this.timer ??= setTimeout(() => this.flush(), SEND_MS);
    });
  }

  private reset(): void {
    this.doc = new Y.Doc();
    this.synced = false;
    this.epoch = new Uint8Array(8);
    this.out = [];
    this.acked = this.seq;
    this.full = false;
    this.local = false;
    this.unsent = false;
    this.confirmed = null;
    this.watch();
  }

  /** Numbered at once, so that it counts as pending while it is being sealed. */
  private sendEdit(update: Uint8Array): void {
    const seq = number(++this.seq);
    const { sealing } = this;
    if (!sealing) return this.socket.send(frame(EDIT, this.id, seq, update));
    this.outgoing = this.outgoing.then(async () => this.socket.send(frame(SEALED_EDIT, this.id, seq, await sealing.seal(update as Bytes)))).catch(console.error);
  }

  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    // While there is no connection it all stays in `doc`; the next handshake finds what is missing.
    if (!this.out.length || !this.synced || !this.socket.open) return;
    const update = this.out.length === 1 ? (this.out[0] as Uint8Array) : Y.mergeUpdates(this.out);
    this.out = [];
    this.sendEdit(update);
    // At the end of a line the cursor stays the same while one writes; that it comes again tells who does.
    if (this.cursor) this.tellCursor();
  }

  setCursor(at: string | null): void {
    if (at === this.cursor) return;
    this.cursor = at;
    this.tellCursor();
  }
  private tellCursor(): void {
    this.cursorTimer ??= setTimeout(() => {
      this.cursorTimer = undefined;
      if (this.synced) this.socket.send(JSON.stringify({ cursor: { doc: this.id, at: this.cursor } }));
    }, CURSOR_MS);
  }

  /** Encryption was turned on or off, or the text is in another project now. */
  get outdated(): boolean {
    const now = this.socket.sealingFor(this.id);
    return now !== 'locked' && now?.project !== this.sealing?.project;
  }

  /** The connection stands. */
  hello(): void {
    if (!this.looked) return;
    const sealing = this.socket.sealingFor(this.id);
    // Without the key there is nothing to open.
    this.gone = sealing === 'locked';
    if (sealing === 'locked') return this.tell();
    if (sealing && this.closed.some((p) => p.page.project === sealing.project)) {
      // The key has come.
      this.looked = false;
      return void this.recall().then(() => {
        this.closed = [];
        this.looked = true;
        this.hello();
      });
    }
    if (sealing?.project !== this.sealing?.project) {
      this.owe();
      this.reset();
    }
    this.sealing = sealing;
    if (sealing) return this.socket.send(frame(SEALED_OPEN, this.id, this.epoch));
    this.socket.send(frame(OPEN, this.id, this.epoch, Y.encodeStateVector(this.doc)));
  }

  lost(): void {
    this.people = new Map();
    this.tell();
  }

  close(): void {
    clearTimeout(this.cursorTimer);
    if (this.keeping) void this.keep();
    this.socket.send(frame(CLOSE, this.id));
    this.doc.destroy();
  }

  receive(kind: number, data: Bytes): void {
    if (!this.sealing) return this.take(kind, data);
    this.incoming = this.incoming
      .then(() => (kind === SEALED_SYNC ? this.takeSealed(data) : kind === SEALED_EDIT ? this.takeSealedEdit(data) : kind === JOB ? this.work(data) : this.take(kind, data)))
      // One that cannot be opened must not hold up the others.
      .catch((e: unknown) => console.error(`live ${this.id}:`, e));
  }

  private async takeSealedEdit(data: Bytes): Promise<void> {
    const update = await this.sealing!.open(data);
    if (this.local) {
      this.reset();
      return this.hello();
    }
    this.beforeRemote?.();
    this.heardAt = Date.now();
    Y.applyUpdate(this.doc, update, this);
  }

  /** The server cannot say what is missing on either side: it sends all, and the difference is found here. */
  private async takeSealed(data: Bytes): Promise<void> {
    const sealing = this.sealing!;
    const epoch = data.slice(1, 9);
    const built = data[9] === 1;
    const [base, now, state, ...edits] = partsOf(data, 10) as Iterable<Bytes> as [Bytes, Bytes, Bytes, ...Bytes[]];
    const updates = state.length ? [await sealing.open(state)] : [];
    // The document opens, so the key is right: an edit that does not was not made with it.
    for (const e of await Promise.allSettled(edits.map((b) => sealing.open(b)))) if (e.status === 'fulfilled') updates.push(e.value);
    const role = data[0] === 2 ? 'edit' : 'view';
    const same = base.length === now.length && base.every((b, i) => b === now[i]);
    // Somebody who writes gets the shared document. A reader with nobody there to make it sees the text as it is.
    const local = role === 'view' && (!built || !same);
    const text = local ? await sealing.openText(new TextDecoder().decode(now)) : '';
    const copy = new Y.Doc();
    if (local) await sealing.together(copy, null, text);

    // From here on without a pause: what is typed meanwhile must be in the difference.
    this.beforeRemote?.();
    const fresh = this.local || local || epoch.some((b, i) => b !== this.epoch[i]);
    if (fresh) {
      this.owe();
      this.reset();
    }
    // Who may not write just now may be allowed to again.
    this.unsent = role === 'view' && this.pending && !this.owed;
    this.role = role;
    this.local = local;
    this.epoch = local ? new Uint8Array(8) : epoch;
    this.out = [];
    this.acked = this.seq;
    if (local) Y.applyUpdate(this.doc, Y.encodeStateAsUpdate(copy), this);
    else for (const u of updates) Y.applyUpdate(this.doc, u, this);
    this.synced = local || built;
    if (fresh && this.synced) this.confirmed = Y.encodeStateAsUpdate(this.doc);
    if (this.synced && role === 'edit' && !fresh) {
      const missing = Y.encodeStateAsUpdate(this.doc, Y.encodeStateVectorFromUpdate(Y.mergeUpdates(updates)));
      if (missing.length > 2) this.sendEdit(missing);
    }
    this.greeted();
  }

  /** On a copy: only what the server accepts comes back, to everybody. */
  private async work(data: Bytes): Promise<void> {
    const job = data.subarray(0, 4);
    const sealing = this.sealing!;
    let flags = FAILED;
    let parts = [new Uint8Array(), new Uint8Array(), new Uint8Array()];
    try {
      // From an empty copy the page would be handed in empty.
      if (this.local || (data[4] === 1 && !this.synced)) throw new Error('no document to work on');
      const from = 9 + new DataView(data.buffer, data.byteOffset).getUint32(5);
      const [base, now] = [data.subarray(9, from), data.subarray(from)].map((b) => new TextDecoder().decode(b)) as [string, string];
      const doc = new Y.Doc();
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(this.doc));
      const before = Y.encodeStateVector(doc);
      const text = await sealing.openText(now);
      const r = await sealing.together(doc, data[4] === 1 ? await sealing.openText(base) : null, text);
      parts = [
        await sealing.seal(Y.encodeStateAsUpdate(doc) as Bytes),
        // Sealed again it would look like a change.
        new TextEncoder().encode(r.text === text ? now : await sealing.sealText(r.text)),
        r.wrote ? await sealing.seal(Y.encodeStateAsUpdate(doc, before) as Bytes) : new Uint8Array(),
      ];
      flags = r.full ? FULL : 0;
    } finally {
      this.socket.send(frame(DONE, this.id, job, new Uint8Array([flags]), ...parts.flatMap(sized)));
      if (this.helping) this.socket.leaveHelp(this);
    }
  }

  private take(kind: number, data: Bytes): void {
    if (kind === EDIT || kind === SYNC) this.beforeRemote?.();
    if (kind === EDIT) {
      this.heardAt = Date.now();
      return Y.applyUpdate(this.doc, data, this);
    }
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (kind === ACK) {
      this.acked = Math.max(this.acked, view.getUint32(0));
      if (!this.pending) this.keepSoon();
      this.socket.settled(this);
      return;
    }
    if (kind === SYNC) {
      const epoch = data.slice(1, 9);
      const fresh = epoch.some((b, i) => b !== this.epoch[i]);
      if (fresh) {
        this.owe();
        this.reset();
      }
      this.epoch = epoch;
      this.role = data[0] === 2 ? 'edit' : 'view';
      // Who may not write just now may be allowed to again.
      this.unsent = this.role === 'view' && this.pending && !this.owed;
      const from = 13 + view.getUint32(9);
      // Everything still on its way is covered by the difference below.
      this.out = [];
      this.acked = this.seq;
      Y.applyUpdate(this.doc, data.subarray(from), this);
      this.synced = true;
      if (fresh) this.confirmed = Y.encodeStateAsUpdate(this.doc);
      if (this.role === 'edit' && !fresh) {
        const missing = Y.encodeStateAsUpdate(this.doc, data.subarray(13, from));
        // An update without anything in it is two bytes long.
        if (missing.length > 2) this.sendEdit(missing);
      }
      return this.greeted();
    } else if (kind === ROLE) {
      this.role = data[0] === 2 ? 'edit' : 'view';
      if (this.role === 'view' && this.pending) {
        // What was not accepted any more must not stay in the text.
        this.reset();
        this.hello();
      } else if (this.role === 'edit') this.hello();
    } else if (kind === HOLD) {
      // The server still takes what is written up to here. `ROLE` tells when writing goes on.
      this.flush();
      this.role = 'view';
    } else if (kind === GONE) {
      this.gone = true;
      this.owe();
      this.reset();
      // Encryption was turned on or off, and this side has already heard of it.
      if (this.outdated) return this.hello();
    }
    this.tell();
    this.socket.settled(this);
  }

  private greeted(): void {
    const { cursor } = this;
    this.cursor = null;
    if (cursor) this.setCursor(cursor);
    this.keepSoon();
    if (this.owed) void this.pay();
    this.tell();
    this.socket.settled(this);
  }

  hear(m: Said): void {
    if ('full' in m) this.full = m.full.on;
    else if ('people' in m) {
      const { all, set, at, left } = m.people;
      const now = Date.now();
      const people = new Map(all ? [] : this.people);
      for (const [id, name, avatar, guest] of set) people.set(id, { id, name, avatar, guest, cursor: people.get(id)?.cursor ?? null, wroteAt: people.get(id)?.wroteAt ?? 0 });
      for (const [id, cursor] of at) {
        const p = people.get(id);
        if (p) people.set(id, { ...p, cursor, wroteAt: cursor && !all && now - this.heardAt < WROTE_MS ? now : p.wroteAt });
      }
      for (const id of left) people.delete(id);
      this.people = people;
    }
    this.tell();
  }
}

export class LiveSocket {
  open = false;
  /** One's own number among the people. */
  me = 0;
  private ws: WebSocket | null = null;
  private docs = new Map<string, LiveDoc>();
  private delay = RETRY_MIN_MS;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private name = '';

  constructor(
    private url: string,
    private on: {
      /** A message about a change, as in the event stream. */
      event?: (data: unknown) => void;
      /** Connected; from the second time on something may have been missed. */
      ready?: () => void;
      lost?: () => void;
      /** Could not connect at all. */
      refused?: () => void;
      /** For a document of an encrypted project what is needed to open it, or `'locked'` without the key. */
      sealing?: (id: string) => Sealing | 'locked' | null;
    } = {},
    private connect: (url: string) => WebSocket = (u) => new WebSocket(u),
    readonly pages: Pages | null = null,
  ) {
    this.start();
  }

  private start(): void {
    const ws = this.connect(this.url);
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    const opening = setTimeout(() => ws.close(), OPENING_MS);
    ws.onmessage = (e: MessageEvent<string | ArrayBuffer>) => {
      if (this.ws !== ws) return;
      if (typeof e.data !== 'string') return this.binary(new Uint8Array(e.data));
      const m = JSON.parse(e.data) as Said;
      if ('ready' in m) {
        clearTimeout(opening);
        this.me = m.ready;
        this.delay = RETRY_MIN_MS;
        if (!this.open) {
          this.open = true;
          if (this.name) this.setName(this.name);
          for (const d of this.docs.values()) d.hello();
        }
        this.on.ready?.();
      } else if ('people' in m) this.docs.get(m.people.doc)?.hear(m);
      else if ('help' in m) this.help(m.help);
      else if ('full' in m) this.docs.get(m.full.doc)?.hear(m);
      else this.on.event?.(m);
    };
    ws.onclose = () => {
      clearTimeout(opening);
      if (this.ws !== ws) return;
      this.ws = null;
      if (!this.open && !this.stopped) this.on.refused?.();
      this.open = false;
      for (const d of this.docs.values()) d.lost();
      this.on.lost?.();
      if (this.stopped) return;
      // Not all at the same moment after the server was away.
      this.retry = setTimeout(() => this.start(), this.delay * (0.5 + Math.random() / 2));
      this.delay = Math.min(this.delay * 2, RETRY_MAX_MS);
    };
  }

  private binary(data: Uint8Array): void {
    const end = 2 + (data[1] as number);
    const id = new TextDecoder().decode(data.subarray(2, end));
    this.docs.get(id)?.receive(data[0] as number, data.slice(end));
  }

  sealingFor(id: string): Sealing | 'locked' | null {
    return this.on.sealing?.(id) ?? null;
  }

  /** Encryption was turned on or off, or a key has come: opens anew what that concerns. */
  resealed(): void {
    if (this.open) for (const d of this.docs.values()) if (d.gone || d.outdated) d.hello();
  }

  /** Somebody left before their text was stored, and only somebody with the key can do it for them. */
  private help(id: string): void {
    if (this.docs.has(id) || typeof (this.sealingFor(id) ?? 'none') === 'string') return;
    const d = this.join(id);
    d.helping = true;
    setTimeout(() => this.leaveHelp(d), HELP_MS);
  }
  leaveHelp(d: LiveDoc): void {
    if (!d.helping) return;
    d.helping = false;
    this.leave(d);
  }

  /** Tries again at once, for example because the device is back online. */
  hurry(): void {
    if (this.ws || this.stopped) return;
    clearTimeout(this.retry);
    this.delay = RETRY_MIN_MS;
    this.start();
  }

  /** Lets go of the connection; it comes back by itself if the page goes on. */
  drop(): void {
    for (const d of this.docs.values()) {
      d.flush();
      if (!d.safe) void d.keep();
    }
    this.ws?.close();
  }

  send(data: string | Uint8Array<ArrayBuffer>): void {
    if (this.open) this.ws?.send(data);
  }

  setName(name: string): void {
    this.name = name;
    this.send(JSON.stringify({ name }));
  }

  /** Opens a page; every call needs a `leave`. */
  join(id: string): LiveDoc {
    let d = this.docs.get(id);
    if (!d) {
      d = new LiveDoc(id, this);
      this.docs.set(id, d);
      if (this.open) d.hello();
    }
    d.users++;
    return d;
  }

  /** A page that is open already. */
  find(id: string): LiveDoc | undefined {
    return this.docs.get(id);
  }

  leave(d: LiveDoc): void {
    d.users--;
    d.setCursor(null);
    d.flush();
    this.settled(d);
  }

  /** A page nobody looks at stays until everything written in it is confirmed. */
  settled(d: LiveDoc): void {
    // Of a page that is gone, what was written waits on the device.
    if (d.users > 0 || !d.looked || (d.pending && !d.gone) || this.docs.get(d.id) !== d) return;
    this.docs.delete(d.id);
    d.close();
  }

  get pending(): boolean {
    return [...this.docs.values()].some((d) => d.pending);
  }

  /** Whether closing the tab loses something. */
  get unsafe(): boolean {
    return [...this.docs.values()].some((d) => !d.safe);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.retry);
    this.ws?.close();
  }
}
