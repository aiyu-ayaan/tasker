import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

type Library = { name: string; version: string; licence: string; url: string; texts: number[] };
const read = (path: string): string => readFileSync(path, 'utf8');
const all = JSON.parse(read('src/shared/licences/licences.json')) as { tasker: string; app: Library[]; live: Library[]; android: Library[]; texts: string[] };

/** The names below `[section]` of a TOML file, with what stands behind them. */
const toml = (path: string, section: string): [string, string][] =>
  [...(read(path).split(`\n[${section}]\n`)[1] ?? '').split(/\n\[/)[0]!.matchAll(/^([\w-]+)\s*=\s*(.+)$/gm)].map((m) => [m[1]!, m[2]!]);

function direct(part: 'app' | 'live' | 'android'): string[] {
  if (part === 'app') return ['electron', ...Object.keys((JSON.parse(read('package.json')) as { dependencies: object }).dependencies)];
  if (part === 'live') return toml('live/Cargo.toml', 'dependencies').map(([name]) => name);
  const known = new Map(toml('android/gradle/libs.versions.toml', 'libraries').map(([name, of]) => [name.replaceAll('-', '.'), /group = "(.+?)", name = "(.+?)"/.exec(of)!.slice(1).join(':')]));
  const modules = [...read('android/settings.gradle.kts').matchAll(/":([\w:]+)"/g)].map((m) => m[1]!.replaceAll(':', '/'));
  assert.ok(modules.includes('app') && modules.includes('feature/library'), modules.join());
  const used = modules.flatMap((m) => [...read(`android/${m}/build.gradle.kts`).matchAll(/^\s*(?:implementation|api)\(libs\.([\w.]+)\)/gm)].map((x) => known.get(x[1]!) ?? `? ${x[1]}`));
  return [...used, ...toml('android/ydoc/rust/Cargo.toml', 'dependencies').map(([name]) => name)];
}

for (const part of ['app', 'live', 'android'] as const) {
  test(`every library that ${part} asks for is in the list of licences`, () => {
    // Libraries for several platforms put the file of one of them into the app.
    const listed = new Set(all[part].flatMap((l) => [l.name, l.name.replace(/-(android|jvm)$/, '')]));
    const wanted = direct(part);
    assert.ok(wanted.length > 4);
    assert.deepEqual(wanted.filter((name) => !listed.has(name)), [], 'run `pnpm licences`');
  });
}

test('the list says of each library what it is and where it comes from', () => {
  assert.match(all.tasker, /Copyright \(c\) \d+ tomate_salat/);
  for (const l of [...all.app, ...all.live, ...all.android]) {
    assert.ok(l.version && l.licence && l.licence !== 'unknown', l.name);
    assert.match(l.url, /^https:\/\//, l.name);
    for (const i of l.texts) assert.ok(all.texts[i], l.name);
  }
});
