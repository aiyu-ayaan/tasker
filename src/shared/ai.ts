import { z } from 'zod';

/** What people can ask the AI for. The instructions for each stand on the server (`src/server/ai.ts`). */

/** For selected text. */
export const AI_SELECTION = ['improve', 'fix', 'rewrite', 'shorter', 'longer', 'tone', 'translate', 'summarize', 'explain', 'tasks'] as const;
/** For a selected piece of a code block. */
export const AI_CODE = ['explain', 'mistakes'] as const;
/** For the whole page. */
export const AI_PAGE = ['continue', 'summarize', 'outline'] as const;
/** For a description with nothing in it yet; the title says what it is about. */
export const AI_EMPTY = ['describe', 'outline'] as const;
/** For a title. */
export const AI_TITLE = ['improve', 'fix', 'shorter', 'rewrite', 'translate'] as const;
export const AI_ACTIONS = [...AI_SELECTION, 'mistakes', 'continue', 'outline', 'describe', 'ask'] as const;
export type AiAction = (typeof AI_ACTIONS)[number];
/** These need a word more: which tone, which language, what is asked. */
export const AI_WANTS: Partial<Record<AiAction, true>> = { tone: true, translate: true, ask: true };

export const AI_TONES = ['friendly', 'professional', 'confident', 'casual', 'direct'] as const;
export const AI_LANGUAGES = ['English', 'German', 'French', 'Spanish', 'Italian', 'Portuguese', 'Polish', 'Turkish', 'Hindi', 'Chinese', 'Japanese'] as const;

export const AI_TEXT_MAX = 100_000;
export const aiBody = z
  .object({
    /** The page or item the text is in: only who may write there may ask. */
    id: z.string().min(1).max(64),
    action: z.enum(AI_ACTIONS),
    text: z.string().max(AI_TEXT_MAX),
    more: z.string().trim().max(4000).default(''),
  })
  .refine((b) => !AI_WANTS[b.action] || b.more, { path: ['more'], message: 'missing' });

export type AiBody = z.input<typeof aiBody>;

/**
 * The answer comes as lines of JSON: pieces of text, and at the end `done`. Without that line the
 * connection broke. `cut`: the model stopped because the answer became too long.
 */
export type AiLine = { text: string } | { done: true; cut: boolean } | { error: string };

/** In the start data; missing or `null` as long as there is no AI. `left`: prompts today, `null` is unlimited. */
export type AiState = { left: number | null } | null;

/* ---- For administrators */

export const AI_KINDS = ['openai', 'anthropic', 'google', 'gateway'] as const;
export type AiKind = (typeof AI_KINDS)[number];

const url = z.union([z.literal(''), z.url({ protocol: /^https?$/ }).max(500)]);
const provider = z.object({
  kind: z.enum(AI_KINDS),
  name: z.string().trim().min(1).max(80),
  baseUrl: url,
  model: z.string().trim().min(1).max(200),
  /** Empty takes the stored one away; left out keeps it. */
  key: z.string().trim().max(1000).optional(),
  on: z.boolean(),
});
/** An OpenAI-compatible service can be anywhere, so it needs its address. */
const hasAddress = (p: { kind?: AiKind | undefined; baseUrl?: string | undefined }): boolean => p.kind !== 'openai' || !!p.baseUrl;
export const aiProviderBody = provider.refine(hasAddress, { path: ['baseUrl'], message: 'missing' });
export const aiProviderPatch = provider.partial();
/** Asks a service what models it has. `id`: a provider there is, whose stored key is used if none is given. */
export const aiModelsBody = provider.pick({ kind: true, baseUrl: true, key: true }).extend({ id: z.string().max(64).optional() }).refine(hasAddress);
/** `price`: dollars for a million tokens in and out, `null` if nobody says. */
export type AiModel = { id: string; price: [number, number] | null };
const perDay = z.number().int().min(0).max(100_000).nullable();
export const aiGroupBody = z.object({ name: z.string().trim().min(1).max(80), perDay });
export const aiPersonPatch = z.object({ groupId: z.string().max(64), perDay, unlimited: z.boolean() }).partial();

export type AiProvider = Omit<z.infer<typeof provider>, 'key'> & { id: string; hasKey: boolean; error: string | null; errorAt: string | null };
export type AiGroup = z.infer<typeof aiGroupBody> & { id: string; isDefault: boolean };
export type AiPerson = { id: string; name: string; email: string; avatar: string; groupId: string; perDay: number | null; unlimited: boolean; used: number; limit: number | null };
export type AiAdmin = { on: boolean; providers: AiProvider[]; groups: AiGroup[]; people: AiPerson[] };

export const AI_USAGE_DAYS = [1, 7, 30, 365] as const;
/** What each person has used, by model. `unknown`: answers for which the provider gave no numbers. */
export type AiUsage = { id: string; name: string; email: string; avatar: string; models: { provider: string; model: string; answers: number; input: number; output: number; unknown: number }[] }[];
