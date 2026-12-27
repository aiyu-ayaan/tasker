import type { AiState } from '../shared/ai.js';
import type { DbCtx } from './db.js';
import { LOCAL_KEY } from './env.js';
import { getSetting } from './settings.js';

/** Who may ask the AI how often. */

export const aiOn = (ctx: DbCtx): boolean =>
  getSetting(ctx, 'ai.on') === '1' && !!ctx.sqlite.prepare('SELECT 1 FROM ai_provider WHERE "on" = 1').get();

const today = (): string => new Date().toISOString().slice(0, 10);

/** Nobody limits the one person of the desktop app, who pays for it. Otherwise strongest first: unlimited for the person, unlimited for the group, the person's number, the group's. */
export function limitOf(ctx: DbCtx, userId: string): number | null {
  const own = ctx.sqlite.prepare('SELECT group_id, per_day, unlimited FROM ai_person WHERE user_id = ?').get(userId) as
    | { group_id: string | null; per_day: number | null; unlimited: number }
    | undefined;
  if (LOCAL_KEY || own?.unlimited) return null;
  const group = ctx.sqlite
    .prepare('SELECT per_day FROM ai_group WHERE id = ? OR is_default = 1 ORDER BY is_default LIMIT 1')
    .get(own?.group_id ?? '') as { per_day: number | null };
  return group.per_day === null ? null : (own?.per_day ?? group.per_day);
}

export const usedToday = (ctx: DbCtx, userId: string): number =>
  (ctx.sqlite.prepare('SELECT count FROM ai_usage WHERE user_id = ? AND day = ?').pluck().get(userId, today()) as number | undefined) ?? 0;

const leftOf = (ctx: DbCtx, userId: string): number | null => {
  const limit = limitOf(ctx, userId);
  return limit === null ? null : Math.max(0, limit - usedToday(ctx, userId));
};

export const aiState = (ctx: DbCtx, userId: string): AiState => (aiOn(ctx) ? { left: leftOf(ctx, userId) } : null);

/**
 * Counts one prompt, in the same transaction that checks the limit and before anything is asked:
 * several at once cannot pass it. `false`: nothing left. Otherwise what is left, and how to give it back.
 */
export const takePrompt = (ctx: DbCtx, userId: string): { left: number | null; giveBack: () => void } | false =>
  ctx.sqlite
    .transaction(() => {
      if (leftOf(ctx, userId) === 0) return false as const;
      const day = today();
      ctx.sqlite
        .prepare('INSERT INTO ai_usage (user_id, day, count) VALUES (?, ?, 1) ON CONFLICT (user_id, day) DO UPDATE SET count = count + 1')
        .run(userId, day);
      return {
        left: leftOf(ctx, userId),
        giveBack: () => void ctx.sqlite.prepare('UPDATE ai_usage SET count = count - 1 WHERE user_id = ? AND day = ? AND count > 0').run(userId, day),
      };
    })
    .immediate();
