// Tasker for one person: the same server as elsewhere, started by the app and reachable from this computer only.
const { app, utilityProcess } = require('electron');
const { randomBytes } = require('node:crypto');
const { existsSync, readFileSync } = require('node:fs');
const { createServer } = require('node:net');
const { join } = require('node:path');

const HOST = '127.0.0.1';
/** Always asked for first: agents are set up with the address. Taken by another program, any other does for this time. */
const PORT = 38975;
/** Where the built server lies, with the pages, migrations and native modules it needs beside it. */
const ROOT = app.isPackaged ? join(process.resourcesPath, 'local') : join(__dirname, '..');

const folder = () => join(app.getPath('userData'), 'local');

/** What the build brought along. Without the file (a build from source) there is nothing. */
const builtIn = () => {
  try {
    return JSON.parse(readFileSync(join(ROOT, 'dist/desktop/built-in.json'), 'utf8'));
  } catch {
    return {};
  }
};

const free = (port) =>
  new Promise((done) => {
    const probe = createServer();
    probe.once('error', () => done(null));
    probe.listen(port, HOST, () => {
      const { port: got } = probe.address();
      probe.close(() => done(got));
    });
  });

let child = null;
let running = null;

/** Starts it, unless it runs. Answers with the origin and the address that signs in. `onEnd`: it stopped by itself. */
async function startLocal(onEnd) {
  if (running) return running;
  const entry = join(ROOT, 'dist/desktop/server.mjs');
  if (!existsSync(entry)) throw new Error('dist/desktop/server.mjs');
  const port = (await free(PORT)) ?? (await free(0));
  const key = randomBytes(32).toString('hex');
  const origin = `http://${HOST}:${port}`;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TASKER_|LIVE_|BACKUP_|DATABASE_|SERVER_|BUCKET|S3_|AWS_|OAUTH_)/.test(k)));
  const started = utilityProcess.fork(entry, [], {
    cwd: ROOT,
    serviceName: 'Tasker',
    stdio: 'inherit',
    env: {
      ...builtIn(),
      ...env,
      NODE_ENV: 'production',
      HOST,
      PORT: String(port),
      DATABASE_PATH: join(folder(), 'tasker.db'),
      TASKER_LOCAL_KEY: key,
      // Plain http, but it never leaves this computer.
      TASKER_INSECURE_COOKIE: '1',
    },
  });
  child = started;
  running = { origin, signIn: `${origin}/api/local?key=${key}` };
  const ended = new Promise((_, fail) =>
    started.once('exit', (code) => {
      const wanted = child !== started;
      if (!wanted) child = running = null;
      fail(new Error(`exit ${code}`));
      if (!wanted) onEnd();
    }),
  );
  ended.catch(() => undefined);
  const up = async () => {
    for (let i = 0; i < 300; i++) {
      if (await fetch(`${origin}/api/health`).then((r) => r.ok, () => false)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('timeout');
  };
  try {
    await Promise.race([up(), ended]);
  } catch (e) {
    stopLocal();
    throw e;
  }
  return running;
}

function stopLocal() {
  const old = child;
  child = running = null;
  old?.kill();
}

module.exports = { startLocal, stopLocal, folder };
