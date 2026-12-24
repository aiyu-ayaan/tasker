import type { Context, MiddlewareHandler } from 'hono';
import { viewerOf } from './access.js';
import type { DbCtx } from './db.js';
import { tx } from '../shared/i18n/index.js';

const DAYS = 30;
const KEY = /^[\w-]{16,64}$/;

/**
 * A change with an `Idempotency-Key` happens once, however often it is sent. Comes after `guard`, so that nobody gets
 * an answer they would not get now. Only what worked is kept: what was refused may be tried again.
 *
 * shortcut: the answer is written right after the change, not in one transaction with it; a crash between the two
 * makes a second try count as new.
 */
export const onlyOnce = (ctx: DbCtx): MiddlewareHandler => async (c, next) => {
  const key = c.req.header('idempotency-key');
  const user = viewerOf(c);
  if (!key || !user || c.req.method === 'GET') return next();
  if (!KEY.test(key)) return c.json({ error: tx('index.invalidRequest') }, 400);
  const route = routeText(c);
  const old = ctx.sqlite.prepare('SELECT route, status, body FROM answer WHERE user_id = ? AND key = ?').get(user.id, key) as
    | { route: string; status: number; body: string }
    | undefined;
  if (old) {
    if (old.route !== route) return c.json({ error: tx('index.invalidRequest') }, 400);
    return c.body(old.body, old.status as 200, { 'content-type': 'application/json' });
  }
  await next();
  if (!c.res.ok) return;
  const body = await c.res.clone().text();
  ctx.sqlite.prepare('DELETE FROM answer WHERE at < ?').run(new Date(Date.now() - DAYS * 864e5).toISOString());
  ctx.sqlite.prepare('INSERT OR REPLACE INTO answer (user_id, key, route, status, body, at) VALUES (?, ?, ?, ?, ?, ?)').run(user.id, key, route, c.res.status, body, new Date().toISOString());
};

const routeText = (c: Context): string => `${c.req.method} ${c.req.path}`;

/** The answers may hold texts that must not be readable any more. */
export const forgetAnswers = (ctx: DbCtx): void => void ctx.sqlite.prepare('DELETE FROM answer').run();
