/**
 * `pnpm github-sim`: a GitHub that is only in memory and two devices that keep one project in it, to try the sync by hand.
 * `pnpm github-sim encrypted` does it with an encrypted copy. Everything lies in a temporary folder and is gone at the end.
 * The page of the client has to be built (`pnpm build:client`).
 */
import Database from 'better-sqlite3';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeGithub } from '../src/server/fakeGithub.js';

type Any = any;
const PORT = Number(process.env['PORT'] ?? 39200);
const REPO = 'anna-hub/garden';
if (!existsSync('dist/client/index.html')) throw new Error('Run `pnpm build:client` first.');
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/* ---------------------------------------------------------------- GitHub */

const hub = new FakeGithub();
const TROUBLE = {
  none: 'All is well',
  offline: 'GitHub cannot be reached',
  revoked: 'The connection was revoked',
  busy: 'GitHub asks for a break of one minute',
  readonly: 'No right to write',
} as const;
let trouble: keyof typeof TROUBLE = 'none';
const json = (body: unknown, status: number, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
hub.instead = (method, path) => {
  if (trouble === 'revoked') return json({ message: 'Bad credentials' }, 401);
  if (trouble === 'busy') return json({ message: 'You have exceeded a secondary rate limit' }, 403, { 'retry-after': '60' });
  if (trouble === 'readonly' && method !== 'GET' && path.startsWith('/repos/')) return json({ message: 'Resource not accessible' }, 403);
  return null;
};

/* --------------------------------------------------------------- Devices */

const dir = mkdtempSync(join(tmpdir(), 'tasker-github-sim-'));
/** Runs in each device before Tasker: what goes to GitHub comes here. */
const detour = join(dir, 'detour.mjs');
writeFileSync(
  detour,
  `const real = globalThis.fetch;
globalThis.fetch = (url, init = {}) => /^https:\\/\\/(api\\.)?github\\.com\\//.test(String(url))
  ? real('http://127.0.0.1:${PORT}/github', { ...init, method: 'POST', body: JSON.stringify({ url: String(url), method: init.method ?? 'GET', auth: new Headers(init.headers).get('authorization'), body: init.body ?? null }) })
  : real(url, init);\n`,
);

let project = '';

function device(name: 'A' | 'B', port: number) {
  // Two names of this computer, because cookies do not tell ports apart.
  const origin = `http://${name === 'A' ? '127.0.0.1' : 'localhost'}:${port}`;
  const path = join(dir, name, 'tasker.db');
  mkdirSync(join(dir, name));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TASKER_|LIVE_|BACKUP_|DATABASE_|SERVER_|BUCKET|S3_|AWS_|OAUTH_|DWELL_)/.test(k)));
  const child = spawn(process.execPath, ['--import', 'tsx', '--import', detour, 'src/server/index.ts'], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...env, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port), DATABASE_PATH: path, LIVE_SECRET: '', TASKER_LOCAL_KEY: name, TASKER_INSECURE_COOKIE: '1', TASKER_GITHUB_CLIENT_ID: 'simulation' },
  });
  child.once('exit', (code) => stop(code ?? 1));
  let cookie = '';
  const at = `http://127.0.0.1:${port}`;
  const go = async (method: string, to: string, body?: unknown): Promise<Any> => {
    const res = await fetch(at + to, { method, headers: { cookie, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const answer = (await res.json().catch(() => null)) as Any;
    if (!res.ok) throw new Error(`${name}: ${method} ${to}: ${answer?.error ?? res.status}`);
    return answer;
  };
  const state = async (): Promise<Any> => (await go('GET', '/api/github')).syncs[0];
  const rest = async (): Promise<void> => {
    while ((await state())?.running) await pause(200);
  };
  return {
    name,
    child,
    signIn: `${origin}/api/local?key=${name}`,
    go,
    state,
    rest,
    async start(): Promise<void> {
      for (let i = 0; !cookie; i++) {
        if (i > 120) throw new Error(`${name} did not start`);
        if (i) await pause(250);
        cookie = (await fetch(`${at}/api/local?key=${name}`, { redirect: 'manual' }).catch(() => null))?.headers.get('set-cookie')?.split(';')[0] ?? '';
      }
      await go('POST', '/api/github/device');
      while ((await go('POST', '/api/github/device/poll')).waiting) await pause(500);
    },
    /** Like the button, but without the wait that protects a real account. */
    async sync(): Promise<void> {
      const db = new Database(path);
      db.prepare('UPDATE github_sync SET tried_at = NULL').run();
      db.prepare('UPDATE github_account SET not_before = NULL').run();
      db.close();
      await go('POST', `/api/github/projects/${project}/sync`, {});
      await rest();
    },
    tasks: async (): Promise<Any[]> => ((await go('GET', '/api/bootstrap')).tasks as Any[]).filter((t) => t.projectId === project),
    edit: (t: Any, changes: Any): Promise<Any> => go('PATCH', `/api/kind/task/${t.id}`, { version: t.version, changes }),
  };
}

const devices = [device('A', PORT + 1), device('B', PORT + 2)] as const;
const [a, b] = devices;
let n = 0;

const actions: Record<string, () => Promise<unknown> | void> = {
  'sync-A': () => a.sync(),
  'sync-B': () => b.sync(),
  /** Different things on both: nothing to ask. */
  async apart() {
    n++;
    await a.go('POST', '/api/kind/task', { projectId: project, title: `New on A (${n})` });
    await b.go('POST', '/api/kind/task', { projectId: project, title: `New on B (${n})` });
  },
  async clash() {
    n++;
    const [x, y] = await Promise.all([a.tasks(), b.tasks()]);
    const same = x.find((t) => y.some((u) => u.id === t.id));
    if (!same) throw new Error('No task is on both devices. Sync them first.');
    await a.edit(same, { title: `Title of A (${n})` });
    await b.edit(y.find((t) => t.id === same.id), { title: `Title of B (${n})` });
  },
  'by-hand': () => hub.write(REPO, { 'pages/by-hand.md': `Written on GitHub, ${++n}` }),
};

/* ------------------------------------------------------------------ Page */

const esc = (s: unknown): string => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
async function page(): Promise<string> {
  const states = await Promise.all(devices.map((d) => d.state()));
  const commits: string[] = [];
  for (let at = hub.heads.get(REPO); at && commits.length < 30; at = hub.commits.get(at)?.parents[0]) commits.push(`<li><code>${at.slice(0, 7)}</code> ${esc(hub.commits.get(at)!.message)}</li>`);
  const button = (what: string, label: string): string => `<button name="do" value="${what}">${label}</button> `;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>GitHub simulation</title>
<style>:root{color-scheme:light dark}body{font:15px/1.5 system-ui;max-width:900px;margin:24px auto;padding:0 16px}button{font:inherit;padding:6px 12px;margin:2px 0}.err{color:#d33}.grid{display:grid;grid-template-columns:1fr 1fr;gap:24px}ul,ol{padding-left:22px}</style>
<h1>GitHub simulation</h1>
<form method="post" action="/do">
<section class="grid">${devices
    .map(
      (d, i) => `<div><h2>Device ${d.name}</h2><p><a href="${d.signIn}" target="_blank">Open Tasker</a> ${button(`sync-${d.name}`, 'Sync at once')}</p>
<p class="${states[i]?.error ? 'err' : ''}">${esc(states[i]?.error ?? 'No problem')}</p><p>Changes waiting: ${states[i]?.changes ?? 0}</p>
<ul>${(states[i]?.both?.files ?? []).map((f: Any) => `<li>${f.way === 'in' ? 'From' : 'To'} GitHub, ${f.what}: ${esc(f.name)}</li>`).join('')}</ul></div>`,
    )
    .join('')}</section>
<h2>Make something happen</h2>${button('apart', 'Both add a task')}${button('clash', 'Both rename the same task')}${button('by-hand', 'Somebody commits a file by hand')}
<h2>Trouble</h2>${Object.entries(TROUBLE)
    .map(([k, label]) => button(`trouble-${k}`, `${trouble === k ? '● ' : ''}${label}`))
    .join('')}</form>
<section class="grid"><div><h2>Commits, newest first</h2><ol>${commits.join('')}</ol></div><div><h2>Files</h2><ul>${[...hub.files(REPO).keys()]
    .sort()
    .map((f) => `<li><a href="/file?path=${encodeURIComponent(f)}">${esc(f)}</a></li>`)
    .join('')}</ul></div></section></html>`;
}

const server = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url!, 'http://x');
    const parts: Buffer[] = [];
    for await (const c of req) parts.push(c as Buffer);
    const body = Buffer.concat(parts).toString();
    if (url.pathname === '/github') {
      if (trouble === 'offline') return void req.socket.destroy();
      const g = JSON.parse(body) as { url: string; method: string; auth: string | null; body: string | null };
      const r = await hub.fetch(g.url, { method: g.method, headers: { authorization: g.auth ?? '' }, ...(g.body === null ? {} : { body: g.body }) });
      return void res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
    }
    // Another page in the browser must not press the buttons here.
    if (url.pathname === '/do' && req.method === 'POST' && (!req.headers.origin || req.headers.origin === `http://${req.headers.host}`)) {
      const what = new URLSearchParams(body).get('do') ?? '';
      if (what.startsWith('trouble-') && what.slice(8) in TROUBLE) trouble = what.slice(8) as keyof typeof TROUBLE;
      else await actions[what]?.();
      return void res.writeHead(303, { location: '/' }).end();
    }
    if (url.pathname === '/file' && hub.files(REPO).has(url.searchParams.get('path') ?? '')) {
      return void res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(hub.read(REPO, url.searchParams.get('path')!));
    }
    if (url.pathname === '/') return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(await page());
    res.writeHead(404).end();
  })().catch((e: unknown) => {
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(e instanceof Error ? e.message : String(e));
  });
});

let stopping = false;
function stop(code: number): void {
  if (stopping) return;
  stopping = true;
  // At once: what they hold is thrown away anyway.
  for (const d of devices) d.child.kill('SIGKILL');
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  process.exit(code);
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

async function main(): Promise<void> {
  await new Promise<void>((done, fail) => server.once('error', fail).listen(PORT, '127.0.0.1', done));
  await Promise.all(devices.map((d) => d.start()));
  project = (await a.go('POST', '/api/kind/project', { name: 'Garden', icon: '🌱' })).id;
  await a.go('POST', '/api/kind/task', { projectId: project, title: 'Boards', desc: 'Measure\nBuy wood\nPaint' });
  await a.go('POST', '/api/kind/task', { projectId: project, title: 'Plant roses' });
  const { key } = await a.go('PUT', `/api/github/projects/${project}`, { name: 'garden', private: true, encrypted: process.argv.includes('encrypted') });
  await a.rest();
  await b.go('POST', '/api/github/restore', { repo: REPO, keep: true, ...(key ? { key } : {}) });
  for (;;) {
    const { restore } = await b.go('GET', '/api/github');
    if (restore?.error) throw new Error(restore.error);
    if (restore?.projectId) break;
    await pause(200);
  }
  await b.rest();
  console.log(`\nGitHub simulation: http://127.0.0.1:${PORT}\nDevice A: ${a.signIn}\nDevice B: ${b.signIn}\nCtrl+C ends it and removes everything.\n`);
}
main().catch((e: unknown) => {
  console.error(e);
  stop(1);
});
