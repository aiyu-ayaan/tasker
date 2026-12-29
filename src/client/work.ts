import { ID_PREFIX, type BulkItem, type Kind, type Step, type Undoable } from '@shared/api.js';
import { tx } from '@shared/i18n/index.js';
import { mergeText } from '@shared/mergeText.js';
import type { Task } from '@shared/model.js';
import type { Bootstrap, Purged } from './api.js';
import { below, without } from './outbox.js';

/**
 * What one does, as plain data: it can be drawn over what is known, sent later and sent again. Everything in here has
 * its counterpart in `Work.kt`.
 */
export type Work =
  /** The id is made here, so that what comes next can name the new thing before the server knows it. */
  | { do: 'create'; kind: Kind; input: Fields & { id: string } }
  /** `was`: what the changed fields said when one changed them. */
  | { do: 'edit'; kind: Kind; id: string; changes: Fields; was: Fields }
  | { do: 'steps'; steps: Step[]; seen: Seen }
  /** Several tasks to one place, in this order. */
  | { do: 'place'; ids: string[]; target: Target; seen: Seen }
  /** What the works before it put into the trash goes from there, for good. */
  | { do: 'purge' }
  /** An entry of the trash comes back. */
  | { do: 'restore'; trashId: string }
  /** Entries go out of the trash, for good. */
  | { do: 'empty'; trashIds: string[] };

export type Fields = Record<string, unknown>;
/** For each step what its fields said when one made it. */
type Seen = (Fields | null)[];
type Target = Extract<Step, { op: 'move' }>['target'];
export type Entity = { id: string; version: number };

const LIST_KEY = {
  task: 'tasks',
  milestone: 'milestones',
  release: 'releases',
  stage: 'stages',
  heading: 'headings',
  project: 'projects',
  group: 'groups',
  mark: 'marks',
  pillar: 'pillars',
  term: 'terms',
  catalog: 'catalogs',
  note: 'notes',
} as const satisfies Record<Kind, keyof Bootstrap>;

export const listOf = (boot: Bootstrap, kind: Kind): Entity[] => boot[LIST_KEY[kind]];
export const find = (boot: Bootstrap, kind: Kind, id: string): Entity | undefined => listOf(boot, kind).find((x) => x.id === id);

/** Ersetzt ein Objekt. */
export const replace = (boot: Bootstrap, kind: Kind, updated: Entity): Bootstrap => ({
  ...boot,
  [LIST_KEY[kind]]: listOf(boot, kind).map((x) => (x.id === updated.id ? updated : x)),
});

/** Wie `replace`, hängt das Objekt aber an, wenn es noch fehlt (fremdes Anlegen). */
export const upsert = (boot: Bootstrap, kind: Kind, object: Entity): Bootstrap =>
  find(boot, kind, object.id) ? replace(boot, kind, object) : { ...boot, [LIST_KEY[kind]]: [...listOf(boot, kind), object] };

export const drop = (boot: Bootstrap, kind: Kind, id: string): Bootstrap => ({
  ...boot,
  [LIST_KEY[kind]]: listOf(boot, kind).filter((x) => x.id !== id),
});

/* ---------------------------------------------------------------- Drawing */

const after = (list: { order: number }[]): number => Math.max(-1, ...list.map((x) => x.order)) + 1;

/** A new thing as the server will most likely make it. `version` 0: the server does not have it yet. */
function fresh(boot: Bootstrap, kind: Kind, given: Fields & { id: string }): Entity {
  const input = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) as typeof given;
  const inProject = <T extends { projectId: string }>(list: T[]): T[] => list.filter((x) => x.projectId === input['projectId']);
  const common = { version: 0, ref: 0 };
  switch (kind) {
    case 'task': {
      const up = boot.tasks.find((t) => t.id === input['parentId']);
      const place = { parentId: up?.id ?? null, milestoneId: null, groupId: null, ...(up ? {} : pick(input, ['milestoneId', 'groupId'])) } as Fields;
      const doc = !!(up ? up.doc : input['doc']);
      const beside = boot.tasks.filter((t) =>
        up ? t.parentId === up.id : place.milestoneId ? t.milestoneId === place.milestoneId : place.groupId ? t.groupId === place.groupId : t.projectId === input['projectId'],
      );
      return {
        ...common, title: '', desc: '', prio: 0, status: 'open', markId: null, coverImageId: null, playOrder: 0, upNext: false,
        changelog: '', changelogSkip: false, changelogOrder: 0, releasedIn: null, releaseId: null, archivedAt: null, tags: [], deps: [],
        sectionId: null, pillars: [], order: after(beside), ...input, ...place, doc, maturity: doc ? (input['maturity'] ?? 'idee') : null,
        doneAt: input['status'] === 'done' ? new Date().toISOString() : null,
      } as Entity;
    }
    case 'milestone':
      return {
        ...common, releaseId: null, desc: '', planned: !!input['releaseId'], status: 'open', order: after(inProject(boot.milestones)),
        qorder: after(inProject(boot.milestones).map((m) => ({ order: m.qorder }))), startDate: null, endDate: null, endAuto: false,
        doneAt: null, endChanges: [], archivedAt: null, deps: [], ...input,
      } as Entity;
    case 'release':
      return {
        ...common, name: '', title: '', desc: '', order: after(inProject(boot.releases)), readyPlanned: null, archivedAt: null,
        archivedMilestones: [], archivedBonus: 0, ...input,
      } as Entity;
    case 'stage':
      return { ...common, name: '', order: after(boot.stages.filter((s) => s.releaseId === input['releaseId'])), doneAt: null, ...input } as Entity;
    case 'heading':
      return { ...common, title: '', order: after([...boot.headings, ...boot.tasks.map((t) => ({ order: t.changelogOrder }))]), ...input } as Entity;
    case 'project':
      return { ...common, name: '', color: '#6fa896', icon: '', iconImageId: null, order: after(boot.projects), coverImageId: null, labelCovers: {}, mode: 'both', noteTypes: 'both', parentId: null, sealed: false, ...input } as Entity;
    case 'group':
      return { ...common, title: '', order: after(inProject(boot.groups)), kind: null, ...input } as Entity;
    case 'mark':
      return { ...common, emoji: '', name: '', order: after(inProject(boot.marks)), coverImageId: null, ...input } as Entity;
    case 'pillar':
      return { ...common, name: '', desc: '', order: after(inProject(boot.pillars)), ...input } as Entity;
    case 'term':
      return { ...common, term: '', desc: '', ...input } as Entity;
    case 'catalog':
      return { ...common, name: '', columns: [], rows: [], view: 'table', ...input } as Entity;
    case 'note':
      return { ...common, parentId: null, type: 'page', job: '', icon: '', title: '', desc: '', order: after(inProject(boot.notes)), updatedAt: new Date().toISOString(), ...input } as Entity;
  }
}

const pick = (o: object, keys: string[]): Fields => Object.fromEntries(keys.map((k) => [k, (o as Fields)[k] ?? null]));

/** What the server changes along with it. */
function along(boot: Bootstrap, kind: Kind, now: Entity, changes: Fields): Fields {
  const { status } = changes;
  const was = now as Task;
  const done = (kind === 'task' || kind === 'milestone') && status && status !== was.status ? { doneAt: status === 'done' ? new Date().toISOString() : null } : {};
  if (kind !== 'task') return done;
  return {
    ...done,
    // Wer in Arbeit kommt, reiht sich in „Jetzt“ hinten ein.
    ...(status === 'progress' && was.status !== 'progress' && !('playOrder' in changes)
      ? { playOrder: Math.max(0, ...boot.tasks.filter((t) => t.projectId === was.projectId).map((t) => t.playOrder)) + 1 }
      : {}),
    // Aus „Als Nächstes“ geht es, wer in Arbeit kommt oder fertig ist.
    ...((status === 'progress' || status === 'done') && !('upNext' in changes) ? { upNext: false } : {}),
  };
}

function edited(boot: Bootstrap, kind: Kind, id: string, changes: Fields): Bootstrap {
  const now = find(boot, kind, id);
  if (!now) return boot;
  const next = replace(boot, kind, { ...now, ...along(boot, kind, now, changes), ...changes } as Entity);
  if (kind !== 'milestone' || typeof changes['projectId'] !== 'string') return next;
  // Its tasks come along into the other project.
  const inside = below(boot.tasks.filter((t) => t.milestoneId === id).map((t) => t.id), boot.tasks);
  return { ...next, tasks: next.tasks.map((t) => (inside.has(t.id) ? { ...t, projectId: changes['projectId'] as string } : t)) };
}

/** Puts tasks somewhere else, side by side; as `move` and `placeTogether` in `src/server/repo.ts`. */
function placed(boot: Bootstrap, ids: string[], target: Target): Bootstrap {
  const known = ids.filter((id) => boot.tasks.some((t) => t.id === id));
  const first = boot.tasks.find((t) => t.id === known[0]);
  // Not into itself: the server refuses that, and here it would be a circle.
  if (!first || (target.parentId && below(known, boot.tasks).has(target.parentId))) return boot;
  const parentId = target.parentId ?? null;
  const milestoneId = parentId ? null : (target.milestoneId ?? null);
  const groupId = parentId || milestoneId ? null : (target.groupId ?? null);
  const up = boot.tasks.find((t) => t.id === parentId) ?? boot.milestones.find((m) => m.id === milestoneId) ?? boot.groups.find((g) => g.id === groupId);
  const goal = up?.projectId ?? target.projectId;
  const inside = below(known, boot.tasks);
  const last = Number.MAX_SAFE_INTEGER;
  const tasks = boot.tasks.map((t) => {
    if (!inside.has(t.id)) return t;
    const projectId = goal ?? t.projectId;
    if (!known.includes(t.id)) return projectId === t.projectId ? t : { ...t, projectId };
    const doc = target.doc ?? t.doc;
    const kept = projectId === t.projectId ? t.releaseId : null;
    const releaseId = parentId || milestoneId || doc ? null : target.releaseId === undefined ? kept : target.releaseId;
    return { ...t, parentId, milestoneId, groupId, projectId, doc, releaseId, order: target.order ?? t.order };
  });
  const index = target.index ?? (ids.length > 1 ? last : undefined);
  if (index === undefined) return { ...boot, tasks };
  const at = tasks.find((t) => t.id === first.id) as Task;
  const beside = tasks
    .filter(
      (t) =>
        !known.includes(t.id) && !t.archivedAt && t.parentId === parentId && t.milestoneId === milestoneId && t.groupId === groupId &&
        (parentId || milestoneId || groupId || (t.projectId === at.projectId && t.doc === at.doc)),
    )
    .sort((a, b) => a.order - b.order)
    .map((t) => t.id);
  beside.splice(index, 0, ...known);
  const order = new Map(beside.map((id, i) => [id, i]));
  return { ...boot, tasks: tasks.map((t) => (order.has(t.id) ? { ...t, order: order.get(t.id) as number } : t)) };
}

function stepped(boot: Bootstrap, s: Step): Bootstrap {
  switch (s.op) {
    case 'patch':
      return edited(boot, s.kind, s.id, s.changes);
    case 'move':
      return placed(boot, [s.id], s.target);
    case 'archive': {
      // An archived milestone takes its tasks along, one in the trash does not.
      const m = s.kind === 'milestone' && boot.milestones.find((x) => x.id === s.id);
      return without(m ? replace(boot, 'milestone', { ...m, archivedAt: 'now' } as Entity) : boot, s.kind, s.id);
    }
    case 'trash':
    case 'purge':
      return without(boot, s.kind, s.id);
    case 'outline': {
      const above: string[] = [];
      const filled = new Map<string | null, number>();
      const row = new Map(
        s.rows.map((r) => {
          above.length = r.level - 1;
          const parentId = above.at(-1) ?? null;
          above[r.level - 1] = r.id;
          const order = filled.get(parentId) ?? 0;
          filled.set(parentId, order + 1);
          return [r.id, { parentId, order }] as const;
        }),
      );
      return { ...boot, tasks: boot.tasks.map((t) => (row.has(t.id) ? { ...t, ...row.get(t.id) } : t)) };
    }
    // Only the server knows what comes back.
    case 'unarchive':
    case 'untrash':
    case 'unpurge':
      return boot;
  }
}

/** How things look with it. Does no harm if the server has it already. */
export function draw(boot: Bootstrap, w: Work): Bootstrap {
  switch (w.do) {
    case 'create':
      if (find(boot, w.kind, w.input.id)) return boot;
      return {
        ...upsert(boot, w.kind, fresh(boot, w.kind, w.input)),
        ...(w.kind === 'project' ? { access: { ...boot.access, [w.input.id]: { role: 'owner', owner: null } } } : {}),
      };
    case 'edit':
      return edited(boot, w.kind, w.id, w.changes);
    case 'steps':
      return w.steps.reduce(stepped, boot);
    case 'place':
      return placed(boot, w.ids, w.target);
    // What was in the trash only the server knows.
    case 'purge':
    case 'restore':
    case 'empty':
      return boot;
  }
}

/** What these take out of the trash. */
export const fromTrash = (works: Work[]): string[] => works.flatMap((w) => (w.do === 'restore' ? [w.trashId] : w.do === 'empty' ? w.trashIds : []));

/* ---------------------------------------------------------------- Sending */

const PLACE = ['parentId', 'milestoneId', 'groupId', 'projectId'];
/** Where something stands among others: whoever moves last decides. */
const ORDERS = ['order', 'qorder', 'playOrder', 'changelogOrder'];

export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const fieldsOf = (boot: Bootstrap, s: Step): Fields | null => {
  if (s.op !== 'patch' && s.op !== 'move') return null;
  const now = find(boot, s.op === 'move' ? 'task' : s.kind, s.id);
  return now ? pick(now, s.op === 'move' ? PLACE : Object.keys(s.changes).filter((k) => !ORDERS.includes(k))) : null;
};

export const stepsOf = (boot: Bootstrap, steps: Step[]): Work => ({ do: 'steps', steps, seen: steps.map((s) => fieldsOf(boot, s)) });

export const placeOf = (boot: Bootstrap, ids: string[], target: Target): Work => ({
  do: 'place',
  ids,
  target,
  seen: ids.map((id) => fieldsOf(boot, { op: 'move', id, version: 1, target })),
});

export const editOf = (boot: Bootstrap, kind: Kind, id: string, changes: Fields): Work => ({
  do: 'edit',
  kind,
  id,
  changes,
  was: pick(find(boot, kind, id) ?? {}, Object.keys(changes)),
});

/** Somebody else changed the same thing in the meantime. */
export class Clash extends Error {
  readonly status = 409;
  constructor() {
    super(tx('store.sameChangedElsewhere'));
  }
}

/** With the versions the server has now. What was changed besides does not matter, the same field does. */
function current(base: Bootstrap, steps: Step[], seen: Seen): Step[] {
  const before = new Map<string, number>();
  return steps.flatMap((s, i) => {
    // Of several, those that are gone already must not stop the others. One alone may lie in the archive.
    if (steps.length > 1 && (s.op === 'trash' || s.op === 'archive') && !find(base, s.kind, s.id)) return [];
    if (s.op !== 'patch' && s.op !== 'move') return s;
    const now = find(base, s.op === 'move' ? 'task' : s.kind, s.id);
    const was = seen[i];
    if (!now || !was) return s;
    const wanted = (s.op === 'move' ? s.target : s.changes) as Fields;
    if (Object.keys(was).some((k) => !same((now as unknown as Fields)[k], was[k]) && !same((now as unknown as Fields)[k], wanted[k]))) throw new Clash();
    const earlier = before.get(s.id) ?? 0;
    before.set(s.id, earlier + 1);
    return { ...s, version: now.version + earlier };
  });
}

const LISTS = ['tags', 'deps', 'pillars'];

/** One's own change on top of what the thing says now. */
export function rebase(now: Fields, was: Fields, changes: Fields): { changes: Fields; lost: boolean } {
  const next = { ...changes };
  let lost = false;
  for (const k of Object.keys(changes)) {
    if (ORDERS.includes(k) || same(now[k], was[k]) || same(now[k], changes[k])) continue;
    if (k === 'desc') {
      const merged = mergeText(String(was[k] ?? ''), String(changes[k]), String(now[k] ?? ''));
      next[k] = merged.text;
      lost ||= merged.lost;
    } else if (LISTS.includes(k)) {
      const [theirs, before, mine] = [now[k], was[k], changes[k]].map((x) => (x ?? []) as string[]) as [string[], string[], string[]];
      next[k] = [...theirs.filter((x) => mine.includes(x) || !before.includes(x)), ...mine.filter((x) => !before.includes(x) && !theirs.includes(x))];
    } else throw new Clash();
  }
  return { changes: next, lost };
}

export type Server = {
  create: <T>(kind: Kind, input: Fields, key: string) => Promise<T>;
  patch: <T>(kind: Kind, id: string, version: number, changes: Fields, key: string) => Promise<T>;
  steps: (steps: Step[], key: string) => Promise<Undoable>;
  bulk: (items: BulkItem[], action: { type: 'move'; target: Target }, key: string) => Promise<Undoable>;
  emptyTrash: (ids: string[], key: string) => Promise<Purged>;
  restoreTrash: (id: string, key: string) => Promise<Restored>;
};

type Known = {
  api: Server;
  /** What the server last said. */
  base: () => Bootstrap | null;
  know: (change: (boot: Bootstrap) => Bootstrap) => void;
};

export type Restored = { kind: string; id: string; label: string };

/** `reload`: the server may have changed more than it said. `lost`: texts somebody else wrote in at the same place. */
export type Performed = { undo: Step[]; images: number; reload: boolean; lost: { kind: Kind; id: string; base: string; ours: string; theirs: string }[]; restored?: Restored };

const TRIES = 5;

/**
 * Sends the works of one change one after another. Safe to call again after a lost connection: `key` stays the same, so
 * the server only answers for what it has done already.
 */
export async function perform(works: Work[], key: string, { api, base, know }: Known): Promise<Performed> {
  const out: Performed = { undo: [], images: 0, reload: false, lost: [] };

  /** Takes over what somebody else changed in between, and tries again on top of it. */
  const insist = async <T>(send: (boot: Bootstrap) => Promise<T>): Promise<T> => {
    for (let i = 1; ; i++) {
      const boot = base();
      if (!boot) throw new Clash();
      try {
        return await send(boot);
      } catch (e) {
        const theirs = (e as { status?: number; current?: Entity } | null)?.current;
        const kind = theirs?.id && (Object.keys(LIST_KEY) as Kind[]).find((k) => find(boot, k, theirs.id));
        if ((e as { status?: number }).status !== 409 || !kind || i === TRIES || find(boot, kind, theirs.id)?.version === theirs.version) throw e;
        know((b) => replace(b, kind, theirs));
      }
    }
  };
  /** Takes over what several steps did, with the versions the server names. */
  const stepsDone = (w: Work, undo: Step[]): void =>
    know((b) =>
      undo.reduce((x, s) => {
        const kind = s.op === 'move' ? 'task' : s.op === 'patch' ? s.kind : null;
        const now = kind && 'id' in s && find(x, kind, s.id);
        return kind && now && 'version' in s ? replace(x, kind, { ...now, version: Math.max(now.version, s.version) }) : x;
      }, draw(b, w)),
    );

  for (const [i, w] of works.entries()) {
    const part = `${key}-${i}`;
    switch (w.do) {
      case 'create':
        try {
          const made = await api.create<Entity>(w.kind, w.input, part);
          know((b) => upsert(b, w.kind, made));
        } catch (e) {
          // An id of one's own that exists already: it arrived the first time.
          if ((e as { status?: number } | null)?.status !== 409) throw e;
          out.reload = true;
        }
        out.undo.unshift({ op: 'purge', kind: w.kind, id: w.input.id });
        // A project brings its marks along, a release its channels; a section may land on another level.
        out.reload ||= w.kind === 'project' || w.kind === 'release' || w.kind === 'stage' || w.kind === 'milestone' || (w.kind === 'task' && !!w.input['parentId']);
        break;
      case 'edit': {
        const { was, now } = await insist(async (boot) => {
          const was = find(boot, w.kind, w.id);
          if (!was) throw new Clash();
          const mine = rebase(was as unknown as Fields, w.was, w.changes);
          const now = await api.patch<Entity>(w.kind, w.id, was.version, mine.changes, part);
          if (mine.lost) {
            const [base, ours, theirs] = [w.was, w.changes, was as unknown as Fields].map((x) => String(x['desc'] ?? '')) as [string, string, string];
            out.lost.push({ kind: w.kind, id: w.id, base, ours, theirs });
          }
          return { was, now };
        });
        know((b) => replace(b, w.kind, now));
        const { changes, kind } = w;
        out.reload ||=
          // Der Status einer Unteraufgabe kann den der Eltern-Aufgaben mitziehen.
          (kind === 'task' && 'status' in changes && !!(now as Task).parentId) ||
          // Release-Stempel anderer Aufgaben können mitgehen.
          kind === 'stage' || kind === 'release' || (kind === 'milestone' && ['status', 'releaseId', 'projectId'].some((k) => k in changes));
        out.undo.unshift({
          op: 'patch',
          kind,
          id: w.id,
          version: now.version,
          // Mit dem Status kommt auch der Platz im Spiel zurück.
          changes: pick(was, [...Object.keys(changes), ...(kind === 'task' && 'status' in changes ? ['playOrder', 'upNext'] : [])]),
        });
        break;
      }
      case 'steps': {
        const { undo } = await insist(async (boot) => {
          const steps = current(boot, w.steps, w.seen);
          return steps.length ? api.steps(steps, part) : { undo: [] };
        });
        stepsDone(w, undo);
        out.undo.unshift(...undo);
        out.reload = true;
        break;
      }
      case 'place': {
        const { undo } = await insist((boot) => {
          const steps = current(boot, w.ids.map((id) => ({ op: 'move', id, version: 1, target: w.target })), w.seen);
          return api.bulk(steps.flatMap((s) => (s.op === 'move' ? [{ id: s.id, version: s.version }] : [])), { type: 'move', target: w.target }, part);
        });
        stepsDone(w, undo);
        out.undo.unshift(...undo);
        out.reload = true;
        break;
      }
      case 'purge': {
        const ids = out.undo.flatMap((s) => (s.op === 'untrash' ? [s.trashId] : []));
        if (!ids.length) break;
        const { undo, images } = await api.emptyTrash(ids, part);
        out.undo = undo.length ? [...undo, ...out.undo] : [];
        out.images += images;
        out.reload = true;
        break;
      }
      case 'restore':
        out.restored = await api.restoreTrash(w.trashId, part);
        out.reload = true;
        break;
      case 'empty': {
        const { undo, images } = await api.emptyTrash(w.trashIds, part);
        out.undo = [...undo, ...out.undo];
        out.images += images;
        // Mit einem Bild ändern sich auch Beschreibungen (der Hinweis tritt an seine Stelle).
        out.reload ||= images > 0;
        break;
      }
    }
  }
  return out;
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const random = (n: number): string => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => LETTERS[b & 63]).join('');

/** An id in the shape of the server's own (`newId`). */
export const ownId = (kind: Kind): string => ID_PREFIX[kind] + random(12);
export const newKey = (): string => random(24);
