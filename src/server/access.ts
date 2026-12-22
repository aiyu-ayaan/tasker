import type { Context, MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import type { User } from './auth.js';
import type { DbCtx } from './db.js';
import type { Audience } from './events.js';
import { tx } from '../shared/i18n/index.js';

/**
 * Who may open what. Everything hangs off a project, so a project has an owner and
 * everything else is looked up through its project. The only exception is a gallery
 * folder without a project; it has an owner of its own.
 *
 * `guard` stands in front of all data routes and refuses a request that names the id
 * of something the user may not open, wherever in the request it stands. A route only
 * has to filter by itself if it lists things nobody named.
 */

/* ------------------------------------------------------------------- Scope */

/** Which projects a list covers. `all` is for the server's own work, never for an answer to a client. */
export type Scope = 'all' | readonly string[];

/** SQL condition for `scopeParams`: the project in `column` is covered. */
export const inScope = (column: string): string => `(:all OR ${column} IN (SELECT value FROM json_each(:ids)))`;

export const scopeParams = (scope: Scope): { all: number; ids: string } => ({
  all: scope === 'all' ? 1 : 0,
  ids: JSON.stringify(scope === 'all' ? [] : scope),
});

/**
 * The project of a trash entry `x`. The entry of a deleted project, and of a release's
 * stage or heading, has no `project_id`; there it follows from the deleted row.
 */
export const TRASH_PROJECT = `COALESCE(x.project_id, CASE
  WHEN x.kind = 'project' THEN json_extract(x.payload, '$.row.id')
  WHEN x.kind IN ('stage', 'heading') THEN
    (SELECT r.project_id FROM "release" r WHERE r.id = json_extract(x.payload, '$.row.release_id'))
END)`;

/* --------------------------------------------------------------- Ownership */

export function claim(ctx: DbCtx, id: string, userId: string): void {
  ctx.sqlite.prepare('INSERT INTO resource_owner (id, user_id) VALUES (?, ?)').run(id, userId);
}

/** Gives everything without an owner to one person: the data from before there were several. */
export function claimUnowned(ctx: DbCtx, userId: string): number {
  return ctx.sqlite
    .prepare(
      `INSERT OR IGNORE INTO resource_owner (id, user_id)
       SELECT id, :user FROM (
         SELECT id FROM project
         UNION SELECT project_id FROM image
         UNION SELECT COALESCE(project_id, id) FROM image_folder
         UNION SELECT ${TRASH_PROJECT} FROM trash x
       ) WHERE id IS NOT NULL`,
    )
    .run({ user: userId }).changes;
}

export const ownerOf = (ctx: DbCtx, id: string): string | null =>
  (ctx.sqlite.prepare('SELECT user_id FROM resource_owner WHERE id = ?').get(id) as { user_id: string } | undefined)
    ?.user_id ?? null;

/** Everything a person may open, also deleted projects: their trash still belongs to them. */
export const ownedBy = (ctx: DbCtx, userId: string): string[] =>
  (ctx.sqlite.prepare('SELECT id FROM resource_owner WHERE user_id = ?').all(userId) as { id: string }[]).map((r) => r.id);

export const canOpen = (ctx: DbCtx, userId: string, id: string): boolean => ownerOf(ctx, id) === userId;

/** Whether a change concerns this person, see `EventBus`. */
export const hears = (ctx: DbCtx, userId: string, to: Audience): boolean =>
  'user' in to ? to.user === userId : to.projects.some((id) => canOpen(ctx, userId, id));

/* ------------------------------------------------------------------- Guard */

const BY_PROJECT = ['task', 'milestone', '"group"', '"release"', 'pillar', 'term', 'catalog', 'note', 'mark', 'image'];

const LOOKUP = `
  WITH ask(id) AS (SELECT value FROM json_each(?))
  SELECT x.id, x.id AS resource FROM ask JOIN resource_owner x ON x.id = ask.id
  UNION ALL SELECT x.id, x.id FROM ask JOIN project x ON x.id = ask.id
  UNION ALL SELECT x.id, COALESCE(x.project_id, x.id) FROM ask JOIN image_folder x ON x.id = ask.id
  UNION ALL SELECT x.id, ${TRASH_PROJECT} FROM ask JOIN trash x ON x.id = ask.id
  UNION ALL SELECT x.id, r.project_id FROM ask JOIN release_stage x ON x.id = ask.id JOIN "release" r ON r.id = x.release_id
  UNION ALL SELECT x.id, r.project_id FROM ask JOIN release_heading x ON x.id = ask.id JOIN "release" r ON r.id = x.release_id
  UNION ALL SELECT x.id, COALESCE(t.project_id, m.project_id) FROM ask JOIN drawing x ON x.id = ask.id
    LEFT JOIN task t ON t.id = x.task_id LEFT JOIN milestone m ON m.id = x.milestone_id
  ${BY_PROJECT.map((t) => `UNION ALL SELECT x.id, x.project_id FROM ask JOIN ${t} x ON x.id = ask.id`).join('\n  ')}`;

/** What the ids belong to. An id nobody knows is left out; `null` is something without an owner. */
export const resourcesOf = (ctx: DbCtx, ids: Iterable<string>): (string | null)[] => {
  const rows = ctx.sqlite.prepare(LOOKUP).all(JSON.stringify([...ids])) as { resource: string | null }[];
  return [...new Set(rows.map((r) => r.resource))];
};

/** Large and free of ids: the scene and picture of a drawing, and imported files. */
const NO_IDS = new Set(['scene', 'svg', 'csv', 'csvs']);
const ID = /^[\w-]{2,64}$/;

/** Every string in the request that could be an id. Ids are random, so ordinary words do not hit one. */
function collect(value: unknown, out: Set<string>): void {
  if (typeof value === 'string') {
    if (ID.test(value)) out.add(value);
  } else if (Array.isArray(value)) {
    for (const v of value) collect(v, out);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) if (!NO_IDS.has(k)) collect(v, out);
  }
}

/**
 * All data routes. `ids`: the request names what it is about, and the guard is enough.
 * `own`: the route lists or creates something and has to filter or claim by itself.
 * A route that is missing here does not answer, so a new one cannot be forgotten.
 */
export const ROUTES: Record<string, 'ids' | 'own'> = {
  'GET /bootstrap': 'own',
  'GET /archive': 'own',
  'GET /changelog/:releaseId': 'ids',
  'GET /trash': 'own',
  'GET /settings': 'own',
  'PATCH /settings': 'own',
  'GET /graph/:id': 'ids',
  'PUT /graph/:id': 'ids',
  'GET /drawings': 'ids',
  'POST /drawings': 'ids',
  'PATCH /drawings/:id': 'ids',
  'DELETE /drawings/:id': 'ids',
  'GET /zeichnungsbild': 'ids',
  'GET /events': 'own',
  'POST /godot/refine': 'ids',
  'POST /godot/status': 'own',
  'GET /bilder': 'own',
  'GET /bilder/:id': 'ids',
  'POST /bilder': 'ids',
  'POST /bilder/:id/loeschen': 'ids',
  'POST /bilder/:id/zurueck': 'ids',
  'POST /bildordner': 'own',
  'PATCH /bildordner/:id': 'ids',
  'DELETE /bildordner/:id': 'ids',
  'POST /bildordner/einsortieren': 'ids',
  'POST /trash/:id/restore': 'ids',
  'DELETE /trash/:id': 'ids',
  'POST /trash/purge': 'ids',
  'POST /move': 'ids',
  'POST /duplicate': 'ids',
  'POST /design/gliederung': 'ids',
  'GET /design/verlauf/:id': 'ids',
  'GET /design/stand/:projectId': 'ids',
  'POST /convert': 'ids',
  'POST /convert-milestone': 'ids',
  'POST /checklist': 'ids',
  'POST /bulk': 'ids',
  'POST /steps': 'ids',
  'POST /import/codecks': 'own',
  'POST /import/codecks-refs': 'own',
  'POST /intake/task': 'ids',
  'DELETE /intake/task/:id': 'ids',
  // Creating a project is the one case without an id; the route claims it.
  'POST /kind/:kind': 'own',
  'PATCH /kind/:kind/:id': 'ids',
  'DELETE /kind/:kind/:id': 'ids',
  'POST /kind/:kind/:id/archive': 'ids',
  'POST /kind/:kind/:id/restore': 'ids',
};

/** The route that will answer, as it is written in `ROUTES`. */
function routeOf(c: Context): string | undefined {
  const method = c.req.method === 'HEAD' ? 'GET' : c.req.method;
  return matchedRoutes(c)
    .filter((r) => r.method === method)
    .map((r) => `${method} ${r.path.replace(/^\/api(?=\/)/, '')}`)
    .find((key) => key in ROUTES);
}

const part = (raw: string): string => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

/** What `guard` leaves for the routes. */
export type AccessVars = { user: User; viaToken: boolean; touched: string[] };

export const userOf = (c: Context): User => (c.get as (key: string) => unknown)('user') as User;
export const touchedBy = (c: Context): string[] => ((c.get as (key: string) => unknown)('touched') as string[] | undefined) ?? [];

export const guard = (ctx: DbCtx): MiddlewareHandler<{ Variables: AccessVars }> => async (c, next) => {
  const user = c.get('user') as User | undefined;
  if (!user) return c.json({ error: tx('index.notSignedIn') }, 401);
  const route = routeOf(c);
  if (!route) return c.json({ error: tx('routes.notFound') }, 404);

  const ids = new Set<string>();
  collect(c.req.path.split('/').map(part), ids);
  collect(c.req.queries(), ids);
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    // Read the way the route reads it, whatever content type the client claims.
    collect(await (route === 'POST /bilder' ? c.req.parseBody() : c.req.json()).catch(() => null), ids);
  }

  const touched = resourcesOf(ctx, ids);
  // "Not found" instead of "not allowed": the answer must not say that the id exists.
  if (touched.some((r) => r === null || !canOpen(ctx, user.id, r))) return c.json({ error: tx('routes.notFound') }, 404);
  // Some routes answer or store something for an id nobody knows.
  if (!touched.length && /^(GET|PUT) .*:/.test(route)) return c.json({ error: tx('routes.notFound') }, 404);

  c.set('touched', touched as string[]);
  await next();
};
