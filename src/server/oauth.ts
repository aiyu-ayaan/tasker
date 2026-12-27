import { createHash, randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { oauthIdentities } from '../../db/schema.js';
import { createUser, hasPassword, providersOf, removeUser, userById, type User } from './auth.js';
import type { DbCtx } from './db.js';
import { getSetting, setSetting } from './settings.js';
import { tx } from '../shared/i18n/index.js';

/**
 * Signing in with an account elsewhere (authorization code with PKCE). The administrator sets
 * the providers up in the settings. What counts is the provider's own id of the person. An email
 * never joins two accounts by itself: nobody here has proven that theirs is really theirs.
 */

export const PROVIDERS = ['google', 'github', 'microsoft'] as const;
export type Provider = (typeof PROVIDERS)[number];
export const isProvider = (p: string): p is Provider => (PROVIDERS as readonly string[]).includes(p);

const ENDPOINTS: Record<Provider, { authorize: string; token: string; scope: string }> = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: 'openid email profile',
  },
  github: {
    authorize: 'https://github.com/login/oauth/authorize',
    token: 'https://github.com/login/oauth/access_token',
    scope: 'read:user user:email',
  },
  microsoft: {
    authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: 'openid email profile',
  },
};

/* ------------------------------------------------------------------ Set-up */

const key = (p: Provider, what: 'id' | 'secret'): string => `oauth.${p}.${what}`;
const config = (ctx: DbCtx, p: Provider): { id: string; secret: string } | null => {
  const [id, secret] = [getSetting(ctx, key(p, 'id')), getSetting(ctx, key(p, 'secret'))];
  return id && secret ? { id, secret } : null;
};

export const enabledProviders = (ctx: DbCtx): Provider[] => PROVIDERS.filter((p) => config(ctx, p));

/** For the administrator. The secret stays here; only whether there is one is told. */
export const listProviders = (ctx: DbCtx) =>
  PROVIDERS.map((p) => ({ provider: p, clientId: getSetting(ctx, key(p, 'id')) ?? '', hasSecret: !!getSetting(ctx, key(p, 'secret')) }));

/** An empty id turns the provider off; without a new secret the one there stays. */
export function setProvider(ctx: DbCtx, p: Provider, clientId: string, secret: string | undefined, origin: string): void {
  setSetting(ctx, key(p, 'id'), clientId);
  if (!clientId) setSetting(ctx, key(p, 'secret'), '');
  else if (secret) setSetting(ctx, key(p, 'secret'), secret);
  // Behind a proxy the server does not know its own address; the browser of the administrator does.
  setSetting(ctx, 'server.origin', origin);
}

const redirectUri = (ctx: DbCtx, p: Provider): string => `${getSetting(ctx, 'server.origin') ?? ''}/api/oauth/${p}/callback`;

/* -------------------------------------------------------------------- Flow */

/** Its message is for the person signing in. */
export class OAuthError extends Error {}

export type Identity = { provider: Provider; subject: string; email: string; name: string; picture?: string | null };
const random = (): string => randomBytes(32).toString('base64url');
export const challengeOf = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url');

/** What is asked for besides signing in, or instead: a place for backups in Google Drive, or writing to repositories. GitHub has no smaller right for private ones. */
export type Extra = 'drive' | 'repo';
const EXTRA: Record<Extra, string> = { drive: 'https://www.googleapis.com/auth/drive.file', repo: 'repo' };

/** Where the browser goes, and what has to be remembered until it is back. */
export function begin(ctx: DbCtx, p: Provider, extra: Extra | null = null): { url: string; state: string; verifier: string } {
  const c = config(ctx, p);
  if (!c) throw new OAuthError(tx('oauth.notSetUp'));
  const [state, verifier] = [random(), random()];
  const url = new URL(ENDPOINTS[p].authorize);
  url.search = new URLSearchParams({
    client_id: c.id,
    redirect_uri: redirectUri(ctx, p),
    response_type: 'code',
    scope: extra ? EXTRA[extra] : ENDPOINTS[p].scope,
    state,
    code_challenge: challengeOf(verifier),
    code_challenge_method: 'S256',
    // Only when somebody agrees anew does Google hand out a token that lasts.
    ...(extra === 'drive' ? { prompt: 'consent', access_type: 'offline' } : { prompt: 'select_account' }),
  }).toString();
  return { url: url.href, state, verifier };
}

async function ask(p: Provider, get: typeof fetch, url: string, init: RequestInit): Promise<any> {
  const res = await get(url, { ...init, signal: AbortSignal.timeout(15_000) });
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  if (!res.ok || !body || body.error) {
    console.error(`oauth ${p}: ${new URL(url).host} answered ${res.status}`, body?.error ?? '');
    throw new OAuthError(tx('oauth.failed'));
  }
  return body;
}

const tokens = (ctx: DbCtx, p: Provider, get: typeof fetch, what: Record<string, string>): Promise<any> => {
  const c = config(ctx, p);
  if (!c) throw new OAuthError(tx('oauth.notSetUp'));
  return ask(p, get, ENDPOINTS[p].token, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, ...what }).toString(),
  });
};
const redeemCode = (ctx: DbCtx, p: Provider, code: string, verifier: string, get: typeof fetch) =>
  tokens(ctx, p, get, { grant_type: 'authorization_code', code, redirect_uri: redirectUri(ctx, p), code_verifier: verifier });

/** The lasting token for Google Drive, after somebody has agreed. */
export async function driveGrant(ctx: DbCtx, code: string, verifier: string, get: typeof fetch = fetch): Promise<string> {
  const refresh = (await redeemCode(ctx, 'google', code, verifier, get)).refresh_token as unknown;
  if (typeof refresh !== 'string') throw new OAuthError(tx('oauth.failed'));
  return refresh;
}

/** One for the next hour. */
export const driveToken = async (ctx: DbCtx, refresh: string, get: typeof fetch): Promise<string> =>
  (await tokens(ctx, 'google', get, { grant_type: 'refresh_token', refresh_token: refresh })).access_token as string;

export type GithubGrant = { login: string; token: string };
/** What a token GitHub has given out is good for. */
export async function grantOf(token: string, scope: unknown, get: typeof fetch = fetch): Promise<GithubGrant> {
  // On the page of GitHub people can take away what was asked for.
  if (!String(scope ?? '').split(/[\s,]+/).includes('repo')) throw new OAuthError(tx('github.notAllowed'));
  const me = await ask('github', get, 'https://api.github.com/user', { headers: { accept: 'application/json', authorization: `Bearer ${token}`, 'user-agent': 'Tasker' } });
  if (typeof me.login !== 'string') throw new OAuthError(tx('oauth.failed'));
  return { login: me.login, token };
}

/** The token for somebody's repositories, after they have agreed. It lasts until they take it back. */
export async function repoGrant(ctx: DbCtx, code: string, verifier: string, get: typeof fetch = fetch): Promise<GithubGrant> {
  const { access_token: token, scope } = await redeemCode(ctx, 'github', code, verifier, get);
  if (typeof token !== 'string') throw new OAuthError(tx('oauth.failed'));
  return grantOf(token, scope, get);
}

/** Who came back. Asked over TLS directly from the provider, so no signature has to be checked. */
export async function identify(ctx: DbCtx, p: Provider, code: string, verifier: string, get: typeof fetch = fetch): Promise<Identity> {
  const token = await redeemCode(ctx, p, code, verifier, get);
  const headers = { accept: 'application/json', authorization: `Bearer ${token.access_token}`, 'user-agent': 'Tasker' };

  let who: { subject: unknown; email: unknown; name: unknown; picture?: unknown };
  if (p === 'github') {
    const [me, emails] = await Promise.all([
      ask(p, get, 'https://api.github.com/user', { headers }),
      ask(p, get, 'https://api.github.com/user/emails', { headers }),
    ]);
    const primary = (emails as { email: string; primary: boolean; verified: boolean }[]).find((e) => e.primary && e.verified);
    who = { subject: me.id, email: primary?.email, name: me.name || me.login };
  } else if (p === 'google') {
    const me = await ask(p, get, 'https://openidconnect.googleapis.com/v1/userinfo', { headers });
    who = { subject: me.sub, email: me.email_verified === true ? me.email : null, name: me.name, picture: me.picture };
  } else {
    const me = await ask(p, get, 'https://graph.microsoft.com/oidc/userinfo', { headers });
    who = { subject: me.sub, email: me.email, name: me.name };
  }
  if (!who.subject) throw new OAuthError(tx('oauth.failed'));
  if (typeof who.email !== 'string' || !who.email.includes('@')) throw new OAuthError(tx('oauth.noEmail'));
  return { provider: p, subject: String(who.subject), email: who.email, name: typeof who.name === 'string' ? who.name.slice(0, 80) : '', picture: typeof who.picture === 'string' ? who.picture.slice(0, 1000) : null };
}

/**
 * The person behind an identity. With `me`, somebody signed in, it is connected to them.
 * `null`: nobody here has it. Only the person knows whether they have an account already, perhaps
 * with another email, so none is made without asking (`remember`).
 */
export function personOf(ctx: DbCtx, who: Identity, me: User | null): User | null {
  return ctx.sqlite.transaction(() => {
    const row = ctx.db
      .select()
      .from(oauthIdentities)
      .where(and(eq(oauthIdentities.provider, who.provider), eq(oauthIdentities.subject, who.subject)))
      .get();
    if (row && who.picture) {
      ctx.db
        .update(oauthIdentities)
        .set({ picture: who.picture })
        .where(and(eq(oauthIdentities.provider, who.provider), eq(oauthIdentities.subject, who.subject)))
        .run();
    }
    if (!me) return row ? userById(ctx, row.userId) : null;
    if (row?.userId === me.id) return me;
    if (row) {
      if (!madeByAccident(ctx, row.userId)) throw new OAuthError(tx('oauth.usedByOther'));
      removeUser(ctx, row.userId, me.id);
    }
    connect(ctx, who, me);
    return me;
  })();
}

const connect = (ctx: DbCtx, who: Identity, user: User): void =>
  void ctx.db.insert(oauthIdentities).values({ provider: who.provider, subject: who.subject, email: who.email, picture: who.picture ?? null, userId: user.id }).run();

/** Makes an account that is signed in to with this identity. */
export async function createWith(ctx: DbCtx, who: Identity): Promise<User> {
  const user = await createUser(ctx, { email: who.email, name: who.name, password: null });
  connect(ctx, who, user);
  return user;
}

/**
 * An account that came to be because somebody signed in elsewhere with another email than here:
 * nothing is in it, nothing is shared with it, and this identity is the only way into it.
 */
const madeByAccident = (ctx: DbCtx, id: string): boolean =>
  !hasPassword(ctx, id) &&
  !userById(ctx, id)?.admin &&
  providersOf(ctx, id).length === 1 &&
  !['resource_owner', 'share_member', 'api_token', 'password_reset'].some((t) => ctx.sqlite.prepare(`SELECT 1 FROM ${t} WHERE user_id = ?`).get(id));

/** What somebody is connected with, by the address it had then. */
export const connectionsOf = (ctx: DbCtx, userId: string): { provider: string; email: string; picture: boolean }[] =>
  ctx.db
    .select()
    .from(oauthIdentities)
    .where(eq(oauthIdentities.userId, userId))
    .all()
    .map((r) => ({ provider: r.provider, email: r.email, picture: !!pictureAt(r) }));

/** The address of the picture somebody has there. shortcut: none from Microsoft, which hands it out only to apps that may read the whole profile. */
const pictureAt = (r: { provider: string; subject: string; picture: string | null }): string | null =>
  r.provider === 'github' && /^\d+$/.test(r.subject) ? `https://avatars.githubusercontent.com/u/${r.subject}?s=256` : (r.picture?.replace(/=s\d+-c$/, '=s256-c') ?? null);

export function pictureOf(ctx: DbCtx, userId: string, p: Provider): string | null {
  const rows = ctx.db.select().from(oauthIdentities).where(and(eq(oauthIdentities.userId, userId), eq(oauthIdentities.provider, p))).all();
  return rows.map(pictureAt).find((x) => x) ?? null;
}

/** `false`: it is the only way into this account. */
export function disconnect(ctx: DbCtx, userId: string, p: Provider): boolean {
  if (!hasPassword(ctx, userId) && providersOf(ctx, userId).every((other) => other === p)) return false;
  ctx.db.delete(oauthIdentities).where(and(eq(oauthIdentities.userId, userId), eq(oauthIdentities.provider, p))).run();
  return true;
}

/* ----------------------------------------------- Known there, but not here */

/** Whoever signed in there and has yet to say to which account here that belongs. */
const PENDING_MS = 10 * 60_000;
const pending = new Map<string, { who: Identity; until: number }>();

export function remember(who: Identity): string {
  const now = Date.now();
  for (const [k, p] of pending) if (p.until < now) pending.delete(k);
  const token = random();
  pending.set(token, { who, until: now + PENDING_MS });
  return token;
}

export const remembered = (token: string | undefined): Identity | null => {
  const p = token ? pending.get(token) : undefined;
  return p && p.until >= Date.now() ? p.who : null;
};

export const forget = (token: string | undefined): void => void (token && pending.delete(token));

/* -------------------------------------------------------------------- Apps */

/**
 * The desktop and Android apps sign in through the system's browser (RFC 8252): the browser hands
 * a code to the app on the same device, and only who began with the matching secret can use it.
 */
const GRANT_MS = 2 * 60_000;
/** Who somebody is, or what they allow. */
type Granted = { who: Identity } | { github: GithubGrant };
const grants = new Map<string, { what: Granted; challenge: string; until: number }>();

export const isAppRedirect = (to: string): boolean => /^http:\/\/127\.0\.0\.1:\d{2,5}\/$/.test(to) || to === 'web+tasker:oauth';

export function grant(what: Granted, challenge: string): string {
  const now = Date.now();
  for (const [k, g] of grants) if (g.until < now) grants.delete(k);
  const code = random();
  grants.set(code, { what, challenge, until: now + GRANT_MS });
  return code;
}

export function redeem(code: string, verifier: string): Granted | null {
  const g = grants.get(code);
  grants.delete(code);
  return g && g.until >= Date.now() && challengeOf(verifier) === g.challenge ? g.what : null;
}
