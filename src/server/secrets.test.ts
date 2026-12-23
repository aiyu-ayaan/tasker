import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, describe, it } from 'node:test';
import { createDbCtx } from './db.js';
import { openSecret, sealSecret } from './secrets.js';

describe('secrets of the server', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tasker-secrets-'));
  const ctx = createDbCtx(join(dir, 's.db'));
  afterEach(() => void delete process.env['SERVER_KEY']);
  after(() => {
    ctx.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('open only for what they were sealed for, also after SERVER_KEY was set', () => {
    const made = sealSecret(ctx, 'a', 'value');
    assert.ok(!made.includes('value'));
    assert.equal(openSecret(ctx, 'a', made), 'value');
    assert.equal(openSecret(ctx, 'b', made), null);
    assert.equal(statSync(join(dir, 'server.key')).mode & 0o077, 0, 'nobody else may read it');
    process.env['SERVER_KEY'] = 'k'.repeat(32);
    const given = sealSecret(ctx, 'a', 'later');
    assert.deepEqual([openSecret(ctx, 'a', made), openSecret(ctx, 'a', given)], ['value', 'later']);
    process.env['SERVER_KEY'] = 'x'.repeat(32);
    assert.equal(openSecret(ctx, 'a', given), null);
    process.env['SERVER_KEY'] = 'short';
    assert.throws(() => sealSecret(ctx, 'a', 'x'), /SERVER_KEY/);
  });
});
