/** The bridge as an agent runs it: a process of its own, over standard input and output, against the whole server. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { serve, type ServerType } from '@hono/node-server';
import { build } from 'esbuild';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { AddressInfo } from 'node:net';
import type { Project } from '../shared/model.js';
import { buildApp } from '../server/app.js';
import { createDbCtx, type DbCtx } from '../server/db.js';
import { EventBus } from '../server/events.js';
import { folderStore, useImageStore } from '../server/imageStore.js';
import { createToken } from '../server/tokens.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const saved = new Map<string, string>();
const storage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k), key: () => null, length: 0 };
Object.assign(globalThis, { location: { pathname: '/', search: '', hash: '' }, localStorage: storage, sessionStorage: storage });

describe('the bridge for agents', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tasker-bridge-'));
  const realFetch = globalThis.fetch;
  let ctx: DbCtx;
  let server: ServerType;
  let url: string;
  let token: string;
  let key: string;
  let project: Project;
  let agent: Client;

  const start = async (env: Record<string, string>): Promise<Client> => {
    const c = new Client({ name: 'test', version: '1' });
    const args = [join(dir, 'tasker-mcp.cjs')];
    await c.connect(new StdioClientTransport({ command: process.execPath, args, env: { PATH: process.env['PATH'] ?? '', ...env }, stderr: 'ignore' }));
    return c;
  };
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<Record<string, any>> => {
    const r = (await agent.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    const text = r.content[0]?.text ?? '';
    assert.ok(!r.isError, `${name}: ${text}`);
    return JSON.parse(text) as Record<string, any>;
  };
  const dump = (): string =>
    (ctx.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[])
      .map((t) => JSON.stringify(ctx.sqlite.prepare(`SELECT * FROM "${t}"`).all()))
      .join();

  before(async () => {
    // The one file people download, as `pnpm build:bridge` makes it.
    await build({ entryPoints: ['src/bridge/index.ts'], bundle: true, platform: 'node', format: 'cjs', minifySyntax: true, outfile: join(dir, 'tasker-mcp.cjs'), logLevel: 'error' });
    ctx = createDbCtx(join(dir, 'b.db'));
    migrate(ctx.db, { migrationsFolder: 'db/migrations' });
    useImageStore(ctx, folderStore(join(dir, 'store')));
    const app = buildApp(ctx, new EventBus(), { status: { database: '' } });
    await new Promise<void>((r) => (server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, () => r())));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    let cookie = '';
    globalThis.fetch = (async (path: string, init?: RequestInit) => {
      const res = await realFetch(path.startsWith('/') ? url + path : path, { ...init, headers: { ...(init?.headers as Record<string, string>), cookie } });
      cookie ||= res.headers.get('set-cookie')?.split(';')[0] ?? '';
      return res;
    }) as typeof fetch;

    const { api } = await import('../client/api.js');
    const { createAccountKey } = await import('../client/keyring.js');
    const { encrypt } = await import('../client/encryption.js');
    const { account } = await api.signUp({ email: 'anna@example.com', name: 'anna', password: 'anna-password' });
    key = await createAccountKey(account.id);
    project = await api.create<Project>('project', { name: 'Hidden project' });
    await api.create('task', { projectId: project.id, title: 'Hidden task', desc: '- [ ] Hidden step', tags: ['hidden label'] });
    await encrypt(account.id, project.id);
    token = createToken(ctx, account.id, 'agent').token;
    agent = await start({ TASKER_URL: `${url}/`, TASKER_TOKEN: token, TASKER_RECOVERY_KEY: key });
  });
  after(async () => {
    await agent?.close();
    globalThis.fetch = realFetch;
    server?.close();
    ctx.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('reads and writes with the same tools, and the server sees nothing', async () => {
    assert.equal((await call('list_projects'))['projects'][0].name, 'Hidden project');
    const [found] = (await call('list_tasks', { query: 'hidden TASK', projectId: 'hidden project' }))['tasks'];
    assert.deepEqual([found.title, found.tags], ['Hidden task', ['hidden label']]);
    await call('update_task', { task: found.ref, desc: 'Hidden change\n\n- [ ] Hidden step' });
    await call('convert', { id: found.ref, to: 'subtasks' });
    const after = await call('get_task', { task: found.id });
    assert.deepEqual(after['subtasks'].map((t: { title: string }) => t.title), ['Hidden step']);
    assert.match(after['desc'], /^Hidden change/);
    await call('convert', { id: found.ref, to: 'duplicate' });
    await call('create_item', { kind: 'note', fields: { projectId: 'Hidden project', title: 'Hidden page', desc: 'Hidden words' } });
    assert.equal((await call('list_items', { kind: 'note', query: 'words' }))['total'], 1);
    await call('archive', { kind: 'task', id: after['subtasks'][0].id });
    assert.equal((await call('list_archive', { query: 'hidden step' }))['total'], 1);
    const copy = (await call('list_tasks', { query: 'copy' }))['tasks'][0];
    await call('delete_item', { kind: 'task', id: copy.id });
    assert.match((await call('list_trash'))['entries'][0].title, /Hidden task/);
    assert.match((await call('upload', { projectId: project.id, name: 'Hidden.png', base64: PNG }))['markdown'], /^!\[Hidden\.png]\(\/api\/bilder\//);
    await call('upload', { projectId: project.id, name: 'Hidden.txt', base64: 'SGlkZGVu' });
    assert.equal((await call('list_images', { projectId: project.id }))['images'][0].name, 'Hidden.png');
    assert.doesNotMatch(dump(), /Hidden|hidden label/);
  });

  it('labels and moves across projects with different keys', async () => {
    const { api } = await import('../client/api.js');
    const { encrypt } = await import('../client/encryption.js');
    const { account } = (await api.me()) as { account: { id: string } };
    const second = await api.create<Project>('project', { name: 'Hidden second' });
    await encrypt(account.id, second.id);
    const open = await api.create<Project>('project', { name: 'Open' });
    const make = async (projectId: string, title: string): Promise<string> => (await call('create_task', { projectId, title }))['id'];
    const [a, b] = [await make(project.id, 'Hidden a'), await make(second.id, 'Hidden b')];
    await call('bulk_tasks', { tasks: [a, b], action: { type: 'tag', tag: 'hidden label', add: true } });
    await call('move_task', { task: a, projectId: 'Hidden second' });
    for (const id of [a, b]) {
      const t = await call('get_item', { kind: 'task', id });
      assert.equal(t['projectId'], second.id);
      assert.ok(t['tags'].includes('hidden label'));
    }
    assert.doesNotMatch(dump(), /Hidden|hidden label/);
    await call('update_task', { task: b, projectId: open.id });
    assert.match(dump(), /Hidden b/);
  });

  it('opens no more of the server than the tools need', async () => {
    const ask = async (method: string, path: string, auth = `Bearer ${token}`): Promise<number> => (await realFetch(url + path, { method, headers: { authorization: auth } })).status;
    assert.equal(await ask('GET', '/mcp/api/bootstrap', 'Bearer tsk_wrong'), 401);
    assert.equal(await ask('GET', '/mcp/api/bootstrap'), 200);
    for (const [method, path] of [['PUT', '/keys'], ['PUT', `/encryption/${project.id}`], ['GET', `/share/${project.id}`], ['POST', '/trash/purge'], ['POST', '/steps'], ['GET', '/events'], ['GET', '/bootstrap/../users']] as const) {
      assert.equal(await ask(method, `/mcp/api${path}`), 404, `${method} ${path}`);
    }
    assert.equal(await ask('GET', '/api/keys'), 401);
  });

  it('does not start with a wrong key', async () => {
    await assert.rejects(start({ TASKER_URL: url, TASKER_TOKEN: token, TASKER_RECOVERY_KEY: 'WRONG' }));
  });
});
