import { Hono, type Context } from 'hono';
import type { z } from 'zod';
import { AI_USAGE_DAYS, aiGroupBody, aiModelsBody, aiPersonPatch, aiProviderBody, aiProviderPatch, type AiAdmin, type AiGroup, type AiPerson, type AiProvider } from '../shared/ai.js';
import { tx } from '../shared/i18n/index.js';
import { AiFailed, AiRefused, aiKeyName, askAi, keyFor } from './ai.js';
import { aiState, limitOf, usedToday } from './aiLimits.js';
import { usageOf } from './aiUsage.js';
import { modelsOf } from './aiModels.js';
import type { DbCtx } from './db.js';
import type { EventBus } from './events.js';
import { newId } from './ids.js';
import { sealSecret } from './secrets.js';
import { setSetting } from './settings.js';

/** Setting the AI up: providers, groups, and what each person may use. `app.ts` lets only administrators in. */

const overview = (ctx: DbCtx): AiAdmin => {
  const all = <T>(q: string): T[] => ctx.sqlite.prepare(q).all() as T[];
  const groups = all<Omit<AiGroup, 'isDefault'> & { isDefault: number }>(
    'SELECT id, name, per_day AS perDay, is_default AS isDefault FROM ai_group ORDER BY is_default DESC, lower(name)',
  ).map((g) => ({ ...g, isDefault: !!g.isDefault }));
  return {
    on: ctx.sqlite.prepare("SELECT value FROM setting WHERE key = 'ai.on'").pluck().get() === '1',
    // Of a key only whether there is one: it does not leave the server again.
    providers: all<Omit<AiProvider, 'on' | 'hasKey'> & { on: number; hasKey: number }>(
      'SELECT id, kind, name, base_url AS baseUrl, model, "on", key IS NOT NULL AS hasKey, error, error_at AS errorAt FROM ai_provider ORDER BY sort',
    ).map((p) => ({ ...p, on: !!p.on, hasKey: !!p.hasKey })),
    groups,
    people: all<Omit<AiPerson, 'unlimited' | 'used' | 'limit'> & { unlimited: number }>(
      `SELECT u.id, u.name, u.email, u.avatar, COALESCE(a.group_id, (SELECT id FROM ai_group WHERE is_default = 1)) AS groupId,
              a.per_day AS perDay, COALESCE(a.unlimited, 0) AS unlimited
         FROM user u LEFT JOIN ai_person a ON a.user_id = u.id ORDER BY lower(u.name)`,
    ).map((p) => ({ ...p, unlimited: !!p.unlimited, used: usedToday(ctx, p.id), limit: limitOf(ctx, p.id) })),
  };
};

export function aiAdminRoutes(ctx: DbCtx, bus: EventBus, o: { fetch?: typeof fetch | undefined } = {}): Hono {
  const app = new Hono();
  const run = (sql: string, ...args: unknown[]): boolean => ctx.sqlite.prepare(sql).run(...args).changes > 0;

  /** Answers with everything as it is then. Whose AI or prompts left are different now, learns it at once. */
  const change = (c: Context, what: () => boolean | void): Response => {
    const states = (): [string, string][] =>
      (ctx.sqlite.prepare('SELECT id FROM user').pluck().all() as string[]).map((id) => [id, JSON.stringify(aiState(ctx, id))]);
    const before = new Map(states());
    if (ctx.sqlite.transaction(what)() === false) return c.json({ error: tx('index.notFound') }, 404);
    // The event carries no number: each of them asks for their own.
    const people = states().filter(([id, now]) => before.get(id) !== now).map(([id]) => id);
    if (people.length) {
      bus.publish({ type: 'reload', reason: '' }, null, { projects: [], people });
    }
    return c.json(overview(ctx));
  };
  const read = async <T extends z.ZodType>(c: Context, body: T): Promise<z.infer<T> | null> => {
    const parsed = body.safeParse(await c.req.json().catch(() => null));
    return parsed.success ? parsed.data : null;
  };
  const invalid = (c: Context): Response => c.json({ error: tx('index.invalidRequest') }, 400);
  const sealed = (id: string, key: string): string | null => (key ? sealSecret(ctx, aiKeyName(id), key) : null);

  app.get('/', (c) => c.json(overview(ctx)));

  app.patch('/', async (c) => {
    const on = ((await c.req.json().catch(() => null)) as { on?: unknown } | null)?.on;
    return typeof on === 'boolean' ? change(c, () => setSetting(ctx, 'ai.on', on ? '1' : '0')) : invalid(c);
  });

  app.get('/usage', (c) => {
    const days = AI_USAGE_DAYS.find((d) => String(d) === c.req.query('days'));
    return days ? c.json({ people: usageOf(ctx, days) }) : invalid(c);
  });

  app.post('/models', async (c) => {
    const b = await read(c, aiModelsBody);
    if (!b) return invalid(c);
    try {
      return c.json({ models: await modelsOf(b.kind, b.baseUrl, b.key || (b.id ? keyFor(ctx, b.id, b.kind, b.baseUrl) : ''), o.fetch) });
    } catch (e) {
      const status = e instanceof Error && /^\d{3}$/.test(e.message) ? e.message : '';
      return c.json({ error: status === '401' || status === '403' || status === '400' ? tx('ai.keyRefused', status) : tx('ai.noModels') }, 502);
    }
  });

  app.post('/providers', async (c) => {
    const p = await read(c, aiProviderBody);
    if (!p) return invalid(c);
    const id = newId('y');
    return change(c, () =>
      run(
        `INSERT INTO ai_provider (id, kind, name, base_url, model, key, "on", sort) VALUES (?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(max(sort), 0) + 1 FROM ai_provider))`,
        id, p.kind, p.name, p.baseUrl, p.model, sealed(id, p.key ?? ''), p.on ? 1 : 0,
      ),
    );
  });

  app.put('/providers/order', async (c) => {
    const ids = ((await c.req.json().catch(() => null)) as { ids?: unknown } | null)?.ids;
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) return invalid(c);
    return change(c, () => ids.forEach((id, i) => run('UPDATE ai_provider SET sort = ? WHERE id = ?', i + 1, id)));
  });

  app.patch('/providers/:id', async (c) => {
    const id = c.req.param('id');
    const patch = await read(c, aiProviderPatch);
    const now = overview(ctx).providers.find((p) => p.id === id);
    if (!now) return c.json({ error: tx('index.notFound') }, 404);
    if (!patch) return invalid(c);
    const next = { ...now, ...patch };
    if (!aiProviderBody.safeParse(next).success) return invalid(c);
    return change(c, () => {
      run('UPDATE ai_provider SET kind = ?, name = ?, base_url = ?, model = ?, "on" = ? WHERE id = ?', next.kind, next.name, next.baseUrl, next.model, next.on ? 1 : 0, id);
      // The key was given for the address there was; it is not sent to another one.
      const moved = next.kind !== now.kind || next.baseUrl !== now.baseUrl;
      if (patch.key !== undefined || moved) run('UPDATE ai_provider SET key = ? WHERE id = ?', sealed(id, patch.key ?? ''), id);
    });
  });

  app.delete('/providers/:id', (c) => change(c, () => run('DELETE FROM ai_provider WHERE id = ?', c.req.param('id'))));

  /** Asks this one alone, also when it is off. */
  app.post('/providers/:id/test', async (c) => {
    try {
      const pieces = await askAi(ctx, { action: 'ask', text: '', more: 'Answer with the word "ready".' }, c.req.raw.signal, { fetch: o.fetch, only: c.req.param('id') });
      let text = '';
      for await (const p of pieces) if ('text' in p) text += p.text;
      return c.json({ ok: true, text: text.slice(0, 200) });
    } catch (e) {
      if (e instanceof AiFailed || e instanceof AiRefused) return c.json({ ok: false, text: e.message });
      return c.json({ ok: false, text: e instanceof Error ? e.message.slice(0, 300) : '' });
    }
  });

  app.post('/groups', async (c) => {
    const g = await read(c, aiGroupBody);
    return g ? change(c, () => run('INSERT INTO ai_group (id, name, per_day) VALUES (?, ?, ?)', newId('y'), g.name, g.perDay)) : invalid(c);
  });
  app.patch('/groups/:id', async (c) => {
    const g = await read(c, aiGroupBody);
    return g ? change(c, () => run('UPDATE ai_group SET name = ?, per_day = ? WHERE id = ?', g.name, g.perDay, c.req.param('id'))) : invalid(c);
  });
  // The default one stays. The people of another fall back to it, see `limitOf`.
  app.delete('/groups/:id', (c) => change(c, () => run('DELETE FROM ai_group WHERE id = ? AND is_default = 0', c.req.param('id'))));

  app.patch('/people/:id', async (c) => {
    const patch = await read(c, aiPersonPatch);
    const id = c.req.param('id');
    const now = overview(ctx).people.find((p) => p.id === id);
    if (!now) return c.json({ error: tx('index.notFound') }, 404);
    if (!patch || (patch.groupId && !overview(ctx).groups.some((g) => g.id === patch.groupId))) return invalid(c);
    const next = { ...now, ...patch };
    return change(c, () =>
      run(
        `INSERT INTO ai_person (user_id, group_id, per_day, unlimited) VALUES (?, ?, ?, ?)
           ON CONFLICT (user_id) DO UPDATE SET group_id = excluded.group_id, per_day = excluded.per_day, unlimited = excluded.unlimited`,
        id, next.groupId, next.perDay, next.unlimited ? 1 : 0,
      ),
    );
  });

  return app;
}
