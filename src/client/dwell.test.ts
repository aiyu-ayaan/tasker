import assert from 'node:assert/strict';
import { it } from 'node:test';

Object.assign(globalThis, { location: { pathname: '/', search: '', hash: '' }, localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }, sessionStorage: { getItem: () => null } });
const { dwellSteps, followDwell } = await import('./dwell.js');
const { changesOf } = await import('../shared/dwell.js');

it('tells the library an answer once, and never one person’s to another', () => {
  const ask = { analytics: true, agreed: null };
  const yes = { analytics: true, agreed: true };
  const no = { analytics: true, agreed: false };
  assert.deepEqual(dwellSteps(null, 'a', ask), { reset: false, consent: null, said: null });
  assert.deepEqual(dwellSteps(null, 'a', yes), { reset: false, consent: true, said: 'a yes' });
  assert.deepEqual(dwellSteps('a yes', 'a', yes), { reset: false, consent: null, said: 'a yes' });
  assert.deepEqual(dwellSteps('a yes', 'a', no), { reset: false, consent: false, said: 'a no' });
  assert.deepEqual(dwellSteps('a yes', 'a', { ...yes, analytics: false }), { reset: false, consent: false, said: 'a no' }, 'switched off on the server');
  assert.deepEqual(dwellSteps('a yes', 'b', ask), { reset: true, consent: false, said: null }, 'b has not agreed to anything');
  assert.deepEqual(dwellSteps('a no', 'b', ask), { reset: true, consent: null, said: null });
  assert.deepEqual(dwellSteps('a yes', 'b', yes), { reset: true, consent: true, said: 'b yes' });
  assert.deepEqual(dwellSteps('a no', 'b', no), { reset: true, consent: false, said: 'b no' });
});

it('a change is counted by what was done, never by what was written', () => {
  const works = [
    { do: 'edit', kind: 'task', id: 't1', changes: { status: 'done' } },
    { do: 'edit', kind: 'task', id: 't2', changes: { title: 'secret' } },
    { do: 'steps', steps: [{ op: 'trash', kind: 'note', id: 'n1' }, { op: 'trash', kind: 'note', id: 'n2' }] },
  ];
  assert.deepEqual(changesOf(works), [
    { action: 'edit', kind: 'task', field: 'status', status: 'done', count: 1 },
    { action: 'edit', kind: 'task', field: 'title', count: 1 },
    { action: 'trash', kind: 'note', count: 2 },
  ]);
});

it('vor einem Ja erfährt das Dwell nichts', async () => {
  const asked: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: unknown) => (asked.push(String(url)), new Response('{}'))) as typeof fetch;
  try {
    const setup = { url: 'https://dwell.example', appKey: 'key', analytics: true, feedback: true, linked: false, askFeedback: false };
    for (const agreed of [null, false]) await followDwell({ ...setup, agreed }, 'a');
    await new Promise((r) => setTimeout(r, 500));
    assert.deepEqual(asked, []);
  } finally {
    globalThis.fetch = real;
  }
});
