import assert from 'node:assert/strict';
import { it } from 'node:test';

Object.assign(globalThis, { location: { pathname: '/', search: '', hash: '' }, localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }, sessionStorage: { getItem: () => null } });
const { dwellSteps } = await import('./dwell.js');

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
