import { createHash, timingSafeEqual } from 'node:crypto';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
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
  emailInUse,
  hasPassword,
  handOver,
  listUsers,
  loginLocked,
  mayManage,
  removeUser,
  resetPassword,
  serverOwner,
  sessionUser,
  setAdmin,
  signupLocked,
  updateUser,
  userById,
  type User,
} from './auth.js';
import { GUEST_ROUTES, claimUnowned } from './access.js';
import { profileOf } from './profile.js';
import type { DbCtx } from './db.js';
import { PRODUCTION } from './env.js';
import type { EventBus } from './events.js';
import { CLIENT_HEADER } from '../shared/events.js';
import type { Live } from './live.js';
import { apiFor, handleBridge, handleMcp } from './mcp.js';
import {
  OAuthError,
  PROVIDERS,
  begin,
  connectionsOf,
  createWith,
  disconnect,
  driveGrant,
  enabledProviders,
  forget,
  grant,
  identify,
  isAppRedirect,
  isProvider,
  listProviders,
  personOf,
  redeem,
  repoGrant,
  remember,
  remembered,
  setProvider,
  type Identity,
  pictureOf,
} from './oauth.js';
import { AvatarError, MAX_AVATAR, avatarBytes, fetchAvatar, setAvatar } from './avatars.js';
import { dataRoutes } from './routes.js';
import { aiAdminRoutes } from './aiAdmin.js';
import type { Backups } from './backup.js';
import { backupRoutes } from './backupAdmin.js';
import { healthOf } from './health.js';
import type { GithubSyncs } from './github.js';
import { githubAdminRoutes, githubRoutes } from './githubRoutes.js';
import { answerDwell, dwellAdmin, dwellFor, dwellOrigin, dwellToken, setDwell } from './dwell.js';
import { dwellAdminBody, dwellBody } from '../shared/dwell.js';
import { getSetting, getSettings, setSetting } from './settings.js';
import { createToken, listTokens, revokeToken, tokenOf } from './tokens.js';
import { agentSettings, changeAgent, decide, setDefaultCaps, type Agent } from './agents.js';
import { agentDecisionBody, agentDefaultBody, agentPatchBody, capsBody } from '../shared/agents.js';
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

/** Everything under `/api` and `/mcp`: sign-in, accounts and, behind them, the data routes. */
export function buildApp(
  ctx: DbCtx,
  bus: EventBus,
  o: {
    /** Whether anyone may create an account, as long as the administrator has not decided it in the settings. */
    signup?: boolean;
    /** For tests: how the sign-in providers and those of the AI are asked. */
    fetch?: typeof fetch;
    /** The address of the connection; tests have none. */
    address?: (c: Context) => string | undefined;
    status?: Record<string, unknown>;
    live?: Live;
    backups?: Backups;
    github?: GithubSyncs;
    /** The desktop app runs this for one person and signs them in with this key. */
    localKey?: string;
  } = {},
) {
  /** What the client learns about the signed-in person. */
  const account = (u: User) => ({ id: u.id, email: u.email, name: u.name, avatar: u.avatar, admin: u.admin, owner: u.owner, ...(o.localKey ? { local: true } : {}) });

  /** The first person always may: somebody has to set the server up. */
  const signupOpen = (): boolean => {
    const chosen = getSetting(ctx, 'server.signup');
    if (o.localKey) return false;
    return !serverOwner(ctx) || (chosen === null ? (o.signup ?? true) : chosen === '1');
  };
  const app = new Hono<{ Variables: { viaToken: boolean; user: User; agent: Agent | null } }>();

  // Only text that is sent whole: it leaves the event stream, the answers of the AI, parts of a video, pictures and
  // downloads as they are. A stream would be held back, and the others are packed already.
  app.use('*', compress());

  /**
   * Sicherheits-Header für alles. Die CSP ist das Netz unter der Beschreibung:
   * die kommt auch von außen (MCP, Token, Import) und wird als HTML gezeigt.
   * Freigegeben ist nur, was die Oberfläche braucht – Google Fonts, dazu esm.sh,
   * von wo Excalidraw Schriften nachlädt, die nicht im Bündel liegen, und die
   * GitHub-API für neue Versionen. Für dessen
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
        connectSrc: ["'self'", 'data:', 'blob:', 'https://esm.sh', 'https://api.github.com', () => dwellOrigin(ctx) ?? ''],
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
  const large = bodyLimit({ maxSize: 64 * 1024 * 1024 });
  // A backup that the owner brings back has no limit; it goes straight to the disk.
  app.use('/api/*', (c, next) => (c.req.path === '/api/admin/backup/upload' ? next() : large(c, next)));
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

  app.get('/api/local', (c) => {
    const digest = (text: string): Buffer => createHash('sha256').update(text).digest();
    const user = o.localKey && timingSafeEqual(digest(c.req.query('key') ?? ''), digest(o.localKey)) ? serverOwner(ctx) : null;
    if (!user) return c.json({ error: tx('index.notFound') }, 404);
    signIn(c, user, true);
    return c.redirect('/');
  });

  const password = z.string().min(8, tx('index.atLeast8Characters')).max(200);
  const first = (e: z.ZodError): string => e.issues[0]?.message ?? tx('index.invalidRequest');

  app.get('/api/signup', (c) => {
    const who = remembered(getCookie(c, PENDING_COOKIE));
    return c.json({
      open: signupOpen(),
      setup: !serverOwner(ctx),
      providers: enabledProviders(ctx),
      pending: who && { provider: who.provider, email: who.email, taken: emailInUse(ctx, who.email) },
    });
  });

  const signupBody = z.object({
    email: z.string().trim().max(200).pipe(z.email(tx('index.notAnEmail'))),
    name: z.string().max(80).default(''),
    password,
  });

  app.post('/api/signup', small, async (c) => {
    if (!signupOpen()) return c.json({ error: tx('index.signupClosed') }, 403);
    const parsed = signupBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: first(parsed.error) }, 400);
    const locked = signupLocked(clientOf(c));
    if (locked) return c.json({ error: tx('index.tooManyAttemptsPleaseTry', Math.ceil(locked / 60)) }, 429);
    try {
      const user = await createUser(ctx, parsed.data);
      if (user.owner) claimUnowned(ctx, user.id);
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

  /** Whoever knows the address may see the picture: guests of a shared page see who else is there. */
  app.get('/api/avatars/:id', (c) => {
    const p = avatarBytes(ctx, c.req.param('id'));
    if (!p) return c.json({ error: tx('index.notFound') }, 404);
    return c.body(new Uint8Array(p.bytes), 200, { 'Content-Type': p.mime, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
  });

  /* ------------------------------------------- Signing in with an account elsewhere */

  const OAUTH_COOKIE = 'tasker_oauth';
  const PENDING_COOKIE = 'tasker_oauth_pending';
  const oauthCookie = z.object({
    provider: z.string(),
    state: z.string(),
    verifier: z.string(),
    link: z.boolean(),
    admin: z.boolean(),
    /** The place for backups that is being connected. */
    drive: z.string().nullable(),
    /** Allowing Tasker to write to repositories. */
    repo: z.boolean(),
    app: z.object({ to: z.string(), challenge: z.string() }).nullable(),
  });
  const oauthCookieOptions = {
    httpOnly: true,
    sameSite: 'Lax',
    secure: PRODUCTION && process.env.TASKER_INSECURE_COOKIE !== '1',
    path: '/api/oauth',
  } as const;
  const oauthFailed = (c: Context, message: string, to: '/' | '/admin' = '/', about = 'oauth') => c.redirect(`${to}#${about}-error=${encodeURIComponent(message)}`);
  const pendingCookieOptions = { ...oauthCookieOptions, path: '/api' } as const;
  /** Nobody here has this identity: the sign-in page asks whose it is. */
  const askWhose = (c: Context, who: Identity): void => setCookie(c, PENDING_COOKIE, remember(who), { ...pendingCookieOptions, maxAge: 600 });
  const answered = (c: Context): void => {
    forget(getCookie(c, PENDING_COOKIE));
    deleteCookie(c, PENDING_COOKIE, pendingCookieOptions);
  };

  /** `link`: connect it to whoever is signed in, and `admin`: go back to the admin panel then. `app` and `challenge`: an app waits for the answer. */
  app.get('/api/oauth/:provider', (c) => {
    const p = c.req.param('provider');
    const { link, admin, drive, repo, app: to, challenge = '' } = c.req.query();
    if (!isProvider(p) || (drive && p !== 'google') || (repo && (p !== 'github' || !o.github?.on())) || (to !== undefined && !(isAppRedirect(to) && /^[\w-]{43}$/.test(challenge)))) {
      return c.json({ error: tx('index.notFound') }, 404);
    }
    try {
      const { url, state, verifier } = begin(ctx, p, drive ? 'drive' : repo ? 'repo' : null);
      const kept: z.infer<typeof oauthCookie> = { provider: p, state, verifier, link: link === '1', admin: admin === '1', drive: drive ?? null, repo: !!repo, app: to ? { to, challenge } : null };
      setCookie(c, OAUTH_COOKIE, Buffer.from(JSON.stringify(kept)).toString('base64url'), { ...oauthCookieOptions, maxAge: 600 });
      return c.redirect(url);
    } catch (e) {
      if (e instanceof OAuthError) return drive ? oauthFailed(c, e.message, '/admin', 'backup') : oauthFailed(c, e.message, admin === '1' ? '/admin' : '/');
      throw e;
    }
  });

  app.get('/api/oauth/:provider/callback', async (c) => {
    let kept: z.infer<typeof oauthCookie> | null = null;
    try {
      kept = oauthCookie.parse(JSON.parse(Buffer.from(getCookie(c, OAUTH_COOKIE) ?? '', 'base64url').toString()));
    } catch {
      /* Another browser, or too late. */
    }
    deleteCookie(c, OAUTH_COOKIE, oauthCookieOptions);
    try {
      const p = c.req.param('provider');
      const { code, state } = c.req.query();
      if (!isProvider(p) || !kept || kept.provider !== p || state !== kept.state || !code) throw new OAuthError(tx('oauth.failed'));
      if (kept.drive) {
        if (!sessionUser(ctx, getCookie(c, SESSION_COOKIE))?.admin) throw new OAuthError(tx('routes.onlyTheAdministrator'));
        o.backups?.connectDrive(kept.drive, await driveGrant(ctx, code, kept.verifier, o.fetch));
        return c.redirect('/admin#backup-linked');
      }
      if (kept.repo) {
        const github = await repoGrant(ctx, code, kept.verifier, o.fetch);
        if (kept.app) return c.redirect(`${kept.app.to}?code=${grant({ github }, kept.app.challenge)}`);
        const me = sessionUser(ctx, getCookie(c, SESSION_COOKIE));
        if (!me || !o.github?.on()) throw new OAuthError(tx('index.notSignedIn'));
        o.github.connect(me.id, github);
        return c.redirect('/#github-connected');
      }
      const who = await identify(ctx, p, code, kept.verifier, o.fetch);
      if (kept.app) return c.redirect(`${kept.app.to}?code=${grant({ who }, kept.app.challenge)}`);
      const me = kept.link ? sessionUser(ctx, getCookie(c, SESSION_COOKIE)) : null;
      if (kept.link && !me) throw new OAuthError(tx('index.notSignedIn'));
      const user = personOf(ctx, who, me);
      if (!user) askWhose(c, who);
      else if (!me) signIn(c, user, true);
      return c.redirect(me ? `/${kept.admin ? 'admin' : ''}#oauth-linked=${p}` : '/');
    } catch (e) {
      const known = e instanceof OAuthError;
      if (!known) console.error('oauth:', e);
      const text = known ? e.message : tx('oauth.failed');
      return kept?.drive ? oauthFailed(c, text, '/admin', 'backup') : oauthFailed(c, text, kept?.admin ? '/admin' : '/');
    }
  });

  /** An app brings the code from the browser and its own secret, and gets a session or, signed in, the connection. */
  const exchangeBody = z.object({ code: z.string().max(100), verifier: z.string().max(200), link: z.boolean().default(false) });
  app.post('/api/oauth/exchange', small, async (c) => {
    const body = exchangeBody.safeParse(await c.req.json().catch(() => null));
    const what = body.success ? redeem(body.data.code, body.data.verifier) : null;
    if (!body.success || !what) return c.json({ error: tx('oauth.failed') }, 400);
    const me = body.data.link ? sessionUser(ctx, getCookie(c, SESSION_COOKIE)) : null;
    if (body.data.link && !me) return c.json({ error: tx('index.notSignedIn') }, 401);
    if ('github' in what) {
      if (!me || !o.github?.on()) return c.json({ error: tx('oauth.failed') }, 400);
      o.github.connect(me.id, what.github);
      return c.json({ account: account(me) });
    }
    const { who } = what;
    try {
      const user = personOf(ctx, who, me);
      if (!user) askWhose(c, who);
      else if (!me) signIn(c, user, true);
      return c.json({ account: user && account(user) });
    } catch (e) {
      if (e instanceof OAuthError) return c.json({ error: e.message }, 400);
      throw e;
    }
  });

  /** Whoever just signed in elsewhere has an account here: its password proves it, whatever its email is. */
  app.post('/api/oauth/connect', small, async (c) => {
    const client = clientOf(c);
    const locked = loginLocked(client);
    if (locked) return c.json({ error: tx('index.tooManyAttemptsPleaseTry', Math.ceil(locked / 60)) }, 429);
    const body = loginBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: tx('index.invalidRequest') }, 400);
    const token = getCookie(c, PENDING_COOKIE);
    if (!remembered(token)) return c.json({ error: tx('oauth.tooLate') }, 410);
    const user = await checkPassword(ctx, body.data.email, body.data.password, client);
    if (!user) return c.json({ error: tx('index.wrongEmailOrPassword') }, 401);
    const who = remembered(token);
    if (!who) return c.json({ error: tx('oauth.tooLate') }, 410);
    try {
      personOf(ctx, who, user);
    } catch (e) {
      if (e instanceof OAuthError) return c.json({ error: e.message }, 409);
      throw e;
    }
    answered(c);
    signIn(c, user, body.data.keepSignedIn);
    return c.json({ account: account(user) });
  });

  app.post('/api/oauth/create', small, async (c) => {
    const who = remembered(getCookie(c, PENDING_COOKIE));
    if (!who) return c.json({ error: tx('oauth.tooLate') }, 410);
    if (!signupOpen()) return c.json({ error: tx('index.signupClosed') }, 403);
    // Used up before anything is awaited, so that two clicks do not make two accounts.
    answered(c);
    try {
      const user = personOf(ctx, who, null) ?? (await createWith(ctx, who));
      signIn(c, user, true);
      return c.json({ account: account(user) }, 201);
    } catch (e) {
      if (e instanceof EmailTaken) return c.json({ error: e.message }, 409);
      throw e;
    }
  });

  app.post('/api/oauth/cancel', small, (c) => {
    answered(c);
    return c.json({ ok: true });
  });

  /* ------------------------------------------------------------------- MCP */

  /** The address the caller used, for links in answers to them. */
  const originOf = (c: Context): string => {
    const url = new URL(c.req.url);
    const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim();
    return `${proto === 'https' || proto === 'http' ? proto : url.protocol.slice(0, -1)}://${url.host}`;
  };

  const data = dataRoutes(ctx, bus, { ...(o.live ? { live: o.live } : {}), aiFetch: o.fetch });

  /**
   * Für Claude Code und andere MCP-Clients. Statt der Sitzung gilt hier ein
   * Zugangs-Token aus dem Profil, als `Authorization: Bearer tsk_…`.
   */
  app.use('/mcp/*', bodyLimit({ maxSize: 64 * 1024 * 1024 }));
  app.on(['GET', 'POST', 'PATCH', 'PUT', 'DELETE'], ['/mcp', '/mcp/api/*'], async (c) => {
    const came = tokenOf(ctx, c.req.header('authorization'));
    if (!came) {
      return c.json({ error: tx('index.invalidOrMissingToken') }, 401, {
        'WWW-Authenticate': 'Bearer realm="tasker"',
      });
    }
    const { user, tokenId } = came;
    const agent = { tokenId, origin: originOf(c) };
    if (c.req.path !== '/mcp') return handleBridge(data, user, c.req.raw, agent);
    return handleMcp(ctx, user, apiFor(data, user, agent), c.req.raw, agent);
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
   *   Web-App, mit Sitzung. Files and images, for agents with a shell (`curl`).
   * - PATCH: nur Aufgaben und Milestones, und davon nur die Felder aus
   *   `TOKEN_PATCH_FIELDS` (geprüft in routes.ts).
   * - DELETE: nur über den Eingang Angelegtes, solange es unberührt ist.
   */
  const TOKEN_ROUTES: Record<string, RegExp> = {
    GET: /^\/api\/(bootstrap|events|settings|zeichnungsbild|(bilder|files)\/[^/]+)$/,
    POST: /^\/api\/(move|intake\/task|godot\/status|files|bilder)$/,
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
    const came = session || !forToken ? null : tokenOf(ctx, c.req.header('authorization'));
    const user = session ?? came?.user;
    if (user) {
      c.set('user', user);
      c.set('viaToken', !session);
      c.set('agent', came && { tokenId: came.tokenId, origin: originOf(c) });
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
  /** `tz`: the time zone of the person, which decides what a day is. */
  app.get('/api/profile', (c) => c.json(profileOf(ctx, c.get('user'), c.req.query('tz'), !!o.localKey)));

  const connections = (user: User) => ({ connected: connectionsOf(ctx, user.id), available: enabledProviders(ctx), password: hasPassword(ctx, user.id) });
  app.get('/api/connections', (c) => c.json(connections(c.get('user'))));
  app.delete('/api/connections/:provider', (c) => {
    const p = c.req.param('provider');
    if (!isProvider(p)) return c.json({ error: tx('index.notFound') }, 404);
    if (!disconnect(ctx, c.get('user').id, p)) return c.json({ error: tx('oauth.lastWayIn') }, 409);
    return c.json(connections(c.get('user')));
  });

  app.post('/api/logout', (c) => {
    destroySession(ctx, getCookie(c, SESSION_COOKIE));
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ ok: true });
  });

  const accountBody = z.object({
    name: z.string().max(80).optional(),
    avatar: z.string().max(200).optional(),
  });

  app.patch('/api/account', async (c) => {
    const parsed = accountBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: tx('index.invalidRequest') }, 400);
    // A picture comes by the routes below; sending back the one that is there changes nothing.
    if (parsed.data.avatar === c.get('user').avatar) delete parsed.data.avatar;
    if (parsed.data.avatar && parsed.data.avatar.length > 8) return c.json({ error: tx('index.invalidRequest') }, 400);
    const user = updateUser(ctx, c.get('user').id, {
      ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
      ...(parsed.data.avatar !== undefined ? { avatar: parsed.data.avatar } : {}),
    });
    return c.json({ account: user && account(user) });
  });

  const pictured = async (c: Context, bytes: () => Promise<Buffer>): Promise<Response> => {
    try {
      const user = setAvatar(ctx, c.get('user').id, await bytes());
      return c.json({ account: user && account(user) });
    } catch (e) {
      if (e instanceof AvatarError) return c.json({ error: e.message }, 400);
      throw e;
    }
  };
  app.put('/api/account/picture', bodyLimit({ maxSize: MAX_AVATAR }), (c) => pictured(c, async () => Buffer.from(await c.req.arrayBuffer())));
  /** Takes over the picture somebody has at a provider they are connected with. */
  app.post('/api/account/picture/:provider', (c) =>
    pictured(c, async () => {
      const p = c.req.param('provider');
      const at = isProvider(p) ? pictureOf(ctx, c.get('user').id, p) : null;
      if (!at) throw new AvatarError(tx('avatar.notThere'));
      return fetchAvatar(at, o.fetch);
    }),
  );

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

  const tokenBody = z.object({ name: z.string().min(1).max(80), access: capsBody.nullable().optional() });

  app.get('/api/tokens', (c) => c.json({ tokens: listTokens(ctx, c.get('user').id) }));

  app.post('/api/tokens', async (c) => {
    const parsed = tokenBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: tx('index.nameIsMissing') }, 400);
    return c.json(createToken(ctx, c.get('user').id, parsed.data.name, parsed.data.access), 201);
  });

  app.delete('/api/tokens/:id', (c) =>
    revokeToken(ctx, c.get('user').id, c.req.param('id')) ? c.json({ ok: true }) : c.json({ error: tx('index.notFound') }, 404),
  );

  /* Usage data and feedback. Never with a token, as below. */

  app.get('/api/dwell/token', (c) => c.json({ token: dwellToken(ctx, c.get('user').id) }));
  app.patch('/api/dwell', async (c) => {
    const parsed = dwellBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: tx('index.invalidRequest') }, 400);
    const { id } = c.get('user') as User;
    answerDwell(ctx, id, parsed.data);
    // A no counts at once on every device of the person that is open.
    bus.publish({ type: 'dwell' }, c.req.header(CLIENT_HEADER) ?? null, { user: id });
    return c.json(dwellFor(ctx, id));
  });

  /* What the agents behind the tokens may do. Never with a token: `TOKEN_ROUTES` does not name these. */

  const agentsChanged = (c: Context, ok: boolean): Response => {
    if (!ok) return c.json({ error: tx('index.notFound') }, 404);
    const { id } = c.get('user') as User;
    bus.publish({ type: 'agents' }, c.req.header(CLIENT_HEADER) ?? null, { user: id });
    return c.json(agentSettings(ctx, id));
  };
  app.get('/api/agents', (c) => c.json(agentSettings(ctx, c.get('user').id)));
  app.patch('/api/agents', async (c) => {
    const parsed = agentDefaultBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: tx('index.invalidRequest') }, 400);
    setDefaultCaps(ctx, c.get('user').id, parsed.data.default);
    return agentsChanged(c, true);
  });
  app.patch('/api/agents/:id', async (c) => {
    const parsed = agentPatchBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: tx('index.invalidRequest') }, 400);
    return agentsChanged(c, changeAgent(ctx, c.get('user').id, c.req.param('id'), parsed.data));
  });
  app.post('/api/agents/requests/:id', async (c) => {
    const parsed = agentDecisionBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: tx('index.invalidRequest') }, 400);
    return agentsChanged(c, decide(ctx, c.get('user').id, c.req.param('id'), parsed.data));
  });

  if (o.github) app.route('/api/github', githubRoutes(ctx, o.github));

  /* ----------------------------------------------------------- Verwaltung */

  const adminOnly: MiddlewareHandler<{ Variables: { user: User } }> = async (c, next) =>
    c.get('user').admin ? next() : c.json({ error: tx('routes.onlyTheAdministrator') }, 403);

  // Betriebsdaten – nur für den Administrator, weil sie den Datenbankpfad verraten.
  app.get('/api/status', adminOnly, (c) => c.json(o.status ?? {}));

  app.get('/api/users', adminOnly, (c) => c.json({ users: listUsers(ctx) }));

  /** Lets somebody in while sign-up is closed: an account and a link to set its password. */
  const newUserBody = signupBody.omit({ password: true });
  app.post('/api/users', adminOnly, async (c) => {
    const parsed = newUserBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: first(parsed.error) }, 400);
    try {
      const user = await createUser(ctx, { ...parsed.data, password: null });
      return c.json({ id: user.id, token: createResetLink(ctx, user.id) }, 201);
    } catch (e) {
      if (e instanceof EmailTaken) return c.json({ error: e.message }, 409);
      throw e;
    }
  });

  const ownerOnly: MiddlewareHandler<{ Variables: { user: User } }> = async (c, next) =>
    c.get('user').owner ? next() : c.json({ error: tx('users.onlyTheOwner') }, 403);

  app.patch('/api/users/:id', adminOnly, ownerOnly, async (c) => {
    const parsed = z.object({ admin: z.boolean() }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: tx('index.invalidRequest') }, 400);
    const other = userById(ctx, c.req.param('id'));
    if (!other) return c.json({ error: tx('index.notFound') }, 404);
    if (other.owner) return c.json({ error: tx('users.ownerStays') }, 409);
    setAdmin(ctx, other.id, parsed.data.admin);
    return c.json({ ok: true });
  });

  /** Gives the server to somebody else, confirmed with the password: a session left open must not be enough. */
  app.post('/api/server/owner', adminOnly, ownerOnly, small, async (c) => {
    const parsed = z.object({ id: z.string().max(64), password: z.string().min(1).max(200) }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: tx('index.invalidRequest') }, 400);
    const client = clientOf(c);
    const locked = loginLocked(client);
    if (locked) return c.json({ error: tx('index.tooManyAttemptsPleaseTry', Math.ceil(locked / 60)) }, 429);
    const other = userById(ctx, parsed.data.id);
    if (!other || other.owner) return c.json({ error: tx('index.notFound') }, 404);
    const me = await checkPassword(ctx, c.get('user').email, parsed.data.password, client);
    if (!me) return c.json({ error: tx('index.currentPasswordIsWrong') }, 403);
    // Checking took a moment, in which it could have been given away already.
    if (!me.owner || !userById(ctx, other.id)) return c.json({ error: tx('index.invalidRequest') }, 409);
    handOver(ctx, other.id);
    return c.json({ ok: true });
  });

  /** The projects of a removed person go to the administrator who removes them. */
  app.delete('/api/users/:id', adminOnly, (c) => {
    const [id, me] = [c.req.param('id'), c.get('user').id];
    if (id === me) return c.json({ error: tx('users.notYourself') }, 409);
    const other = userById(ctx, id);
    if (!other) return c.json({ error: tx('index.notFound') }, 404);
    if (!mayManage(c.get('user'), other)) return c.json({ error: tx('users.onlyTheOwner') }, 403);
    removeUser(ctx, id, me);
    bus.publish({ type: 'access' }, null, { projects: [], people: [id, me] });
    return c.json({ ok: true });
  });

  const serverInfo = () => ({ signup: signupOpen(), providers: listProviders(ctx) });
  app.get('/api/server', adminOnly, (c) => c.json(serverInfo()));

  const serverBody = z.object({
    signup: z.boolean().optional(),
    provider: z
      .object({
        name: z.enum(PROVIDERS),
        clientId: z.string().trim().max(300),
        clientSecret: z.string().trim().max(500).optional(),
        /** The address people use in the browser; the provider sends them back there. */
        origin: z.url({ protocol: /^https?$/ }).transform((u) => new URL(u).origin),
      })
      .optional(),
  });
  app.patch('/api/server', adminOnly, async (c) => {
    const parsed = serverBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: first(parsed.error) }, 400);
    const { signup, provider } = parsed.data;
    if (signup !== undefined) setSetting(ctx, 'server.signup', signup ? '1' : '0');
    if (provider) setProvider(ctx, provider.name, provider.clientId, provider.clientSecret, provider.origin);
    return c.json(serverInfo());
  });

  /** There is no mail server, so the administrator passes the link on. */
  app.post('/api/users/:id/reset', adminOnly, (c) => {
    const [me, user] = [c.get('user'), userById(ctx, c.req.param('id'))];
    if (!user) return c.json({ error: tx('index.notFound') }, 404);
    if (user.id !== me.id && !mayManage(me, user)) return c.json({ error: tx('users.onlyTheOwner') }, 403);
    return c.json({ token: createResetLink(ctx, user.id) }, 201);
  });

  app.use('/api/admin/*', adminOnly);
  app.get('/api/admin/health', async (c) => c.json(await healthOf(ctx, { live: o.live, backups: o.backups })));
  if (o.github) app.route('/api/admin/github', githubAdminRoutes(o.github));
  app.get('/api/admin/dwell', (c) => c.json(dwellAdmin(ctx)));
  app.patch('/api/admin/dwell', async (c) => {
    const parsed = dwellAdminBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: tx(parsed.error.issues.some((i) => i.path[0] === 'url') ? 'admin.dwellAddressWrong' : 'index.invalidRequest') }, 400);
    const states = (): [string, string][] =>
      (ctx.sqlite.prepare('SELECT id FROM user').pluck().all() as string[]).map((id) => [id, JSON.stringify(dwellFor(ctx, id))]);
    const before = new Map(states());
    setDwell(ctx, parsed.data);
    // Open devices stop or start at once: "off" by the administrator is off for everybody.
    const people = states().filter(([id, now]) => before.get(id) !== now).map(([id]) => id);
    if (people.length) bus.publish({ type: 'reload', reason: '' }, null, { projects: [], people });
    return c.json(dwellAdmin(ctx));
  });
  app.route('/api/admin/ai', aiAdminRoutes(ctx, bus, { fetch: o.fetch }));
  if (o.backups) {
    const owner = async (c: Context, password: string | null): Promise<Response | null> => {
      const me = c.get('user') as User;
      if (!me.owner) return c.json({ error: tx('users.onlyTheOwner') }, 403);
      if (password === null) return null;
      const client = clientOf(c);
      const locked = loginLocked(client);
      if (locked) return c.json({ error: tx('index.tooManyAttemptsPleaseTry', Math.ceil(locked / 60)) }, 429);
      return (await checkPassword(ctx, me.email, password, client)) ? null : c.json({ error: tx('index.currentPasswordIsWrong') }, 403);
    };
    app.route('/api/admin/backup', backupRoutes(o.backups, owner));
  }

  app.route('/api', data);

  app.all('/api/*', (c) => c.json({ error: tx('app.notFound') }, 404));

  return app;
}
