// Writes src/client/admin/aiServices.json: the AI services one can choose by name in /admin, with their address and models.
// The list comes from models.dev (MIT). Run it now and then: node scripts/ai-services.mjs [file from https://models.dev/api.json]
import { readFileSync, writeFileSync } from 'node:fs';

/** Services with a package of their own there: the address where they speak the protocol of OpenAI. `null`: a kind of its own here. */
const ADDRESS = {
  aihubmix: 'https://aihubmix.com/v1',
  'amazon-bedrock': 'https://bedrock-runtime.${AWS_REGION}.amazonaws.com/openai/v1',
  anthropic: null,
  azure: 'https://${AZURE_RESOURCE_NAME}.openai.azure.com/openai/v1',
  cerebras: 'https://api.cerebras.ai/v1',
  'cloudflare-ai-gateway': 'https://gateway.ai.cloudflare.com/v1/${ACCOUNT_ID}/${GATEWAY_ID}/compat',
  cohere: 'https://api.cohere.ai/compatibility/v1',
  deepinfra: 'https://api.deepinfra.com/v1/openai',
  google: null,
  groq: 'https://api.groq.com/openai/v1',
  mistral: 'https://api.mistral.ai/v1',
  openai: 'https://api.openai.com/v1',
  perplexity: 'https://api.perplexity.ai',
  togetherai: 'https://api.together.ai/v1',
  venice: 'https://api.venice.ai/api/v1',
  vercel: null,
  xai: 'https://api.x.ai/v1',
};
const KIND = { anthropic: 'anthropic', google: 'google', vercel: 'gateway' };
const NAME = { xai: 'xAI (Grok)', lmstudio: 'LM Studio', nvidia: 'NVIDIA' };
/** Shown first. */
const KNOWN = ['openai', 'anthropic', 'google', 'openrouter', 'nvidia', 'opencode', 'groq', 'mistral', 'deepseek', 'xai', 'ollama', 'lmstudio'];
/** Not a service for this: subscriptions that only coding agents may use, and what does not answer at its address. */
const PLAN = /coding|token plan|copilot|opencode go/i;
const GONE = new Set(['abliteratedllm', 'autarcho', 'cedarllm', 'daoxe', 'drun', 'frequency', 'mallard', 'neosmith', 'perplexity-agent', 'runinfra']);

const from = process.argv[2];
const all = from ? JSON.parse(readFileSync(from, 'utf8')) : await (await fetch('https://models.dev/api.json')).json();
all.ollama = { name: 'Ollama', npm: '@ai-sdk/openai-compatible', api: 'http://localhost:11434/v1', models: {} };

const isText = (m) => (m.modalities?.output ?? ['text']).includes('text') && (!m.type || m.type === 'chat');
const out = [];
for (const [id, p] of Object.entries(all)) {
  if (PLAN.test(`${id} ${p.name}`) || GONE.has(id)) continue;
  const anthropic = p.npm === '@ai-sdk/anthropic';
  if (!(id in ADDRESS) && !(p.api && (anthropic || /openai-compatible$|ai-sdk\/openai$|openrouter/.test(p.npm)))) continue;
  const kind = KIND[id] ?? (anthropic ? 'anthropic' : 'openai');
  const models = Object.values(p.models).filter(isText).sort((a, b) => (b.release_date ?? '').localeCompare(a.release_date ?? '')).map((m) => (m.cost?.input >= 0 && m.cost?.output >= 0 ? [m.id, m.cost.input, m.cost.output] : [m.id]));
  out.push({ id, name: NAME[id] ?? p.name, kind, baseUrl: (id in ADDRESS ? ADDRESS[id] : p.api)?.replace(/\/+$/, '') ?? '', models });
}
const rank = (s) => (KNOWN.indexOf(s.id) + KNOWN.length + 1) % (KNOWN.length + 1);
out.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'en'));
writeFileSync('src/client/admin/aiServices.json', `[\n${out.map((s) => `  ${JSON.stringify(s)}`).join(',\n')}\n]\n`);
console.log(out.length, 'services');
