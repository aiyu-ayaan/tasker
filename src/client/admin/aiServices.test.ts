import assert from 'node:assert/strict';
import { it } from 'node:test';
import { aiProviderBody } from '@shared/ai.js';
import { hasGap, loadServices, searchServices, serviceOf } from './aiServices.js';

it('every service can be saved as it is offered, once its gaps are filled', async () => {
  const all = await loadServices();
  assert.ok(all.length > 250);
  assert.equal(new Set(all.map((s) => s.id)).size, all.length);
  for (const s of all) {
    const baseUrl = s.baseUrl.replace(/^\$\{\w+\}/, 'https://x').replace(/\$\{\w+\}/g, 'x');
    assert.ok(aiProviderBody.safeParse({ kind: s.kind, name: s.name, baseUrl, model: s.models[0] ?? 'm', on: true }).success, s.name);
    assert.equal(hasGap(baseUrl), false, s.name);
  }
});

it('finds services by name and address, the best known first', async () => {
  const all = await loadServices();
  assert.deepEqual(all.slice(0, 3).map((s) => s.name), ['OpenAI', 'Anthropic', 'Google']);
  assert.equal(searchServices(all, 'nvidia')[0]?.id, 'nvidia');
  assert.equal(searchServices(all, 'open')[0]?.id, 'openai');
  assert.ok(searchServices(all, '11434').some((s) => s.id === 'ollama'));
  assert.equal(serviceOf(all, { kind: 'openai', baseUrl: 'https://api.openai.com/v1/' })?.id, 'openai');
  assert.equal(serviceOf(all, { kind: 'openai', baseUrl: 'http://127.0.0.1:3191/v1' }), null);
});
