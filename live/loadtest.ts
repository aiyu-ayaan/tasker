/**
 * Many people write in one page at the same time, through both servers and with the code the
 * browser uses. Afterwards all copies and the stored Markdown must be the same.
 *
 *   cargo build --release   (in live/)
 *   pnpm loadtest [people=200] [seconds=60] [rough]
 *
 * `rough`: a third of the people drop out and return, and the live server is killed and restarted.
 */
import { fork, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as Y from 'yjs';
import { LiveSocket, type LiveDoc } from '../src/client/liveSocket.js';
import { claim } from '../src/server/access.js';
import { createSession, SESSION_COOKIE } from '../src/server/auth.js';
import { createDbCtx } from '../src/server/db.js';
import { startBoth } from '../src/server/liveTesting.js';
import { syncText } from '../src/server/noteDoc.js';
import { create } from '../src/server/repo.js';
import { addUser } from '../src/server/testing.js';
import { LIVE_FIELD } from '../src/shared/live.js';

type Job = { url: string; cookie: string; note: string; people: number };
type Order = 'start' | 'drop' | 'back' | 'stop' | 'report';
type Report = { hashes: string[]; pending: number; ms: [at: number, ms: number][]; lag: [at: number, ms: number][]; edits: number; state: string };

const PROCESSES = 8;
const EVERY_MS = 330; // about as fast as people type
const WORDS = ['a', 'to ', 'ü', 'berth ', '🎯', 'x', '. ', 'free '];
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const hash = (d: Y.Doc): string => createHash('sha256').update(d.getXmlFragment(LIVE_FIELD).toString()).digest('hex').slice(0, 12);

if (process.send) worker();
else await main();

/* ------------------------------------------------------------------- People */

function worker(): void {
  process.once('message', async (job: Job) => {
    type Sample = { by: number; clock: number; at: number };
    type Person = { socket: LiveSocket; doc: LiveDoc; since: number; seen: number; missing: Sample[] };
    const samples: Sample[] = [];
    const ms: Report['ms'] = [];
    // How late this process itself is: 50 browsers share it, so their work must not count as the server's.
    const lag: Report['lag'] = [];
    let last = Date.now();
    setInterval(() => {
      const now = Date.now();
      lag.push([now, now - last - 50]);
      last = now;
    }, 50);
    let edits = 0;
    let writing = false;

    const enter = (): Person => {
      const Ws = WebSocket as unknown as new (url: string, init: unknown) => WebSocket;
      const p = { since: Infinity, seen: 0, missing: [] as Sample[] } as Person;
      p.socket = new LiveSocket(job.url, { lost: () => (p.since = Infinity) }, (u) => new Ws(u, { headers: { cookie: job.cookie } }));
      p.doc = p.socket.join(job.note);
      let watched: Y.Doc | null = null;
      const look = (): void => {
        if (p.doc.synced && p.socket.open && p.since === Infinity) {
          p.since = Date.now();
          p.seen = samples.length;
          p.missing = [];
        }
        if (watched === p.doc.doc) return;
        watched = p.doc.doc;
        watched.on('update', (_u: unknown, origin: unknown) => {
          if (origin !== p.doc || p.since === Infinity) return;
          const now = Date.now();
          // Each on its own: one whose author was cut off must not hold up the others.
          p.missing.push(...samples.slice(p.seen).filter((s) => s.at > p.since && s.by !== watched!.clientID));
          p.seen = samples.length;
          p.missing = p.missing.filter((s) => {
            if (Y.getState(watched!.store, s.by) < s.clock) return true;
            ms.push([s.at, now - s.at]);
            return false;
          });
        });
      };
      p.doc.subscribe(look);
      return p;
    };
    const people = Array.from({ length: job.people }, enter);
    while (!people.every((p) => p.doc.synced)) await wait(20);

    const write = (p: Person): void => {
      const { doc } = p.doc;
      const page = doc.getXmlFragment(LIVE_FIELD);
      const online = p.since !== Infinity;
      doc.transact(() => {
        const block = page.get(Math.floor(Math.random() * page.length)) as Y.XmlElement;
        let line = block.get(0) as Y.XmlText | undefined;
        if (!line) block.insert(0, [(line = new Y.XmlText())]);
        const at = Math.floor(Math.random() * (line.length + 1));
        const dice = Math.random();
        if (dice < 0.15 && line.length > 3) line.delete(Math.min(at, line.length - 1), 1);
        else if (dice < 0.17) {
          const more = new Y.XmlElement('paragraph');
          more.insert(0, [new Y.XmlText('new ')]);
          page.insert(Math.floor(Math.random() * page.length), [more]);
        } else line.insert(at, WORDS[Math.floor(Math.random() * WORDS.length)] as string);
      });
      edits++;
      p.doc.setCursor(Buffer.from(`${doc.clientID}:${edits}`).toString('base64'));
      const clock = Y.getState(doc.store, doc.clientID);
      // Only what can arrive soon; not everyone's, or measuring would be the load.
      if (online && clock && Math.random() < 0.1) samples.push({ by: doc.clientID, clock, at: Date.now() });
    };
    for (const p of people) {
      void (async () => {
        for (;;) {
          await wait(EVERY_MS * (0.5 + Math.random()));
          if (writing && p.doc.synced) write(p);
        }
      })();
    }

    process.on('message', (order: Order) => {
      if (order === 'start') writing = true;
      if (order === 'stop') writing = false;
      const third = people.filter((_, i) => i % 3 === 0);
      type Inside = { ws: WebSocket | null; delay: number };
      if (order === 'drop') {
        for (const p of third) {
          const inside = p.socket as unknown as Inside;
          inside.delay = 6000;
          inside.ws?.close();
        }
      }
      if (order === 'back') for (const p of third) p.socket.hurry();
      if (order === 'report') {
        const first = (people[0] as Person).doc.doc;
        const report: Report = {
          hashes: [...new Set(people.map((p) => hash(p.doc.doc)))],
          pending: people.filter((p) => p.doc.pending || !p.doc.synced).length,
          ms, lag, edits, state: Buffer.from(Y.encodeStateAsUpdate(first)).toString('base64'),
        };
        process.send!(report);
      }
    });
    process.send!('ready');
  });
}

/* --------------------------------------------------------------------- Test */

async function main(): Promise<void> {
  const people = Number(process.argv[2] ?? 200);
  const seconds = Number(process.argv[3] ?? 60);
  const rough = process.argv[4] === 'rough';
  const bin = process.env.LIVE_BIN ?? './live/target/release/tasker-live';
  if (!existsSync(bin)) throw new Error(`${bin} is missing: cargo build --release in live/`);

  const dir = mkdtempSync(join(tmpdir(), 'tasker-load-'));
  const ctx = createDbCtx(join(dir, 'tasker.db'));
  migrate(ctx.db, { migrationsFolder: './db/migrations' });
  const user = addUser(ctx, 'load').id;
  const project = create(ctx, 'project', { name: 'P' }) as { id: string };
  claim(ctx, project.id, user);
  const note = create(ctx, 'note', { projectId: project.id, title: 'Page', desc: Array.from({ length: 30 }, (_, i) => `Paragraph ${i}.`).join('\n\n') }) as { id: string };
  const both = await startBoth(ctx, bin, join(dir, 'live.db'));
  const workers: ChildProcess[] = [];
  const cpu = (): number => {
    const f = readFileSync(`/proc/${both.pid()}/stat`, 'utf8').split(') ')[1]!.split(' ');
    return (Number(f[11]) + Number(f[12])) / 100;
  };
  const marks: [string, number][] = [];
  let ok = true;
  const check = (what: string, good: boolean): void => {
    console.log(`${good ? 'ok  ' : 'FAIL'} ${what}`);
    ok &&= good;
  };
  try {
    const job: Job = {
      url: `ws://127.0.0.1:${both.port}/live`,
      cookie: `${SESSION_COOKIE}=${createSession(ctx, user, false).token}`,
      note: note.id,
      people: people / PROCESSES,
    };
    await Promise.all(
      Array.from({ length: PROCESSES }, async () => {
        const w = fork(new URL(import.meta.url).pathname, { execArgv: process.execArgv });
        workers.push(w);
        w.send(job);
        await new Promise((r) => w.once('message', r));
      }),
    );
    const all = (order: Order): void => workers.forEach((w) => w.send(order));
    console.log(`${people} people are in, writing for ${seconds} s${rough ? ', roughly' : ''}`);
    all('start');
    const began = Date.now();
    if (rough) {
      const part = (seconds * 1000) / 6;
      await wait(part);
      marks.push(['a third leaves', Date.now()]);
      all('drop');
      await wait(part);
      marks.push(['they return', Date.now()]);
      all('back');
      await wait(part);
      marks.push(['killed', Date.now()]);
      await both.kill();
      await wait(1000);
      await both.startChild();
      await wait(part * 3 - 1000);
    } else await wait(seconds * 1000);
    const used = cpu();
    all('stop');

    const reports = async (): Promise<Report[]> =>
      Promise.all(workers.map((w) => new Promise<Report>((r) => (w.once('message', (m) => r(m as Report)), w.send('report')))));
    let last = await reports();
    const settled = (): boolean => last.every((r) => !r.pending) && new Set(last.flatMap((r) => r.hashes)).size === 1;
    for (const end = Date.now() + 15_000; !settled() && Date.now() < end; ) {
      await wait(500);
      last = await reports();
    }
    await wait(3000);
    const edits = last.reduce((n, r) => n + r.edits, 0);
    const ms = last.flatMap((r) => r.ms.map((m) => m[1])).sort((a, b) => a - b);
    if (rough) {
      const second = (at: number): number => Math.floor((at - began) / 1000);
      for (let t = 0; t < seconds; t++) {
        const here = last.flatMap((r) => r.ms.filter((m) => second(m[0]) === t).map((m) => m[1])).sort((a, b) => a - b);
        const lag = Math.max(0, ...last.flatMap((r) => r.lag.filter((m) => second(m[0]) === t).map((m) => m[1])));
        const p = here[Math.floor((here.length - 1) * 0.95)] ?? NaN;
        const mark = marks.filter((m) => second(m[1]) === t).map((m) => m[0]).join(', ');
        if (mark || p > 250) console.log(`  second ${t}: 95 % within ${p} ms of ${here.length}; the test's own browsers up to ${lag} ms late ${mark && `(${mark})`}`);
      }
    }
    const at = (q: number): number => ms[Math.floor((ms.length - 1) * q)] ?? NaN;
    console.log(`${edits} edits, ${ms.length} arrivals measured: half within ${at(0.5)} ms, 95 % within ${at(0.95)} ms, 99 % within ${at(0.99)} ms; live server used ${used.toFixed(1)} s of processor time`);
    check('all copies are the same', settled());
    check('95 % arrive within 250 ms', at(0.95) <= 250);
    const { desc } = ctx.sqlite.prepare('SELECT desc FROM note WHERE id = ?').get(note.id) as { desc: string };
    // Comparing changes nothing and answers with nothing exactly if both say the same.
    const compared = syncText(ctx, note.id, last[0]!.state, desc, () => {}) as { data: string | null; text: string };
    check(`the stored Markdown is the same (${desc.length} characters)`, compared.data === null && compared.text === desc);
  } finally {
    for (const w of workers) w.kill();
    await both.stop();
    ctx.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
  process.exit(ok ? 0 : 1);
}
