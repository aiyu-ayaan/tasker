import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:net';
import { serve } from '@hono/node-server';
import { buildApp } from './app.js';
import type { DbCtx } from './db.js';
import { EventBus } from './events.js';
import { startLive } from './live.js';
import type { Pages } from '../client/liveSocket.js';
import { LocalCopy } from '../client/localCopy.js';

/** Both servers for tests: this one in the process, the live server as the program that was built. */

const SECRET = 'only-for-tests-0123456789';

export const freePort = async (): Promise<number> => {
  const s = createServer().listen(0, '127.0.0.1');
  await once(s, 'listening');
  const { port } = s.address() as AddressInfo;
  await new Promise((done) => s.close(done));
  return port;
};

/** The browser of somebody: what it stores outlives its tabs, each of which has `pages` of its own. */
export function browserOf(user: string) {
  const all = new Map<string, unknown>();
  const pages = async (): Promise<Pages> => {
    const copy = new LocalCopy({
      get: async (k) => structuredClone(all.get(k)),
      put: async (k, v) => void all.set(k, structuredClone(v)),
      add: async (k, v) => void (all.has(k) || all.set(k, v)),
      list: async (p) => [...all].filter(([k]) => k.startsWith(p)).sort(([a], [b]) => (a < b ? -1 : 1)),
      remove: async (k) => void all.delete(k),
    });
    await copy.signedIn({ id: user, email: '', name: '', avatar: '', admin: false, owner: false });
    return { read: (id) => copy.readPage(id), keep: (id, page, waits) => copy.keepPage(id, page, waits) };
  };
  return { all, pages, waits: () => [...all.keys()].filter((k) => k.startsWith('text/')).length };
}

export async function startBoth(ctx: DbCtx, bin: string, database: string) {
  const bus = new EventBus();
  const port = await freePort();
  let child: ChildProcess;
  const startChild = async (): Promise<void> => {
    child = spawn(bin, {
      env: { LIVE_SECRET: SECRET, LIVE_PORT: String(port), LIVE_DATABASE_PATH: database },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    await once(child.stdout!, 'data');
  };
  await startChild();
  const live = startLive(ctx, bus, { url: new URL(`http://127.0.0.1:${port}`), secret: SECRET });
  const app = buildApp(ctx, bus, { live: live.live });
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }) as Server;
  await once(server, 'listening');
  server.on('upgrade', live.upgrade);
  return {
    app,
    bus,
    livePort: port,
    pid: (): number => child.pid as number,
    port: (server.address() as AddressInfo).port,
    /** Pulls the plug: no chance to write anything. */
    kill: async (): Promise<void> => {
      child.kill('SIGKILL');
      await once(child, 'exit');
    },
    startChild,
    stop: async (): Promise<void> => {
      live.stop();
      server.close();
      if (child.exitCode === null && child.signalCode === null) {
        child.kill();
        await once(child, 'exit');
      }
    },
  };
}
