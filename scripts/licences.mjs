/**
 * Writes `src/shared/licences/licences.json`: every library the apps ship, with the licence texts they come with.
 * Reads only what is installed (node_modules, the cargo registry, the libraries of Gradle) and never guesses: a licence that
 * cannot be read is listed as unknown. Run `pnpm android:server` and `pnpm licences` after changing a dependency, on a computer that builds all parts.
 * shortcut: of native npm packages only the one for this platform is listed, until pnpm installs all of them.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'src/shared/licences/licences.json');
const LEGAL = /^(.*[-_])?(licen[cs]e|copying|copyright|notice|unlicense)([-_.].*)?$/i;
const NOT_TEXT = /\.(js|ts|json|html|mjs|cjs|map|class|kt|java)$/i;

const run = (cmd, args, cwd = ROOT) => execFileSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] });

const texts = [];
const kept = new Map();
/** Equal texts are kept once. */
function text(raw) {
  const t = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/^\n+|\s+$/g, '');
  if (!t) return [];
  const same = t.replace(/\s+/g, ' ');
  if (!kept.has(same)) kept.set(same, texts.push(t) - 1);
  return [kept.get(same)];
}
const inFolder = (dir) =>
  readdirSync(dir)
    .filter((f) => LEGAL.test(f) && !NOT_TEXT.test(f) && statSync(join(dir, f)).isFile())
    .sort()
    .flatMap((f) => text(readFileSync(join(dir, f), 'utf8')));
const web = (url) => {
  const u = (typeof url === 'string' ? url : '').trim().replace(/^git\+/, '').replace(/^(git|ssh):\/\/(git@)?/, 'https://').replace(/^http:/, 'https:').replace(/\.git$/, '');
  return /^https:\/\/\S+$/.test(u) ? u : null;
};

/* ---- npm: what the server and the pages use, and Electron */

function npm(names) {
  // Not from `pnpm licenses`: with the hoisted linker it names folders that do not exist.
  const read = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const found = new Map();
  const visit = (from, name, optional) => {
    let at = from;
    while (!existsSync(join(at, 'node_modules', name, 'package.json'))) {
      if (at === ROOT) {
        if (optional) return;
        throw new Error(`${name} is not installed`);
      }
      at = dirname(at);
    }
    const dir = join(at, 'node_modules', name);
    if (found.has(dir)) return;
    const p = read(dir);
    found.set(dir, p);
    for (const d of Object.keys({ ...p.dependencies, ...p.optionalDependencies })) visit(dir, d, d in (p.optionalDependencies ?? {}));
  };
  for (const d of names ?? Object.keys(read(ROOT).dependencies)) visit(ROOT, d, false);
  const electron = join(ROOT, 'node_modules/electron');
  if (!names) found.set(electron, read(electron));
  return [...found].map(([dir, p]) => {
    const licence = typeof p.license === 'string' ? p.license : (p.license?.type ?? p.licenses?.map((l) => l.type).join(' OR '));
    const repo = typeof p.repository === 'string' ? p.repository.replace(/^(github:)?([\w-]+\/[\w.-]+)$/, 'https://github.com/$2') : p.repository?.url;
    const added = ADDED[p.name];
    return { name: p.name, version: p.version, licence: added?.licence ?? licence, url: web(p.homepage) ?? web(repo) ?? `https://www.npmjs.com/package/${p.name}`, texts: [...inFolder(dir), ...(added ? addedTexts(added) : [])] };
  });
}

/* ---- Rust: what is linked, so without build scripts and macros */

function cargo(dir, target) {
  const m = JSON.parse(run('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', target], join(ROOT, dir)));
  const [packages, nodes] = [new Map(m.packages.map((p) => [p.id, p])), new Map(m.resolve.nodes.map((n) => [n.id, n]))];
  const seen = new Set();
  const visit = (id) => {
    if (seen.has(id) || packages.get(id).targets.some((t) => t.kind.includes('proc-macro'))) return;
    seen.add(id);
    for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) visit(d.pkg);
  };
  visit(m.resolve.root);
  seen.delete(m.resolve.root);
  return [...seen].map((id) => {
    const p = packages.get(id);
    return { name: p.name, version: p.version, licence: p.license, url: web(p.repository) ?? web(p.homepage) ?? `https://crates.io/crates/${p.name}`, texts: inFolder(dirname(p.manifest_path)) };
  });
}

/* ---- Android: what Gradle puts into the release */

const tag = (xml, name) => new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`).exec(xml)?.[1];

/** What a POM says of itself, not of what it needs. */
function pom(file) {
  const xml = readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const names = [...xml.matchAll(/<license>([\s\S]*?)<\/license>/g)].map(([, l]) => (/apache/i.test(l) && /2\.0/.test(l) ? 'Apache-2.0' : tag(l, 'name'))).filter(Boolean);
  const own = xml.replace(/<(parent|licenses|scm|developers|contributors|organization|dependencies|dependencyManagement|build|profiles|issueManagement|ciManagement|distributionManagement)>[\s\S]*?<\/\1>/g, '');
  return { licence: names.join(' OR '), url: web(tag(own, 'url')) };
}

/** Packages that leave out what they carry: here from their repositories, in `scripts/licences/`. Look again when the version changes. */
const ADDED = {
  'io.github.erweixin:ratex-android': { licence: 'MIT AND OFL-1.1', dir: 'ratex-android' },
  // Its mhchem extension is from MathJax. npm packages keep their own texts as well.
  katex: { licence: 'MIT AND Apache-2.0', dir: 'katex', apache: true },
};
const addedTexts = (added) => inFolder(join(ROOT, 'scripts/licences', added.dir));

/** The texts inside a jar or aar. */
function packed(file) {
  const names = run('unzip', ['-Z1', file]).split('\n').filter((f) => /^(META-INF\/)?[^/]+$/.test(f) && LEGAL.test(f.split('/').at(-1)) && !NOT_TEXT.test(f));
  return names.flatMap((f) => text(run('unzip', ['-p', file, f])));
}

function android() {
  const said = run('./gradlew', ['-q', '--max-workers=4', '--no-configuration-cache', '-I', join(ROOT, 'scripts/licences.init.gradle'), ':app:listLicences'], join(ROOT, 'android'));
  const found = said.split('\n').filter((l) => l.startsWith('LICENCE ')).map((l) => JSON.parse(l.slice(8)));
  return found.map(({ group, name, version, file, poms }) => {
    // The nearest one that says it: what a POM leaves out it takes from its parent.
    const says = poms.map(pom);
    const [licence, url] = [says.find((p) => p.licence)?.licence, says.find((p) => p.url)?.url];
    const added = ADDED[`${group}:${name}`];
    return { name: `${group}:${name}`, version, licence: added?.licence ?? licence, url: url ?? `https://central.sonatype.com/artifact/${group}/${name}`, texts: added ? addedTexts(added) : packed(file) };
  });
}

/** Node and its libraries, which `pnpm android:server` packs. Its own text has those of ICU, OpenSSL, zlib and c-ares. */
function onDevice() {
  const { about, node } = JSON.parse(readFileSync(join(ROOT, 'dist/android/licences.json'), 'utf8'));
  const known = { 'nodejs-lts': ['Node.js', 'MIT'], 'libc++': ['libc++', 'Apache-2.0 WITH LLVM-exception', 'llvm'], openssl: ['OpenSSL', 'Apache-2.0'], 'c-ares': ['c-ares', 'MIT'], libicu: ['ICU', 'Unicode-3.0'], libsqlite: ['SQLite', 'Public domain'], zlib: ['zlib', 'Zlib'] };
  return about.map(({ name, version, url }) => {
    const [title, licence, dir] = known[name];
    return { name: title, version, licence, url: web(url), texts: dir ? addedTexts({ dir }) : name === 'libsqlite' ? [] : text(node) };
  });
}

/* ---- Together */

const parts = {
  app: npm(),
  live: cargo('live', 'x86_64-unknown-linux-gnu'),
  // Mermaid lies in the assets of the editor.
  android: [...android(), ...onDevice(), ...cargo('android/ydoc/rust', 'aarch64-linux-android'), ...npm(['mermaid'])],
};
// The Apache licence is the same words everywhere, so one copy serves whoever came without it. Others name their authors.
const apache = texts.findIndex((t) => /^\s*Apache License\s+Version 2\.0, January 2004/.test(t) && /END OF TERMS AND CONDITIONS/.test(t));
for (const [part, all] of Object.entries(parts)) {
  const list = (parts[part] = [...new Map(all.map((l) => [`${l.name} ${l.version}`, l])).values()]);
  for (const l of list) {
    l.licence ||= l.texts.some((i) => /^(The )?MIT License/i.test(texts[i])) ? 'MIT' : undefined;
    if (!l.licence) console.warn(`${part}: ${l.name} ${l.version}: licence unknown`);
    l.licence ||= 'unknown';
    if (/^Apache-2\.0$/.test(l.licence) && !l.texts.some((i) => /Apache License/.test(texts[i]))) l.texts.push(apache);
    if (ADDED[l.name]?.apache) l.texts.push(apache);
    if (!l.texts.length) console.warn(`${part}: ${l.name} ${l.version} (${l.licence}): comes without a text`);
    l.texts = [...new Set(l.texts)];
  }
  list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1));
  console.log(`${part}: ${list.length}`);
}
const lines = (list) => `[\n${list.map((x) => `  ${JSON.stringify(x)}`).join(',\n')}\n ]`;
const own = readFileSync(join(ROOT, 'LICENSE'), 'utf8').trim();
writeFileSync(OUT, `{\n "tasker": ${JSON.stringify(own)},\n${Object.entries(parts).map(([k, l]) => ` "${k}": ${lines(l)}`).join(',\n')},\n "texts": ${lines(texts)}\n}\n`);
