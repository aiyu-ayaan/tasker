import { createHash } from 'node:crypto';
import type { Kind } from '../shared/api.js';
import { sealedFor } from '../shared/sealed.js';
import type { SwappedText, StoredText } from '../shared/sealedFields.js';
import { textSlots } from '../shared/sealedFields.js';
import type { Mark } from '../shared/model.js';
import { tx } from '../shared/i18n/index.js';
import type { DbCtx } from './db.js';
import { pack, unpack } from './packing.js';
import { checkSealed, crossing } from './sealing.js';

/**
 * Every stored text of some items, so that a client can give all of them back sealed with another
 * key, or readable. The server puts them into its own rows and changes nothing else.
 */

type Row = Record<string, unknown>;
type TextKind = Kind | 'drawing' | 'log';
type Item = { kind: TextKind; id: string; row: Row; fields: Row; project: string };

const TABLE: Partial<Record<TextKind, string>> = { task: 'task', milestone: 'milestone', drawing: 'drawing', log: 'section_log' };
const COLUMNS: Partial<Record<TextKind, string[]>> = { task: ['title', 'desc', 'changelog'], milestone: ['title', 'desc'], log: ['before', 'after'] };

/** The texts of a row, shaped as in requests. */
function fieldsOf(kind: TextKind, row: Row): Row {
  if (kind !== 'drawing') return Object.fromEntries(COLUMNS[kind]!.map((c) => [c, row[c]]));
  const scene = JSON.parse(unpack(String(row['shapes']))) as unknown;
  return { name: row['name'], svg: row['preview_svg'] === null ? null : unpack(String(row['preview_svg'])), scene: Array.isArray(scene) ? { elements: scene } : scene };
}

/** The other way round. */
function columnsOf(kind: TextKind, fields: Row): Row {
  if (kind !== 'drawing') return fields;
  const { elements } = fields['scene'] as { elements: unknown[] };
  const only = elements.length === 1 ? elements[0] : null;
  // Readable again, the scene is no longer one text.
  const scene = typeof only === 'string' && !sealedFor(only) ? only : JSON.stringify(fields['scene']);
  return { name: fields['name'], preview_svg: fields['svg'] === null ? null : pack(String(fields['svg'])), shapes: pack(scene) };
}

/** Tasks with everything below them, milestones with their tasks, and the drawings and history of all. */
function itemsOf(ctx: DbCtx, ids: string[]): Item[] {
  const all = (sql: string, ...p: unknown[]): Row[] => ctx.sqlite.prepare(sql).all(...p) as Row[];
  const given = JSON.stringify(ids);
  const milestones = all('SELECT * FROM milestone WHERE id IN (SELECT value FROM json_each(?))', given);
  const tasks = all(
    `WITH RECURSIVE sub(id) AS (
       SELECT id FROM task WHERE id IN (SELECT value FROM json_each(?)) OR milestone_id IN (SELECT value FROM json_each(?))
       UNION SELECT t.id FROM task t JOIN sub ON t.parent_id = sub.id
     ) SELECT * FROM task WHERE id IN (SELECT id FROM sub)`,
    given,
    given,
  );
  const [t, m] = [tasks, milestones].map((rows) => JSON.stringify(rows.map((r) => r['id'])));
  const home = new Map([...tasks, ...milestones].map((r) => [r['id'], String(r['project_id'])]));
  const tags = new Map<unknown, unknown[]>();
  for (const r of all('SELECT task_id, tag FROM task_tag WHERE task_id IN (SELECT value FROM json_each(?)) ORDER BY tag', t)) {
    tags.set(r['task_id'], [...(tags.get(r['task_id']) ?? []), r['tag']]);
  }
  const item = (kind: TextKind, owner: unknown) => (row: Row): Item => ({
    kind,
    id: String(row['id']),
    row,
    fields: { ...fieldsOf(kind, row), ...(kind === 'task' ? { tags: tags.get(row['id']) ?? [] } : {}) },
    project: home.get(row[String(owner)]) as string,
  });
  return [
    ...tasks.map(item('task', 'id')),
    ...milestones.map(item('milestone', 'id')),
    ...all('SELECT * FROM drawing WHERE task_id IN (SELECT value FROM json_each(?))', t).map(item('drawing', 'task_id')),
    ...all('SELECT * FROM drawing WHERE milestone_id IN (SELECT value FROM json_each(?))', m).map(item('drawing', 'milestone_id')),
    ...all(`SELECT * FROM section_log WHERE kind <> 'maturity' AND task_id IN (SELECT value FROM json_each(?))`, t).map(item('log', 'task_id')),
  ];
}

/** Changes when any text of the item does. */
const stamp = (i: Item): string => createHash('sha256').update(JSON.stringify(textSlots(i.kind, i.fields).map((s) => s.value))).digest('base64url');

/** `ids`: tasks and milestones. */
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
export const liveIds = (texts: StoredText[]): string[] => texts.filter((t) => t.kind === 'task' || t.kind === 'milestone').map((t) => t.id);

export type Moving = { texts: SwappedText[]; marks: Record<string, string> };

/** Between the middleware that reads what a request brings along and the change itself. */
export const MOVING = 'moving';

/**
 * Lets `fn` move items between projects with different keys. `texts` are all their texts as they
 * have to be there; `marks` says which mark stands for which. All of it happens, or nothing.
 */
export function withTexts<T>(ctx: DbCtx, { texts, marks }: Moving, fn: () => T): T {
  return ctx.sqlite.transaction(() => {
    const given = new Map(texts.map((t) => [`${t.kind} ${t.id}`, t]));
    const before = itemsOf(ctx, texts.filter((t) => t.kind === 'task' || t.kind === 'milestone').map((t) => t.id));
    if (before.length !== given.size) throw new Error(tx('sealing.changedMeanwhile'));
    const mark = ctx.sqlite.prepare('UPDATE task SET mark_id = ? WHERE id = ?');
    for (const i of before) {
      const to = given.get(`${i.kind} ${i.id}`);
      const slots = textSlots(i.kind, i.fields);
      if (!to || to.was !== stamp(i) || to.texts.length !== slots.length) throw new Error(tx('sealing.changedMeanwhile'));
      slots.forEach((s, n) => s.set(to.texts[n] as string | number));
      const { tags, ...fields } = i.fields;
      const columns = Object.entries(columnsOf(i.kind, fields));
      ctx.sqlite.prepare(`UPDATE ${TABLE[i.kind]} SET ${columns.map(([c]) => `"${c}" = ?`).join(', ')} WHERE id = ?`).run(...columns.map(([, v]) => v), i.row['id']);
      if (tags) {
        ctx.sqlite.prepare('DELETE FROM task_tag WHERE task_id = ?').run(i.id);
        for (const tag of tags as string[]) ctx.sqlite.prepare('INSERT INTO task_tag (task_id, tag) VALUES (?, ?)').run(i.id, tag);
      }
      if (i.kind === 'task' && marks[String(i.row['mark_id'])]) mark.run(marks[String(i.row['mark_id'])], i.id);
    }
    const { result, crossed } = crossing(fn);
    // Only what really moved may have been touched, and all of it has to fit where it is now.
    const after = itemsOf(ctx, crossed);
    const moved = new Set(after.map((i) => `${i.kind} ${i.id}`));
    if ([...given.keys()].some((k) => !moved.has(k))) throw new Error(tx('sealing.changedMeanwhile'));
    for (const i of after) checkSealed(ctx, i.project, i.kind, i.fields);
    return result;
  })();
}
