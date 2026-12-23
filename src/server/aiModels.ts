import { z } from 'zod';
import type { AiKind, AiModel } from '../shared/ai.js';

/** What a service says it has. Its answer is only read for this; nothing else of it goes on. */

const WAIT_MS = 15_000;
const MAX = 3000;
/** Of these no text comes back. Most services do not say what a model is for, except by its name. */
const NO_TEXT = /embed|rerank|whisper|transcri|moderation|dall-e|imagen|image|veo-|sora|tts|speech|audio|realtime|nvclip/i;

const number = z.coerce.number().min(0).catch(NaN);
const entry = z.object({
  id: z.string().max(300).optional(),
  name: z.string().max(300).optional(),
  type: z.string().optional().catch(undefined),
  supportedGenerationMethods: z.array(z.string()).optional().catch(undefined),
  pricing: z.object({ prompt: number, completion: number, input: number, output: number }).partial().optional().catch(undefined),
});
const list = z.array(z.unknown()).max(20_000);

/** Per million tokens. Others give prices too, but each in a unit of its own, so only these two are read. */
function priceOf(kind: AiKind, p: z.infer<typeof entry>['pricing']): AiModel['price'] {
  const [a, b] = kind === 'gateway' ? [p?.input, p?.output] : kind === 'openai' ? [p?.prompt, p?.completion] : [];
  return a === undefined || b === undefined || Number.isNaN(a) || Number.isNaN(b) ? null : [a * 1e6, b * 1e6];
}

/** Throws with the status if the service refuses. */
export async function modelsOf(kind: AiKind, baseUrl: string, key: string, ask: typeof fetch = fetch): Promise<AiModel[]> {
  const base = baseUrl.replace(/\/+$/, '');
  const [url, headers]: [string, Record<string, string>] =
    kind === 'google'
      ? [`${base || 'https://generativelanguage.googleapis.com/v1beta'}/models?pageSize=1000`, { 'x-goog-api-key': key }]
      : kind === 'anthropic'
        ? [`${base || 'https://api.anthropic.com/v1'}/models?limit=1000`, { 'x-api-key': key, 'anthropic-version': '2023-06-01' }]
        : [kind === 'gateway' ? 'https://ai-gateway.vercel.sh/v1/models' : `${base}/models`, key ? { authorization: `Bearer ${key}` } : {}];
  // Not to another address: the key would go along.
  const res = await ask(url, { headers, redirect: 'error', signal: AbortSignal.timeout(WAIT_MS) });
  if (!res.ok) throw new Error(String(res.status));
  const body = (await res.json()) as unknown;
  const raw = list.parse(Array.isArray(body) ? body : ((body as { data?: unknown; models?: unknown } | null)?.data ?? (body as { models?: unknown } | null)?.models));
  const out = new Map<string, AiModel>();
  for (const r of raw) {
    const m = entry.safeParse(r).data;
    const id = (kind === 'google' ? m?.name?.replace(/^models\//, '') : (m?.id ?? m?.name))?.trim();
    if (!m || !id || id.length > 200 || NO_TEXT.test(id)) continue;
    if (m.supportedGenerationMethods && !m.supportedGenerationMethods.includes('generateContent')) continue;
    if (kind === 'gateway' && m.type && m.type !== 'language') continue;
    out.set(id, { id, price: priceOf(kind, m.pricing) });
  }
  return [...out.values()].slice(0, MAX);
}
