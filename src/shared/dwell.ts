import { z } from 'zod';

/** Usage data and feedback, sent to the Dwell server that the administrator names. Without one nothing of it shows. */

/** What a client needs. `url` and `appKey` are public: a key can only send. */
export type DwellState = {
  url: string;
  appKey: string;
  /** What the administrator switched on. */
  analytics: boolean;
  feedback: boolean;
  /** The server can say who somebody is, so that several devices count as one person. */
  linked: boolean;
  /** What the person answered about usage data; `null` before that. */
  agreed: boolean | null;
  /** The one question for feedback was not shown yet, and the person has been here long enough. */
  askFeedback: boolean;
};

export type DwellAdmin = { url: string; appKey: string; analytics: boolean; feedback: boolean; hasSignKey: boolean };

const local = ['localhost', '127.0.0.1', '10.0.2.2'];
/** Only the origin; the libraries take https, and http for the own computer. */
const address = z.string().trim().max(300).transform((s, c) => {
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || (u.protocol === 'http:' && local.includes(u.hostname))) return u.origin;
  } catch {
    // Said below.
  }
  c.addIssue({ code: 'custom', message: 'address' });
  return z.NEVER;
});

export const dwellAdminBody = z
  .object({ url: address, appKey: z.string().trim().max(200), analytics: z.boolean(), feedback: z.boolean(), signKey: z.string().trim().max(500).nullable() })
  .partial();
export const dwellBody = z.object({ agreed: z.boolean(), feedbackAsked: z.literal(true) }).partial();

/**
 * Everything that is ever counted, besides what the library sends by itself (opening, activity, closing). Never titles,
 * texts, names or ids. The Android app sends the same: `Usage.kt`.
 */
export type DwellEvents = {
  view_opened: { view: string };
  item_created: { kind: string };
  search_used: Record<string, never>;
  share_made: { level: string };
  ai_used: { action: string };
  agent_request_decided: { approved: boolean };
  export_done: { format: 'markdown' | 'print' };
  /** Changes that waited for a connection and have arrived now. */
  offline_replayed: { count: number };
  /** The server refused a change; `status` is the HTTP status. */
  sync_failed: { status: number };
};
