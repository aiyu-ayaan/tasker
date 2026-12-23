import { Hono } from 'hono';
import { claimUnowned } from './access.js';
import type { User } from './auth.js';
import type { DbCtx } from './db.js';

/** A person for tests, without the slow password hash. The first one is the administrator, as in the app. */
export function addUser(ctx: DbCtx, name = 'anna'): User {
  const admin = !ctx.sqlite.prepare('SELECT 1 FROM user').get();
  const user: User = { id: `u_${name}`, email: `${name}@example.com`, name, avatar: '🙂', admin, owner: admin };
  ctx.sqlite
    .prepare('INSERT INTO user (id, email, name, avatar, password_hash, admin, owner) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(user.id, user.email, user.name, user.avatar, '-', admin ? 1 : 0, admin ? 1 : 0);
  return user;
}

/** The routes as this person reaches them, in place of the sign-in in app.ts. */
export function signedIn(user: User, routes: Hono, viaToken: (header: (name: string) => string | undefined) => boolean = () => false): Hono {
  const app = new Hono<{ Variables: { user: User; viaToken: boolean } }>();
  app.use('*', async (c, next) => {
    c.set('user', user);
    c.set('viaToken', viaToken((name) => c.req.header(name)));
    await next();
  });
  app.route('/', routes);
  return app as unknown as Hono;
}

/** For projects a test creates directly, past the routes. */
export const own = (ctx: DbCtx, user: User): void => void claimUnowned(ctx, user.id);
