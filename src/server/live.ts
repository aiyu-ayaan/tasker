import type { IncomingMessage } from 'node:http';
import { connect, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { allows, noteRole, projectRole, type Viewer } from './access.js';
import { SESSION_COOKIE, sessionOpen, sessionUser, userById } from './auth.js';
import type { DbCtx } from './db.js';
import type { Audience, EventBus } from './events.js';
import { syncText } from './noteDoc.js';
import { storeText, TEXT_KINDS, textOf, type TextKind } from './repo.js';
import { isSealed } from './sealing.js';
import { fileOf } from './shares.js';
import type { ChangeEvent, Envelope } from '../shared/events.js';

/**
 * The live server (`live/`, in Rust) holds the connections and the open pages. Browsers reach it
 * through here, so that there is one port, and it never has to know a session: this side says who
 * somebody is when it passes the connection on. In the other direction there is one connection,
 * on which the live server asks who may do what and hands over pages to be stored.
 */

/** What of a change somebody gets, or `null`; the same as in the event stream. */
export type Filter = (who: Viewer, file: string | null, envelope: Envelope, to: Audience) => Envelope | null;

/** Writing pauses in some texts. `ok`: everything written there is stored, and nothing has been added since. `forget`: their documents start over, and those of `more` go. */
export type Hold = { ok: () => boolean; release: (forget: boolean, more?: string[]) => void };

export type Live = { filter: Filter | null; hold: (docs: string[], ms: number) => Promise<Hold>; /** Whether it answers, and to our secret. */ check: (signal: AbortSignal) => Promise<boolean> };

type Conn = { user: string | null; token: string | null; file: string | null; from: string; socket: Duplex };

/** People without an account: all together, and per address. The second leaves room for a class behind one router. */
const MAX_GUESTS = 1000;
const MAX_GUESTS_PER_ADDRESS = 300;
const SESSION_CHECK_MS = 15_000;
const RETRY_MS = 1000;
/** Longest wait until everything written in some texts is handed in. */
const HAND_IN_MS = 12_000;
/** The origin of changes that come out of live editing. No browser has it as its own. */
const ORIGIN = 'live';

const cookie = (req: IncomingMessage, name: string): string | undefined =>
  req.headers.cookie
    ?.split(';')
    .map((c) => c.trim().split('='))
    .find(([k]) => k === name)?.[1];

export function startLive(ctx: DbCtx, bus: EventBus, o: { url: URL; secret: string }) {
  const live: Live = {
    filter: null,
    hold: (docs, ms) => hold(docs, ms),
    // The connection alone can look open for a while after the other end is gone.
    check: async (signal) => control !== null && (await fetch(new URL('/health', o.url), { signal })).ok,
  };
  const conns = new Map<number, Conn>();
  /** The pages that are open, with the text they were last known to have. */
  const texts = new Map<string, string>();
  let next = 1;
  let stopped = false;
  let control: WebSocket | null = null;
  let retry: NodeJS.Timeout | undefined;
  const tell = (message: unknown): void => {
    if (control?.readyState === WebSocket.OPEN) control.send(JSON.stringify(message));
  };

  /* ----------------------------------------------------------- Pauses */

  /** What the live server has not reported back yet. It has forgotten them all when the connection was lost. */
  const holds = new Set<{ left: Set<string>; lost: boolean; check: () => void }>();

  const hold = async (docs: string[], ms: number): Promise<Hold> => {
    const until = Date.now() + ms;
    const mine = { left: new Set(docs), lost: !control, check: (): void => {} };
    holds.add(mine);
    tell({ t: 'hold', docs, ms });
    await new Promise<void>((done) => {
      const timer = setTimeout(done, HAND_IN_MS);
      mine.check = () => {
        if (mine.left.size && !mine.lost) return;
        clearTimeout(timer);
        done();
      };
      mine.check();
    });
    return {
      ok: () => !mine.lost && !mine.left.size && Date.now() < until,
      release: (forget, more = []) => {
        if (holds.delete(mine)) tell({ t: 'release', docs: [...docs, ...more], forget });
      },
    };
  };

  /* ------------------------------------------------------ Questions */

  type Question = { q: number; t: string; doc: string; users?: (string | null)[]; state?: string | null; text?: string | null; was?: string; docs?: string[] };

  const isProject = (id: string): boolean => !!ctx.sqlite.prepare('SELECT 1 FROM project WHERE id = ?').get(id);
  /** Its items are stored one by one (`canvas.ts`), so its room has no text either: only the people and where their pens are. */
  const isCanvas = (id: string): boolean => !!ctx.sqlite.prepare("SELECT 1 FROM note WHERE id = ? AND type = 'canvas'").get(id);

  const answer = (m: Question): unknown => {
    if (m.t === 'held') {
      for (const h of holds) {
        for (const id of m.docs ?? []) h.left.delete(id);
        h.check();
      }
      return {};
    }
    if (m.t === 'roles') {
      return {
        roles: m.users!.map((id) => {
          const who = id === null ? null : { id };
          // The room of a project has no text, only the people in it and where each of them is.
          if (isProject(m.doc)) return projectRole(ctx, who, m.doc) ? 1 : 0;
          if (isCanvas(m.doc)) return noteRole(ctx, who, m.doc) ? 1 : 0;
          const found = textOf(ctx, m.doc);
          const role = !found ? null : found.kind === 'note' ? noteRole(ctx, who, m.doc) : projectRole(ctx, who, found.projectId);
          return allows(role, 'edit') ? 2 : allows(role, 'view') ? 1 : 0;
        }),
      };
    }
    if (isProject(m.doc) || isCanvas(m.doc)) return { data: null, text: '' };
    const stored = (kind: TextKind, object: ReturnType<typeof storeText>): void => {
      texts.set(object.id, object.desc);
      bus.publish({ type: 'upsert', kind, object } as ChangeEvent, ORIGIN, { projects: [object.projectId] });
    };
    const found = textOf(ctx, m.doc);
    if (found && isSealed(ctx, found.projectId)) {
      // Here a client brings document and text together. The text counts only if it is made from the latest.
      let { desc } = found;
      const ok = m.t === 'store' && m.was === desc;
      if (ok && m.text !== desc) {
        const now = storeText(ctx, found.kind, m.doc, m.text ?? '');
        stored(found.kind, now);
        desc = now.desc;
      }
      texts.set(m.doc, desc);
      return { sealed: true, text: desc, ok };
    }
    if (m.t === 'store') return found ? {} : { gone: true };
    const r = syncText(ctx, m.doc, m.state ?? null, m.text ?? null, stored);
    if ('gone' in r) texts.delete(m.doc);
    else texts.set(m.doc, r.text);
    return r;
  };

  const open = (): void => {
    // Node's own WebSocket takes headers; the type is the one of browsers, which do not.
    const Ws = WebSocket as unknown as new (url: string, init: { headers: Record<string, string> }) => WebSocket;
    const ws = new Ws(new URL('/control', o.url).href.replace(/^http/, 'ws'), { headers: { 'x-live-secret': o.secret } });
    ws.onopen = () => {
      control = ws;
    };
    ws.onmessage = (e: MessageEvent<string>) => {
      const m = JSON.parse(e.data) as Question;
      let a: unknown;
      try {
        a = answer(m);
      } catch (error) {
        console.error(`live: ${m.t} ${m.doc}:`, error);
        a = { error: true };
      }
      ws.send(JSON.stringify({ t: 'answer', q: m.q, a }));
    };
    ws.onclose = () => {
      if (control === ws) control = null;
      for (const h of holds) {
        h.lost = true;
        h.check();
      }
      if (!stopped) retry = setTimeout(open, RETRY_MS);
    };
    ws.onerror = () => {};
  };
  open();

  /* -------------------------------------------------------- Changes */

  let looking: NodeJS.Immediate | undefined;
  /** After anything that can concern pages: who may still open them, and was one written elsewhere? */
  const look = (): void => {
    looking = undefined;
    tell({ t: 'access' });
    for (const [id, text] of texts) if (textOf(ctx, id)?.desc !== text) tell({ t: 'changed', doc: id });
  };

  const unsubscribe = bus.subscribe((envelope, to) => {
    const { event, origin } = envelope;
    // A stroke changes neither a text nor who may open something; the words on a canvas come as the text of its page.
    if (origin !== ORIGIN && event.type !== 'canvas' && (event.type !== 'upsert' || event.kind === 'project' || (TEXT_KINDS as readonly string[]).includes(event.kind))) looking ??= setImmediate(look);

    // Everybody who sees the same gets the same message.
    const groups = new Map<string, { who: Viewer; file: string | null; ids: number[] }>();
    for (const [id, c] of conns) {
      const key = `${c.user}|${c.file}`;
      const g = groups.get(key);
      if (g) g.ids.push(id);
      else groups.set(key, { who: c.user === null ? null : { id: c.user }, file: c.file, ids: [id] });
    }
    for (const g of groups.values()) {
      const seen = live.filter?.(g.who, g.file, envelope, to);
      if (seen) tell({ t: 'event', to: g.ids, data: JSON.stringify(seen) });
    }
  });

  const sessions = setInterval(() => {
    for (const c of conns.values()) if (c.token && !sessionOpen(ctx, c.token)) c.socket.destroy();
  }, SESSION_CHECK_MS);

  /* ---------------------------------------------------- Connections */

  /** Whoever may open this connection, or the status to refuse it with. */
  const admit = (req: IncomingMessage, socket: Duplex): Conn | number => {
    const file = new URL(req.url ?? '/', 'http://x').searchParams.get('file');
    const token = cookie(req, SESSION_COOKIE);
    const user = sessionUser(ctx, token);
    const from = String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim() || (req.socket.remoteAddress ?? '?');
    if (!user && !file) return 401;
    if (file) {
      const kind = fileOf(ctx, file)?.kind;
      if (!kind || !(kind === 'note' ? noteRole : projectRole)(ctx, user, file)) return user ? 404 : 401;
    }
    if (!user) {
      const guests = [...conns.values()].filter((c) => c.user === null);
      if (guests.length >= MAX_GUESTS || guests.filter((c) => c.from === from).length >= MAX_GUESTS_PER_ADDRESS) return 429;
    }
    return { user: user?.id ?? null, token: user ? (token as string) : null, file, from, socket };
  };

  /** For `upgrade` of the HTTP server. */
  const upgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    socket.on('error', () => socket.destroy());
    const refuse = (status: number): void => void socket.end(`HTTP/1.1 ${status} Refused\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    if (new URL(req.url ?? '/', 'http://x').pathname !== '/live') return refuse(404);
    // Another site cannot use somebody's session here: the cookie is SameSite=Lax.
    const conn = admit(req, socket);
    if (typeof conn === 'number') return refuse(conn);

    const id = next++;
    const user = conn.user ? userById(ctx, conn.user) : null;
    const who = user && { id: user.id, name: user.name, avatar: user.avatar };
    const up = connect(Number(o.url.port || 80), o.url.hostname);
    conns.set(id, conn);
    const end = (): void => {
      conns.delete(id);
      up.destroy();
      socket.destroy();
    };
    up.on('error', () => (up.connecting || !up.bytesRead ? refuse(502) : end()));
    up.on('close', end);
    socket.on('close', end);
    up.on('connect', () => {
      up.setNoDelay();
      (socket as Socket).setNoDelay?.();
      // Written anew instead of passed on, so that nobody can bring these headers along.
      const headers = {
        Host: o.url.host,
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': String(req.headers['sec-websocket-version'] ?? ''),
        'Sec-WebSocket-Key': String(req.headers['sec-websocket-key'] ?? ''),
        'x-live-secret': o.secret,
        'x-live-conn': String(id),
        'x-live-who': Buffer.from(JSON.stringify(who)).toString('base64url'),
      };
      up.write(`GET /live HTTP/1.1\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`);
      up.write(head);
      socket.pipe(up).pipe(socket);
    });
  };

  return {
    live,
    upgrade,
    stop: (): void => {
      stopped = true;
      clearTimeout(retry);
      clearInterval(sessions);
      clearImmediate(looking);
      unsubscribe();
      control?.close();
      for (const c of conns.values()) c.socket.destroy();
    },
  };
}
