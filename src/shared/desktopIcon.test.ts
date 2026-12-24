import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { it } from 'node:test';

const { ICON, refreshIcon } = createRequire(import.meta.url)('../../electron/icon.cjs') as { ICON: string; refreshIcon: (dataHome: string) => boolean };

it('after an update the icon of the menu entry is replaced once, and only the one the install script made', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'tasker-icon-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const copy = join(home, 'icons/hicolor/512x512/apps/tasker.png');
  const entry = join(home, 'applications/tasker.desktop');
  assert.equal(refreshIcon(home), false, 'nothing installed');
  for (const f of [copy, entry]) mkdirSync(dirname(f), { recursive: true });
  writeFileSync(copy, 'old');
  writeFileSync(entry, '[Desktop Entry]\nIcon=/somewhere/else.png\n');
  assert.equal(refreshIcon(home), false, 'an entry of somebody else');
  assert.equal(readFileSync(copy, 'utf8'), 'old');
  writeFileSync(entry, `[Desktop Entry]\nIcon=${copy}\nTerminal=false\n`);
  assert.equal(refreshIcon(home), true);
  assert.deepEqual(readFileSync(copy), readFileSync(ICON));
  assert.equal(refreshIcon(home), false, 'up to date');
});
