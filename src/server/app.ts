import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';
import {
  EmailTaken,
  SESSION_COOKIE,
  changePassword,
  checkPassword,
  createResetLink,
  createSession,
  createUser,
  destroySession,
  listUsers,
  loginLocked,
  resetPassword,
  sessionUser,
  signupLocked,
  updateUser,
  userById,
  type User,
} from './auth.js';
import { GUEST_ROUTES } from './access.js';
import type { DbCtx } from './db.js';
import { PRODUCTION } from './env.js';
import type { EventBus } from './events.js';
import type { Live } from './live.js';
import { handleMcp } from './mcp.js';
import { dataRoutes } from './routes.js';
import { getSettings } from './settings.js';
import { createToken, listTokens, revokeToken, tokenUser } from './tokens.js';
import { tx } from '../shared/i18n/index.js';

/** How often one address may do something within a time. */
class Budget {
  private used = new Map<string, { n: number; until: number }>();
  constructor(
    private max: number,
    private ms: number,
  ) {}
  take(who: string): boolean {
    const now = Date.now();
    const u = this.used.get(who);
    if (u && u.until > now) return ++u.n <= this.max;
    if (this.used.size > 10_000) for (const [k, v] of this.used) if (v.until <= now) this.used.delete(k);
    this.used.set(who, { n: 1, until: now + this.ms });
    return true;
  }
}

/** What the client learns about the signed-in person. */
const account = (u: User) => ({ id: u.id, email: u.email, name: u.name, avatar: u.avatar, admin: u.admin });

/** Everything under `/api` and `/mcp`: sign-in, accounts and, behind them, the data routes. */
export function buildApp(
  ctx: DbCtx,
  bus: EventBus,
  o: {
    /** Whether anyone may create an account. */
    signup?: boolean;
    /** The address of the connection; tests have none. */
    address?: (c: Context) => string | undefined;
    status?: Record<string, unknown>;
    live?: Live;
  } = {},
) {
  const signupOpen = o.signup ?? true;
  const app = new Hono<{ Variables: { viaToken: boolean; user: User } }>();

  /**
   * Sicherheits-Header für alles. Die CSP ist das Netz unter der Beschreibung:
   * die kommt auch von außen (MCP, Token, Import) und wird als HTML gezeigt.
   * Freigegeben ist nur, was die Oberfläche braucht – Google Fonts, dazu esm.sh,
   * von wo Excalidraw Schriften nachlädt, die nicht im Bündel liegen. Für dessen
   * Schrift-Untermengen beim Export braucht es WASM und `new Function`; das
   * Wichtigste bleibt trotzdem verboten: Skripte im HTML und Event-Attribute.
   */
  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-eval'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com', 'https://esm.sh'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc: ["'self'", 'data:', 'blob:', 'https://esm.sh'],
        workerSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    }),
  );

  /**
   * Der Absender für die Login-Sperre. Auf Railway steht er im letzten Eintrag
   * von X-Forwarded-For – den hängt der Proxy selbst an, davor kann der Absender
   * schreiben, was er will. Ohne Proxy gilt die Adresse der Verbindung.
   */
  const clientOf = (c: Context): string =>
    c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim() || (o.address?.(c) ?? '?');

  // Imports and drawings may be large, but nobody needs to send more than this at once.
  app.use('/api/*', bodyLimit({ maxSize: 64 * 1024 * 1024 }));
  const small = bodyLimit({ maxSize: 64 * 1024 });

  /* ------------------------------------------------------------ Öffentliches */

  // Railway prüft damit, ob der Container lebt – bewusst ohne Details.
  app.get('/api/health', (c) => c.json({ ok: true, now: new Date().toISOString() }));

  const loginBody = z.object({
    email: z.string().min(1).max(200),
    password: z.string().min(1).max(200),
    keepSignedIn: z.boolean().default(false),
  });

  app.post('/api/login', small, async (c) => {
    const client = clientOf(c);
    const locked = loginLocked(client);
    if (locked) {
      return c.json({ error: tx('index.tooManyAttemptsPleaseTry', Math.ceil(locked / 60)) }, 429);
    }

    const parsed = loginBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: tx('index.invalidRequest') }, 400);

    const { email, password, keepSignedIn } = parsed.data;
    const user = await checkPassword(ctx, email, password, client);
    if (!user) return c.json({ error: tx('index.wrongEmailOrPassword') }, 401);
    signIn(c, user, keepSignedIn);
    return c.json({ account: account(user) });
  });

  function signIn(c: Context, user: User, keepSignedIn: boolean): void {
    const session = createSession(ctx, user.id, keepSignedIn, c.req.header('user-agent'));
    setCookie(c, SESSION_COOKIE, session.token, {
      httpOnly: true,
      sameSite: 'Lax',
      // Browsers drop Secure cookies on plain http; self-hosting on a LAN without TLS needs the opt-out.
      secure: PRODUCTION && process.env.TASKER_INSECURE_COOKIE !== '1',
      path: '/',
      ...(session.maxAgeSeconds ? { maxAge: session.maxAgeSeconds } : {}),
    });
  }

  const password = z.string().min(8, tx('index.atLeast8Characters')).max(200);
  const first = (e: z.ZodError): string => e.issues[0]?.message ?? tx('index.invalidRequest');

  app.get('/api/signup', (c) => c.json({ open: signupOpen }));

  const signupBody = z.object({
    email: z.string().trim().max(200).pipe(z.email(tx('index.notAnEmail'))),
    name: z.string().max(80).default(''),
    password,
  });

  app.post('/api/signup', small, async (c) => {
    if (!signupOpen) return c.json({ error: tx('index.signupClosed') }, 403);
    const parsed = signupBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: first(parsed.error) }, 400);
    const locked = signupLocked(clientOf(c));
    if (locked) return c.json({ error: tx('index.tooManyAttemptsPleaseTry', Math.ceil(locked / 60)) }, 429);
    try {
      const user = await createUser(ctx, parsed.data);
      signIn(c, user, true);
      return c.json({ account: account(user) }, 201);
    } catch (e) {
      if (e instanceof EmailTaken) return c.json({ error: e.message }, 409);
      throw e;
    }
  });

  const resetBody = z.object({ token: z.string().min(1).max(200), password });

  app.post('/api/reset', small, async (c) => {
    const parsed = resetBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: first(parsed.error) }, 400);
    return (await resetPassword(ctx, parsed.data.token, parsed.data.password))
      ? c.json({ ok: true })
      : c.json({ error: tx('index.resetLinkInvalid') }, 400);
  });

  /* ------------------------------------------------------------------- MCP */

  /**
   * Für Claude Code und andere MCP-Clients. Statt der Sitzung gilt hier ein
   * Zugangs-Token aus dem Profil, als `Authorization: Bearer tsk_…`.
   */
  app.all('/mcp', async (c) => {
    const user = tokenUser(ctx, c.req.header('authorization'));
    if (!user) {
      return c.json({ error: tx('index.invalidOrMissingToken') }, 401, {
        'WWW-Authenticate': 'Bearer realm="tasker"',
      });
    }
    return handleMcp(ctx, bus, user, c.req.raw);
  });

  /* ------------------------------------------------- Ab hier nur angemeldet */

  /**
   * Clients ohne Browser (etwa das Godot-Addon) kommen statt mit der Sitzung mit
   * einem Zugangs-Token. Das gilt nur für die hier genannten Routen, je Methode:
   * eine neue Route ist damit von selbst der Sitzung vorbehalten, bis sie jemand
   * bewusst freigibt – Konto, Passwort und Tokens gehören nie dazu. Freigegeben
   * ist, was das Addon tatsächlich braucht.
   *
   * - GET: Startpaket und Änderungs-Strom; die Einstellungen, von denen ein Token
   *   nur einen Ausschnitt sieht; eine Zeichnung als fertiges Bild, aber nicht
   *   ihre Szene; die Bytes eines Bildes, aber weder Galerie noch Hochladen.
   * - POST: verschieben; eine Aufgabe hereinreichen (der Server legt sie ab);
   *   melden, wie es um „In Godot verfeinern“ steht – den Auftrag gibt nur die
   *   Web-App, mit Sitzung.
   * - PATCH: nur Aufgaben und Milestones, und davon nur die Felder aus
   *   `TOKEN_PATCH_FIELDS` (geprüft in routes.ts).
   * - DELETE: nur über den Eingang Angelegtes, solange es unberührt ist.
   */
  const TOKEN_ROUTES: Record<string, RegExp> = {
    GET: /^\/api\/(bootstrap|events|settings|zeichnungsbild|bilder\/[^/]+)$/,
    POST: /^\/api\/(move|intake\/task|godot\/status)$/,
    PATCH: /^\/api\/kind\/(task|milestone)\/[^/]+$/,
    DELETE: /^\/api\/intake\/task\/[^/]+$/,
  };

  /** The data routes that also answer without signing in; `guard` decides what of them somebody may see. */
  const GUESTS = GUEST_ROUTES.map((key) => {
    const [method, path] = key.split(' ') as [string, string];
    return { method, path: new RegExp(`^/api${path.replace(/:\w+/g, '[^/]+')}$`) };
  });
  const guestWrites = new Budget(120, 60_000);

  // Nothing here is meant for search engines, least of all a page that is open to everyone.
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Robots-Tag', 'noindex, nofollow');
  });

  app.use('/api/*', async (c, next) => {
    const forToken = TOKEN_ROUTES[c.req.method]?.test(c.req.path) ?? false;
    const session = sessionUser(ctx, getCookie(c, SESSION_COOKIE));
    const user = session ?? (forToken ? tokenUser(ctx, c.req.header('authorization')) : null);
    if (user) {
      c.set('user', user);
      c.set('viaToken', !session);
      return next();
    }
    const method = c.req.method === 'HEAD' ? 'GET' : c.req.method;
    if (!GUESTS.some((g) => g.method === method && g.path.test(c.req.path))) {
      return c.json({ error: tx('index.notSignedIn') }, 401);
    }
    const from = clientOf(c);
    if (method !== 'GET' && !guestWrites.take(from)) return c.json({ error: tx('index.tooFast') }, 429);
    return next();
  });

  /**
   * Per Token gibt es von den Einstellungen nur, was ein Client ausdrücklich
   * braucht – einzeln aufgezählt, damit ein neues Feld nicht von selbst mitgeht.
   * Mit Sitzung antwortet die Route in routes.ts.
   */
  app.get('/api/settings', (c, next) =>
    c.get('viaToken') ? c.json({ velocity: getSettings(ctx, c.get('user').id).velocity }) : next(),
  );

  app.get('/api/me', (c) => c.json({ account: account(c.get('user')) }));

  app.post('/api/logout', (c) => {
    destroySession(ctx, getCookie(c, SESSION_COOKIE));
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  const accountBody = z.object({
    name: z.string().max(80).optional(),
    avatar: z.string().max(8).optional(),
  });

  app.patch('/api/account', async (c) => {
    const parsed = accountBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: tx('index.invalidRequest') }, 400);
    const user = updateUser(ctx, c.get('user').id, {
      ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
      ...(parsed.data.avatar !== undefined ? { avatar: parsed.data.avatar } : {}),
    });
    return c.json({ account: user && account(user) });
  });

  const passwordBody = z.object({
    current: z.string().min(1).max(200),
    next: password,
  });

  app.post('/api/password', async (c) => {
    const parsed = passwordBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: first(parsed.error) }, 400);
    }
    if (!(await changePassword(ctx, c.get('user').id, parsed.data.current, parsed.data.next, getCookie(c, SESSION_COOKIE)))) {
      return c.json({ error: tx('index.currentPasswordIsWrong') }, 403);
    }
    return c.json({ ok: true });
  });

  const tokenBody = z.object({ name: z.string().min(1).max(80) });

  app.get('/api/tokens', (c) => c.json({ tokens: listTokens(ctx, c.get('user').id) }));

  app.post('/api/tokens', async (c) => {
    const parsed = tokenBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: tx('index.nameIsMissing') }, 400);
    return c.json(createToken(ctx, c.get('user').id, parsed.data.name), 201);
  });

  app.delete('/api/tokens/:id', (c) =>
    revokeToken(ctx, c.get('user').id, c.req.param('id')) ? c.json({ ok: true }) : c.json({ error: tx('index.notFound') }, 404),
  );

  /* ----------------------------------------------------------- Verwaltung */

  const adminOnly: MiddlewareHandler<{ Variables: { user: User } }> = async (c, next) =>
    c.get('user').admin ? next() : c.json({ error: tx('routes.onlyTheAdministrator') }, 403);

  // Betriebsdaten – nur für den Administrator, weil sie den Datenbankpfad verraten.
  app.get('/api/status', adminOnly, (c) => c.json(o.status ?? {}));

  app.get('/api/users', adminOnly, (c) => c.json({ users: listUsers(ctx) }));

  /** There is no mail server, so the administrator passes the link on. */
  app.post('/api/users/:id/reset', adminOnly, (c) => {
    const user = userById(ctx, c.req.param('id'));
    return user ? c.json({ token: createResetLink(ctx, user.id) }, 201) : c.json({ error: tx('index.notFound') }, 404);
  });

  app.route('/api', dataRoutes(ctx, bus, o.live ? { live: o.live } : {}));

  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  return app;
}
