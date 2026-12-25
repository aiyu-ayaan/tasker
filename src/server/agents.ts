import { tidy, presetOf, PRESETS, type AgentConnection, type AgentRequest, type AgentSettings, type Cap } from '../shared/agents.js';
import { tx } from '../shared/i18n/index.js';
import { projectPath, readable } from './access.js';
import type { DbCtx } from './db.js';
import { newId } from './ids.js';
import { getSetting, setSetting } from './settings.js';
import { listTokens } from './tokens.js';

/**
 * What the holder of a token may do, on top of what its person may. A token stands for one AI agent or
 * add-on. `guard` asks here for every request that comes with one; a session is never limited by this.
 */

/** The request comes with this token. `origin`: the address the person knows the server by. */
export type Agent = { tokenId: string; origin: string };

const DAY = 86_400_000;
const EXPIRES_MS = 7 * DAY;
/** A no counts this long before the same may be asked again. */
const DENIED_MS = DAY;
const MAX_PENDING = 5;

const read = (caps: string): Cap[] => tidy(caps.split(','));
const write = (caps: readonly Cap[]): string => tidy(caps).join(',');

const defaultKey = (userId: string): string => `user.${userId}.agents.default`;
export const defaultCaps = (ctx: DbCtx, userId: string): Cap[] => read(getSetting(ctx, defaultKey(userId)) ?? '');
export const setDefaultCaps = (ctx: DbCtx, userId: string, caps: Cap[]): void => setSetting(ctx, defaultKey(userId), write(caps));

type TokenRow = { id: string; user_id: string; access: string | null; create_projects: number };
const tokenRow = (ctx: DbCtx, id: string): TokenRow | undefined =>
  ctx.sqlite.prepare('SELECT id, user_id, access, create_projects FROM api_token WHERE id = ?').get(id) as TokenRow | undefined;

const grantsOf = (ctx: DbCtx, tokenId: string): Map<string, Cap[]> =>
  new Map((ctx.sqlite.prepare('SELECT project_id AS id, caps FROM agent_grant WHERE token_id = ?').all(tokenId) as { id: string; caps: string }[]).map((g) => [g.id, read(g.caps)]));

/** What a token may do in a project: its own entry, else that of the nearest project above, else the default. */
export function capsFor(ctx: DbCtx, tokenId: string): (projectId: string) => Cap[] {
  const token = tokenRow(ctx, tokenId);
  if (!token) return () => [];
  const grants = grantsOf(ctx, tokenId);
  const otherwise = token.access === null ? defaultCaps(ctx, token.user_id) : read(token.access);
  return (projectId) => {
    const path = projectPath(ctx, projectId);
    for (const id of path.length ? path : [projectId]) {
      const own = grants.get(id);
      if (own) return own;
    }
    if (path.length) return otherwise;
    // In the trash nobody knows any more what it was under, so it could have been closed there.
    return otherwise.filter((c) => [...grants.values()].every((g) => g.includes(c)));
  };
}

/** Those of the projects that the agent may see. Without an agent all of them. */
export function seen(ctx: DbCtx, agent: Agent | null, projects: string[]): string[] {
  if (!agent) return projects;
  const caps = capsFor(ctx, agent.tokenId);
  return projects.filter((id) => caps(id).includes('read'));
}

/* ------------------------------------------------------------- What a request needs */

type Needs = (kind: string | undefined, body: Record<string, any>) => Cap[];
const always = (...caps: Cap[]): Needs => () => caps;
const READ = always('read');

/** Every route a token can reach. One that is missing here is refused, so a new one cannot be forgotten. */
const NEEDS: Record<string, Needs> = {
  'GET /bootstrap': READ,
  'GET /archive': READ,
  'GET /changelog/:releaseId': READ,
  'GET /trash': READ,
  'GET /drawings': READ,
  'GET /zeichnungsbild': READ,
  'GET /events': READ,
  'GET /bilder': READ,
  'GET /bilder/:id': READ,
  'GET /files/:id': READ,
  'GET /design/verlauf/:id': READ,
  'GET /people/:projectId': READ,
  'GET /agent/access': READ,
  'POST /agent/requests': READ,
  'POST /bilder': always('create'),
  'POST /files': always('create'),
  'POST /duplicate': always('create'),
  'POST /intake/task': always('create'),
  // Only what came in that way and nobody has touched since.
  'DELETE /intake/task/:id': always('create'),
  'POST /convert': always('create', 'edit'),
  'POST /convert-milestone': always('create', 'edit'),
  'POST /checklist': always('create', 'edit'),
  'POST /move': always('edit'),
  // The texts of what is about to move between projects with different keys.
  'POST /texts': always('edit'),
  'POST /design/gliederung': always('edit'),
  'POST /godot/status': always('edit'),
  'POST /trash/:id/restore': always('edit'),
  'POST /bulk': (_, b) => (['archive', 'trash'].includes(b['action']?.type) ? ['delete'] : ['edit']),
  'POST /kind/:kind': always('create'),
  // Under another project it could get more rights than it has; and a release is archived by a field.
  'PATCH /kind/:kind/:id': (kind, b) => ((kind === 'project' && 'parentId' in (b['changes'] ?? {})) || b['changes']?.archivedAt ? ['edit', 'delete'] : ['edit']),
  'DELETE /kind/:kind/:id': always('delete'),
  'POST /kind/:kind/:id/archive': always('delete'),
  'POST /kind/:kind/:id/restore': always('edit'),
};

/** The projects below this one, without itself. */
const below = (ctx: DbCtx, id: string): string[] =>
  ctx.sqlite
    .prepare('WITH RECURSIVE d(id) AS (SELECT id FROM project WHERE parent_id = ? UNION SELECT p.id FROM project p JOIN d ON p.parent_id = d.id) SELECT id FROM d')
    .pluck()
    .all(id) as string[];

export const settingsLink = (agent: Agent): string => `${agent.origin}/#agents`;

/**
 * Whether the agent may do this to these projects: `null` if so, `'hidden'` if it must not even learn that
 * they exist, otherwise what to tell it.
 */
export function agentRefusal(ctx: DbCtx, agent: Agent, route: string, kind: string | undefined, body: unknown, projects: string[]): null | 'hidden' | string {
  const needs = NEEDS[route];
  if (!needs) return 'hidden';
  const need = needs(kind, body && typeof body === 'object' ? body : {});
  const caps = capsFor(ctx, agent.tokenId);
  if (projects.some((id) => !caps(id).includes('read'))) return 'hidden';
  // What lies under a project goes to the trash with it.
  const all = route === 'DELETE /kind/:kind/:id' && kind === 'project' ? projects.flatMap((id) => [id, ...below(ctx, id)]) : projects;
  const missing = need.filter((c) => all.some((id) => !caps(id).includes(c)));
  if (missing.length) return tx('agents.required', missing.join(', '), settingsLink(agent));
  if (route === 'POST /kind/:kind' && kind === 'project' && !tokenRow(ctx, agent.tokenId)?.create_projects) return tx('agents.requiredProject', settingsLink(agent));
  return null;
}

/* ---------------------------------------------------------------- Requests */

type RequestRow = { id: string; token_id: string; project: string; caps: string; create_projects: number; reason: string; state: AgentRequest['state']; created_at: string; decided_at: string | null };

const toRequest = (r: RequestRow): AgentRequest => ({
  id: r.id,
  tokenId: r.token_id,
  project: r.project,
  caps: read(r.caps),
  createProjects: !!r.create_projects,
  reason: r.reason,
  state: r.state === 'pending' && Date.now() - Date.parse(r.created_at) > EXPIRES_MS ? 'expired' : r.state,
  createdAt: r.created_at,
  decidedAt: r.decided_at,
});

/** The newest first. */
const requestsOf = (ctx: DbCtx, tokenId: string): AgentRequest[] =>
  (ctx.sqlite.prepare('SELECT * FROM agent_request WHERE token_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50').all(tokenId) as RequestRow[]).map(toRequest);

/**
 * Notes that an agent wants more. The answer never says whether there is such a project. `isNew`: the person
 * has to hear of it. The same question again gives the one that is open, or the no it already got.
 */
export function ask(ctx: DbCtx, agent: Agent, q: { project: string; caps: readonly Cap[]; createProjects: boolean; reason: string }): { request: AgentRequest; isNew: boolean } | null {
  const before = requestsOf(ctx, agent.tokenId);
  const [name, caps] = [q.project.toLowerCase(), write(q.caps)];
  const same = before.find(
    (r) =>
      r.project.toLowerCase() === name &&
      write(r.caps) === caps &&
      r.createProjects === q.createProjects &&
      (r.state === 'pending' || (r.state === 'denied' && Date.now() - Date.parse(r.decidedAt ?? '') < DENIED_MS)),
  );
  if (same) return { request: same, isNew: false };
  if (before.filter((r) => r.state === 'pending').length >= MAX_PENDING) return null;
  const row: RequestRow = { id: newId('q'), token_id: agent.tokenId, project: q.project, caps, create_projects: q.createProjects ? 1 : 0, reason: q.reason, state: 'pending', created_at: new Date().toISOString(), decided_at: null };
  ctx.sqlite
    .prepare('INSERT INTO agent_request (id, token_id, project, caps, create_projects, reason, state, created_at) VALUES (@id, @token_id, @project, @caps, @create_projects, @reason, @state, @created_at)')
    .run(row);
  return { request: toRequest(row), isNew: true };
}

/** What an agent learns about itself. */
export function accessOfAgent(ctx: DbCtx, agent: Agent, userId: string) {
  const all = readable(ctx, userId);
  const caps = capsFor(ctx, agent.tokenId);
  const names = ctx.sqlite.prepare('SELECT id, name FROM project WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(all)) as { id: string; name: string }[];
  const open = names.filter((p) => caps(p.id).length);
  return {
    projects: open.map((p) => ({ ...p, access: presetOf(caps(p.id)) ?? 'custom', may: caps(p.id) })),
    hiddenProjects: names.length - open.length,
    mayCreateProjects: !!tokenRow(ctx, agent.tokenId)?.create_projects,
    requests: requestsOf(ctx, agent.tokenId).map(({ id, project, caps: wanted, createProjects, state }) => ({ id, project, access: presetOf(wanted) ?? 'custom', createProjects, state })),
    settings: settingsLink(agent),
  };
}

/* ------------------------------------------------------------ For the person */

/** All connections of a person, what each may do, and what they ask for. */
export function agentSettings(ctx: DbCtx, userId: string): AgentSettings {
  const connections = listTokens(ctx, userId).map((t): AgentConnection => {
    const row = tokenRow(ctx, t.id) as TokenRow;
    return { ...t, access: row.access === null ? null : read(row.access), mayCreateProjects: !!row.create_projects, grants: Object.fromEntries(grantsOf(ctx, t.id)) };
  });
  return { default: defaultCaps(ctx, userId), connections, requests: connections.flatMap((t) => requestsOf(ctx, t.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
}

const ownToken = (ctx: DbCtx, userId: string, id: string): boolean => tokenRow(ctx, id)?.user_id === userId;

export function setGrant(ctx: DbCtx, tokenId: string, projectId: string, caps: readonly Cap[] | null): void {
  if (caps === null) ctx.sqlite.prepare('DELETE FROM agent_grant WHERE token_id = ? AND project_id = ?').run(tokenId, projectId);
  else ctx.sqlite.prepare('INSERT INTO agent_grant (token_id, project_id, caps) VALUES (?, ?, ?) ON CONFLICT (token_id, project_id) DO UPDATE SET caps = excluded.caps').run(tokenId, projectId, write(caps));
}

export type AgentPatch = { access?: Cap[] | null | undefined; mayCreateProjects?: boolean | undefined; grants?: Record<string, Cap[] | null> | undefined };

/** `false`: not this person's connection, or a project they cannot open. */
export function changeAgent(ctx: DbCtx, userId: string, tokenId: string, p: AgentPatch): boolean {
  if (!ownToken(ctx, userId, tokenId)) return false;
  const mine = new Set(readable(ctx, userId));
  if (Object.keys(p.grants ?? {}).some((id) => !mine.has(id))) return false;
  ctx.sqlite.transaction(() => {
    if (p.access !== undefined) ctx.sqlite.prepare('UPDATE api_token SET access = ? WHERE id = ?').run(p.access && write(p.access), tokenId);
    if (p.mayCreateProjects !== undefined) ctx.sqlite.prepare('UPDATE api_token SET create_projects = ? WHERE id = ?').run(p.mayCreateProjects ? 1 : 0, tokenId);
    for (const [id, caps] of Object.entries(p.grants ?? {})) setGrant(ctx, tokenId, id, caps);
  })();
  return true;
}

/** Answers a request. `false`: it is not open any more, or names nothing to allow. */
export function decide(ctx: DbCtx, userId: string, requestId: string, d: { approve: boolean; projectId?: string | undefined; caps?: Cap[] | undefined }): boolean {
  const row = ctx.sqlite.prepare('SELECT * FROM agent_request WHERE id = ?').get(requestId) as RequestRow | undefined;
  if (!row || !ownToken(ctx, userId, row.token_id) || toRequest(row).state !== 'pending') return false;
  if (d.approve) {
    if (!row.create_projects && !d.projectId) return false;
    const patch: AgentPatch = {
      ...(row.create_projects ? { mayCreateProjects: true } : {}),
      ...(d.projectId ? { grants: { [d.projectId]: d.caps ?? read(row.caps) } } : {}),
    };
    if (!changeAgent(ctx, userId, row.token_id, patch)) return false;
  }
  ctx.sqlite.prepare('UPDATE agent_request SET state = ?, decided_at = ? WHERE id = ?').run(d.approve ? 'approved' : 'denied', new Date().toISOString(), requestId);
  return true;
}

/** A project that an agent made is its own to work in. */
export const claimForAgent = (ctx: DbCtx, agent: Agent, projectId: string): void => setGrant(ctx, agent.tokenId, projectId, PRESETS.all);
