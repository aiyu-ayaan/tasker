import type { AiUsage } from '../shared/ai.js';
import type { DbCtx } from './db.js';

/** How many tokens people use. */

export type Used = { provider: string; model: string; input: number | undefined; output: number | undefined };

export function noteTokens(ctx: DbCtx, userId: string, u: Used): void {
  const known = u.input !== undefined || u.output !== undefined;
  // Whoever asked can have been removed while the answer was still coming.
  ctx.sqlite
    .prepare(
      `INSERT INTO ai_tokens (user_id, day, provider, model, answers, input, output, "unknown")
         SELECT id, ?, ?, ?, 1, ?, ?, ? FROM user WHERE id = ?
         ON CONFLICT (user_id, day, provider, model) DO UPDATE SET
           answers = answers + 1, input = input + excluded.input, output = output + excluded.output, "unknown" = "unknown" + excluded."unknown"`,
    )
    .run(new Date().toISOString().slice(0, 10), u.provider, u.model, u.input ?? 0, u.output ?? 0, known ? 0 : 1, userId);
}

/** Of everybody, also of those who have used nothing; most first. `days`: today is one of them. */
export function usageOf(ctx: DbCtx, days: number): AiUsage {
  const from = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const rows = ctx.sqlite
    .prepare(
      `SELECT user_id AS userId, provider, model, sum(answers) AS answers, sum(input) AS input, sum(output) AS output, sum("unknown") AS "unknown"
         FROM ai_tokens WHERE day >= ? GROUP BY user_id, provider, model ORDER BY sum(input + output) DESC`,
    )
    .all(from) as ({ userId: string } & AiUsage[number]['models'][number])[];
  const people = ctx.sqlite.prepare('SELECT id, name, email, avatar FROM user ORDER BY lower(name)').all() as Omit<AiUsage[number], 'models'>[];
  const total = (p: AiUsage[number]): number => p.models.reduce((n, m) => n + m.input + m.output, 0);
  return people
    .map((p) => ({ ...p, models: rows.filter((r) => r.userId === p.id).map(({ userId: _, ...m }) => m) }))
    .sort((a, b) => total(b) - total(a));
}
