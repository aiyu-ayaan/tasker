/** Writing together in encrypted projects, through both servers. Needs the live server: `cargo build` in `live/`. */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path, { join as pathJoin } from 'node:path';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { LiveSocket, type LiveDoc, type Pages } from '../client/liveSocket.js';
import { readSign, writeSign } from '../client/canvas/others.js';
import { sealingOf } from '../client/sealedLive.js';
import { packPoints, type Ink } from '../shared/canvas.js';
import { pointsOf } from '../shared/ink.js';
import { LIVE_FIELD } from '../shared/live.js';
import type { Note, Task } from '../shared/model.js';
import type { StoredText } from '../shared/sealedFields.js';
import { importKey, newKey, openWhole, sealedFor, sealName, sealText, type Key } from '../shared/sealed.js';
import type * as Y from 'yjs';
import { claim } from './access.js';
import { createSession, SESSION_COOKIE } from './auth.js';
import { createDbCtx, type DbCtx } from './db.js';
import { browserOf, startBoth } from './liveTesting.js';
import { create, patch, remove } from './repo.js';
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
  const socket = (user: string, o: { on: ConstructorParameters<typeof LiveSocket>[1]; pages?: Pages }): LiveSocket => {
    const headers = { cookie: `${SESSION_COOKIE}=${createSession(ctx, user, false).token}` };
    const s = new LiveSocket(`ws://127.0.0.1:${both.port}/live`, o.on, (u) => new Ws(u, { headers }), o.pages);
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

  it('on a canvas one sees the longest stroke while it is drawn, and neither server can read it', async () => {
    const canvas = create(ctx, 'note', { projectId: page.projectId, title: await sealText(key, page.projectId, 'Board'), type: 'canvas' }) as Note;
    // A canvas has no text, so nothing in its room needs a key: only what the cursor says is sealed.
    const [a, b] = [anna, anna].map((u) => socket(u, { on: { sealing: () => null } }).join(canvas.id)) as [LiveDoc, LiveDoc];
    await until('both are there', () => a.synced && b.synced);
    const points = Array.from({ length: 6000 }, (_, i) => ({ x: 90_000 + i * 1.7, y: -90_000 + Math.sin(i / 9) * 400, w: (i % 100) / 100 }));
    const ink = { t: 'ink', z: 1, tool: 'pen', color: '#1971c2', size: 3, ...packPoints(points) } as Ink;
    const said = writeSign({ at: { x: 100_198, y: -90_000 }, stroke: { id: 'iabcdefghijkl', ink } });
    a.setCursor(await sealText(key, page.projectId, said));
    await until('the stroke', () => !!b.others[0]?.cursor);
    const cursor = b.others[0]!.cursor as string;
    assert.ok(!cursor.includes('1971c2'));
    const sign = readSign(await openWhole(key, page.projectId, cursor, ''));
    assert.deepEqual(sign?.at, { x: 100_198, y: -90_000 });
    assert.ok(pointsOf(sign!.stroke!.ink).length > 100);
    for (const f of readdirSync(dir)) assert.ok(!readFileSync(path.join(dir, f)).includes('1971c2'), f);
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

  /** Whether something in the browser can be read. */
  const readable = (all: Map<string, unknown>, word: string): boolean =>
    [...all.values()].some((v) => Object.values(v as object).some((x) => x instanceof Uint8Array && Buffer.from(x).includes(word)));

  for (const before of ['encrypted already', 'encrypted only afterwards', 'decrypted afterwards'] as const) {
    it(`what was written without a connection outlives the tab, ${before}`, async () => {
      const late = before === 'encrypted only afterwards';
      const opened = before === 'decrypted afterwards';
      const there = async (what: string, ok: (t: string) => boolean): Promise<void> =>
        opened ? until(what, () => !sealedFor(descOf(ctx, page.id)) && ok(descOf(ctx, page.id))) : stored(what, ok);
      const set = (sealed: number, desc: string): void => {
        ctx.sqlite.prepare('UPDATE project SET sealed = ? WHERE id = ?').run(sealed, page.projectId);
        ctx.sqlite.prepare('UPDATE note SET desc = ? WHERE id = ?').run(desc, page.id);
      };
      if (late) set(0, 'Hello');
      const { all, pages, waits } = browserOf(anna);
      const first = socket(anna, { on: on(late ? null : key), pages: await pages() });
      const a = first.join(page.id);
      await until('has it', () => a.synced && !a.pending);
      await until('kept', () => all.size === 3);
      await both.kill();
      await until('no connection', () => !first.open);
      type(a, 'quinces ');
      await until('kept', () => a.safe && waits() === 1);
      assert.ok(!readable(all, 'quinces'));
      first.stop();
      if (late) set(1, await sealText(key, page.projectId, 'Hello'));
      if (opened) set(0, 'Hello');
      await both.startChild();
      const b = join(anna, opened ? null : key);
      await until('has it', () => b.synced);
      type(b, 'B');
      // At first it only knows what was so when it was closed.
      let heard = false;
      const second = socket(anna, { on: { sealing: (id) => ((heard ? opened : late) ? null : sealingOf(key, page.projectId, id)) }, pages: await pages() });
      // As the app does by itself: nobody opens the page.
      const d = second.join(page.id);
      second.leave(d);
      if (late || opened) await until('refused', () => d.gone);
      assert.ok(before === 'encrypted already' || waits() > 0, 'it stays here until it is in');
      heard = true;
      second.resealed();
      // Once it has loaded, the app goes through what waits again.
      second.leave(second.join(page.id));
      await there('both', (t) => /quinces /.test(t) && t.includes('B') && t.split('Hello').length === 2 && t.split('quinces').length === 2);
      await until('nothing waits', () => waits() === 0 && !second.find(page.id));
      assert.ok(!readable(all, 'quinces') && !readable(all, 'Hello'), 'nothing readable stays');
    });
  }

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

  describe('while a task moves to another project', () => {
    let task: Task;
    let open: string;
    const homeOf = (): string => ctx.sqlite.prepare('SELECT project_id FROM task WHERE id = ?').pluck().get(task.id) as string;
    const desc = (): string => ctx.sqlite.prepare('SELECT desc FROM task WHERE id = ?').pluck().get(task.id) as string;
    const call = async (path: string, body: unknown, method = 'POST') => {
      const headers = { cookie: `${SESSION_COOKIE}=${createSession(ctx, anna, false).token}`, 'content-type': 'application/json' };
      const res = await fetch(`http://127.0.0.1:${both.port}/api${path}`, { method, headers, body: JSON.stringify(body) });
      return { status: res.status, body: (await res.json()) as { hold: string; texts: StoredText[] } };
    };
    /** Hears of the move only when told, as the app does. */
    const writer = () => {
      let at = homeOf();
      const s = socket(anna, { on: { sealing: () => (at === open ? null : sealingOf(key, at, task.id)) } });
      return { s, d: s.join(task.id), hear: (): void => { at = homeOf(); s.resealed(); } };
    };
    const move = async (to: string, texts: StoredText[], hold: string) => {
      const swap = async (v: string | number): Promise<string> => {
        const plain = v === '' ? '' : sealedFor(String(v)) ? await openWhole(key, page.projectId, String(v), '') : String(v);
        return plain && to !== open ? sealText(key, to, plain) : plain;
      };
      const moving = { hold, marks: {}, texts: await Promise.all(texts.map(async (t) => ({ ...t, texts: await Promise.all(t.texts.map((x) => swap(x.value))) }))) };
      const version = ctx.sqlite.prepare('SELECT version FROM task WHERE id = ?').pluck().get(task.id);
      return (await call('/move', { id: task.id, version, projectId: to, moving })).status;
    };

    beforeEach(async () => {
      open = (create(ctx, 'project', { name: 'Open' }) as { id: string }).id;
      claim(ctx, open, anna);
    });

    for (const direction of ['into', 'out of'] as const) {
      it(`${direction} an encrypted one, nothing written is lost and writing goes on`, async () => {
        const [from, to] = direction === 'into' ? [open, page.projectId] : [page.projectId, open];
        task = create(ctx, 'task', { projectId: from, title: '', desc: from === open ? 'Hello' : await sealText(key, from, 'Hello') }) as Task;
        const [a, b] = [writer(), writer()];
        await until('both have it', () => a.d.synced && b.d.synced);
        type(a.d, 'A');
        const asked = call('/texts', { ids: [task.id], to: [to] });
        await until('the pause', () => a.d.role === 'view' && b.d.role === 'view');
        const { status, body } = await asked;
        assert.equal(status, 200);
        assert.equal(await move(to, body.texts, body.hold), 200);
        a.hear();
        b.hear();
        await until('writing goes on', () => [a, b].every(({ d }) => d.synced && d.role === 'edit' && textOf(d).includes('AHello')));
        type(b.d, 'B');
        await until('the others see it', () => textOf(a.d).includes('BAHello') && !b.d.pending);
        await until('stored', () => desc() !== '' && !b.d.pending && (to === open ? desc() === 'BAHello' : sealedFor(desc()) === to));
        assert.equal(textOf(a.d).split('Hello').length, 2, 'not doubled');
        for (const f of to === open ? [] : readdirSync(dir).filter((x) => x.startsWith('live.db'))) assert.ok(!readFileSync(path.join(dir, f)).includes('BAHello'), f);
      });
    }

    it('or while its project is encrypted, nothing is lost and nothing readable stays', async () => {
      const gone = create(ctx, 'note', { projectId: open, title: 'Gone', desc: 'BinQuince' }) as { id: string };
      const old = socket(anna, { on: on(null) });
      const bin = old.join(gone.id);
      await until('has the page', () => bin.synced);
      type(bin, 'Old');
      await until('page stored', () => ctx.sqlite.prepare('SELECT desc FROM note WHERE id = ?').pluck().get(gone.id) === 'OldBinQuince');
      old.stop();
      remove(ctx, 'note', gone.id);

      task = create(ctx, 'task', { projectId: open, title: '', desc: 'Quince' }) as Task;
      let sealed = false;
      const [a, b] = [0, 1].map(() => {
        let at = false;
        const s = socket(anna, { on: { sealing: () => (at ? sealingOf(key, open, task.id) : null) } });
        return { d: s.join(task.id), hear: (): void => { at = sealed; s.resealed(); } };
      }) as [{ d: LiveDoc; hear: () => void }, { d: LiveDoc; hear: () => void }];
      await until('both have it', () => a.d.synced && b.d.synced);
      type(a.d, 'A');
      const asked = call('/texts', { ids: [open], to: [] });
      await until('the pause', () => a.d.role === 'view' && b.d.role === 'view');
      const { status, body } = await asked;
      assert.equal(status, 200);
      const texts = await Promise.all(body.texts.map(async (t) => ({ ...t, texts: await Promise.all(t.texts.map((x) => (x.label ? sealName : sealText)(key, open, String(x.value)))) })));
      assert.equal((await call(`/encryption/${open}`, { hold: body.hold, key: 'k'.repeat(43), texts }, 'PUT')).status, 200);
      sealed = true;
      a.hear();
      b.hear();
      await until('writing goes on', () => [a, b].every(({ d }) => d.synced && d.role === 'edit' && textOf(d).includes('AQuince')));
      type(b.d, 'B');
      await until('the others see it', () => textOf(a.d).includes('BAQuince') && !b.d.pending);
      assert.equal(textOf(a.d).split('Quince').length, 2, 'not doubled');
      await until('stored sealed', () => sealedFor(desc()) === open);
      const files = readdirSync(dir).filter((x) => /\.db/.test(x));
      assert.ok(files.length > 1);
      for (const f of files) for (const w of ['AQuince', 'BinQuince']) assert.ok(!readFileSync(path.join(dir, f)).includes(w), `${w} in ${f}`);
    });

    it('writing goes on if the move fails, and texts from before are refused', async () => {
      task = create(ctx, 'task', { projectId: page.projectId, title: '', desc: await sealText(key, page.projectId, 'Hello') }) as Task;
      const { d } = writer();
      await until('has it', () => d.synced);
      const { body } = await call('/texts', { ids: [task.id], to: [open] });
      assert.equal(await move(open, body.texts.map((t) => ({ ...t, was: 'x' })), body.hold), 400);
      await until('writing goes on', () => d.role === 'edit' && d.synced);
      type(d, 'A');
      await until('confirmed', () => !d.pending);
      assert.equal(await move(open, body.texts, body.hold), 409);
      assert.equal(homeOf(), page.projectId);
    });

    it('waits for what somebody wrote before leaving', async () => {
      task = create(ctx, 'task', { projectId: page.projectId, title: '', desc: await sealText(key, page.projectId, 'Hello') }) as Task;
      const { s, d } = writer();
      await until('has it', () => d.synced);
      type(d, 'last ');
      await until('confirmed', () => !d.pending);
      s.stop();
      writer().s.leave(sockets.at(-1)!.find(task.id)!);
      const { status, body } = await call('/texts', { ids: [task.id], to: [open] });
      assert.equal(status, 200);
      assert.equal(await move(open, body.texts, body.hold), 200);
      assert.equal(desc(), 'last Hello');
    });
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
