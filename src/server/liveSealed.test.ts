/** Writing together in encrypted projects, through both servers. Needs the live server: `cargo build` in `live/`. */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path, { join as pathJoin } from 'node:path';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { LiveSocket, type LiveDoc } from '../client/liveSocket.js';
import { sealingOf } from '../client/sealedLive.js';
import { LIVE_FIELD } from '../shared/live.js';
import type { Note } from '../shared/model.js';
import { importKey, newKey, openWhole, sealedFor, sealText, type Key } from '../shared/sealed.js';
import type * as Y from 'yjs';
import { claim } from './access.js';
import { createSession, SESSION_COOKIE } from './auth.js';
import { createDbCtx, type DbCtx } from './db.js';
import { startBoth } from './liveTesting.js';
import { create, patch } from './repo.js';
import { setLink } from './shares.js';
import { addUser } from './testing.js';

const dir = mkdtempSync(pathJoin(tmpdir(), 'tasker-live-sealed-'));
after(() => rmSync(dir, { recursive: true, force: true }));

const BIN = process.env.LIVE_BIN ?? ['debug', 'release'].map((k) => `./live/target/${k}/tasker-live`).find(existsSync);

describe('in an encrypted project', { skip: BIN ? false : 'live server not built (cargo build in live/)' }, () => {
  let ctx: DbCtx;
  let both: Awaited<ReturnType<typeof startBoth>>;
  let anna: string;
  let bob: string;
  let key: Key;
  let page: Note;
  let sockets: LiveSocket[] = [];

  const until = async (what: string, ok: () => boolean, ms = 8000): Promise<void> => {
    for (const end = Date.now() + ms; !ok(); ) {
      if (Date.now() > end) assert.fail(`timed out: ${what}`);
      await new Promise((r) => setTimeout(r, 15));
    }
  };
  const Ws = WebSocket as unknown as new (url: string, init: { headers: Record<string, string> }) => WebSocket;
  const socket = (user: string, o: { on: ConstructorParameters<typeof LiveSocket>[1] }): LiveSocket => {
    const headers = { cookie: `${SESSION_COOKIE}=${createSession(ctx, user, false).token}` };
    const s = new LiveSocket(`ws://127.0.0.1:${both.port}/live`, o.on, (u) => new Ws(u, { headers }));
    sockets.push(s);
    return s;
  };
  const textOf = (d: LiveDoc): string => d.doc.getXmlFragment(LIVE_FIELD).toString();
  const type = (d: LiveDoc, s: string): void =>
    ((d.doc.getXmlFragment(LIVE_FIELD).get(0) as Y.XmlElement).get(0) as Y.XmlText).insert(0, s);
  const descOf = (c: DbCtx, id: string): string => c.sqlite.prepare('SELECT desc FROM note WHERE id = ?').pluck().get(id) as string;
  const on = (k: Key | 'locked' | null) => ({ sealing: (id: string) => (k === null || k === 'locked' ? k : sealingOf(k, page.projectId, id)) });
  const join = (user: string, k: Key | 'locked' | null = key): LiveDoc => socket(user, { on: on(k) }).join(page.id);
  const read = (): Promise<string> => openWhole(key, page.projectId, descOf(ctx, page.id), '');
  const stored = async (what: string, ok: (text: string) => boolean, ms = 8000): Promise<void> => {
    for (const end = Date.now() + ms; !ok(await read()); ) {
      if (Date.now() > end) assert.fail(`timed out: ${what}, but it says: ${await read()}`);
      await new Promise((r) => setTimeout(r, 30));
    }
  };
  const publish = (): void => void both.bus.publish({ type: 'reload', reason: '' }, null, { projects: [page.projectId] });
  const writeElsewhere = async (text: string): Promise<void> => {
    const { version } = ctx.sqlite.prepare('SELECT version FROM note WHERE id = ?').get(page.id) as { version: number };
    patch(ctx, 'note', page.id, version, { desc: await sealText(key, page.projectId, text) });
    publish();
  };

  before(async () => {
    ctx = createDbCtx(pathJoin(dir, 'tasker.db'));
    migrate(ctx.db, { migrationsFolder: './db/migrations' });
    anna = addUser(ctx, 'anna').id;
    bob = addUser(ctx, 'bob').id;
    both = await startBoth(ctx, BIN as string, pathJoin(dir, 'live.db'));
  });
  beforeEach(async () => {
    key = await importKey(newKey());
    const { id } = create(ctx, 'project', { name: 'P' }) as { id: string };
    claim(ctx, id, anna);
    ctx.sqlite.prepare('UPDATE project SET sealed = 1 WHERE id = ?').run(id);
    page = create(ctx, 'note', { projectId: id, desc: await sealText(key, id, 'Hello') }) as Note;
  });
  // Every test has its own key, so nobody from the one before may offer help.
  afterEach(() => {
    for (const s of sockets) s.stop();
    sockets = [];
  });
  after(async () => {
    await both.stop();
    ctx.sqlite.close();
  });

  it('two people see each other write, and neither server can read it', async () => {
    const [a, b] = [join(anna), join(anna)];
    await until('both have it', () => a.synced && b.synced);
    assert.equal(textOf(a).split('Hello').length, 2, 'built once');
    type(a, 'plainlyreadable');
    type(b, 'B');
    await until('the same text', () => textOf(a) === textOf(b) && /plainlyreadable/.test(textOf(a)) && textOf(a).includes('B') && !a.pending && !b.pending);
    b.setCursor('here');
    await until('the cursor', () => a.others[0]?.cursor === 'here');
    await stored('as Markdown', (t) => /^(Bplainlyreadable|plainlyreadableB)Hello$/.test(t));
    assert.equal(sealedFor(descOf(ctx, page.id)), page.projectId);
    const version = ctx.sqlite.prepare('SELECT version FROM note WHERE id = ?').pluck().get(page.id);
    assert.equal(version, page.version, 'renaming must still work while somebody types');
    for (const f of readdirSync(dir)) assert.ok(!readFileSync(path.join(dir, f)).includes('plainlyreadable'), f);
  });

  it('many who open a new page at once build it once', async () => {
    const all = Array.from({ length: 8 }, () => join(anna));
    await until('all have it', () => all.every((d) => d.synced));
    all.forEach((d, i) => type(d, `<${i}>`));
    await until('all the same', () => all.every((d) => !d.pending && textOf(d) === textOf(all[0]!)) && all.every((_, i) => textOf(all[0]!).includes(`&lt;${i}&gt;`) || textOf(all[0]!).includes(`<${i}>`)));
    assert.equal(textOf(all[0]!).split('Hello').length, 2, 'not doubled');
  });

  it('a text written elsewhere is merged with what is being written', async () => {
    const [a, b] = [join(anna), join(anna)];
    await until('both have it', () => a.synced && b.synced);
    type(a, 'A');
    await stored('first', (t) => t === 'AHello');
    type(b, 'B');
    await writeElsewhere('AHello there');
    await until('from outside', () => [a, b].every((d) => textOf(d).includes('Hello there') && textOf(d).includes('B')));
    await stored('both', (t) => /^(AB|BA)Hello there$/.test(t));
  });

  it('nothing confirmed is lost when the live server is killed, and what was not follows', async () => {
    const [a, b] = [join(anna), join(anna)];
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
    await stored('all', (t) => ['confirmed', 'one', 'two', 'Hello'].every((w) => t.includes(w)));
  });

  it('what somebody wrote before leaving is handed in by whoever has the app open', async () => {
    const s = socket(anna, { on: on(key) });
    const a = s.join(page.id);
    await until('has it', () => a.synced);
    type(a, 'last words ');
    await until('confirmed', () => !a.pending);
    s.stop();
    // Has the key, but not this page.
    socket(anna, { on: on(key) });
    await stored('by somebody else', (t) => t === 'last words Hello', 12_000);
  });

  it('a reader sees the page also when nobody has ever written in it', async () => {
    setLink(ctx, page.id, 'account', 'view');
    const r = join(bob);
    await until('reads', () => r.synced);
    assert.equal(r.role, 'view');
    assert.ok(textOf(r).includes('Hello'));
    await writeElsewhere('Hello again');
    await until('the new text', () => textOf(r).includes('Hello again'));
    const a = join(anna);
    await until('has it', () => a.synced);
    type(a, 'A');
    await until('what is written', () => textOf(r) === textOf(a) && textOf(r).includes('AHello again'));
    assert.equal(textOf(r).split('Hello').length, 2, 'not doubled');
  });

  it('somebody without the key, or with a wrong one, reads and spoils nothing', async () => {
    const locked = join(anna, 'locked');
    const wrong = join(anna, await importKey(newKey()));
    const old = join(anna, null);
    const a = join(anna);
    await until('has it', () => a.synced && locked.gone && old.gone);
    assert.ok(!wrong.synced && textOf(wrong) === '' && textOf(old) === '');
    type(a, 'A');
    await stored('as before', (t) => t === 'AHello', 20_000);
  });

  it('turning encryption on and off builds the page anew, and nobody has to reload', async () => {
    let now: Key | null = key;
    const s = socket(anna, { on: { sealing: (id) => now && sealingOf(now, page.projectId, id) } });
    const a = s.join(page.id);
    await until('sealed', () => a.synced);
    type(a, 'A');
    await stored('A', (t) => t === 'AHello');
    ctx.sqlite.prepare('UPDATE project SET sealed = 0 WHERE id = ?').run(page.projectId);
    ctx.sqlite.prepare('UPDATE note SET desc = ? WHERE id = ?').run('AHello', page.id);
    publish();
    await until('closed', () => a.gone);
    now = null;
    s.resealed();
    await until('readable', () => a.synced && textOf(a).includes('AHello'));
    type(a, 'B');
    await until('stored', () => descOf(ctx, page.id) === 'BAHello');
    const readable = a.doc.guid;
    now = await importKey(newKey());
    ctx.sqlite.prepare('UPDATE project SET sealed = 1 WHERE id = ?').run(page.projectId);
    ctx.sqlite.prepare('UPDATE note SET desc = ? WHERE id = ?').run(await sealText(now, page.projectId, 'BAHello'), page.id);
    publish();
    // This side knows already, so it opens the page again without being told.
    await until('sealed again', () => a.synced && a.doc.guid !== readable && textOf(a).includes('BAHello'));
    type(a, 'C');
    await until('stored', () => !a.pending && sealedFor(descOf(ctx, page.id)) === page.projectId);
    key = now;
    await stored('sealed', (t) => t === 'CBAHello');
    assert.equal(textOf(a).split('Hello').length, 2, 'not doubled');
  });
});
