// Packs what the Android app needs to run the server by itself, for one person: Node as Termux builds it for Android,
// better-sqlite3 compiled with the NDK, and the server of `pnpm build:desktop`. Writes dist/android, which the app's
// Gradle build takes along if it is there. `pnpm android:server [abi …]`, by default arm64-v8a and x86_64 (emulators).
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const root = join(import.meta.dirname, '..');
const out = join(root, 'dist/android');
const REPO = 'https://packages.termux.dev/apt/termux-main/';
const cache = join(homedir(), '.cache/tasker-android-node');
const ABIS = { 'arm64-v8a': ['aarch64', 'aarch64-linux-android26'], x86_64: ['x86_64', 'x86_64-linux-android26'] };
const LIBS = ['libz.so.1', 'libcares.so', 'libsqlite3.so', 'libcrypto.so.', 'libssl.so.', 'libicui18n.so.', 'libicuuc.so.', 'libicudata.so.', 'libc++_shared.so'];
const PACKAGES = ['nodejs-lts', 'libc++', 'openssl', 'c-ares', 'libicu', 'libsqlite', 'zlib'];
const abis = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(ABIS);

const run = (cmd, args, cwd) => promisify(execFile)(cmd, args, { cwd });
const get = async (path) => {
  const r = await fetch(REPO + path);
  if (!r.ok) throw new Error(`${r.status} ${path}`);
  return Buffer.from(await r.arrayBuffer());
};

/** Android only unpacks files named lib*.so, so `libssl.so.3` becomes `libssl_3.so`: as long as before, and thus safe to change inside the files. */
const plain = (name) => name.replace(/\.so\.(\d+)$/, '_$1.so');

async function node(arch, lib) {
  // shortcut: whatever version Termux has now, as it deletes old ones; keep a copy of our own once builds must be repeatable.
  const index = (await get(`dists/stable/main/binary-${arch}/Packages`)).toString();
  const all = new Map(index.split('\n\n').map((b) => Object.fromEntries([...b.matchAll(/^([\w-]+): (.*)$/gm)].map((m) => [m[1], m[2]]))).map((p) => [p.Package, p]));
  const files = mkdtempSync(join(tmpdir(), 'tasker-node-'));
  await Promise.all(
    PACKAGES.map(async (name) => {
      const p = all.get(name);
      const deb = join(cache, p.SHA256 + '.deb');
      if (!existsSync(deb)) {
        const data = await get(p.Filename);
        if (createHash('sha256').update(data).digest('hex') !== p.SHA256) throw new Error(`checksum of ${name}`);
        writeFileSync(deb, data);
      }
      await run('dpkg-deb', ['-x', deb, files]);
      if (name === 'nodejs-lts') console.log(`${arch}: Node ${p.Version}`);
    }),
  );
  const usr = join(files, 'data/data/com.termux/files/usr');
  const there = readdirSync(join(usr, 'lib'));
  // For `pnpm licences`. Node's text names what it is built from too.
  const about = PACKAGES.map((name) => ({ name, version: all.get(name).Version, url: all.get(name).Homepage }));
  writeFileSync(join(out, 'licences.json'), JSON.stringify({ about, node: readFileSync(join(usr, 'share/doc/nodejs-lts/copyright'), 'utf8') }));
  const found = LIBS.map((l) => there.find((f) => f === l || (l.endsWith('.') && f.startsWith(l) && /^\d+$/.test(f.slice(l.length)))) ?? fail(`no ${l}`));
  for (const [from, to] of [[join(usr, 'bin/node'), 'libnode.so'], ...found.map((f) => [join(usr, 'lib', f), plain(f)])]) {
    let data = readFileSync(realpathSync(from)).toString('latin1');
    for (const f of found) if (plain(f) !== f) data = data.replaceAll(`${f}\0`, `${plain(f)}\0`);
    writeFileSync(join(lib, to), data, 'latin1');
    chmodSync(join(lib, to), 0o755);
  }
  return { headers: join(usr, 'include/node'), files };
}

const fail = (why) => {
  throw new Error(why);
};

function ndk() {
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? join(homedir(), 'Android/Sdk');
  const wanted = /ndkVersion = "([\d.]+)"/.exec(readFileSync(join(root, 'android/ydoc/build.gradle.kts'), 'utf8'))[1];
  return join(sdk, 'ndk', wanted, 'toolchains/llvm/prebuilt/linux-x86_64/bin');
}

async function sqlite(target, headers, lib, work) {
  const from = join(root, 'node_modules/better-sqlite3');
  const to = join(lib, 'libbetter_sqlite3.so');
  const kept = join(cache, `sqlite-${JSON.parse(readFileSync(join(from, 'package.json'), 'utf8')).version}-${target}.so`);
  if (!existsSync(kept)) {
    const defs = [...readFileSync(join(from, 'deps/defines.gypi'), 'utf8').matchAll(/'((?:HAVE|SQLITE)\w*(?:=-?\d+)?)'/g)].map((m) => `-D${m[1]}`);
    const flags = ['-O2', '-fPIC', '-fvisibility=hidden', ...defs];
    const napi = ['-DNAPI_VERSION=10', '-DNAPI_DISABLE_CPP_EXCEPTIONS', '-DNODE_API_SWALLOW_UNTHROWABLE_EXCEPTIONS'];
    const include = [headers, join(root, 'node_modules/node-addon-api'), join(from, 'deps/sqlite3')].map((d) => `-I${d}`);
    const bin = ndk();
    await Promise.all([
      run(join(bin, `${target}-clang`), [...flags, '-c', join(from, 'deps/sqlite3/sqlite3.c'), '-o', 's.o'], work),
      run(join(bin, `${target}-clang++`), [...flags, '-std=c++20', '-fno-exceptions', ...napi, ...include, '-c', join(from, 'src/better_sqlite3.cpp'), '-o', 'b.o'], work),
    ]);
    await run(join(bin, `${target}-clang++`), ['-shared', '-static-libstdc++', '-Wl,-Bsymbolic', '-Wl,-z,max-page-size=16384', 's.o', 'b.o', '-o', to, '-lm', '-ldl'], work);
    await run(join(bin, 'llvm-strip'), [to]);
    cpSync(to, kept);
  }
  cpSync(kept, to);
}

/** The server with what it reads from its folder. Pages are not among it: the app is the client. */
async function server() {
  const work = mkdtempSync(join(tmpdir(), 'tasker-server-'));
  const put = (path, text) => {
    mkdirSync(join(work, path, '..'), { recursive: true });
    writeFileSync(join(work, path), text);
  };
  const copy = (path) => cpSync(join(root, path), join(work, path), { recursive: true, dereference: true });
  for (const p of ['dist/desktop', 'dist/client/index.html', 'dist/client/admin/index.html', 'db/migrations', 'node_modules/better-sqlite3/lib', 'node_modules/better-sqlite3/package.json']) copy(p);
  // One person signs in with a key and has no password; drawings as pictures are only for coding agents.
  for (const [name, code] of [
    ['@node-rs/argon2', "const no = async () => { throw new Error('No passwords here'); };\nexports.hash = no;\nexports.verify = no;"],
    ['@resvg/resvg-js', "exports.Resvg = class { constructor() { throw new Error('No pictures of drawings here'); } };"],
  ]) {
    put(`node_modules/${name}/package.json`, JSON.stringify({ name, version: '0.0.0', main: 'index.js' }));
    put(`node_modules/${name}/index.js`, code);
  }
  put(
    'start.mjs',
    `import { readFileSync } from 'node:fs';
for (const [k, v] of Object.entries(JSON.parse(readFileSync('dist/desktop/built-in.json', 'utf8')))) process.env[k] ??= v;
// The app holds the other end: when it is gone, nothing may go on running and keep the port.
process.stdin.on('end', () => process.exit()).on('error', () => process.exit()).resume();
await import('./dist/desktop/server.mjs');
`,
  );
  mkdirSync(join(out, 'assets'), { recursive: true });
  await run('zip', ['-qr', join(out, 'assets/server.zip'), '.'], work);
  rmSync(work, { recursive: true });
}

rmSync(out, { recursive: true, force: true });
mkdirSync(cache, { recursive: true });
await Promise.all([
  server(),
  ...abis.map(async (abi) => {
    const [arch, target] = ABIS[abi] ?? fail(`unknown: ${abi}`);
    const lib = join(out, 'jniLibs', abi);
    mkdirSync(lib, { recursive: true });
    const { headers, files } = await node(arch, lib);
    await sqlite(target, headers, lib, files);
    rmSync(files, { recursive: true });
  }),
]);
console.log('dist/android is ready');
