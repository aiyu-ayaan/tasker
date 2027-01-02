import type { Context, MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import { agentRefusal, type Agent } from './agents.js';
import type { User } from './auth.js';
import { asDoer } from './doer.js';
import type { DbCtx } from './db.js';
import type { Audience } from './events.js';
import { fileIdIn } from './files.js';
import type { Role, ShareRole } from '../shared/api.js';
import type { ChangeEvent } from '../shared/events.js';
import type { Note } from '../shared/model.js';
import { tx } from '../shared/i18n/index.js';

/**
 * Who may open what. Everything hangs off a project, so a project has an owner and
 * everything else is looked up through its project. Exceptions are a gallery folder
 * without a project, which has an owner of its own, and a note, which can be shared
 * alone together with the pages below it.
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

export const isOwner = (ctx: DbCtx, userId: string, id: string): boolean => ownerOf(ctx, id) === userId;

/* ------------------------------------------------------------------- Roles */

/** Who is asking; `null` is somebody who is not signed in. */
export type Viewer = { id: string } | null;

const RANK: Record<Role, number> = { view: 1, edit: 2, owner: 3 };
const higher = (a: Role | null, b: Role | null): Role | null => (!a ? b : !b ? a : RANK[a] >= RANK[b] ? a : b);
export const allows = (role: Role | null, need: Role): boolean => !!role && RANK[role] >= RANK[need];

/**
 * The highest role from the link and the list of people of these projects and notes, `ids` innermost first.
 * Link and list count for a sub-project only if it and all projects between are ticked (`share_sub`).
 */
function granted(ctx: DbCtx, who: Viewer, ids: string[]): ShareRole | null {
  const row = ctx.sqlite
    .prepare(
      `SELECT s.role AS role FROM json_each(:ids) a JOIN (
           SELECT id, role FROM share_link WHERE level = 'everyone' OR :user IS NOT NULL
           UNION ALL SELECT id, role FROM share_member WHERE user_id = :user
         ) s ON s.id = a.value
         WHERE NOT EXISTS (SELECT 1 FROM json_each(:ids) b JOIN project p ON p.id = b.value
           WHERE b.key < a.key AND NOT EXISTS (SELECT 1 FROM share_sub t WHERE t.id = s.id AND t.project_id = b.value))
       ORDER BY s.role LIMIT 1`, // 'edit' sorts before 'view'
    )
    .get({ ids: JSON.stringify(ids), user: who?.id ?? null }) as { role: ShareRole } | undefined;
  return row?.role ?? null;
}

/** The project itself and those it sits under, innermost first. */
export const projectPath = (ctx: DbCtx, id: string): string[] =>
  ctx.sqlite
    .prepare(
      `WITH RECURSIVE up(id, parent_id, depth) AS (
         SELECT id, parent_id, 0 FROM project WHERE id = ?
         UNION ALL SELECT p.id, p.parent_id, up.depth + 1 FROM project p JOIN up ON p.id = up.parent_id WHERE up.depth < 200
       ) SELECT id FROM up ORDER BY depth`,
    )
    .pluck()
    .all(id) as string[];

/** On a project, or on a gallery folder without one. A sub-project follows the projects above it. What is in the trash is the owner's alone. */
export function projectRole(ctx: DbCtx, who: Viewer, id: string): Role | null {
  if (who && isOwner(ctx, who.id, id)) return 'owner';
  return granted(ctx, who, projectPath(ctx, id));
}

/** The page itself and those above it, innermost first. */
export const pathOf = (ctx: DbCtx, noteId: string): { id: string; projectId: string; title: string }[] =>
  ctx.sqlite
    .prepare(
      `WITH RECURSIVE up(id, parent_id, project_id, title, depth) AS (
         SELECT id, parent_id, project_id, title, 0 FROM note WHERE id = ?
         UNION ALL SELECT n.id, n.parent_id, n.project_id, n.title, up.depth + 1 FROM note n JOIN up ON n.id = up.parent_id WHERE up.depth < 200
       ) SELECT id, project_id AS projectId, title FROM up ORDER BY depth`,
    )
    .all(noteId) as { id: string; projectId: string; title: string }[];

/** A page follows its project and the pages above it; the highest role counts. */
export function noteRole(ctx: DbCtx, who: Viewer, noteId: string): Role | null {
  const path = pathOf(ctx, noteId);
  const project = path[0]?.projectId;
  if (!project) return null;
  return higher(projectRole(ctx, who, project), granted(ctx, who, path.map((n) => n.id)));
}

/** A picture or file can also be seen by whoever may open a page that contains its address. */
function uploadRole(ctx: DbCtx, who: Viewer, address: string, projectId: string): Role | null {
  const role = projectRole(ctx, who, projectId);
  if (role) return role;
  const notes = ctx.sqlite
    .prepare("SELECT id FROM note WHERE project_id = ? AND instr(desc, ?) > 0")
    .all(projectId, address) as { id: string }[];
  return notes.some((n) => noteRole(ctx, who, n.id)) ? 'view' : null;
}

/** Everybody listed on these projects and pages or on what is above them. */
export const peopleOn = (ctx: DbCtx, ids: string[]): string[] => {
  const all = ids.flatMap((id) => {
    const pages = pathOf(ctx, id);
    return [...pages.map((n) => n.id), ...projectPath(ctx, pages[0]?.projectId ?? id)];
  });
  return ctx.sqlite
    .prepare('SELECT DISTINCT user_id FROM share_member WHERE id IN (SELECT value FROM json_each(?))')
    .pluck()
    .all(JSON.stringify(all)) as string[];
};

/** Projects the person owns or is listed on, with the sub-projects ticked there. One opened by its link is not in the lists. */
export const readable = (ctx: DbCtx, userId: string): string[] => [
  ...ownedBy(ctx, userId),
  ...(
    ctx.sqlite
      .prepare(
        `WITH RECURSIVE mine(id, share) AS (
           SELECT p.id, p.id FROM share_member s JOIN project p ON p.id = s.id WHERE s.user_id = :user
           UNION SELECT p.id, mine.share FROM project p JOIN mine ON p.parent_id = mine.id
             WHERE EXISTS (SELECT 1 FROM share_sub t WHERE t.id = mine.share AND t.project_id = p.id)
         ) SELECT DISTINCT id FROM mine WHERE NOT EXISTS (SELECT 1 FROM resource_owner o WHERE o.id = mine.id AND o.user_id = :user)`,
      )
      .all({ user: userId }) as { id: string }[]
  ).map((r) => r.id),
];

/* ------------------------------------------------------------------ Events */

/** A page alone, as its readers get it: nothing leads to what lies around it. */
export const asRoot = (note: Note, fileId: string): Note => (note.id === fileId ? { ...note, parentId: null } : note);

/**
 * What of a change this listener gets, or `null`. `file` is the one project or page it has
 * open by link; without it, it hears of everything in its lists. Asked anew for every
 * change, so that taking access away works at once.
 */
export function heard(ctx: DbCtx, who: Viewer, file: string | null, event: ChangeEvent, to: Audience): ChangeEvent | null {
  if ('user' in to) return who?.id === to.user ? event : null;
  if (who && to.people?.includes(who.id)) return event;
  const page = file ? pathOf(ctx, file)[0] : undefined;
  const home = file ? (page?.projectId ?? file) : null;
  // What was open is gone: the reader has to find out.
  if (file && !page && !projectPath(ctx, file).length) return { type: 'access' };
  if (event.type === 'access') {
    // Access can come from a project above that is not above it any more; so ask by owner.
    return home ? (to.projects.some((id) => ownerOf(ctx, id) === ownerOf(ctx, home)) ? event : null) : to.projects.some((id) => who && projectRole(ctx, who, id)) ? event : null;
  }
  // The object of a change can lie in one project and mention another.
  const object = event.type === 'upsert' ? (event.object as { id: string; projectId?: string }) : null;
  const within = object?.projectId
    ? [object.projectId]
    : event.type === 'upsert' && event.kind === 'project'
      ? [object?.id as string]
      : to.projects;
  if (!page) {
    const mine = within.filter((id) => (!home || projectPath(ctx, id).includes(home)) && projectRole(ctx, who, id));
    if (!(event.type === 'upsert' ? mine.length === within.length : mine.length > 0)) return null;
    // As in `openFile`: nothing leads above what the link opens.
    return home && event.type === 'upsert' && event.kind === 'project' && object?.id === home ? { ...event, object: { ...(event.object as object), parentId: null } as typeof event.object } : event;
  }
  if (!within.includes(page.projectId) || !noteRole(ctx, who, page.id)) return null;
  if (event.type === 'canvas') return pathOf(ctx, event.noteId).some((n) => n.id === page.id) ? event : null;
  if (event.type === 'reload' || (event.type === 'delete' && event.kind === 'note')) return { type: 'reload', reason: '' };
  if (event.type !== 'upsert' || event.kind !== 'note') return null;
  const note = event.object as Note;
  return pathOf(ctx, note.id).some((n) => n.id === page.id) ? { ...event, object: asRoot(note, page.id) } : null;
}

/* ------------------------------------------------------------------- Guard */

const BY_PROJECT = ['task', 'milestone', '"group"', '"release"', 'pillar', 'term', 'catalog', 'note', 'mark', 'image', 'file'];

const LOOKUP = `
  WITH ask(id) AS (SELECT value FROM json_each(?))
  SELECT x.id, x.id AS project, 'project' AS kind FROM ask JOIN resource_owner x ON x.id = ask.id
  UNION SELECT x.id, x.id, 'project' FROM ask JOIN project x ON x.id = ask.id
  UNION SELECT x.id, COALESCE(x.project_id, x.id), 'folder' FROM ask JOIN image_folder x ON x.id = ask.id
  UNION SELECT x.id, ${TRASH_PROJECT}, 'trash' FROM ask JOIN trash x ON x.id = ask.id
  UNION SELECT x.id, r.project_id, 'stage' FROM ask JOIN release_stage x ON x.id = ask.id JOIN "release" r ON r.id = x.release_id
  UNION SELECT x.id, r.project_id, 'heading' FROM ask JOIN release_heading x ON x.id = ask.id JOIN "release" r ON r.id = x.release_id
  UNION SELECT x.id, COALESCE(t.project_id, m.project_id), 'drawing' FROM ask JOIN drawing x ON x.id = ask.id
    LEFT JOIN task t ON t.id = x.task_id LEFT JOIN milestone m ON m.id = x.milestone_id
  ${BY_PROJECT.map((t) => `UNION SELECT x.id, x.project_id, '${t.replaceAll('"', '')}' FROM ask JOIN ${t} x ON x.id = ask.id`).join('\n  ')}`;

type Ref = { id: string; project: string | null; kind: string };

/** What the ids are and which project they belong to. An id nobody knows is left out. */
const refsOf = (ctx: DbCtx, ids: Iterable<string>): Ref[] => {
  let lookup = lookups.get(ctx.sqlite);
  if (!lookup) lookups.set(ctx.sqlite, (lookup = ctx.sqlite.prepare(LOOKUP)));
  return lookup.all(JSON.stringify([...ids])) as Ref[];
};
/** Every request asks this, and preparing it takes longer than running it. */
const lookups = new WeakMap<DbCtx['sqlite'], ReturnType<DbCtx['sqlite']['prepare']>>();

const roleOn = (ctx: DbCtx, who: Viewer, ref: Ref): Role | null =>
  !ref.project
    ? null
    : ref.kind === 'note'
      ? noteRole(ctx, who, ref.id)
      : ref.kind === 'image'
        ? uploadRole(ctx, who, `/api/bilder/${ref.id}`, ref.project)
        : ref.kind === 'file'
          ? uploadRole(ctx, who, `/api/files/${ref.id}`, ref.project)
          : projectRole(ctx, who, ref.project);

/** Large and free of ids: the scene and picture of a drawing, and imported files. */
const NO_IDS = new Set(['scene', 'svg', 'csv', 'csvs', 'texts']);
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
 * All data routes, with the role they need on everything the request names. `self`: the
 * route lists or creates something and has to filter or claim by itself; what it names
 * needs `view` to read and `edit` to write. A route that is missing here does not answer,
 * so a new one cannot be forgotten.
 */
export const ROUTES: Record<string, Role | 'self'> = {
  'GET /bootstrap': 'self',
  'GET /archive': 'self',
  'GET /changelog/:releaseId': 'view',
  'GET /trash': 'self',
  'GET /settings': 'self',
  'PATCH /settings': 'self',
  'GET /graph/:id': 'view',
  'PUT /graph/:id': 'edit',
  'GET /drawings': 'view',
  'POST /drawings': 'edit',
  'PATCH /drawings/:id': 'edit',
  'DELETE /drawings/:id': 'edit',
  'GET /zeichnungsbild': 'view',
  'GET /canvas/:id': 'view',
  'POST /canvas/:id': 'edit',
  'GET /events': 'self',
  'POST /ai': 'edit',
  'GET /preview': 'self',
  'GET /icons': 'self',
  'GET /picture': 'self',
  // Runs on the owner's computer.
  'POST /godot/refine': 'owner',
  'POST /godot/status': 'self',
  'GET /bilder': 'self',
  'GET /bilder/:id': 'view',
  'POST /bilder': 'edit',
  'POST /bilder/:id/loeschen': 'edit',
  'POST /bilder/:id/zurueck': 'edit',
  'GET /files/:id': 'view',
  'POST /files': 'edit',
  'POST /bildordner': 'self',
  'PATCH /bildordner/:id': 'edit',
  'DELETE /bildordner/:id': 'edit',
  'POST /bildordner/einsortieren': 'edit',
  'POST /trash/:id/restore': 'edit',
  'DELETE /trash/:id': 'owner',
  'POST /trash/purge': 'owner',
  'POST /texts': 'edit',
  'PUT /encryption/:projectId': 'owner',
  'PUT /encryption/files/:kind/:id': 'edit',
  'POST /move': 'edit',
  'POST /duplicate': 'edit',
  'POST /design/gliederung': 'edit',
  'GET /design/verlauf/:id': 'view',
  'GET /design/stand/:projectId': 'view',
  'POST /convert': 'edit',
  'POST /convert-milestone': 'edit',
  'POST /checklist': 'edit',
  'POST /bulk': 'edit',
  'POST /steps': 'edit',
  'POST /import/codecks': 'self',
  'POST /import/codecks-refs': 'self',
  'POST /intake/task': 'edit',
  'DELETE /intake/task/:id': 'edit',
  // Creating a project is the one case without an id; the route claims it.
  'POST /kind/:kind': 'self',
  'PATCH /kind/:kind/:id': 'edit',
  'DELETE /kind/:kind/:id': 'edit',
  'POST /kind/:kind/:id/archive': 'edit',
  'POST /kind/:kind/:id/restore': 'edit',
  'GET /people/:projectId': 'view',
  'GET /share/:id': 'owner',
  'PUT /share/:id': 'owner',
  'DELETE /share/:id': 'owner',
  'POST /share/:id/people': 'owner',
  // The owner removes anybody, everybody else only themselves; the route checks it.
  'DELETE /share/:id/people/:userId': 'view',
  // Only with a token: what an agent may do, and asking for more.
  'GET /agent/access': 'self',
  'POST /agent/requests': 'self',
};

/** What works without signing in, on something that is open to everyone. Writing is limited to the text of a page. */
export const GUEST_ROUTES = [
  'GET /bootstrap',
  'GET /events',
  'GET /changelog/:releaseId',
  'GET /drawings',
  'GET /zeichnungsbild',
  'GET /archive',
  'GET /bilder',
  'GET /bilder/:id',
  'GET /files/:id',
  'GET /design/verlauf/:id',
  'GET /design/stand/:projectId',
  'GET /canvas/:id',
  'POST /canvas/:id',
  'PATCH /kind/:kind/:id',
];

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

type Step = { op?: unknown; kind?: unknown; changes?: unknown };
const TEXT_FIELDS = new Set(['title', 'desc', 'icon', 'job']);
/** Only the text of a page, not where it sits. */
const isText = (kind: unknown, changes: unknown): boolean =>
  kind === 'note' && !!changes && typeof changes === 'object' && Object.keys(changes).every((k) => TEXT_FIELDS.has(k));

const places = (changes: unknown): boolean => !!changes && typeof changes === 'object' && 'parentId' in changes;

/** What a request does, as far as it matters for access. */
function intent(route: string, c: Context, body: unknown): { text: boolean; subpage: string | null; ownersOnly: boolean } {
  const b = (body ?? {}) as { changes?: unknown; steps?: unknown; parentId?: unknown };
  const steps = (Array.isArray(b.steps) ? b.steps : []) as Step[];
  const [, kind] = c.req.path.replace(/^\/api(?=\/)/, '').split('/').filter(Boolean).map(part);
  return {
    text:
      route === 'POST /ai' ||
      // What lies on a canvas is the text of that page.
      route === 'POST /canvas/:id' ||
      (route === 'PATCH /kind/:kind/:id' && isText(kind, b.changes)) ||
      (route === 'POST /steps' && steps.length > 0 && steps.every((s) => s?.op === 'patch' && isText(s.kind, s.changes))),
    subpage: route === 'POST /kind/:kind' && kind === 'note' && typeof b.parentId === 'string' ? b.parentId : null,
    // Where a project sits decides who may open it, so that is as much the owner's as removing it.
    ownersOnly:
      kind === 'project'
        ? route === 'DELETE /kind/:kind/:id' ||
          (route === 'PATCH /kind/:kind/:id' && places(b.changes)) ||
          (route === 'POST /kind/:kind' && !!b.parentId)
        : steps.some((s) => s?.kind === 'project' && (s.op === 'trash' || s.op === 'purge' || (s.op === 'patch' && places(s.changes)))),
  };
}

/** What `guard` leaves for the routes. */
export type AccessVars = { user: User | null; viaToken: boolean; touched: string[]; agent: Agent | null };

export const viewerOf = (c: Context): User | null => ((c.get as (key: string) => unknown)('user') as User | undefined) ?? null;
/** The token a request came with, or `null` with a session. */
export const agentOf = (c: Context): Agent | null => ((c.get as (key: string) => unknown)('agent') as Agent | undefined) ?? null;
/** For routes that nobody reaches without signing in. */
export const userOf = (c: Context): User => viewerOf(c) as User;
export const touchedBy = (c: Context): string[] => ((c.get as (key: string) => unknown)('touched') as string[] | undefined) ?? [];

export const guard = (ctx: DbCtx): MiddlewareHandler<{ Variables: AccessVars }> => async (c, next) => {
  const user = viewerOf(c);
  const route = routeOf(c);
  // "Not found" instead of "not allowed": the answer must not say that the id exists.
  // Without an account it is always "sign in", also for what does not exist.
  const refuse = () => (user ? c.json({ error: tx('routes.notFound') }, 404) : c.json({ error: tx('index.notSignedIn') }, 401));
  if (!route || (!user && !GUEST_ROUTES.includes(route))) return refuse();

  const writes = c.req.method !== 'GET' && c.req.method !== 'HEAD';
  const ids = new Set<string>();
  const parts = c.req.path.split('/').map(part);
  collect(route === 'GET /files/:id' ? parts.map(fileIdIn) : parts, ids);
  collect(c.req.queries(), ids);
  // Read the way the route reads it, whatever content type the client claims.
  const body: unknown = writes ? await (route === 'POST /bilder' || route === 'POST /files' || route === 'PUT /encryption/files/:kind/:id' ? c.req.parseBody() : c.req.json()).catch(() => null) : null;
  // What an agent asks for is a name to show; the answer must not say whether it is an id of something.
  if (route !== 'POST /agent/requests') collect(body, ids);

  const refs = refsOf(ctx, ids);
  const does = intent(route, c, body);
  const rule = ROUTES[route] as Role | 'self';
  const need: Role = does.ownersOnly ? 'owner' : rule === 'self' ? (writes ? 'edit' : 'view') : rule;

  // First, so that no other answer gives away what an agent must not know of.
  const agent = agentOf(c);
  if (agent) {
    const [, kind] = parts.filter((p) => p && p !== 'api');
    const no = agentRefusal(ctx, agent, route, kind, body, [...new Set(refs.map((r) => r.project as string))]);
    if (no) return no === 'hidden' ? refuse() : c.json({ error: no }, 403);
  }

  // A page shared alone gives rights on its text and on new pages below it, nothing else.
  const alone = !writes || does.text || !!does.subpage || route === 'DELETE /share/:id/people/:userId';
  const parent = does.subpage && refs.find((r) => r.id === does.subpage && r.kind === 'note');
  for (const ref of refs) {
    if (ref.kind === 'project' && parent && ref.project === parent.project) continue;
    const role = ref.kind === 'note' && !alone ? ref.project && projectRole(ctx, user, ref.project) : roleOn(ctx, user, ref);
    if (allows(role || null, need)) continue;
    // Somebody who sees it anyway learns why it does not work.
    return roleOn(ctx, user, ref) ? c.json({ error: tx('routes.viewOnly') }, 403) : refuse();
  }
  if (!user && (!refs.length || (writes && !does.text))) return refuse();
  // Some routes answer or store something for an id nobody knows.
  if (!refs.length && /^(GET|PUT) .*:|\/share\//.test(route)) return refuse();

  const touched = [...new Set(refs.map((r) => r.project as string))];
  if (writes && new Set(touched.map((id) => ownerOf(ctx, id))).size > 1) {
    return c.json({ error: tx('routes.differentOwners') }, 403);
  }
  c.set('touched', touched);
  await asDoer(user?.id ?? null, next);
};
