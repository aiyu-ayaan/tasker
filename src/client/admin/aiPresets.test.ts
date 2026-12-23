import assert from 'node:assert/strict';
import { it } from 'node:test';
import { aiProviderBody } from '@shared/ai.js';
import { PRESETS, presetOf } from './aiPresets.js';

it('every service can be saved as it is offered, and is found again', () => {
  for (const p of PRESETS) {
    assert.ok(aiProviderBody.safeParse({ ...p, model: 'm', on: true }).success, p.name);
    assert.equal(presetOf(p), p, p.name);
  }
  assert.equal(presetOf({ kind: 'openai', baseUrl: 'https://api.openai.com/v1/' })?.name, 'OpenAI');
  assert.equal(presetOf({ kind: 'openai', baseUrl: 'http://127.0.0.1:3191/v1' }), undefined);
});
