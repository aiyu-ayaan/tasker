import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inTurn, waiting } from './inTurn.js';

/** Wie der Server: nimmt nur die aktuelle Version an. */
const server = () => {
  let version = 1;
  const write = async (sent: number): Promise<{ version: number }> => {
    await new Promise((r) => setTimeout(r, 5));
    if (sent !== version) throw new Error('409');
    return { version: ++version };
  };
  return { write, elsewhere: () => void version++ };
};

describe('inTurn', () => {
  it('schreibt nacheinander, jedes Mal auf der Version davor', async () => {
    const { write } = server();
    const first = inTurn('a', 1, write);
    const second = inTurn('a', 1, write);
    assert.equal((await first).version, 2);
    assert.equal(waiting('a'), true);
    assert.equal((await second).version, 3);
    assert.equal(waiting('a'), false);
  });

  it('meldet weiterhin, was jemand anderes dazwischen geändert hat', async () => {
    const { write, elsewhere } = server();
    const first = inTurn('b', 1, write);
    const second = inTurn('b', 1, async (v) => {
      elsewhere();
      return write(v);
    });
    await first;
    await assert.rejects(second, /409/);
    assert.equal(waiting('b'), false);
  });

  it('hält nach einem Fehlschlag nicht an', async () => {
    const { write } = server();
    const first = inTurn('c', 7, write);
    const second = inTurn('c', 1, write);
    await assert.rejects(first, /409/);
    assert.equal((await second).version, 2);
  });
});
