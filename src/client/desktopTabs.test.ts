import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const { matchTabShortcut, sanitizeTabsPayload, sanitizeTabAction } = require('../../electron/tabs.cjs') as {
  matchTabShortcut: (
    input: { type?: string; key?: string; control?: boolean; meta?: boolean; shift?: boolean; alt?: boolean },
    opts?: { platform?: string; tabCount?: number },
  ) => Record<string, unknown> | null;
  sanitizeTabsPayload: (payload: unknown) => {
    tabs: { id: string; title: string; subtitle: string | null; icon: string | null; color: string | null; kind: string; active: boolean }[];
    labels: { newTab: string; closeTab: string; bar: string };
  };
  sanitizeTabAction: (action: unknown) => Record<string, unknown> | null;
};

describe('desktop tab helpers (electron/tabs.cjs)', () => {
  it('matches Ctrl+Tab and Ctrl+Shift+Tab across platforms when tabs exist', () => {
    assert.deepEqual(
      matchTabShortcut({ type: 'keyDown', key: 'Tab', control: true }, { platform: 'linux', tabCount: 2 }),
      { type: 'next' },
    );
    assert.deepEqual(
      matchTabShortcut({ type: 'keyDown', key: 'Tab', control: true, shift: true }, { platform: 'darwin', tabCount: 2 }),
      { type: 'prev' },
    );
    assert.equal(
      matchTabShortcut({ type: 'keyUp', key: 'Tab', control: true }, { platform: 'linux', tabCount: 2 }),
      null,
    );
    assert.equal(
      matchTabShortcut({ type: 'keyDown', key: 'Tab', control: true }, { platform: 'linux', tabCount: 0 }),
      null,
    );
  });

  it('matches CmdOrCtrl+1..9 according to platform', () => {
    assert.deepEqual(
      matchTabShortcut({ type: 'keyDown', key: '1', control: true }, { platform: 'win32', tabCount: 3 }),
      { type: 'selectIndex', index: 1 },
    );
    assert.deepEqual(
      matchTabShortcut({ type: 'keyDown', key: '9', meta: true }, { platform: 'darwin', tabCount: 3 }),
      { type: 'selectIndex', index: 9 },
    );
    // Ctrl+1 on macOS is not Cmd+1.
    assert.equal(
      matchTabShortcut({ type: 'keyDown', key: '1', control: true }, { platform: 'darwin', tabCount: 3 }),
      null,
    );
    // Alt or Shift disqualifies CmdOrCtrl+number.
    assert.equal(
      matchTabShortcut({ type: 'keyDown', key: '2', control: true, alt: true }, { platform: 'linux', tabCount: 3 }),
      null,
    );
  });

  it('sanitizes tab sync payloads and drops invalid colors or malformed items', () => {
    const clean = sanitizeTabsPayload({
      tabs: [
        { id: 't1', title: 'Plan', subtitle: 'Alpha', icon: '🚀', color: '#1f6350', kind: 'project', active: true },
        { id: 't2', title: 'Bad color', color: 'javascript:alert(1)', active: false },
        { title: 'Missing id' },
      ],
      labels: { newTab: 'New', closeTab: 'Close', bar: 'Tabs' },
    });
    assert.equal(clean.tabs.length, 2);
    assert.equal(clean.tabs[0]!.color, '#1f6350');
    assert.equal(clean.tabs[1]!.color, null);
    assert.equal(clean.labels.newTab, 'New');
  });

  it('validates tab actions from titlebar', () => {
    assert.deepEqual(sanitizeTabAction({ type: 'select', id: 't1' }), { type: 'select', id: 't1' });
    assert.deepEqual(sanitizeTabAction({ type: 'close', id: 't1' }), { type: 'close', id: 't1' });
    assert.deepEqual(sanitizeTabAction({ type: 'close' }), { type: 'close' });
    assert.deepEqual(sanitizeTabAction({ type: 'move', fromId: 't1', toId: 't2' }), { type: 'move', fromId: 't1', toId: 't2' });
    assert.equal(sanitizeTabAction({ type: 'select', id: '' }), null);
    assert.equal(sanitizeTabAction({ type: 'bogus' }), null);
  });
});
