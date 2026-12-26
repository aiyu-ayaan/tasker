// `pnpm dev`: the API, Vite and the live server together. With `--demo` on a database of its own,
// filled with example data the first time.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { connect } from 'node:net';
import concurrently from 'concurrently';

if (existsSync('.env')) process.loadEnvFile('.env');

// Development counts into the Dwell app of `.env`, whatever the database says.
process.env.DWELL_ENV_WINS = '1';

if (process.argv.includes('--demo')) {
  Object.assign(process.env, { DATABASE_PATH: './data/demo.db', LIVE_DATABASE_PATH: './data/demo-live.db' });
  const seeded = spawnSync('pnpm', ['exec', 'tsx', 'src/server/seedDemo.ts'], { stdio: 'inherit', shell: process.platform === 'win32' });
  if (seeded.status !== 0) process.exit(1);
}

const port = Number(process.env.LIVE_PORT || 3001);
const taken = await new Promise((done) => {
  const s = connect(port, '127.0.0.1', () => done(true) || s.destroy()).on('error', () => done(false));
});

const commands = [
  { name: 'server', command: 'pnpm dev:server', prefixColor: 'blue' },
  { name: 'client', command: 'pnpm dev:client', prefixColor: 'magenta' },
];
if (process.env.LIVE_URL || taken) {
  console.log(`Using the live server that is already there (${process.env.LIVE_URL ?? `port ${port}`}).`);
} else if (spawnSync('cargo', ['--version']).status === 0) {
  // Only for this run, handed to both; a secret in .env wins.
  process.env.LIVE_SECRET ||= randomBytes(32).toString('hex');
  commands.push({ name: 'live', command: 'cargo run --release --manifest-path live/Cargo.toml', prefixColor: 'yellow' });
} else {
  console.warn('cargo not found: no live server, so notes are not edited together. Install Rust, or run `pnpm dev:live` (Docker).');
}

concurrently(commands).result.catch(() => process.exit(1));
