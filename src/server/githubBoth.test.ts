/** Two devices of one person that keep the same project in one repository. The GitHub is only in memory. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { buildApp } from './app.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus } from './events.js';
import { FakeGithub } from './fakeGithub.js';
import { startGithub, type GithubSyncs } from './github.js';
import { imageBytes, putImage } from './images.js';
import { packPoints } from '../shared/canvas.js';
import { pack } from './packing.js';
import { diffRows } from './mergeRows.js';
import { exportProject } from './projectArchive.js';

type Any = any;
const dir = mkdtempSync(join(tmpdir(), 'tasker-both-'));
const cleanup: (() => void)[] = [];
after(() => {
  for (const c of cleanup) c();
  rmSync(dir, { recursive: true, force: true });
});
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

type Device = { ctx: DbCtx; sync: GithubSyncs; go: (method: string, path: string, body?: unknown) => Promise<Any>; make: (kind: string, body: Any) => Promise<Any>; edit: (kind: string, id: string, changes: Any) => Promise<Any>; row: (table: string, id: string) => Any; pull: () => Promise<void>; push: () => Promise<void>; both: () => Promise<Any> };
let hub: FakeGithub;
let clock = Date.now();
let n = 0;

async function device(): Promise<Device> {
  const ctx = createDbCtx(join(dir, `d${++n}.db`));
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  const bus = new EventBus();
  const sync = startGithub(ctx, bus, { fetch: hub.fetch, every: 3600_000, pause: 0, now: () => clock, clientId: 'public', alone: true });
  cleanup.push(() => (sync.stop(), ctx.sqlite.close()));
  const app = buildApp(ctx, bus, { fetch: hub.fetch, github: sync });
  let cookie = '';
  const go = async (method: string, path: string, body?: unknown): Promise<Any> => {
    const res = await app.request(path, { method, headers: { cookie, 'content-type': 'application/json', 'x-forwarded-for': `10.9.0.${n}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    cookie ||= res.headers.get('set-cookie')?.split(';')[0] ?? '';
    const json = await res.json().catch(() => null);
    assert.ok(res.ok, `${method} ${path}: ${JSON.stringify(json)}`);
    return json;
  };
  await go('POST', '/api/signup', { email: 'anna@example.com', name: 'anna', password: 'anna-password' });
  await go('POST', '/api/github/device');
  clock += 6000;
  await go('POST', '/api/github/device/poll');
  const row = (table: string, id: string): Any => ctx.sqlite.prepare(`SELECT * FROM "${table}" WHERE id = ?`).get(id);
  return {
    ctx, sync, go, row,
    make: (kind, body) => go('POST', `/api/kind/${kind}`, body),
    edit: (kind, id, changes) => go('PATCH', `/api/kind/${kind}/${id}`, { version: row(kind, id).version, changes }),
    pull: async () => {
      clock += 3 * 60_000;
      await sync.look();
      await sync.idle();
    },
    push: async () => {
      clock += 61 * 60_000;
      sync.tick();
      await sync.idle();
    },
    both: async () => (await go('GET', '/api/github')).syncs[0],
  };
}

let a: Device;
let b: Device;
let p: string;
let t: Any;
let key: string | null;

for (const encrypted of [false, true]) {
  describe(`two devices, ${encrypted ? 'encrypted' : 'readable'}`, () => {
    beforeEach(async () => {
      hub = new FakeGithub();
      a = await device();
      p = (await a.make('project', { name: 'Garden' })).id;
      t = await a.make('task', { projectId: p, title: 'Boards', desc: 'one\ntwo\nthree', tags: ['wood', 'old'] });
      const r = await a.go('PUT', `/api/github/projects/${p}`, { name: 'garden', private: true, encrypted });
      key = r.key;
      await a.sync.idle();
      b = await device();
      await b.go('POST', '/api/github/restore', { repo: 'anna-hub/garden', keep: true, ...(key ? { key } : {}) });
      for (;;) {
        const { restore } = await b.go('GET', '/api/github');
        assert.equal(restore.error, null);
        if (restore.projectId) break;
        await new Promise((done) => setTimeout(done, 5));
      }
    });
    const alike = async (): Promise<void> => {
      const [x, y] = [(await exportProject(a.ctx, p)).rows, (await exportProject(b.ctx, p)).rows];
      for (const rows of [x, y]) rows['project']![0]!['sort_order'] = 0;
      assert.deepEqual(diffRows(x, y), []);
      assert.deepEqual([(await a.both()).error, (await b.both()).error], [null, null]);
    };

    it('is the same project on both, with its numbers', () => {
      assert.equal(b.row('task', t.id).ref, t.ref);
    });

    it('fetches by itself what the other one sent, and comes to rest', async () => {
      await a.edit('task', t.id, { title: 'Oak boards', tags: ['wood'] });
      const m = await a.make('milestone', { projectId: p, title: 'Beds' });
      const image = await putImage(a.ctx, { projectId: p, name: 'Rose', mime: 'image/png', width: 1, height: 1, bytes: PNG, thumb: PNG });
      await a.push();
      const before = b.row('task', t.id).version;
      await b.pull();
      assert.equal(b.row('task', t.id).title, 'Oak boards');
      assert.ok(b.row('task', t.id).version > before);
      assert.equal(b.row('milestone', m.id).title, 'Beds');
      assert.deepEqual((await imageBytes(b.ctx, image.id, 'gross'))!.bytes, PNG);
      assert.deepEqual((await b.both()).both.files.filter((f: Any) => f.way === 'in').map((f: Any) => `${f.name} ${f.what}`).sort(), ['Beds added', 'Oak boards changed', 'Rose added']);
      const head = hub.heads.get('anna-hub/garden');
      for (const d of [a, b, a, b]) (await d.pull(), await d.push());
      assert.equal(hub.heads.get('anna-hub/garden'), head);
      await alike();
    });

    it('merges what both did, with new numbers where they met', async () => {
      const x = await a.make('task', { projectId: p, title: 'From A' });
      const y = await b.make('task', { projectId: p, title: 'From B' });
      const z = await b.make('task', { projectId: p, title: 'About it', desc: `See $${y.ref} and $${t.ref}` });
      assert.equal(x.ref, y.ref);
      await a.edit('task', t.id, { desc: 'ONE\ntwo\nthree' });
      await b.edit('task', t.id, { desc: 'one\ntwo\nTHREE' });
      await b.push();
      await a.push();
      await b.pull();
      await a.pull();
      await alike();
      assert.equal(a.row('task', t.id).desc, 'ONE\ntwo\nTHREE');
      const refs = [x, y, z].map((i) => a.row('task', i.id).ref);
      assert.equal(new Set(refs).size, 3);
      assert.equal(a.row('task', z.id).desc, `See $${refs[1]} and $${t.ref}`);
      assert.ok((await b.make('task', { projectId: p, title: 'Next' })).ref > Math.max(...refs));
    });

    it('puts what both drew and wrote on a canvas together, without a question', async () => {
      const board = await a.make('note', { projectId: p, title: 'Board', type: 'canvas' });
      const sticky = (text: string, y: number) => ({ t: 'sticky', z: 1, x: 0, y, w: 200, h: 200, color: '#ffe08a', text });
      const ink = { t: 'ink', z: 2, tool: 'pen', color: '', size: 3, ...packPoints([{ x: 0, y: 0, w: 1 }, { x: 90, y: 40, w: 0.5 }]) };
      const put = (d: Device, id: string, item: object | null, text: string) => d.go('POST', `/api/canvas/${board.id}`, { items: [{ id, data: item && JSON.stringify(item) }], text });
      await put(a, 'iaaaaaaaaaaaa', sticky('first', 0), 'first');
      await put(a, 'ibbbbbbbbbbbb', ink, 'first');
      await a.push();
      await b.pull();
      assert.equal(b.row('note', board.id).type, 'canvas');
      await put(a, 'icccccccccccc', sticky('from A', 300), 'first\n\nfrom A');
      await put(b, 'idddddddddddd', sticky(`from B, about $${t.ref}`, 600), 'first\n\nfrom B');
      // The same stroke, moved here and taken away there: it stays.
      await put(a, 'ibbbbbbbbbbbb', { ...ink, color: '#ff0000' }, 'first\n\nfrom A');
      await put(b, 'ibbbbbbbbbbbb', null, 'first\n\nfrom B');
      await a.push();
      await b.pull();
      await b.push();
      await a.pull();
      await alike();
      assert.equal(a.row('note', board.id).desc, `first\n\nfrom A\n\nfrom B, about $${t.ref}`);
      assert.deepEqual(a.ctx.sqlite.prepare('SELECT id FROM canvas_item ORDER BY id').pluck().all(), ['iaaaaaaaaaaaa', 'ibbbbbbbbbbbb', 'icccccccccccc', 'idddddddddddd']);
      const files = hub.files('anna-hub/garden');
      if (encrypted) return assert.ok(![...files.keys()].some((f) => f.endsWith('.svg')));
      const svg = hub.read('anna-hub/garden', `files/${board.id}.svg`).toString();
      assert.match(svg, /from A.*fill="#ff0000"/s);
      assert.match(hub.read('anna-hub/garden', 'pages/Board.md').toString(), new RegExp(`!\\[\\]\\(\\.\\./files/${board.id}\\.svg\\)`));
    });

    it('takes a drawing along, and shows it in the readable copy', async () => {
      const d = await a.go('POST', '/api/drawings', { taskId: t.id, name: 'Plan [1]' });
      a.ctx.sqlite.prepare('UPDATE drawing SET preview_svg = ? WHERE id = ?').run(pack('<svg xmlns="http://www.w3.org/2000/svg"/>'), d.id);
      await a.push();
      await b.pull();
      assert.equal(b.row('drawing', d.id).name, 'Plan [1]');
      await alike();
      if (encrypted) return;
      assert.match(hub.read('anna-hub/garden', `files/${d.id}.svg`).toString(), /^<svg/);
      assert.match(hub.read('anna-hub/garden', 'tasks/Garden.md').toString(), new RegExp(`!\\[Plan 1\\]\\(\\.\\./files/${d.id}\\.svg\\)`));
    });

    it('gives a new number also when the other one has taken it for something from here', async () => {
      const x = await a.make('task', { projectId: p, title: 'From A' });
      const y = await b.make('task', { projectId: p, title: 'From B' });
      await b.push();
      await a.push();
      const taken = a.row('task', y.id).ref === y.ref ? a.row('task', x.id).ref : a.row('task', y.id).ref;
      // Meanwhile that number is given out here, and a text names the thing by its number from before.
      const z = await b.make('task', { projectId: p, title: 'Also from B', desc: `After $${y.ref}` });
      assert.equal(z.ref, taken);
      await a.go('DELETE', `/api/kind/task/${t.id}`);
      await a.push();
      await b.pull();
      await a.pull();
      await alike();
      assert.equal(new Set([x, y, z].map((i) => b.row('task', i.id).ref)).size, 3);
      assert.equal(a.row('task', z.id).desc, `After $${a.row('task', y.id).ref}`);
      assert.equal(b.row('task', t.id), undefined);
    });

    it('puts into the trash what was deleted there, and keeps what was put below it', async () => {
      const m = await a.make('milestone', { projectId: p, title: 'Beds' });
      await a.push();
      await b.pull();
      const mine = await b.make('task', { projectId: p, title: 'New bed', milestoneId: m.id });
      await a.go('DELETE', `/api/kind/milestone/${m.id}`);
      await a.push();
      await b.pull();
      assert.equal(b.row('milestone', m.id), undefined);
      assert.equal(b.row('task', mine.id).milestone_id, null);
      assert.equal(b.ctx.sqlite.prepare("SELECT count(*) FROM trash WHERE kind = 'milestone'").pluck().get(), 1);
      await a.pull();
      await alike();
    });

    it('asks when both changed the same, changes nothing until then, and does as told', async () => {
      await a.edit('task', t.id, { title: 'Title of A' });
      await b.edit('task', t.id, { title: 'Title of B' });
      await a.push();
      const head = hub.heads.get('anna-hub/garden');
      await b.pull();
      const s = await b.both();
      assert.match(s.error, /another device/);
      assert.deepEqual(s.both.clashes.map((c: Any) => [c.name, c.column, c.mine, c.theirs]), [['Title of B', 'title', 'Title of B', 'Title of A']]);
      await b.push();
      assert.deepEqual([b.row('task', t.id).title, hub.heads.get('anna-hub/garden')], ['Title of B', head]);
      await b.go('POST', `/api/github/projects/${p}/answers`, { answers: { [s.both.clashes[0].key]: 'mine' } });
      await b.sync.idle();
      assert.deepEqual((await b.both()).both.clashes, []);
      await a.pull();
      assert.equal(a.row('task', t.id).title, 'Title of B');
      await alike();
    });

    // Encrypted, the other one has another key, so it does not open at all.
    it('goes on by itself after a time offline, and at once after connecting again', async () => {
      await a.edit('task', t.id, { title: 'Written offline' });
      hub.instead = () => {
        throw new Error('no network');
      };
      await a.push();
      assert.match((await a.both()).error, /reached/);
      hub.instead = null;
      await a.pull();
      assert.equal((await a.both()).error, null);
      await b.pull();
      assert.equal(b.row('task', t.id).title, 'Written offline');

      await a.edit('task', t.id, { title: 'Written while revoked' });
      hub.instead = () => new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 });
      await a.push();
      assert.match((await a.both()).error, /connect again/i);
      hub.instead = null;
      await a.go('POST', '/api/github/device');
      clock += 6000;
      await a.go('POST', '/api/github/device/poll');
      await a.sync.idle();
      assert.equal((await a.both()).error, null);
      await b.pull();
      assert.equal(b.row('task', t.id).title, 'Written while revoked');
    });
    if (!encrypted) it('does not take another project for this one', async () => {
      const other = await a.make('project', { name: 'Other' });
      await a.go('DELETE', `/api/github/projects/${p}`);
      await a.go('PUT', `/api/github/projects/${other.id}`, { name: 'garden', private: true, encrypted, replace: true });
      await a.sync.idle();
      await b.pull();
      assert.match((await b.both()).error, /another project/);
      assert.ok(b.row('task', t.id));
    });
  });
}
