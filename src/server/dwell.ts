import { createHmac } from 'node:crypto';
import type { DwellAdmin, DwellState } from '../shared/dwell.js';
import type { DbCtx } from './db.js';
import { openSecret, sealSecret } from './secrets.js';
import { getSetting, setSetting } from './settings.js';

/** Who has only just come is not asked for an opinion yet. */
const NEW_MS = 3 * 86_400_000;
const TOKEN_S = 3600;
const SIGN_KEY = 'dwell.signKey';

const own = (userId: string, what: 'agreed' | 'feedbackAsked'): string => `user.${userId}.dwell.${what}`;

/** What `/admin` leaves empty can come from the environment. */
const env = (name: string): string => process.env[name]?.trim() ?? '';
/** `pnpm dev` sets this: a database with the live setup (a restore, a copy) must not send into the live Dwell app. */
const pinned = (): boolean => env('DWELL_ENV_WINS') === '1' && !!env('DWELL_URL') && !!env('DWELL_APP_KEY');
const signKey = (ctx: DbCtx): string | null => {
  const sealed = pinned() ? null : getSetting(ctx, SIGN_KEY);
  return sealed ? openSecret(ctx, SIGN_KEY, sealed) : env('DWELL_SIGN_KEY') || null;
};

export const dwellAdmin = (ctx: DbCtx): DwellAdmin => ({
  url: pinned() ? env('DWELL_URL') : getSetting(ctx, 'dwell.url') || env('DWELL_URL'),
  appKey: pinned() ? env('DWELL_APP_KEY') : getSetting(ctx, 'dwell.appKey') || env('DWELL_APP_KEY'),
  analytics: getSetting(ctx, 'dwell.analytics') !== '0',
  feedback: getSetting(ctx, 'dwell.feedback') !== '0',
  // Of the key only whether there is one: it does not leave the server again.
  hasSignKey: !!signKey(ctx),
});

export function setDwell(ctx: DbCtx, patch: { url?: string | undefined; appKey?: string | undefined; analytics?: boolean | undefined; feedback?: boolean | undefined; signKey?: string | null | undefined }): void {
  if (patch.url !== undefined) setSetting(ctx, 'dwell.url', patch.url);
  if (patch.appKey !== undefined) setSetting(ctx, 'dwell.appKey', patch.appKey);
  if (patch.analytics !== undefined) setSetting(ctx, 'dwell.analytics', patch.analytics ? '1' : '0');
  if (patch.feedback !== undefined) setSetting(ctx, 'dwell.feedback', patch.feedback ? '1' : '0');
  if (patch.signKey !== undefined) setSetting(ctx, SIGN_KEY, patch.signKey ? sealSecret(ctx, SIGN_KEY, patch.signKey) : '');
}

/** `null` until an administrator has set it up. */
export function dwellFor(ctx: DbCtx, userId: string): DwellState | null {
  const { url, appKey, analytics, feedback, hasSignKey } = dwellAdmin(ctx);
  if (!url || !appKey || (!analytics && !feedback)) return null;
  const agreed = getSetting(ctx, own(userId, 'agreed'));
  const since = ctx.sqlite.prepare('SELECT created_at FROM user WHERE id = ?').pluck().get(userId) as string;
  return {
    url,
    appKey,
    analytics,
    feedback,
    linked: hasSignKey,
    agreed: agreed === null ? null : agreed === '1',
    askFeedback: feedback && getSetting(ctx, own(userId, 'feedbackAsked')) === null && Date.now() - Date.parse(since) >= NEW_MS,
  };
}

export function answerDwell(ctx: DbCtx, userId: string, a: { agreed?: boolean | undefined; feedbackAsked?: true | undefined }): void {
  if (a.agreed !== undefined) setSetting(ctx, own(userId, 'agreed'), a.agreed ? '1' : '0');
  if (a.feedbackAsked) setSetting(ctx, own(userId, 'feedbackAsked'), '1');
}

/** Where browsers may send to besides this server. */
export const dwellOrigin = (ctx: DbCtx): string | null => {
  const { url, appKey, analytics, feedback } = dwellAdmin(ctx);
  return url && appKey && (analytics || feedback) ? url : null;
};

/** Says to Dwell who somebody is: the id alone, never a name or an email. `null` without a key, or without a yes. */
export function dwellToken(ctx: DbCtx, userId: string): string | null {
  const key = signKey(ctx);
  const state = dwellFor(ctx, userId);
  if (!key || !state?.analytics || !state.agreed) return null;
  const now = Math.floor(Date.now() / 1000);
  const part = (o: object): string => Buffer.from(JSON.stringify(o)).toString('base64url');
  const text = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: userId, iat: now, exp: now + TOKEN_S })}`;
  return `${text}.${createHmac('sha256', key).update(text).digest('base64url')}`;
}
