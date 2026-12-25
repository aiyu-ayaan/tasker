import { TRASH_PROJECT } from './access.js';
import type { DbCtx } from './db.js';
import type { EventBus } from './events.js';
import { kickSync } from './images.js';
import { expireTrash, TRASH_DAYS } from './repo.js';
import { getSetting, setSetting } from './settings.js';
import { tx } from '../shared/i18n/index.js';

const DAY = 864e5;
/** Since when this server empties the trash by itself. */
const SINCE = 'trash.since';

/**
 * Deletes for good what has lain in the trash for 30 days, as the apps say. Older versions never did: what has gathered
 * there gets the same 30 days, counted from the first start that knows of this.
 */
export function clearTrash(ctx: DbCtx, bus: EventBus, now = Date.now()): number {
  const since = getSetting(ctx, SINCE);
  if (!since) setSetting(ctx, SINCE, new Date(now).toISOString());
  if (!since || now - Date.parse(since) < TRASH_DAYS * DAY) return 0;
  const projects = ctx.sqlite
    .prepare(`SELECT DISTINCT ${TRASH_PROJECT} FROM trash x WHERE x.deleted_at < ?`)
    .pluck()
    .all(new Date(now - TRASH_DAYS * DAY).toISOString()) as (string | null)[];
  const gone = expireTrash(ctx, TRASH_DAYS, now);
  if (gone) {
    // The files of pictures go as after emptying by hand.
    kickSync(ctx);
    bus.publish({ type: 'reload', reason: tx('routes.permanentlyDeleted') }, null, { projects: projects.filter((p) => p !== null) });
    console.log(tx('index.trashExpired', gone, TRASH_DAYS));
  }
  return gone;
}

/** At the start and then once a day. */
export function startTrash(ctx: DbCtx, bus: EventBus, every = DAY): () => void {
  const run = (): void => {
    try {
      clearTrash(ctx, bus);
    } catch (e) {
      console.error(tx('index.trashFailed'), e);
    }
  };
  run();
  const timer = setInterval(run, every).unref();
  return () => clearInterval(timer);
}
