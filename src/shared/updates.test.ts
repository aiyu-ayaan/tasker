import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channelOf, DOWNLOADS, pick } from './updates.mjs';

const release = (version: string, ...names: string[]) => ({
  tag_name: `v${version}`,
  html_url: `page/${version}`,
  assets: names.map((name) => ({ name, browser_download_url: DOWNLOADS + name })),
});
const all = [release('0.0.2-alpha.1', 'a.apk'), release('0.0.1', 'b.apk'), release('0.0.1-beta.2', 'c.apk'), release('0.0.3', 'd.AppImage')];
const version = (...args: Parameters<typeof pick>) => pick(...args)?.version;

test('das neueste Release des Kanals mit passender Datei', () => {
  assert.equal(version(all, '0.0.1-alpha.1', 'alpha', '.apk'), '0.0.2-alpha.1');
  assert.equal(version(all, '0.0.1-beta.2', 'beta', '.apk'), '0.0.1');
  assert.equal(version(all, '0.0.1', 'stable', '.apk'), undefined);
  assert.equal(version(all, 'unbekannt', 'alpha', '.apk'), undefined);
  assert.equal(version({ message: 'rate limit' } as never, '0.0.1', 'alpha', '.apk'), undefined);
});

test('Dateien von anderswo zählen nicht', () => {
  const foreign = [{ tag_name: 'v9.0.0', assets: [{ name: 'x.apk', browser_download_url: 'https://example.com/x.apk' }] }];
  assert.equal(pick(foreign, '0.0.1', 'stable', '.apk'), null);
});

test('der Server nimmt nur Releases mit Docker-Images', () => {
  const only = { ...release('0.0.5'), body: 'Built for this release: `android`' };
  assert.equal(version([only, release('0.0.4')], '0.0.1', 'stable', null), '0.0.4');
});

test('Kanal eines Builds', () => {
  assert.equal(channelOf('0.0.1-alpha.1'), 'alpha');
  assert.equal(channelOf('1.2.3'), 'stable');
});
