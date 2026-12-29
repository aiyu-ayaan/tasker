/**
 * Der MCP-Endpunkt: Tokens und die Werkzeuge, so wie ein Client sie aufruft –
 * als JSON-RPC über HTTP, ohne Sitzung.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Envelope } from '../shared/events.js';
import { PAGE_JOBS, type Task } from '../shared/model.js';
import { savedLinks } from '../shared/pageJobs.js';
import type { User } from './auth.js';
import { addUser, own } from './testing.js';
import { createDbCtx, type DbCtx } from './db.js';
import { EventBus } from './events.js';
import { apiFor, handleMcp } from './mcp.js';
import { GUIDE } from './mcpGuide.js';
import { dataRoutes } from './routes.js';
import { create } from './repo.js';
import { createToken, listTokens, revokeToken, tokenUser } from './tokens.js';

const dir = mkdtempSync(join(tmpdir(), 'tasker-mcp-'));
const opened: DbCtx[] = [];
after(() => {
  for (const c of opened) c.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

let ctx: DbCtx;
let bus: EventBus;
let seen: Envelope[];
let projectId: string;
let anna: User;
let n = 0;

beforeEach(() => {
  ctx = createDbCtx(join(dir, `m${n++}.db`));
  opened.push(ctx);
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  bus = new EventBus();
  seen = [];
  bus.subscribe((e) => seen.push(e));
  anna = addUser(ctx);
  projectId = (create(ctx, 'project', { name: 'Spiel' }) as { id: string }).id;
  own(ctx, anna);
});

let rpcId = 0;
async function call(name: string, args: Record<string, unknown> = {}, as = anna) {
  const res = await handleMcp(
    ctx,
    as,
    apiFor(dataRoutes(ctx, bus), as),
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } }),
    }),
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } };
  const text = body.result.content[0]?.text ?? '';
  return { error: !!body.result.isError, text, data: body.result.isError ? null : JSON.parse(text) };
}

describe('Tokens', () => {
  it('gilt nur als Bearer und nur bis zum Zurückziehen', () => {
    const t = createToken(ctx, anna.id, 'Laptop');
    assert.match(t.token, /^tsk_/);
    assert.equal(tokenUser(ctx, `Bearer ${t.token}`)?.id, anna.id);
    assert.equal(tokenUser(ctx, t.token), null);
    assert.equal(tokenUser(ctx, `Bearer ${t.token}x`), null);
    assert.equal(tokenUser(ctx, undefined), null);

    const listed = listTokens(ctx, anna.id);
    assert.equal(listed.length, 1);
    assert.ok(listed[0]?.lastUsedAt, 'Benutzung wird vermerkt');
    assert.ok(!JSON.stringify(listed).includes(t.token), 'das Token selbst steht nirgends');

    assert.equal(revokeToken(ctx, anna.id, t.id), true);
    assert.equal(tokenUser(ctx, `Bearer ${t.token}`), null);
  });
});

describe('Werkzeuge', () => {
  it('legt an, findet per Nummer und ändert', async () => {
    const made = await call('create_task', { projectId, title: 'Sprung', prio: 1, tags: ['physik'] });
    assert.equal(made.error, false);
    assert.equal(made.data.place, 'Backlog');
    assert.equal(seen.at(-1)?.event.type, 'upsert');

    const got = await call('get_task', { task: made.data.ref });
    assert.equal(got.data.title, 'Sprung');
    assert.deepEqual([...got.data.tags].sort(), ['ai-created', 'physik']);

    const done = await call('update_task', { task: made.data.id, status: 'done', desc: 'fertig' });
    assert.equal(done.data.status, 'done');
    assert.equal(done.data.desc, 'fertig');

    const open = await call('list_tasks', {});
    assert.equal(open.data.total, 0, 'Erledigtes fehlt ohne includeDone');
    const all = await call('list_tasks', { includeDone: true, query: 'sprung' });
    assert.equal(all.data.total, 1);
  });

  it('creates in the backlog, or in the one place that is named', async () => {
    const parent = await call('create_task', { projectId, title: 'Level 1' });
    assert.equal(parent.data.place, 'Backlog');
    const ms = create(ctx, 'milestone', { projectId, title: 'Alpha' }) as { id: string; ref: number };
    const group = create(ctx, 'group', { projectId, title: 'Später' }) as { id: string };
    assert.equal((await call('create_task', { projectId, title: 'a', parent: parent.data.ref })).data.parentId, parent.data.id);
    assert.equal((await call('create_task', { projectId, title: 'b', milestone: `$${ms.ref}` })).data.milestoneId, ms.id);
    assert.equal((await call('create_task', { projectId, title: 'c', groupId: group.id })).data.groupId, group.id);
    assert.equal((await call('create_task', { parent: parent.data.ref, title: 'Boden' })).error, true, 'needs a project');
  });

  it('der Ort lässt sich ändern', async () => {
    const parent = await call('create_task', { projectId, title: 'Level 1' });
    const kid = await call('create_task', { projectId, title: 'Boden' });
    const sub = await call('update_task', { task: kid.data.id, parent: parent.data.ref });
    assert.match(sub.data.place, /^Subtask/);

    const ms = create(ctx, 'milestone', { projectId, title: 'Alpha' }) as { id: string; ref: number };
    const moved = await call('update_task', { task: kid.data.id, milestone: `$${ms.ref}` });
    assert.equal(moved.data.milestoneId, ms.id);
    assert.equal(moved.data.parentId, null);

    const loose = await call('update_task', { task: kid.data.id, milestone: 'none' });
    assert.equal(loose.data.place, 'Backlog');
  });

  it('nimmt mitgeschickte leere Felder hin, wie der JetBrains-Assistent sie schickt', async () => {
    const blank = { parent: '', milestone: '', groupId: '', categoryId: '', markId: '', desc: '' };
    const made = await call('create_task', { projectId, title: 'ActorData refactoren', ...blank });
    assert.equal(made.error, false, made.text);
    assert.equal(made.data.place, 'Backlog');

    const nulls = { parent: null, milestone: null, groupId: null, status: null, prio: null, tags: null };
    const named = await call('create_task', { projectId: 'spiel', title: 'Notizen', ...nulls });
    assert.equal(named.error, false, named.text);
    assert.equal(named.data.place, 'Backlog', 'Projekt auch über den Namen');

    // Beim Ändern darf ein leeres Feld die Aufgabe nicht aus ihrem Ort lösen.
    const ms = create(ctx, 'milestone', { projectId, title: 'Alpha' }) as { id: string };
    await call('update_task', { task: made.data.id, milestone: ms.id });
    const kept = await call('update_task', { task: made.data.id, status: 'progress', title: '', ...blank });
    assert.equal(kept.error, false, kept.text);
    assert.equal(kept.data.milestoneId, ms.id);
    assert.equal(kept.data.title, 'ActorData refactoren');
    assert.equal(kept.data.status, 'progress');
  });

  it('kennzeichnet Angelegtes mit ai-created und Geändertes mit ai-updated', async () => {
    const made = await call('create_task', { projectId, title: 'KI' });
    assert.deepEqual(made.data.tags, ['ai-created']);

    // Nichts zu ändern: kein Label.
    const nothing = await call('update_task', { task: made.data.id });
    assert.deepEqual(nothing.data.tags, ['ai-created']);

    const upd = await call('update_task', { task: made.data.id, status: 'progress' });
    assert.deepEqual([...upd.data.tags].sort(), ['ai-created', 'ai-updated']);

    // `tags` ersetzt die Liste, die KI-Labels bleiben.
    const replaced = await call('update_task', { task: made.data.id, tags: ['neu'] });
    assert.deepEqual([...replaced.data.tags].sort(), ['ai-created', 'ai-updated', 'neu']);

    // Auch ein in der App angelegter Task bekommt beim Ändern (hier: auf Bereit) nur ai-updated.
    const own = create(ctx, 'task', { projectId, title: 'von Hand', tags: ['eigen'] }) as Task;
    const moved = await call('update_task', { task: own.id, status: 'ready' });
    assert.equal(moved.data.status, 'ready');
    assert.deepEqual([...moved.data.tags].sort(), ['ai-updated', 'eigen']);
  });

  it('speichert Changelog-Zeile und Abschnitt, „none“ löst ihn', async () => {
    const section = create(ctx, 'task', { projectId, title: 'Bewegung', doc: true }) as Task;
    const made = await call('create_task', { projectId, title: 'Sprung' });
    const stored = async () => (await apiFor(dataRoutes(ctx, bus), anna)('GET', '/bootstrap') as { tasks: Task[] }).tasks.find((t) => t.id === made.data.id);

    const set = await call('update_task', { task: made.data.id, changelog: 'Springen geht', changelogSkip: true, sectionId: `$${section.ref}` });
    assert.equal(set.error, false, set.text);
    const t = await stored();
    assert.deepEqual([t?.changelog, t?.changelogSkip, t?.sectionId], ['Springen geht', true, section.id]);

    await call('update_task', { task: made.data.id, sectionId: 'none' });
    assert.equal((await stored())?.sectionId, null);
  });

  it('meldet Fehler als Ergebnis statt abzustürzen', async () => {
    const missing = await call('get_task', { task: '$999' });
    assert.equal(missing.error, true);
    const noProject = await call('create_task', { title: 'wohin?' });
    assert.equal(noProject.error, true);
    const stale = create(ctx, 'task', { projectId, title: 'x' }) as Task;
    const conflict = await call('update_task', { task: stale.id, title: 'y', version: stale.version + 5 });
    assert.equal(conflict.error, true);
  });

  it('creates a whole tree at once, and says where it stopped', async () => {
    const made = await call('create_many', {
      items: [
        { kind: 'project', key: 'p', fields: { name: 'Shop', mode: 'both' } },
        { kind: 'note', key: 'docs', fields: { projectId: '@p', title: 'Docs' } },
        { kind: 'note', key: 'setup', fields: { projectId: '@p', parentId: '@docs', title: 'Setup', desc: 'Run it.' } },
        { kind: 'release', key: 'r', fields: { projectId: '@p', name: '1.0' } },
        { kind: 'milestone', key: 'm', fields: { projectId: '@p', title: 'Checkout', releaseId: '@r' } },
        { kind: 'task', key: 'a', fields: { projectId: '@p', milestoneId: '@m', title: 'Cart' } },
        { kind: 'task', fields: { projectId: '@p', milestoneId: '@m', title: 'Pay', deps: ['@a'] } },
        { kind: 'task', fields: { projectId: '@p', parentId: '@nobody', title: 'Lost' } },
      ],
    });
    assert.equal(made.data.created.length, 7);
    assert.match(made.data.error, /Item 7 .*@nobody/);
    const pages = await call('list_items', { kind: 'note', projectId: 'shop' });
    assert.deepEqual(pages.data.items.map((n: { title: string }) => n.title), ['Docs', 'Setup']);
    const pay = await call('get_task', { task: made.data.created[6].id });
    assert.match(pay.data.deps[0], /Cart$/);
    assert.deepEqual(pay.data.tags, ['ai-created']);

    const setup = made.data.created[2].id as string;
    await call('update_item', { kind: 'note', id: setup, append: 'Then test.' });
    assert.equal((await call('get_item', { kind: 'note', id: setup })).data.desc, 'Run it.\n\nThen test.');
  });

  it('gives projects an icon, and tells it', async () => {
    const top = await call('create_item', { kind: 'project', fields: { name: 'Shop', icon: '🛒' } });
    const sub = await call('create_item', { kind: 'project', fields: { name: 'Till', parentId: top.data.id } });
    await call('update_item', { kind: 'project', id: sub.data.id, changes: { icon: '🧾' } });
    const icons = (await call('list_projects')).data.projects.map((p: { name: string; icon: string }) => [p.name, p.icon]);
    assert.deepEqual(icons.slice(-2), [['Shop', '🛒'], ['Till', '🧾']]);
    assert.equal((await call('update_item', { kind: 'project', id: sub.data.id, changes: { icon: 'far too long for an icon' } })).error, true);
  });

  it('moves to the trash and back, and archives', async () => {
    const page = await call('create_item', { kind: 'note', fields: { projectId, title: 'Page' } });
    assert.equal((await call('delete_item', { kind: 'note', id: page.data.id })).error, false);
    assert.equal((await call('get_item', { kind: 'note', id: page.data.id })).error, true);
    const [entry] = (await call('list_trash')).data.entries;
    assert.equal((await call('restore_trash', { id: entry.id })).error, false);
    assert.equal((await call('get_item', { kind: 'note', id: page.data.id })).data.title, 'Page');

    const task = await call('create_task', { projectId, title: 'Done' });
    await call('archive', { kind: 'task', id: task.data.ref });
    assert.equal((await call('list_archive', { query: 'done' })).data.total, 1);
    await call('archive', { kind: 'task', id: task.data.id, restore: true });
    assert.equal((await call('get_task', { task: task.data.id })).error, false);
  });

  it('lets an agent do in a shared project what its person may, and nothing elsewhere', async () => {
    const bob = addUser(ctx, 'bob');
    const page = await call('create_item', { kind: 'note', fields: { projectId, title: 'Page' } });
    const change = () => call('update_item', { kind: 'note', id: page.data.id, changes: { title: 'Bob was here' } }, bob);
    assert.equal((await call('list_projects', {}, bob)).data.projects.length, 0);
    assert.equal((await change()).error, true);
    assert.equal((await call('create_item', { kind: 'note', fields: { projectId, title: 'x' } }, bob)).error, true);
    const share = (role: string) => ctx.sqlite.prepare('INSERT OR REPLACE INTO share_member (id, user_id, role) VALUES (?, ?, ?)').run(projectId, bob.id, role);
    share('view');
    assert.equal((await call('get_item', { kind: 'note', id: page.data.id }, bob)).data.title, 'Page');
    assert.equal((await change()).error, true);
    assert.equal((await call('create_task', { projectId, title: 'x' }, bob)).error, true);
    share('edit');
    assert.equal((await change()).error, false);
    assert.equal((await call('delete_item', { kind: 'project', id: projectId }, bob)).error, true, 'only the owner');
  });

  it('uploads files and images, and explains itself', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAYAAAC56t6BAAAAC0lEQVR42mNgQAUAABIAAeRVjecAAAAASUVORK5CYII=';
    const image = await call('upload', { projectId, name: 'plan.png', base64: png });
    assert.match(image.data.markdown, /^!\[plan\.png\]\(\/api\/bilder\/[\w-]+\)$/);
    const [meta] = (await call('list_images', { projectId })).data.images;
    assert.deepEqual([meta.width, meta.height], [2, 3]);
    await call('update_item', { kind: 'project', id: projectId, changes: { iconImageId: meta.id } });
    const icon = async () => (await call('list_projects')).data.projects.find((p: { id: string }) => p.id === projectId).iconImageId;
    assert.equal(await icon(), meta.id);
    await call('update_item', { kind: 'project', id: projectId, changes: { iconImageId: null } });
    assert.equal(await icon(), null);
    const file = await call('upload', { projectId, name: 'notes.pdf', base64: 'aGVsbG8=' });
    assert.match(file.data.markdown, /^\[notes\.pdf\]\(\/api\/files\/[\w-]+\.pdf\)$/);
    const fields = (await call('guide', { topic: 'fields' })).data;
    assert.ok(fields.note.create.properties.parentId && fields.catalog.update.properties.rows);
    assert.ok(fields.note.create.properties.job.enum.includes('links') && fields.note.update.properties.job);
  });

  it('knows what a page does, and changes it', async () => {
    const page = (await call('create_item', { kind: 'note', fields: { projectId, title: 'Read later', job: 'links', desc: '- [ ] https://a.example' } })).data;
    assert.equal(page.job, 'links');
    await call('update_item', { kind: 'note', id: page.id, append: '- [ ] https://b.example' });
    const now = (await call('get_item', { kind: 'note', id: page.id })).data;
    assert.deepEqual(savedLinks(now.desc).map((l) => l.url), ['https://a.example', 'https://b.example']);
    assert.equal((await call('update_item', { kind: 'note', id: page.id, changes: { job: 'plain' } })).data.job, 'plain');
    assert.equal((await call('create_item', { kind: 'note', fields: { projectId, title: 'Other' } })).data.job, '');
    for (const job of PAGE_JOBS) assert.ok(GUIDE.pages.includes(`\`${job}\``), job);
  });
});
