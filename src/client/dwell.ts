import type { Dwell } from 'dwell-sdk';
import type { DwellEvents, DwellState } from '@shared/dwell.js';
import { version } from '../../package.json';
import { api } from './api.js';
import { sealer } from './sealer.js';
import { knowDwell, useStore } from './store.js';

/** Usage data and feedback. The library is only loaded when this server has a Dwell and the person has an account. */

/** Whom this browser last told Dwell about, and whether they agreed: the library wants an answer only once. */
const SAID = 'tasker.dwell';
let started: { target: string; dwell: Promise<Dwell> } | null = null;
let counts = false;
let who = '';

const clientOf = (s: DwellState): Promise<Dwell> => {
  const target = `${s.url} ${s.appKey}`;
  if (started?.target !== target) {
    void started?.dwell.then((d) => d.close());
    // The desktop app shows this same page.
    const name = navigator.userAgent.includes('Electron/') ? 'desktop' : 'web';
    started = { target, dwell: import('dwell-sdk').then((m) => m.createDwell({ url: s.url, appKey: s.appKey, version }, { name })) };
  }
  return started.dwell;
};

/** What has to be told to the library, given what this browser said before (`<id> <yes or no>`). */
export function dwellSteps(before: string | null, me: string, s: Pick<DwellState, 'analytics' | 'agreed'>): { reset: boolean; consent: boolean | null; said: string | null } {
  const yes = s.analytics && s.agreed === true;
  const [who, said] = before?.split(' ') ?? [];
  const other = !!who && who !== me;
  // Before the first answer nothing is recorded, and there is no answer to pass on, unless somebody else's still counts.
  if (!yes && s.agreed === null && (!other || said !== 'yes')) return { reset: other, consent: said === 'yes' ? false : null, said: other ? null : before };
  const now = `${me} ${yes ? 'yes' : 'no'}`;
  return { reset: other, consent: now === before ? null : yes, said: s.agreed === null ? null : now };
}

/** At the start, and whenever the answer or the setup changes. */
export async function followDwell(s: DwellState | null | undefined, me: string): Promise<void> {
  who = me;
  counts = !!s?.analytics && s.agreed === true;
  // Switched off on the server: what was agreed to ends here too.
  if (!s) {
    void started?.dwell.then((d) => d.close());
    started = null;
    return;
  }
  // The library asks its server for settings as soon as it starts: before a yes it does not start.
  if (!counts && !started) return;
  const dwell = await clientOf(s);
  tell(dwell, s, me);
  if (counts && s.linked) {
    const { token } = await api.dwellToken().catch(() => ({ token: null }));
    if (token && counts) dwell.identify(token);
  }
}

function tell(dwell: Dwell, s: DwellState, me: string): void {
  const step = dwellSteps(localStorage.getItem(SAID), me, s);
  if (step.reset) dwell.reset();
  if (step.consent !== null) dwell.setConsent(step.consent);
  if (step.said) localStorage.setItem(SAID, step.said);
  else localStorage.removeItem(SAID);
}

/** `about`: ids of what it happened in. Of an encrypted project nothing is counted. */
export function track<K extends keyof DwellEvents>(name: K, props: DwellEvents[K], ...about: unknown[]): void {
  if (!counts || about.some((id) => sealer.projectOf(id))) return;
  void started?.dwell.then((d) => d.track(name, props), () => undefined);
}

export async function giveFeedback(kind?: 'rating'): Promise<void> {
  const s = useStore.getState().boot?.dwell;
  if (!s?.feedback) return;
  const [dwell, { openFeedback }] = await Promise.all([clientOf(s), import('dwell-sdk/feedback')]);
  // The form may be what starts the library: an earlier yes it has kept must not outlive a later no.
  tell(dwell, s, who);
  openFeedback(dwell, kind ? { kind } : {});
}

/** `false`: the server did not get it. */
export async function answerDwell(a: { agreed?: boolean; feedbackAsked?: true }): Promise<boolean> {
  try {
    const dwell = await api.answerDwell(a);
    knowDwell(dwell);
    return true;
  } catch {
    return false;
  }
}
