import type { AiKind } from '@shared/ai.js';

/** A service one can choose by its name. Most speak the protocol of OpenAI and differ only in the address. */
export type Preset = { name: string; kind: AiKind; baseUrl: string };

const openai = (name: string, baseUrl: string): Preset => ({ name, kind: 'openai', baseUrl });

export const PRESETS: Preset[] = [
  { name: 'Anthropic', kind: 'anthropic', baseUrl: '' },
  { name: 'Google', kind: 'google', baseUrl: '' },
  openai('OpenAI', 'https://api.openai.com/v1'),
  openai('Alibaba Cloud (Qwen)', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1'),
  openai('Baseten', 'https://inference.baseten.co/v1'),
  openai('Cerebras', 'https://api.cerebras.ai/v1'),
  openai('Cohere', 'https://api.cohere.ai/compatibility/v1'),
  openai('DeepInfra', 'https://api.deepinfra.com/v1/openai'),
  openai('DeepSeek', 'https://api.deepseek.com/v1'),
  openai('Fireworks AI', 'https://api.fireworks.ai/inference/v1'),
  openai('Groq', 'https://api.groq.com/openai/v1'),
  openai('Hugging Face', 'https://router.huggingface.co/v1'),
  openai('MiniMax', 'https://api.minimax.io/v1'),
  openai('Mistral', 'https://api.mistral.ai/v1'),
  openai('Moonshot (Kimi)', 'https://api.moonshot.ai/v1'),
  openai('Nebius', 'https://api.tokenfactory.nebius.com/v1'),
  openai('Novita AI', 'https://api.novita.ai/openai/v1'),
  openai('NVIDIA', 'https://integrate.api.nvidia.com/v1'),
  openai('OpenCode Zen', 'https://opencode.ai/zen/v1'),
  openai('OpenRouter', 'https://openrouter.ai/api/v1'),
  openai('Perplexity', 'https://api.perplexity.ai'),
  openai('SambaNova', 'https://api.sambanova.ai/v1'),
  openai('Scaleway', 'https://api.scaleway.ai/v1'),
  openai('SiliconFlow', 'https://api.siliconflow.com/v1'),
  openai('Together AI', 'https://api.together.ai/v1'),
  openai('Venice', 'https://api.venice.ai/api/v1'),
  { name: 'Vercel AI Gateway', kind: 'gateway', baseUrl: '' },
  openai('xAI (Grok)', 'https://api.x.ai/v1'),
  openai('Z.ai (GLM)', 'https://api.z.ai/api/paas/v4'),
  openai('Ollama', 'http://localhost:11434/v1'),
  openai('LM Studio', 'http://localhost:1234/v1'),
];

/** `undefined`: another service that speaks the protocol of OpenAI. An address of one's own for the others is no other service. */
export const presetOf = (p: { kind: AiKind; baseUrl: string }): Preset | undefined =>
  PRESETS.find((x) => x.kind === p.kind && (p.kind !== 'openai' || x.baseUrl === p.baseUrl.replace(/\/+$/, '')));
