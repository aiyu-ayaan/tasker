import { createHash } from 'node:crypto';
import { sealedFor } from '../shared/sealed.js';
import { FIELDS, textSlots, type StoredText, type SwappedText, type TextKind } from '../shared/sealedFields.js';
import type { Mark } from '../shared/model.js';
import { tx } from '../shared/i18n/index.js';
import { TRASH_PROJECT } from './access.js';
import type { DbCtx } from './db.js';
import { pack, unpack } from './packing.js';
import { filesNeedKey } from './sealedFiles.js';
import { checkSealed, crossing, isSealed, setProjectKey } from './sealing.js';

/**
 * Every stored text of some items, so that a client can give all of them back sealed with another
 * key, or readable. The server puts them into its own rows and changes nothing else.
 */

type Row = Record<string, unknown>;
type Item = { kind: TextKind; id: string; row: Row; fields: Row; project: string; save: (fields: Row) => void };

/** Kinds whose text people write together, see `textOf` in `repo.ts`. */
const LIVE = new Set<TextKind>(['note', 'task', 'milestone', 'release']);

const TABLE: Record<Exclude<TextKind, 'trash'>, string> = {
  project: 'project', mark: 'mark', group: '"group"', release: '"release"', stage: 'release_stage', heading: 'release_heading', milestone: 'milestone',
  task: 'task', pillar: 'pillar', term: 'term', catalog: 'catalog', note: 'note', drawing: 'drawing', log: 'section_log',
  folder: 'image_folder', image: 'image', file: 'file', canvas: 'canvas_item',
};
/** The parts of an entry in the trash that hold text. */
const IN_TRASH = {
  tasks: 'task', marks: 'mark', groups: 'group', releases: 'release', stages: 'stage', headings: 'heading', milestones: 'milestone',
  drawings: 'drawing', pillars: 'pillar', terms: 'term', catalogs: 'catalog', notes: 'note', canvas: 'canvas', sectionLog: 'log',
} as const;

/** The texts of a row, shaped as in requests. */
export function fieldsOf(kind: TextKind, row: Row): Row {
  const fields = Object.fromEntries(FIELDS[kind].filter((c) => typeof row[c] === 'string').map((c) => [c, row[c]]));
  if (kind === 'project') return { ...fields, labelCovers: JSON.parse(String(row['label_covers'] ?? '{}')) as unknown };
  if (kind === 'catalog') return { ...fields, columns: JSON.parse(String(row['columns'])) as unknown, rows: JSON.parse(String(row['rows'])) as unknown };
  if (kind !== 'drawing') return fields;
  const scene = JSON.parse(unpack(String(row['shapes']))) as unknown;
  const svg = typeof row['preview_svg'] === 'string' ? { svg: unpack(row['preview_svg']) } : {};
  return { ...fields, ...svg, scene: Array.isArray(scene) ? { elements: scene } : scene };
}

/** The other way round. */
export function columnsOf(kind: TextKind, { labelCovers, columns, rows, scene, svg, ...fields }: Row): Row {
  if (kind === 'project') return { ...fields, label_covers: JSON.stringify(labelCovers) };
  if (kind === 'catalog') return { ...fields, columns: JSON.stringify(columns), rows: JSON.stringify(rows) };
  if (kind !== 'drawing') return fields;
  const { elements } = scene as { elements: unknown[] };
  const only = elements.length === 1 ? elements[0] : null;
  // Readable again, the scene is no longer one text.
  const shapes = typeof only === 'string' && !sealedFor(only) ? only : JSON.stringify(scene);
  return { ...fields, ...(svg === undefined ? {} : { preview_svg: pack(String(svg)) }), shapes: pack(shapes) };
}

/** Everything of the project that lies in the trash. */
function inTrash(ctx: DbCtx, project: string): Item[] {
  const out: Item[] = [];
  for (const row of ctx.sqlite.prepare(`SELECT x.* FROM trash x WHERE ${TRASH_PROJECT} = ?`).all(project) as Row[]) {
    const id = String(row['id']);
    const payload = JSON.parse(String(row['payload'])) as Record<string, unknown>;
    const rowsOf = (part: string): Row[] => (payload[part] as Row[] | undefined) ?? [];
    const store = (column: 'title' | 'payload', value: unknown): void =>
      void ctx.sqlite.prepare(`UPDATE trash SET ${column} = ? WHERE id = ?`).run(value, id);
    const add = (kind: TextKind, part: Row, at: string, fields = fieldsOf(kind, part)): void => {
      const save = (f: Row): void => {
        Object.assign(part, 'tags' in f ? { tag: (f['tags'] as string[])[0] } : columnsOf(kind, f));
        store('payload', JSON.stringify(payload));
      };
      out.push({ kind, id: `${id}/${at}`, row: part, fields, project, save });
    };
    const save = (f: Row): void => {
      store('title', f['title']);
      store('payload', JSON.stringify(Object.assign(payload, { where: f['where'] })));
    };
    out.push({ kind: 'trash', id, row, fields: { title: row['title'], where: payload['where'] }, project, save });
    add(payload['kind'] as TextKind, payload['row'] as Row, 'row');
    for (const [part, kind] of Object.entries(IN_TRASH)) {
      rowsOf(part).forEach((r, i) => {
        if (kind !== 'log' || r['kind'] !== 'maturity') add(kind, r, `${part}/${i}`);
      });
    }
    rowsOf('tags').forEach((r, i) => add('task', r, `tags/${i}`, { tags: [r['tag']] }));
  }
  return out;
}

/** Tasks with everything below them, milestones with their tasks, with drawings and history; of a project all there is. */
function itemsOf(ctx: DbCtx, ids: string[]): Item[] {
  const all = (sql: string, ...p: unknown[]): Row[] => ctx.sqlite.prepare(sql).all(...p) as Row[];
  const given = JSON.stringify(ids);
  const IDS = '(SELECT value FROM json_each(?))';
  const projects = all(`SELECT * FROM project WHERE id IN ${IDS}`, given);
  const milestones = all(`SELECT * FROM milestone WHERE id IN ${IDS} OR project_id IN ${IDS}`, given, given);
  const tasks = all(
    `WITH RECURSIVE sub(id) AS (
       SELECT id FROM task WHERE id IN ${IDS} OR milestone_id IN ${IDS} OR project_id IN ${IDS}
       UNION SELECT t.id FROM task t JOIN sub ON t.parent_id = sub.id
     ) SELECT * FROM task WHERE id IN (SELECT id FROM sub)`,
    given,
    given,
    given,
  );
  const releases = all(`SELECT * FROM "release" WHERE project_id IN ${IDS}`, given);
  const [t, m, r] = [tasks, milestones, releases].map((rows) => JSON.stringify(rows.map((x) => x['id'])));
  const notes = all(`SELECT id, project_id FROM note WHERE project_id IN ${IDS}`, given);
  const home = new Map([...tasks, ...milestones, ...releases, ...notes].map((x) => [x['id'], String(x['project_id'])]));
  const tags = new Map<unknown, unknown[]>();
  for (const x of all(`SELECT task_id, tag FROM task_tag WHERE task_id IN ${IDS} ORDER BY tag`, t)) {
    tags.set(x['task_id'], [...(tags.get(x['task_id']) ?? []), x['tag']]);
  }
  const save = (kind: Exclude<TextKind, 'trash'>, id: unknown, { tags: labels, ...fields }: Row): void => {
    const columns = Object.entries(columnsOf(kind, fields));
    const sets = columns.map(([c]) => `"${c}" = ?`).join(', ');
    ctx.sqlite.prepare(`UPDATE ${TABLE[kind]} SET ${sets} WHERE id = ?`).run(...columns.map(([, v]) => v), id);
    (labels as string[] | undefined)?.forEach((label, i) => {
      ctx.sqlite.prepare('UPDATE task_tag SET tag = ? WHERE task_id = ? AND tag = ?').run(label, id, tags.get(id)?.[i]);
    });
  };
  /** `owner`: the column that leads to the project. */
  const item = (kind: Exclude<TextKind, 'trash'>, owner: string) => (row: Row): Item => ({
    kind,
    id: String(row['id']),
    row,
    fields: { ...fieldsOf(kind, row), ...(kind === 'task' ? { tags: [...(tags.get(row['id']) ?? [])] } : {}) },
    project: home.get(row[owner]) ?? String(row[owner]),
    save: (fields) => save(kind, row['id'], fields),
  });
  return [
    ...projects.map(item('project', 'id')),
    ...tasks.map(item('task', 'id')),
    ...milestones.map(item('milestone', 'id')),
    ...releases.map(item('release', 'id')),
    ...all(`SELECT * FROM drawing WHERE task_id IN ${IDS}`, t).map(item('drawing', 'task_id')),
    ...all(`SELECT * FROM drawing WHERE milestone_id IN ${IDS}`, m).map(item('drawing', 'milestone_id')),
    ...all(`SELECT * FROM canvas_item WHERE note_id IN ${IDS}`, JSON.stringify(notes.map((x) => x['id']))).map(item('canvas', 'note_id')),
    ...all(`SELECT * FROM section_log WHERE kind <> 'maturity' AND task_id IN ${IDS}`, t).map(item('log', 'task_id')),
    ...(['stage', 'heading'] as const).flatMap((k) => all(`SELECT * FROM ${TABLE[k]} WHERE release_id IN ${IDS}`, r).map(item(k, 'release_id'))),
    ...(['mark', 'group', 'pillar', 'term', 'catalog', 'note', 'folder', 'image', 'file'] as const).flatMap((k) =>
      all(`SELECT * FROM ${TABLE[k]} WHERE project_id IN ${IDS}`, given).map(item(k, 'project_id')),
    ),
    ...projects.flatMap((x) => inTrash(ctx, String(x['id']))),
  ];
}

/** Changes when any text of the item does. */
const stamp = (i: Item): string => createHash('sha256').update(JSON.stringify(textSlots(i.kind, i.fields).map((s) => s.value))).digest('base64url');

/** `ids`: tasks, milestones or a project. */
export const storedTexts = (ctx: DbCtx, ids: string[]): StoredText[] =>
  itemsOf(ctx, ids).map((i) => ({
    kind: i.kind,
    id: i.id,
    was: stamp(i),
    up: ((i.kind === 'task' ? (i.row['parent_id'] ?? i.row['milestone_id']) : (i.row['task_id'] ?? i.row['milestone_id'])) as string | undefined) ?? null,
    mark: (i.row['mark_id'] as string | undefined) ?? null,
    texts: textSlots(i.kind, i.fields).map((s) => ({ value: s.value, label: s.label })),
  }));

/** The marks these tasks carry, and those of the projects they go to. */
export const marksFor = (ctx: DbCtx, texts: StoredText[], projects: string[]): Mark[] =>
  ctx.sqlite
    .prepare('SELECT id, project_id AS projectId, emoji, name FROM mark WHERE id IN (SELECT value FROM json_each(?)) OR project_id IN (SELECT value FROM json_each(?)) ORDER BY sort_order')
    .all(JSON.stringify(texts.flatMap((t) => t.mark ?? [])), JSON.stringify(projects)) as Mark[];

/** The texts among them that are written live. */
export const liveIds = (texts: Pick<StoredText, 'kind' | 'id'>[]): string[] =>
  texts.filter((t) => LIVE.has(t.kind) && !t.id.includes('/')).map((t) => t.id);

/** Puts the texts into their places. Every item has to be there, and none may have changed since a client got them. */
function swap(items: Item[], texts: SwappedText[]): void {
  const given = new Map(texts.map((t) => [`${t.kind} ${t.id}`, t]));
  if (items.length !== given.size) throw new Error(tx('sealing.changedMeanwhile'));
  for (const i of items) {
    const to = given.get(`${i.kind} ${i.id}`);
    const slots = textSlots(i.kind, i.fields);
    if (!to || to.was !== stamp(i) || to.texts.length !== slots.length) throw new Error(tx('sealing.changedMeanwhile'));
    slots.forEach((s, n) => s.set(to.texts[n] as string | number));
    i.save(i.fields);
  }
}

export type Moving = { texts: SwappedText[]; marks: Record<string, string> };

/** Between the middleware that reads what a request brings along and the change itself. */
export const MOVING = 'moving';

/**
 * Lets `fn` move items between projects with different keys. `texts` are all their texts as they
 * have to be there; `marks` says which mark stands for which. All of it happens, or nothing.
 */
export function withTexts<T>(ctx: DbCtx, { texts, marks }: Moving, fn: () => T): T {
  return ctx.sqlite.transaction(() => {
    const before = itemsOf(ctx, liveIds(texts));
    swap(before, texts);
    const mark = ctx.sqlite.prepare('UPDATE task SET mark_id = ? WHERE id = ?');
    for (const i of before) if (i.kind === 'task' && marks[String(i.row['mark_id'])]) mark.run(marks[String(i.row['mark_id'])], i.id);
    const { result, crossed } = crossing(fn);
    // Only what really moved may have been touched, and all of it has to fit where it is now.
    const after = itemsOf(ctx, crossed);
    const moved = new Set(after.map((i) => `${i.kind} ${i.id}`));
    if (texts.some((t) => !moved.has(`${t.kind} ${t.id}`))) throw new Error(tx('sealing.changedMeanwhile'));
    for (const i of after) checkSealed(ctx, i.project, i.kind, i.fields);
    return result;
  })();
}

const checkAll = (ctx: DbCtx, project: string, items: Item[]): void => items.forEach((i) => checkSealed(ctx, project, i.kind, i.fields));

/**
 * Turns encryption of a project on or off. With `key` it is on from now on, and that is the key.
 * Both are stored together or not at all: texts without their key would be lost. Gives back the texts in the trash: nobody has them open, but
 * the live server may still keep their documents.
 */
export const setSealed = (ctx: DbCtx, project: string, key: string | null, texts: SwappedText[]): string[] =>
  ctx.sqlite.transaction(() => {
    if (isSealed(ctx, project) === !!key) throw new Error(tx('sealing.changedMeanwhile'));
    const items = itemsOf(ctx, [project]);
    swap(items, texts);
    ctx.sqlite
      .prepare('UPDATE project SET sealed = ?, updated_at = ?, version = version + 1 WHERE id = ?')
      .run(key ? 1 : 0, new Date().toISOString(), project);
    if (key) {
      // After turning off the old key stays: pictures and files need it until each has been opened.
      if (filesNeedKey(ctx, project)) throw new Error(tx('sealing.filesLeft'));
      setProjectKey(ctx, project, key);
    }
    checkAll(ctx, project, itemsOf(ctx, [project]));
    return items.filter((i) => LIVE.has(i.kind) && i.id.includes('/') && typeof i.row['id'] === 'string').map((i) => i.row['id'] as string);
  })();

/** "Undo" brings entries back into the trash as they were. Since then their project may have been encrypted, or no longer be. */
export function checkTrash(ctx: DbCtx, entries: string[]): void {
  const projects = ctx.sqlite
    .prepare(`SELECT DISTINCT p.id FROM trash x JOIN project p ON p.id = ${TRASH_PROJECT} WHERE x.id IN (SELECT value FROM json_each(?))`)
    .pluck()
    .all(JSON.stringify(entries)) as string[];
  for (const p of projects) checkAll(ctx, p, inTrash(ctx, p));
}
