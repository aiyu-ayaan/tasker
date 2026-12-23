import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Project } from '../shared/model.js';
import { createDbCtx } from './db.js';
import { folderStore, useImageStore } from './imageStore.js';
import { startBoth } from './liveTesting.js';

/**
 * Runs the Android engine against both servers and a project the web client has encrypted:
 * `pnpm exec tsx src/server/androidSealed.ts` (needs `cargo build` in `live/`). Afterwards the web
 * client reads what Android wrote, and the database is searched for readable text.
 */
const saved = new Map<string, string>();
const storage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k), key: () => null, length: 0 };
Object.assign(globalThis, { location: { pathname: '/', search: '', hash: '' }, localStorage: storage, sessionStorage: storage });

async function main(): Promise<void> {
  const bin = ['debug', 'release'].map((k) => `./live/target/${k}/tasker-live`).find(existsSync);
  if (!bin) throw new Error('live server not built');
  const dir = mkdtempSync(join(tmpdir(), 'tasker-android-'));
  const ctx = createDbCtx(join(dir, 'a.db'));
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  useImageStore(ctx, folderStore(join(dir, 'store')));
  const both = await startBoth(ctx, bin, join(dir, 'live.db'));
  const url = `http://127.0.0.1:${both.port}`;
  const real = globalThis.fetch;
  let cookie = '';
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    const res = await real(url + path, { ...init, headers: { ...(init?.headers as Record<string, string>), cookie } });
    cookie ||= res.headers.get('set-cookie')?.split(';')[0] ?? '';
    return res;
  }) as typeof fetch;
  let code = 1;
  try {
    const { api } = await import('../client/api.js');
    const { createAccountKey, loadKeys } = await import('../client/keyring.js');
    const { encrypt } = await import('../client/encryption.js');
    const { account } = await api.signUp({ email: 'demo@example.com', name: 'demo', password: 'demo-password-1234' });
    const key = await createAccountKey(account.id);
    for (const name of ['Hidden one', 'Hidden two']) {
      const p = await api.create<Project>('project', { name });
      await api.create('task', { projectId: p.id, title: `Hidden task of ${name}`, desc: 'Hidden text\n\n- [ ] Hidden step', tags: ['Hidden label'] });
      await encrypt(account.id, p.id);
    }
    await api.create('project', { name: 'Open' });
    const gradle = spawn('./gradlew', [':engine:test', '--tests', '*SealedServerTest', '--console=plain', '-q'], {
      cwd: 'android',
      stdio: 'inherit',
      env: { ...process.env, TASKER_TEST_URL: url, TASKER_TEST_KEY: key },
    });
    code = await new Promise<number>((r) => gradle.on('exit', (c) => r(c ?? 1)));
    const boot = await api.bootstrap(null, async () => void (await loadKeys(account.id)));
    const note = boot.notes.find((n) => n.title === 'Hidden page');
    console.log('the web reads:', JSON.stringify(note?.desc), boot.tasks.map((t) => t.title));
    if (note?.desc !== 'Hidden: from A Hello from B') code ||= 2;
    const tables = ctx.sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[];
    for (const t of tables) {
      const found = /.{0,60}Hidden.{0,60}/.exec(JSON.stringify(ctx.sqlite.prepare(`SELECT * FROM "${t}"`).all()));
      if (found) {
        console.error(`readable in ${t}: ${found[0]}`);
        code ||= 3;
      }
    }
  } finally {
    await both.stop();
    ctx.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(code ? `failed (${code})` : 'fine');
  process.exit(code);
}
void main();
