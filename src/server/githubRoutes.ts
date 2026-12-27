import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { githubAnswersBody, githubLinkBody, githubRestoreBody, githubWhenBody } from '../shared/github.js';
import { tx } from '../shared/i18n/index.js';
import { isOwner, projectRole, userOf } from './access.js';
import type { DbCtx } from './db.js';
import { GithubAsk, type GithubSyncs } from './github.js';
import { GithubError } from './githubApi.js';
import { ArchiveError } from './projectArchive.js';

const invalid = (c: Context): Response => c.json({ error: tx('index.invalidRequest') }, 400);

/** Somebody's own connection to GitHub, and their projects there. Only with a session, never with a token. */
export function githubRoutes(ctx: DbCtx, g: GithubSyncs): Hono {
  const app = new Hono();
  const missing = (c: Context): Response => c.json({ error: tx('index.notFound') }, 404);
  app.get('/', (c) => c.json(g.state(userOf(c).id)));
  app.use('/*', async (c, next) => (g.on() ? next() : missing(c)));

  /** Answers with everything as it is then, and what `what` adds. */
  const change = async (c: Context, what: () => unknown): Promise<Response> => {
    try {
      const more = await what();
      return c.json({ ...g.state(userOf(c).id), ...(more && typeof more === 'object' ? more : {}) });
    } catch (e) {
      if (e instanceof GithubAsk) return c.json({ error: e.message, ask: e.ask }, 409);
      if (e instanceof GithubError || e instanceof ArchiveError) return c.json({ error: e.message, ...(e instanceof GithubError && e.reconnect ? { reconnect: true } : {}) }, e instanceof GithubError && e.status === 429 ? 429 : 400);
      throw e;
    }
  };

  app.post('/device', (c) => change(c, async () => ({ code: await g.startCode(userOf(c).id) })));
  app.post('/device/poll', (c) => change(c, async () => ({ waiting: await g.pollCode(userOf(c).id) })));
  app.delete('/account', (c) => change(c, () => g.disconnect(userOf(c).id)));
  app.get('/repos', (c) => change(c, async () => ({ repos: await g.repos(userOf(c).id) })));
  app.post('/restore', async (c) => {
    const b = githubRestoreBody.safeParse(await c.req.json().catch(() => null));
    if (!b.success) return invalid(c);
    return change(c, async () => void (await g.restore(userOf(c).id, b.data)));
  });
  app.delete('/restore', (c) => change(c, () => g.forgetRestore(userOf(c).id)));

  app.put('/projects/:id', async (c) => {
    const [id, me] = [c.req.param('id'), userOf(c).id];
    if (projectRole(ctx, userOf(c), id) !== 'owner' || !isOwner(ctx, me, id)) return missing(c);
    const b = githubLinkBody.safeParse(await c.req.json().catch(() => null));
    return b.success ? change(c, () => g.link(me, id, b.data)) : invalid(c);
  });
  const mine = (c: Context): string | null => (g.owns(userOf(c).id, c.req.param('id') ?? '') ? c.req.param('id')! : null);
  app.delete('/projects/:id', (c) => (mine(c) ? change(c, () => g.unlink(mine(c)!)) : missing(c)));
  /** `replace`: write over what somebody else has changed there. */
  app.post('/projects/:id/sync', async (c) => {
    const replace = ((await c.req.json().catch(() => null)) as { replace?: unknown } | null)?.replace === true;
    return mine(c) ? change(c, () => g.sendNow(mine(c)!, replace)) : missing(c);
  });
  /** They have saved the key, so the readable copy may be replaced by the encrypted one. */
  app.post('/projects/:id/key-saved', (c) => (mine(c) ? change(c, () => g.keySaved(mine(c)!)) : missing(c)));
  app.patch('/projects/:id', async (c) => {
    if (!mine(c)) return missing(c);
    const b = githubWhenBody.safeParse(await c.req.json().catch(() => null));
    return b.success ? change(c, () => g.setWhen(mine(c)!, b.data.when)) : invalid(c);
  });
  /** A device that wakes up now and then asks for what is due; the rules are the same as for the server's own clock. */
  app.post('/due', (c) =>
    change(c, () => {
      g.tick(userOf(c).id);
      void g.look(userOf(c).id);
    }),
  );
  /** Which side stays where two devices have changed the same thing. */
  app.post('/projects/:id/answers', async (c) => {
    if (!mine(c)) return missing(c);
    const b = githubAnswersBody.safeParse(await c.req.json().catch(() => null));
    return b.success ? change(c, () => g.answer(mine(c)!, b.data.answers)) : invalid(c);
  });
  app.get('/projects/:id/key', (c) => {
    c.header('Cache-Control', 'no-store');
    return mine(c) ? change(c, () => ({ key: g.key(mine(c)!) })) : missing(c);
  });
  return app;
}

/** `app.ts` lets only administrators in. */
export function githubAdminRoutes(g: GithubSyncs): Hono {
  const app = new Hono();
  app.get('/', (c) => c.json(g.admin()));
  app.put('/', async (c) => {
    const b = z.object({ on: z.boolean() }).safeParse(await c.req.json().catch(() => null));
    if (!b.success) return invalid(c);
    g.turn(b.data.on);
    return c.json(g.admin());
  });
  return app;
}
