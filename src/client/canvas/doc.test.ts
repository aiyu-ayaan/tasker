/** A canvas on the device, against the real routes. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { Hono } from 'hono';
import type { CanvasItem } from '@shared/canvas.js';
import type { Note, Project } from '@shared/model.js';
import { newKey, toBase64Url } from '@shared/sealed.js';
import { createDbCtx, type DbCtx } from '../../server/db.js';
import { EventBus } from '../../server/events.js';
import { dataRoutes } from '../../server/routes.js';
import { setProjectKey } from '../../server/sealing.js';
import { addUser, signedIn } from '../../server/testing.js';

const saved = new Map<string, string>();
const storage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k), key: () => null, length: 0 };
Object.assign(globalThis, { location: { pathname: '/', search: '', hash: '' }, localStorage: storage, sessionStorage: storage, history: { state: null, replaceState: () => undefined } });
const { api } = await import('../api.js');
const { CanvasDoc, itemId } = await import('./doc.js');
type Doc = ReturnType<typeof CanvasDoc.join>;

const dir = mkdtempSync(join(tmpdir(), 'tasker-canvas-client-'));
const realFetch = globalThis.fetch;
let ctx: DbCtx;
let wire = '';
let online = true;
let doc: Doc;
let note: Note;

before(() => {
  ctx = createDbCtx(join(dir, 'c.db'));
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  const app = new Hono();
  app.route('/api', signedIn(addUser(ctx, 'anna'), dataRoutes(ctx, new EventBus())));
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    if (!online) throw new TypeError('Failed to fetch');
    const res = await app.request(path, init);
    wire += `${String(init?.body ?? '')}\n${await res.clone().text()}\n`;
    return res;
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
  ctx.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

const ready = async (d: Doc): Promise<Doc> => {
  while (d.state === 'loading') await new Promise((r) => setTimeout(r, 5));
  return d;
};
const begin = async (sealed = false): Promise<void> => {
  const project = await api.create<Project>('project', { name: 'P' });
  if (sealed) {
    setProjectKey(ctx, project.id, toBase64Url(newKey()));
    ctx.sqlite.prepare("UPDATE project SET sealed = 1, name = '' WHERE id = ?").run(project.id);
    ctx.sqlite.prepare('DELETE FROM mark WHERE project_id = ?').run(project.id);
    ctx.sqlite.prepare(`UPDATE "group" SET title = '' WHERE project_id = ?`).run(project.id);
    await api.bootstrap();
  }
  note = await api.create<Note>('note', { projectId: project.id, type: 'canvas' });
  doc = await ready(CanvasDoc.join(note.id));
};
const words = (text: string): CanvasItem => ({ t: 'text', z: 1, x: 0, y: 0, w: 100, h: 20, text, color: '', size: 16 });
const there = async (): Promise<string[]> => (await api.canvas(note.id)).items.map((i) => (JSON.parse(i.data) as { text: string }).text).sort();
const text = (): string => ctx.sqlite.prepare('SELECT desc FROM note WHERE id = ?').pluck().get(note.id) as string;

beforeEach(() => {
  wire = '';
  online = true;
});

describe('a canvas on the device', () => {
  it('sends what is drawn, takes it back and brings it again', async () => {
    await begin();
    const [a, b] = [itemId(), itemId()];
    doc.edit(new Map([[a, words('one')]]));
    doc.edit(new Map([[b, words('two')], [a, null]]));
    await doc.flush();
    assert.deepEqual(await there(), ['two']);
    doc.undo();
    await doc.flush();
    assert.deepEqual([await there(), text()], [['one'], 'one']);
    doc.redo();
    await doc.flush();
    assert.deepEqual([await there(), doc.unsent, doc.canRedo], [['two'], false, false]);
  });

  it('is not readable on the way or at the server in an encrypted project, and opens again', async () => {
    await begin(true);
    doc.edit(new Map([[itemId(), words('xSecret')]]));
    await doc.flush();
    assert.ok(!wire.includes('xSecret') && text().startsWith('tsk1.'));
    assert.ok(!(ctx.sqlite.prepare('SELECT data FROM canvas_item WHERE note_id = ?').pluck().get(note.id) as string).includes('xSecret'));
    assert.deepEqual(await there(), ['xSecret']);
  });

  it('keeps what is drawn without a connection and sends it later', async () => {
    await begin();
    online = false;
    const id = itemId();
    doc.edit(new Map([[id, words('later')]]));
    await doc.flush();
    assert.ok(doc.unsent);
    // News about the same item came first, so ours still counts.
    doc.heard([{ id, data: JSON.stringify(words('theirs')) }]);
    assert.equal((doc.items.get(id) as { text: string }).text, 'later');
    online = true;
    await doc.flush();
    assert.deepEqual([await there(), doc.unsent], [['later'], false]);
  });

  it('shows again what the server has if that refuses a change', async () => {
    await begin();
    doc.edit(new Map([[itemId(), words('good')]]));
    await doc.flush();
    doc.edit(new Map([[itemId(), { ...words('bad'), color: 'no colour' }]]));
    await doc.flush();
    assert.deepEqual([doc.list.map(([, i]) => (i as { text: string }).text), doc.unsent, doc.canUndo], [['good'], false, false]);
  });

  it('takes news of others, and loses nothing it cannot read', async () => {
    await begin();
    doc.heard([{ id: 'iaaaaaaaaaaaa', data: JSON.stringify(words('theirs')) }, { id: 'ibbbbbbbbbbbb', data: '{"t":"from a newer version"}' }]);
    assert.deepEqual(doc.list.map(([id]) => id), ['iaaaaaaaaaaaa']);
    doc.heard([{ id: 'iaaaaaaaaaaaa', data: null }]);
    assert.equal(doc.list.length, 0);
  });
});
