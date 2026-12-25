import { allows, noteRole, ownerOf, pathOf, peopleOn, projectPath, projectRole, readable, asRoot, type Viewer } from './access.js';
import { userById } from './auth.js';
import type { DbCtx } from './db.js';
import { loadBootstrap, type Bootstrap } from './repo.js';
import type { ProjectAccess, Role, SharedNote, ShareInfo, ShareLevel, SharePerson, ShareRole } from '../shared/api.js';
import { tx } from '../shared/i18n/index.js';

/** Sharing a project or a page: who may open it, and what somebody sees who opens it by link. */

const linkOf = (ctx: DbCtx, id: string): { level: ShareLevel; role: ShareRole } =>
  (ctx.sqlite.prepare('SELECT level, role FROM share_link WHERE id = ?').get(id) as { level: ShareLevel; role: ShareRole } | undefined) ?? {
    level: 'restricted',
    role: 'view',
  };

/** Whether anybody but the owner may open it. */
const isShared = (ctx: DbCtx, id: string): boolean =>
  !!ctx.sqlite.prepare('SELECT 1 FROM share_link WHERE id = :id UNION ALL SELECT 1 FROM share_member WHERE id = :id').get({ id });

/** The project or page with this id; anything else cannot be shared. */
export function fileOf(ctx: DbCtx, id: string): { kind: 'project' | 'note'; projectId: string } | null {
  const page = pathOf(ctx, id)[0];
  if (page) return { kind: 'note', projectId: page.projectId };
  return ctx.sqlite.prepare('SELECT 1 FROM project WHERE id = ?').get(id) ? { kind: 'project', projectId: id } : null;
}

export function shareInfo(ctx: DbCtx, id: string): ShareInfo {
  const above = pathOf(ctx, id);
  const projects = above[0] ? projectPath(ctx, above[0].projectId) : projectPath(ctx, id).slice(1);
  const name = ctx.sqlite.prepare('SELECT name FROM project WHERE id = ?').pluck();
  return {
    ...linkOf(ctx, id),
    people: ctx.sqlite
      .prepare(
        `SELECT u.id, u.name, u.email, u.avatar, s.role FROM share_member s JOIN user u ON u.id = s.user_id
          WHERE s.id = ? ORDER BY lower(u.name), u.email`,
      )
      .all(id) as SharePerson[],
    inherited: [
      ...above.slice(1).map((n) => ({ id: n.id, title: n.title, kind: 'note' as const })),
      ...projects.map((p) => ({ id: p, title: name.get(p) as string, kind: 'project' as const })),
    ].filter((x) => isShared(ctx, x.id)),
  };
}

type Person = { id: string; name: string; avatar: string };

/** The owner, then everybody listed on the project or above it. Without email, as viewers read this too. */
export const peopleIn = (ctx: DbCtx, projectId: string): Person[] => {
  const owner = ownerOf(ctx, projectId);
  return ctx.sqlite
    .prepare('SELECT id, name, avatar FROM user WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id <> ?, lower(name), id')
    .all(JSON.stringify([owner, ...peopleOn(ctx, [projectId])]), owner) as Person[];
};

export function setLink(ctx: DbCtx, id: string, level: ShareLevel, role: ShareRole): void {
  if (level === 'restricted') ctx.sqlite.prepare('DELETE FROM share_link WHERE id = ?').run(id);
  else {
    ctx.sqlite
      .prepare(
        `INSERT INTO share_link (id, level, role) VALUES (?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET level = excluded.level, role = excluded.role`,
      )
      .run(id, level, role);
  }
}

/** Adds a person or changes their role. Returns an error text, or `null`. */
export function addPerson(ctx: DbCtx, id: string, projectId: string, email: string, role: ShareRole): string | null {
  const found = ctx.sqlite.prepare('SELECT id FROM user WHERE email = ?').get(email) as { id: string } | undefined;
  if (!found) return tx('shares.noAccount', email);
  if (found.id === ownerOf(ctx, projectId)) return tx('shares.isTheOwner');
  ctx.sqlite
    .prepare('INSERT INTO share_member (id, user_id, role) VALUES (?, ?, ?) ON CONFLICT (id, user_id) DO UPDATE SET role = excluded.role')
    .run(id, found.id, role);
  return null;
}

export const removePerson = (ctx: DbCtx, id: string, userId: string): boolean =>
  ctx.sqlite.prepare('DELETE FROM share_member WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;

/** What the start data says about access. */
export type AccessInfo = {
  /** For every project in it. */
  access: Record<string, ProjectAccess>;
  /** Pages others shared alone. */
  sharedNotes: SharedNote[];
  /** Own projects and pages that others may open. */
  shared: string[];
};

const accessTo = (ctx: DbCtx, who: Viewer, projectId: string, role: Role): ProjectAccess => {
  const ownerId = ownerOf(ctx, projectId);
  const owner = ownerId && ownerId !== who?.id ? userById(ctx, ownerId) : null;
  // Only the name: the email is nobody's business who has the link.
  return { role, owner: owner && { name: owner.name, avatar: owner.avatar } };
};

export function accessInfo(ctx: DbCtx, userId: string, projects: { id: string }[]): AccessInfo {
  const who = { id: userId };
  const access: AccessInfo['access'] = {};
  for (const p of projects) access[p.id] = accessTo(ctx, who, p.id, projectRole(ctx, who, p.id) ?? 'view');
  const known = new Set(readable(ctx, userId));
  const notes = ctx.sqlite
    .prepare(
      `SELECT n.id, n.title, n.icon, n.project_id AS projectId, s.role FROM share_member s JOIN note n ON n.id = s.id
        WHERE s.user_id = ? ORDER BY lower(n.title)`,
    )
    .all(userId) as (Omit<SharedNote, 'owner'> & { projectId: string })[];
  return {
    access,
    sharedNotes: notes
      .filter((n) => !known.has(n.projectId))
      .map(({ projectId, ...n }) => ({ ...n, owner: userById(ctx, ownerOf(ctx, projectId) ?? '')?.name ?? '' })),
    shared: (
      ctx.sqlite
        .prepare(
          `SELECT s.id FROM (SELECT id FROM share_link UNION SELECT id FROM share_member) s
             LEFT JOIN note n ON n.id = s.id
             JOIN resource_owner o ON o.id = COALESCE(n.project_id, s.id) WHERE o.user_id = ?`,
        )
        .all(userId) as { id: string }[]
    ).map((r) => r.id),
  };
}

/**
 * The start data for one project or page opened by its link. A page comes with the pages
 * below it and a project without a name: whoever has the page learns nothing of the rest.
 */
export function openFile(ctx: DbCtx, who: Viewer, id: string): (Bootstrap & AccessInfo) | null {
  const file = fileOf(ctx, id);
  const role = file && (file.kind === 'note' ? noteRole(ctx, who, id) : projectRole(ctx, who, id));
  if (!file || !role || !allows(role, 'view')) return null;
  const boot = loadBootstrap(ctx, [file.projectId]);
  const info = { access: { [file.projectId]: accessTo(ctx, who, file.projectId, role) }, sharedNotes: [], shared: [] };
  if (file.kind === 'project') return { ...boot, projects: boot.projects.map((p) => ({ ...p, parentId: null })), ...info };

  const below = new Set([id]);
  for (let size = 0; size !== below.size; ) {
    size = below.size;
    for (const n of boot.notes) if (n.parentId && below.has(n.parentId)) below.add(n.id);
  }
  const empty = Object.fromEntries(Object.entries(boot).map(([k, v]) => [k, Array.isArray(v) ? [] : {}])) as unknown as Bootstrap;
  return {
    ...empty,
    projects: boot.projects.map((p) => ({ ...p, name: '', icon: '', iconImageId: null, coverImageId: null, labelCovers: {}, parentId: null, mode: 'notes' as const })),
    notes: boot.notes.filter((n) => below.has(n.id)).map((n) => asRoot(n, id)),
    ...info,
  };
}
