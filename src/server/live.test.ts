/** Live editing through both servers. Needs the live server: `cargo build` in `live/`. */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as Y from 'yjs';
import { readSign, writeSign } from '../client/canvas/others.js';
import { LiveSocket, type LiveDoc, type Pages } from '../client/liveSocket.js';
import { packPoints } from '../shared/canvas.js';
import { pointsOf } from '../shared/ink.js';
import { LIVE_FIELD } from '../shared/live.js';
import type { Note, Task } from '../shared/model.js';
import { claim } from './access.js';
import { createSession, SESSION_COOKIE } from './auth.js';
import { createDbCtx, type DbCtx } from './db.js';
import { browserOf, startBoth } from './liveTesting.js';
import { syncText } from './noteDoc.js';
import { create, patch, storeText } from './repo.js';
import { setLink } from './shares.js';
import { addUser } from './testing.js';

const dir = mkdtempSync(join(tmpdir(), 'tasker-live-'));
let ctx: DbCtx;
let n = 0;
const fresh = (): DbCtx => {
  const c = createDbCtx(join(dir, `${++n}.db`));
  migrate(c.db, { migrationsFolder: './db/migrations' });
  return c;
};
after(() => rmSync(dir, { recursive: true, force: true }));

const makeNote = (c: DbCtx, projectId: string, desc: string): Note =>
  create(c, 'note', { projectId, title: 'Page', desc }) as Note;
const descOf = (c: DbCtx, id: string): string => c.sqlite.prepare('SELECT desc FROM note WHERE id = ?').pluck().get(id) as string;

describe('a page and its live document', () => {
  let projectId: string;
  const stored: string[] = [];
  const sync = (id: string, state: string | null, text: string | null) =>
    syncText(ctx, id, state, text, (_kind, x) => stored.push(x.desc)) as { data: string | null; text: string; full?: true };
  const load = (data: string | null, doc = new Y.Doc()): Y.Doc => {
    if (data) Y.applyUpdate(doc, Buffer.from(data, 'base64'));
    return doc;
  };
  const stateOf = (doc: Y.Doc): string => Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
  const firstText = (doc: Y.Doc): Y.XmlText => (doc.getXmlFragment(LIVE_FIELD).get(0) as Y.XmlElement).get(0) as Y.XmlText;

  before(() => {
    ctx = fresh();
    projectId = (create(ctx, 'project', { name: 'P' }) as { id: string }).id;
  });
  after(() => ctx.sqlite.close());
  beforeEach(() => void (stored.length = 0));

  it('is made from everything a page can hold, and opening it changes nothing', () => {
    const md = [
      '# Title', '', 'Some **bold**, *slanted*, ~~gone~~, `code` and a [link](https://example.com). See $142 — ü 🎯', '',
      '- [ ] open', '- [x] done', '  - deeper', '', '3. three', '4. four', '', '> quoted', '', '| a | b |', '| :-- | --: |', '| 1 | 2 |', '',
      '```js', 'let x = 1;', '```', '', '- ? Why?', '  → Because', '', '==spot==($7)', '', '---', '', '![alt](/api/bilder/xyz)',
    ].join('\n');
    const note = makeNote(ctx, projectId, md);
    const made = sync(note.id, null, null);
    const again = sync(note.id, stateOf(load(made.data)), made.text);
    assert.equal(again.data, null);
    assert.equal(descOf(ctx, note.id), md);
    assert.deepEqual(stored, []);
  });

  it('takes what was written live, and what was written elsewhere, together', () => {
    const note = makeNote(ctx, projectId, 'First.\n\nSecond.');
    const made = sync(note.id, null, null);
    const doc = load(made.data);
    firstText(doc).insert(0, 'Live: ');
    storeText(ctx, 'note', note.id, 'First.\n\nSecond, elsewhere.');
    const r = sync(note.id, stateOf(doc), made.text);
    assert.equal(r.text, 'Live: First.\n\nSecond, elsewhere.');
    assert.equal(descOf(ctx, note.id), r.text);
    // The document gets the part it did not have, and then both are the same.
    load(r.data, doc);
    assert.equal(sync(note.id, stateOf(doc), r.text).data, null);
  });

  it('takes a text written elsewhere also when the page has an empty paragraph', () => {
    const note = makeNote(ctx, projectId, 'First.\n\nSecond.');
    const made = sync(note.id, null, null);
    const doc = load(made.data);
    doc.getXmlFragment(LIVE_FIELD).insert(1, [new Y.XmlElement('paragraph')]);
    const kept = sync(note.id, stateOf(doc), made.text);
    storeText(ctx, 'note', note.id, 'All of it\n\nis new.');
    assert.equal(sync(note.id, stateOf(load(kept.data, doc)), kept.text).text, 'All of it\n\nis new.');
  });

  it('does not store more than a page may hold, and does once it is shorter', () => {
    const note = makeNote(ctx, projectId, 'Short.');
    const made = sync(note.id, null, null);
    const doc = load(made.data);
    firstText(doc).insert(0, 'x'.repeat(200_001));
    const r = sync(note.id, stateOf(doc), made.text);
    assert.equal(r.full, true);
    assert.equal(descOf(ctx, note.id), 'Short.');
    firstText(doc).delete(0, 200_000);
    assert.equal(sync(note.id, stateOf(doc), r.text).text, 'xShort.');
  });

  it('is gone with the page', () => assert.deepEqual(syncText(ctx, 'nope', null, null, () => {}), { gone: true }));
});

const BIN = process.env.LIVE_BIN ?? ['debug', 'release'].map((k) => `./live/target/${k}/tasker-live`).find(existsSync);

describe('through both servers', { skip: BIN ? false : 'live server not built (cargo build in live/)' }, () => {
  let both: Awaited<ReturnType<typeof startBoth>>;
  let anna: string;
  let bob: string;
  let note: Note;
  const sockets: LiveSocket[] = [];

  const until = async (what: string, ok: () => boolean, ms = 8000): Promise<void> => {
    for (const end = Date.now() + ms; !ok(); ) {
      if (Date.now() > end) assert.fail(`timed out: ${what}`);
      await new Promise((r) => setTimeout(r, 15));
    }
  };
  const Ws = WebSocket as unknown as new (url: string, init: { headers: Record<string, string> }) => WebSocket;
  const socket = (user: string | null, o: { file?: string; on?: ConstructorParameters<typeof LiveSocket>[1]; pages?: Pages; port?: number } = {}): LiveSocket => {
    const headers: Record<string, string> = user ? { cookie: `${SESSION_COOKIE}=${createSession(ctx, user, false).token}` } : {};
    const s = new LiveSocket(`ws://127.0.0.1:${o.port ?? both.port}/live${o.file ? `?file=${o.file}` : ''}`, o.on ?? {}, (u) => new Ws(u, { headers }), o.pages);
    sockets.push(s);
    return s;
  };
  const textOf = (d: LiveDoc): string => d.doc.getXmlFragment(LIVE_FIELD).toString();
  const type = (d: LiveDoc, s: string): void =>
    ((d.doc.getXmlFragment(LIVE_FIELD).get(0) as Y.XmlElement).get(0) as Y.XmlText).insert(0, s);
  const access = (level: 'everyone' | 'restricted', role: 'view' | 'edit'): void => {
    setLink(ctx, note.id, level, role);
    both.bus.publish({ type: 'access' }, null, { projects: [note.projectId] });
  };

  before(async () => {
    ctx = fresh();
    anna = addUser(ctx, 'anna').id;
    bob = addUser(ctx, 'bob').id;
    both = await startBoth(ctx, BIN as string, join(dir, 'live.db'));
  });
  beforeEach(() => {
    const p = create(ctx, 'project', { name: 'P' }) as { id: string };
    claim(ctx, p.id, anna);
    note = makeNote(ctx, p.id, 'Hello');
  });
  after(async () => {
    for (const s of sockets) s.stop();
    await both.stop();
    ctx.sqlite.close();
  });

  it('two people see each other write, and the page gets it as Markdown', async () => {
    const [a, b] = [socket(anna).join(note.id), socket(anna).join(note.id)];
    await until('both have it', () => a.synced && b.synced);
    type(a, 'A');
    type(b, 'B');
    await until('the same text', () => textOf(a) === textOf(b) && /AB|BA/.test(textOf(a)) && !a.pending && !b.pending);
    await until('stored', () => /^(AB|BA)Hello$/.test(descOf(ctx, note.id)));
    await until('each other', () => a.people.size === 2 && [...a.people.values()].every((p) => p.name === 'anna'));
    const version = ctx.sqlite.prepare('SELECT version FROM note WHERE id = ?').pluck().get(note.id) as number;
    assert.equal(version, note.version, 'renaming must still work while somebody types');
    // Written outside, for instance by undoing: arrives in the open page.
    patch(ctx, 'note', note.id, version, { desc: `${descOf(ctx, note.id)} there` });
    both.bus.publish({ type: 'reload', reason: '' }, null, { projects: [note.projectId] });
    await until('from outside', () => textOf(a).includes('Hello there') && textOf(b).includes('Hello there'));
  });

  it('a task description is written together, and its status can change meanwhile', async () => {
    const task = create(ctx, 'task', { projectId: note.projectId, title: 'T', desc: 'Do it' }) as Task;
    const [a, b] = [socket(anna).join(task.id), socket(anna).join(task.id)];
    const stranger = socket(bob).join(task.id);
    await until('both have it', () => a.synced && b.synced && stranger.gone);
    type(a, 'A');
    await until('the same text', () => textOf(b).includes('ADo it'));
    const desc = (): string => ctx.sqlite.prepare('SELECT desc FROM task WHERE id = ?').pluck().get(task.id) as string;
    await until('stored', () => desc() === 'ADo it');
    patch(ctx, 'task', task.id, task.version, { status: 'progress' });
    // Written by a client that knows nothing of live texts.
    patch(ctx, 'task', task.id, task.version + 1, { desc: 'ADo it now' });
    both.bus.publish({ type: 'reload', reason: '' }, null, { projects: [note.projectId] });
    await until('from outside', () => textOf(a).includes('ADo it now'));
  });

  it('in the room of a project one sees where the others are, and can write nothing', async () => {
    const [a, b] = [socket(anna).join(note.projectId), socket(anna).join(note.projectId)];
    const stranger = socket(bob).join(note.projectId);
    await until('both are in', () => a.synced && b.synced && stranger.gone);
    assert.equal(a.role, 'view');
    b.setCursor('{"v":"timeline"}');
    await until('where', () => a.others[0]?.cursor === '{"v":"timeline"}');
  });

  it('in the room of a canvas one sees the pens of the others and what they draw, also as a viewer', async () => {
    const canvas = create(ctx, 'note', { projectId: note.projectId, title: 'Board', type: 'canvas' }) as Note;
    setLink(ctx, canvas.id, 'everyone', 'view');
    const [a, guest] = [socket(anna).join(canvas.id), socket(null, { file: canvas.id }).join(canvas.id)];
    const stranger = socket(bob).join(note.projectId);
    await until('both are in', () => a.synced && guest.synced && stranger.gone && a.others.length === 1);
    // Longer than any place in a text.
    const points = Array.from({ length: 5000 }, (_, i) => ({ x: i * 3, y: 200 * Math.sin(i / 40), w: 0.5 }));
    const said = writeSign({ at: { x: 4, y: 5 }, stroke: { id: 'iabcdefghijkl', ink: { t: 'ink', z: 1, tool: 'pen', color: '', size: 3, ...packPoints(points) } } });
    assert.ok(said.length < 2900, `${said.length}`);
    a.setCursor(said);
    await until('the stroke', () => guest.others[0]?.cursor === said);
    const got = readSign(guest.others[0]!.cursor!)!;
    assert.deepEqual([got.at, got.stroke?.id], [{ x: 4, y: 5 }, 'iabcdefghijkl']);
    const all = pointsOf(got.stroke!.ink);
    assert.deepEqual([all[0]!.x, all.at(-1)!.x], [0, 4999 * 3]);
    assert.equal(descOf(ctx, canvas.id), '');
  });

  it('a design book with many sections opens over one connection, which stays', async () => {
    let lost = 0;
    const s = socket(anna, { on: { lost: () => lost++ } });
    const pages = Array.from({ length: 60 }, (_, i) => s.join(makeNote(ctx, note.projectId, `Section ${i}`).id));
    await until('all have their text', () => pages.every((p) => p.synced));
    assert.equal(lost, 0);
  });

  it('one sees who writes, not who only moves the cursor', async () => {
    const [a, b] = [socket(anna).join(note.id), socket(anna).join(note.id)];
    await until('both have it', () => a.synced && b.synced && a.others.length === 1);
    const seen = () => a.others[0]!;
    b.setCursor('here');
    await until('the cursor', () => seen().cursor === 'here');
    assert.equal(seen().wroteAt, 0);
    // The cursor stays the same, as at the end of a line.
    type(b, 'B');
    await until('writing', () => seen().wroteAt > 0);
  });

  it('strangers get nothing, and access works at once', async () => {
    const s = socket(bob).join(note.id);
    await until('refused', () => s.gone);
    assert.equal(textOf(s), '');
    let ready = false;
    socket(null, { file: note.id, on: { ready: () => (ready = true) } });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(ready, false);

    const a = socket(anna).join(note.id);
    access('everyone', 'view');
    const g = socket(null, { file: note.id }).join(note.id);
    await until('guest reads', () => g.synced && a.synced);
    assert.equal(g.role, 'view');
    // A client that ignores what it was told.
    g.role = 'edit';
    type(g, 'not allowed ');
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(!textOf(a).includes('not allowed'));

    access('everyone', 'edit');
    await until('guest may write', () => !g.pending && g.synced && textOf(g) === textOf(a) && g.role === 'edit');
    access('restricted', 'view');
    await until('guest is out', () => g.gone);
    assert.equal(textOf(g), '');
    type(a, 'secret ');
    await until('kept', () => !a.pending);
    assert.equal(textOf(g), '');
  });

  it('a stroke on a canvas does not ask for the access of everybody again', async () => {
    const a = socket(anna).join(note.projectId);
    await until('in the room', () => a.synced);
    await new Promise((r) => setTimeout(r, 300));
    const { prepare } = ctx.sqlite;
    let asked = 0;
    ctx.sqlite.prepare = function (this: typeof ctx.sqlite, sql: string) {
      if (sql.startsWith('SELECT 1 FROM project')) asked++;
      return prepare.call(this, sql);
    } as typeof prepare;
    try {
      both.bus.publish({ type: 'canvas', noteId: note.id, items: [] }, null, { projects: [note.projectId] });
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(asked, 0);
      both.bus.publish({ type: 'access' }, null, { projects: [note.projectId] });
      await until('asked', () => asked > 0);
    } finally {
      ctx.sqlite.prepare = prepare;
    }
  });

  it('nothing confirmed is lost when the live server is killed, and what was not follows', async () => {
    const [a, b] = [socket(anna).join(note.id), socket(anna).join(note.id)];
    await until('both have it', () => a.synced && b.synced);
    type(a, 'confirmed ');
    await until('confirmed', () => !a.pending);
    await both.kill();
    type(a, 'one ');
    type(b, 'two ');
    assert.ok(a.pending);
    await both.startChild();
    await until('the same again', () => !a.pending && !b.pending && textOf(a) === textOf(b) && ['confirmed', 'one', 'two'].every((w) => textOf(a).includes(w)));
    assert.equal(textOf(a).split('Hello').length, 2, 'not doubled');
    await until('stored', () => ['confirmed', 'one', 'two', 'Hello'].every((w) => descOf(ctx, note.id).includes(w)));
  });

  const browser = async (user: string) => {
    const { all, pages, waits } = browserOf(user);
    return { all, waits, tab: async (port?: number): Promise<LiveSocket> => socket(user, { port, pages: await pages() }) };
  };
  const typeAt = (d: LiveDoc, i: number, s: string): void =>
    ((d.doc.getXmlFragment(LIVE_FIELD).get(i) as Y.XmlElement).get(0) as Y.XmlText).insert(0, s);
  const once = (s: string, ...words: string[]): boolean => words.every((w) => s.split(w).length === 2);
  /** Anna writes without a connection and closes the tab. */
  const writtenOffline = async (page: Note) => {
    const b = await browser(anna);
    const tab = await b.tab();
    const a = tab.join(page.id);
    await until('has it', () => a.synced && !a.pending);
    await until('kept to be read', () => b.all.size === 1 + 1);
    await both.kill();
    await until('no connection', () => !tab.open);
    typeAt(a, 0, 'offline ');
    assert.ok(!a.safe);
    await until('kept', () => a.safe && b.waits() === 1);
    tab.stop();
    // Opened again, still without a connection: it can be read and written.
    const again = await b.tab(1);
    const r = again.join(page.id);
    await until('there without a connection', () => r.synced && textOf(r).includes('offline First'));
    assert.equal(r.role, 'edit');
    typeAt(r, 0, 'twice ');
    await until('kept again', () => r.safe && b.waits() === 2);
    again.stop();
    return b;
  };
  const cameThrough = async (page: Note, b: Awaited<ReturnType<typeof browser>>, others: LiveDoc): Promise<void> => {
    const tab = await b.tab();
    const a = tab.join(page.id);
    const words = ['twice ', 'offline ', 'First', 'bob ', 'Second'];
    await until('the same on both sides', () => a.synced && !a.pending && once(textOf(a), ...words) && textOf(a) === textOf(others));
    await until('stored', () => once(descOf(ctx, page.id), ...words));
    await until('nothing waits', () => b.waits() === 0);
    assert.equal(descOf(ctx, page.id), 'twice offline First\n\nbob Second');
    tab.stop();
    // Nothing comes a second time.
    const third = (await b.tab()).join(page.id);
    await until('once more', () => third.synced && !third.pending);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(textOf(third), textOf(others));
    assert.ok(once(textOf(third), ...words));
  };

  it('what was written without a connection outlives the tab and comes together with what others wrote', async () => {
    const page = makeNote(ctx, note.projectId, 'First\n\nSecond');
    const b = await writtenOffline(page);
    await both.startChild();
    const other = socket(anna).join(page.id);
    await until('has it', () => other.synced);
    typeAt(other, 1, 'bob ');
    await until('stored', () => descOf(ctx, page.id).includes('bob'));
    await cameThrough(page, b, other);
  });

  it('it also comes in when the live server has made a new document from the page meanwhile', async () => {
    const page = makeNote(ctx, note.projectId, 'First\n\nSecond');
    const b = await writtenOffline(page);
    for (const end of ['', '-wal', '-shm']) rmSync(join(dir, `live.db${end}`), { force: true });
    await both.startChild();
    const other = socket(anna).join(page.id);
    await until('has it', () => other.synced);
    typeAt(other, 1, 'bob ');
    await until('stored', () => descOf(ctx, page.id).includes('bob'));
    await cameThrough(page, b, other);
  });

  it('an edit reaches the page after a crash even if nobody comes back', async () => {
    const s = socket(anna);
    const a = s.join(note.id);
    await until('has it', () => a.synced);
    type(a, 'last words ');
    await until('confirmed', () => !a.pending);
    s.stop();
    await both.kill();
    // Whether it was stored before the crash or not: afterwards it is.
    await both.startChild();
    await until('stored', () => descOf(ctx, note.id) === 'last words Hello');
  });

  it('changes come over the same connection, to those who may see them', async () => {
    const got: Record<string, string[]> = { anna: [], bob: [] };
    const ready = new Set<string>();
    const watch = (who: 'anna' | 'bob', id: string) =>
      socket(id, { on: { ready: () => ready.add(who), event: (e) => got[who]?.push(JSON.stringify(e)) } });
    watch('anna', anna);
    watch('bob', bob);
    await until('connected', () => ready.size === 2);
    both.bus.publish({ type: 'upsert', kind: 'note', object: note }, 'x', { projects: [note.projectId] });
    await until('anna hears it', () => got['anna']!.some((e) => e.includes(note.id)));
    assert.deepEqual(got['bob'], []);
  });

  it('the live server talks to nobody without the secret', async () => {
    const headers = { connection: 'upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' };
    const { request } = await import('node:http');
    for (const path of ['/live', '/control']) {
      const status = await new Promise((done, fail) => {
        const r = request({ port: both.livePort, host: '127.0.0.1', path, headers: { ...headers, 'x-live-secret': 'x'.repeat(25), 'x-live-conn': '1', 'x-live-who': 'bnVsbA' } });
        r.on('response', (res) => done(res.statusCode)).on('upgrade', () => done(101)).on('error', fail).end();
      });
      assert.equal(status, 403, path);
    }
  });
});
