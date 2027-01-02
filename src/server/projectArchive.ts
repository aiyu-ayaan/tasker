import { canvasItem } from '../shared/canvas.js';
import { getTableColumns } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { z } from 'zod';
import * as schema from '../../db/schema.js';
import { catalogColumns, catalogRows } from '../shared/api.js';
import { REF_PATTERN } from '../shared/refs.js';
import { fromBase64Url, importKey, newKey, openFile, openWhole, sealFile, sealName, sealText, sealedHash, toBase64Url, type Bytes, type Key } from '../shared/sealed.js';
import { asText, asValue, textSlots, type TextKind } from '../shared/sealedFields.js';
import { tx } from '../shared/i18n/index.js';
import { claim } from './access.js';
import type { DbCtx } from './db.js';
import { fileKey } from './files.js';
import { newId, type IdPrefix } from './ids.js';
import { sizeOf } from './imageSize.js';
import { bigKey, hashOf, imageBytes, smallKey, storageKey } from './images.js';
import { imageStore } from './imageStore.js';
import { pack, unpack } from './packing.js';
import { loadBootstrap } from './repo.js';
import { keysOf, setProjectKey } from './sealing.js';
import { columnsOf, fieldsOf } from './texts.js';

/**
 * A project with everything below it as plain rows and files, and the way back. What comes back may
 * have been changed by anybody, so every value is checked and everything gets a new id.
 */

/** Its message is for the person whose project it is. */
export class ArchiveError extends Error {}

export type Row = Record<string, string | number | null>;
export type Rows = Record<string, Row[]>;
/** One picture (with its preview) or file. The names are those in the archive. */
export type Asset = { name: string; read: () => Promise<Buffer | null> };
export type Archive = { rows: Rows; assets: Asset[] };

type Part = {
  table: SQLiteTable;
  /** Which rows belong to the projects; `ids` stands for their list. */
  where: string;
  kind?: TextKind;
  prefix?: IdPrefix;
  /** Columns that name another row, and where it is. */
  refs?: Record<string, string>;
};
const IDS = '(SELECT value FROM json_each(:ids))';
const within = (table: string): string => `(SELECT id FROM "${table}" WHERE project_id IN ${IDS})`;
const OF_PROJECT = `project_id IN ${IDS}`;
const project = { project_id: 'project' };

/** In this order they are written and read. */
export const PARTS: Record<string, Part> = {
  project: { table: schema.projects, where: `id IN ${IDS}`, kind: 'project', prefix: 'p', refs: { parent_id: 'project', cover_image_id: 'image', icon_image_id: 'image' } },
  category: { table: schema.categories, where: OF_PROJECT, prefix: 'c', refs: { ...project, cover_image_id: 'image' } },
  mark: { table: schema.marks, where: OF_PROJECT, kind: 'mark', prefix: 'k', refs: { ...project, cover_image_id: 'image' } },
  release: { table: schema.releases, where: OF_PROJECT, kind: 'release', prefix: 'r', refs: project },
  release_stage: { table: schema.releaseStages, where: `release_id IN ${within('release')}`, kind: 'stage', prefix: 's', refs: { release_id: 'release' } },
  release_heading: { table: schema.releaseHeadings, where: `release_id IN ${within('release')}`, kind: 'heading', prefix: 'h', refs: { release_id: 'release' } },
  milestone: { table: schema.milestones, where: OF_PROJECT, kind: 'milestone', prefix: 'm', refs: { ...project, release_id: 'release' } },
  group: { table: schema.groups, where: OF_PROJECT, kind: 'group', prefix: 'g', refs: project },
  task: {
    table: schema.tasks,
    where: OF_PROJECT,
    kind: 'task',
    prefix: 't',
    refs: {
      ...project, parent_id: 'task', milestone_id: 'milestone', group_id: 'group', category_id: 'category', mark_id: 'mark', cover_image_id: 'image',
      released_in: 'release', release_id: 'release', section_id: 'task', hidden_by: '*',
    },
  },
  pillar: { table: schema.pillars, where: OF_PROJECT, kind: 'pillar', prefix: 'o', refs: project },
  section_pillar: { table: schema.sectionPillars, where: `task_id IN ${within('task')}`, refs: { task_id: 'task', pillar_id: 'pillar' } },
  term: { table: schema.terms, where: OF_PROJECT, kind: 'term', prefix: 'v', refs: project },
  catalog: { table: schema.catalogs, where: OF_PROJECT, kind: 'catalog', prefix: 'w', refs: project },
  note: { table: schema.notes, where: OF_PROJECT, kind: 'note', prefix: 'n', refs: { ...project, parent_id: 'note' } },
  canvas_item: { table: schema.canvasItems, where: `note_id IN ${within('note')}`, kind: 'canvas', prefix: 'i', refs: { note_id: 'note' } },
  section_log: { table: schema.sectionLog, where: `task_id IN ${within('task')}`, kind: 'log', refs: { task_id: 'task' } },
  task_tag: { table: schema.taskTags, where: `task_id IN ${within('task')}`, refs: { task_id: 'task' } },
  dependency: {
    table: schema.dependencies,
    where: `(from_id IN ${within('task')} AND to_id IN ${within('task')}) OR (from_id IN ${within('milestone')} AND to_id IN ${within('milestone')})`,
    refs: { from_id: '*', to_id: '*' },
  },
  drawing: { table: schema.drawings, where: `task_id IN ${within('task')} OR milestone_id IN ${within('milestone')}`, kind: 'drawing', prefix: 'd', refs: { task_id: 'task', milestone_id: 'milestone' } },
  milestone_log: { table: schema.milestoneLog, where: `milestone_id IN ${within('milestone')}`, refs: { milestone_id: 'milestone' } },
  image_folder: { table: schema.imageFolders, where: OF_PROJECT, kind: 'folder', prefix: 'y', refs: { ...project, parent_id: 'image_folder' } },
  image: { table: schema.images, where: `${OF_PROJECT} AND deleted_at IS NULL`, kind: 'image', prefix: 'x', refs: { ...project, folder_id: 'image_folder' } },
  file: { table: schema.files, where: OF_PROJECT, kind: 'file', prefix: 'f', refs: project },
};
/** Only of use on the server they come from. */
const LEFT_OUT: Record<string, string[]> = { task: ['done_by'], milestone: ['done_by'], note: ['created_by'], section_log: ['id'], image: ['copy_from', 'sealed', 'hash', 'deleted_at'], file: ['sealed'] };

/** The project and all below it, the project itself first. */
export const treeOf = (ctx: DbCtx, id: string): string[] =>
  ctx.sqlite
    .prepare('WITH RECURSIVE sub(id) AS (SELECT id FROM project WHERE id = ? UNION SELECT p.id FROM project p JOIN sub ON p.parent_id = sub.id) SELECT id FROM sub')
    .pluck()
    .all(id) as string[];

/** What an item of this row belongs to: a project, for its key. */
function homes(rows: Rows): (part: string, row: Row) => string {
  const by = new Map<string, string>();
  for (const part of ['task', 'milestone', 'release', 'note']) for (const r of rows[part] ?? []) by.set(String(r['id']), String(r['project_id']));
  return (part, row) => (part === 'project' ? String(row['id']) : String(row['project_id'] ?? by.get(String(row['task_id'] ?? row['milestone_id'] ?? row['release_id'] ?? row['note_id']))));
}

/** Passes every text of these projects through `turn`, in place. */
export async function turnTexts(rows: Rows, keys: Map<string, Key>, turn: (key: Key, project: string, value: string | number, label: boolean) => Promise<string | number>): Promise<void> {
  const homeOf = homes(rows);
  for (const [part, { kind }] of Object.entries(PARTS)) {
    for (const row of rows[part] ?? []) {
      const home = homeOf(part, row);
      const key = keys.get(home);
      if (!key) continue;
      if (part === 'task_tag') row['tag'] = (await turn(key, home, String(row['tag']), true)) as string;
      if (!kind || (kind === 'log' && row['kind'] === 'maturity')) continue;
      const fields = fieldsOf(kind, row);
      for (const s of textSlots(kind, fields)) s.set(await turn(key, home, s.value, s.label));
      Object.assign(row, columnsOf(kind, fields));
    }
  }
}

/* --------------------------------------------------------------------- Out */

/** Everything of a project, readable. Whoever stores it has to see to it that nobody else reads it. */
export async function exportProject(ctx: DbCtx, id: string): Promise<Archive> {
  const ids = treeOf(ctx, id);
  if (!ids.length) throw new ArchiveError(tx('routes.notFound'));
  const given = { ids: JSON.stringify(ids) };
  const rows: Rows = ctx.sqlite.transaction(() =>
    Object.fromEntries(Object.entries(PARTS).map(([name, p]) => [name, ctx.sqlite.prepare(`SELECT * FROM "${name}" WHERE ${p.where} ORDER BY ${p.prefix ? 'id' : 'rowid'}`).all(given) as Row[]])),
  )();

  const raw = keysOf(ctx, ids);
  const keys = new Map<string, Key>();
  for (const [p, key] of Object.entries(raw)) keys.set(p, await importKey(fromBase64Url(key)));
  const sealed = new Map((rows['project'] ?? []).filter((p) => p['sealed']).map((p) => [String(p['id']), keys.get(String(p['id']))]));
  // Without its key the copy would be worth nothing, and nobody would notice.
  if ([...sealed.values()].some((k) => !k)) throw new ArchiveError(tx('github.locked'));
  await turnTexts(rows, sealed as Map<string, Key>, async (key, home, value) => asValue(await openWhole(key, home, String(value), tx('images.imageWasDeleted'))));

  const open = async (by: unknown, bytes: Buffer | null): Promise<Buffer | null> => {
    if (!bytes || typeof by !== 'string') return bytes;
    const key = keys.get(by);
    if (!key) throw new ArchiveError(tx('github.locked'));
    return Buffer.from(await openFile(key, by, new Uint8Array(bytes)));
  };
  const store = imageStore(ctx);
  const assets: Asset[] = [
    ...rows['image']!.flatMap((r) => {
      const [name, by] = [String(r['id']), r['sealed']];
      const of = (size: 'gross' | 'klein') => async () => open(by, (await imageBytes(ctx, name, size))?.bytes ?? null);
      return [{ name: `${name}${r['mime'] === 'image/png' ? '.png' : '.webp'}`, read: of('gross') }, { name: `${name}-small.webp`, read: of('klein') }];
    }),
    ...rows['file']!.map((r) => {
      const [key, by] = [fileKey(String(r['project_id']), String(r['id'])), r['sealed']];
      return { name: `${r['id']}.${r['ext']}`, read: async () => open(by, await store.get(key)) };
    }),
  ];
  for (const [part, columns] of Object.entries(LEFT_OUT)) for (const r of rows[part]!) for (const c of columns) delete r[c];
  // Placed below something else here, it stands for itself there.
  rows['project']!.sort((a, b) => ids.indexOf(String(a['id'])) - ids.indexOf(String(b['id'])));
  rows['project']![0]!['parent_id'] = null;
  return { rows, assets };
}

/** One line for each row, so that a change is a changed line. */
export const rowsToJson = (rows: Rows): string =>
  `{\n${Object.entries(rows).map(([part, list]) => `${JSON.stringify(part)}: [${list.map((r) => `\n${JSON.stringify(r)}`).join(',')}\n]`).join(',\n')}\n}\n`;

/* ---------------------------------------------------------------------- In */

export const damaged = (what: string): ArchiveError => new ArchiveError(tx('github.damaged', what));
const MAX_ROWS = 1_000_000;
export const ID = /^[\w-]{1,64}$/;
const DAY = /^\d{4}-\d\d-\d\d$/;
const JSON_COLUMNS: Record<string, z.ZodType> = {
  'project.label_covers': z.record(z.string().max(200), z.string().max(64)),
  'catalog.columns': catalogColumns,
  'catalog.rows': catalogRows,
  'milestone.end_changes': z.array(z.record(z.string(), z.unknown())).max(10_000),
  'canvas_item.data': canvasItem,
  'drawing.shapes': z.union([z.array(z.unknown()), z.object({ elements: z.array(z.unknown()) }).loose()]),
};
const packed = new Set(['drawing.shapes', 'drawing.preview_svg']);

/** Whether a value may stand in this column. */
function fits(part: string, c: SQLiteColumn, value: unknown): boolean {
  if (value === null) return !c.notNull;
  if (/Integer|Real|Boolean/.test(c.columnType)) return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER;
  if (typeof value !== 'string' || value.length > 20_000_000) return false;
  if (c.enumValues?.length && !c.enumValues.includes(value)) return false;
  if (/_date$/.test(c.name)) return DAY.test(value);
  if (/(^|_)at$/.test(c.name) || c.name === 'ready_planned') return !Number.isNaN(Date.parse(value));
  if (c.name === 'color') return /^#[0-9a-f]{3,8}$/i.test(value);
  const json = JSON_COLUMNS[`${part}.${c.name}`];
  if (!json) return true;
  try {
    return json.safeParse(JSON.parse(packed.has(`${part}.${c.name}`) ? unpack(value) : value)).success;
  } catch {
    return false;
  }
}

/** What was read, with only the columns there are and only values that may stand in them. */
export function parseRows(json: string): Rows {
  let given: Record<string, unknown>;
  try {
    given = z.record(z.string(), z.unknown()).parse(JSON.parse(json));
  } catch {
    throw damaged('data.json');
  }
  const out: Rows = {};
  let n = 0;
  for (const [part, { table }] of Object.entries(PARTS)) {
    const list = given[part] ?? [];
    if (!Array.isArray(list) || (n += list.length) > MAX_ROWS) throw damaged(part);
    const columns = (Object.values(getTableColumns(table)) as SQLiteColumn[]).filter((c) => !LEFT_OUT[part]?.includes(c.name));
    out[part] = (list as unknown[]).map((r) => {
      if (typeof r !== 'object' || r === null) throw damaged(part);
      const row: Row = {};
      for (const c of columns) {
        const value = (r as Record<string, unknown>)[c.name];
        // From an older version, before there was this column.
        if (value === undefined && (c.hasDefault || !c.notNull)) continue;
        if (!fits(part, c, value)) throw damaged(`${part}.${c.name}`);
        row[c.name] = value as string | number | null;
      }
      return row;
    });
  }
  if (!out['project']!.length) throw damaged('project');
  return out;
}

/** Nothing may lie below itself: whoever walks up would never arrive. */
export function checkTrees(rows: Rows): void {
  for (const [part, p] of Object.entries(PARTS)) {
    if (p.refs?.['parent_id'] !== part) continue;
    const up = new Map(rows[part]!.map((r) => [r['id'], r['parent_id']]));
    const fine = new Set<unknown>();
    for (const start of up.keys()) {
      const path = new Set<unknown>();
      for (let at: unknown = start; at != null && !fine.has(at); at = up.get(at as string)) {
        if (path.has(at)) throw damaged(part);
        path.add(at);
      }
      for (const id of path) fine.add(id);
    }
  }
}

/** Leaves out what belongs to something that is not there, and then what belongs to that. */
export function dropLoose(rows: Rows): void {
  const at = new Map<string, string>();
  for (const [part, { prefix }] of Object.entries(PARTS)) if (prefix) for (const r of rows[part]!) at.set(String(r['id']), part);
  const found = (to: string, id: unknown): boolean => typeof id === 'string' && at.has(id) && (to === '*' || at.get(id) === to);
  for (let again = true; again; ) {
    again = false;
    for (const [part, p] of Object.entries(PARTS)) {
      const needed = (Object.values(getTableColumns(p.table)) as SQLiteColumn[]).filter((c) => c.notNull && p.refs?.[c.name]).map((c) => c.name);
      const stays = (r: Row): boolean =>
        // A drawing has one of two owners.
        needed.every((c) => found(p.refs![c]!, r[c])) && (part !== 'drawing' || found('task', r['task_id']) !== found('milestone', r['milestone_id']));
      const gone = new Set(rows[part]!.filter((r) => !stays(r)));
      if (!gone.size) continue;
      if (p.prefix) for (const r of gone) at.delete(String(r['id']));
      rows[part] = rows[part]!.filter((r) => !gone.has(r));
      again = true;
    }
  }
}

/** Texts in which `$142` is a reference. In a title it could be an amount of money. */
export const WITH_REFS = new Set(['desc', 'changelog', 'before', 'after', 'data']);
/** Texts in which ids stand: links to pages, pictures and files. */
const WITH_IDS = new Set([...WITH_REFS, 'label_covers', 'rows', 'shapes', 'preview_svg']);

/** The numbers given out here, and to what. Also in the trash: what lies there must be able to come back. */
export function numbersHere(ctx: DbCtx): Map<number, string> {
  const out = new Map<number, string>();
  for (const text of ctx.sqlite.prepare('SELECT payload FROM trash').pluck().all() as string[]) for (const m of text.matchAll(/"ref":(\d+)/g)) out.set(Number(m[1]), '');
  for (const r of ctx.sqlite.prepare('SELECT id, ref FROM task WHERE ref IS NOT NULL UNION ALL SELECT id, ref FROM milestone WHERE ref IS NOT NULL').all() as { id: string; ref: number }[]) out.set(r.ref, r.id);
  return out;
}

/**
 * Gives everything a new id, wherever it is named. `same`: it is to be the same project as in another Tasker, so ids stay,
 * and numbers wherever they are free.
 */
function renumber(ctx: DbCtx, rows: Rows, same = false): { rows: Rows; ids: Map<string, string> } {
  const ids = new Map<string, string>();
  const at = new Map<string, string>();
  for (const [part, { prefix }] of Object.entries(PARTS)) {
    if (!prefix) continue;
    for (const r of rows[part]!) {
      const id = String(r['id']);
      if (!ID.test(id) || ids.has(id)) throw damaged(`${part}.id`);
      // The store recognises pictures by the letter.
      if (same && ctx.sqlite.prepare(`SELECT 1 FROM "${part}" WHERE id = ?`).get(id)) throw new ArchiveError(tx('github.alreadyHere'));
      ids.set(id, same ? id : part === 'image' ? `b${newId('x').slice(1)}` : newId(prefix));
      at.set(id, part);
    }
  }
  // shortcut: a copy gets new numbers, also on a server where the old ones are free; keep them once somebody moves servers and misses it.
  const refs = new Map<number, number>();
  const numbered = [...rows['milestone']!, ...rows['task']!].sort((a, b) => Number(a['ref'] ?? 0) - Number(b['ref'] ?? 0));
  let next = ctx.sqlite.prepare('SELECT next FROM ref_seq WHERE id = 1').pluck().get() as number;
  if (same) next = Math.max(next, Number(numbered.at(-1)?.['ref'] ?? 0) + 1);
  const taken = same ? numbersHere(ctx) : null;
  for (const r of numbered) {
    const old = r['ref'];
    if (typeof old === 'number' && taken && !taken.has(old)) {
      taken.set(old, String(r['id']));
      continue;
    }
    if (typeof old === 'number') refs.set(old, next);
    r['ref'] = next++;
  }
  ctx.sqlite.prepare('UPDATE ref_seq SET next = ? WHERE id = 1').run(next);

  const moved = (column: string, value: string): string => {
    let s = value.replace(/[\w-]+/g, (w) => ids.get(w) ?? w);
    if (WITH_REFS.has(column)) s = s.replace(REF_PATTERN, (all, before: string, n: string) => (refs.has(Number(n)) ? `${before}$${refs.get(Number(n))}` : all));
    return s;
  };
  const out: Rows = {};
  for (const [part, p] of Object.entries(PARTS)) {
    out[part] = rows[part]!.map((r) => {
      const row: Row = {};
      for (const [c, value] of Object.entries(r)) {
        const to = p.refs?.[c];
        if (c === 'id') row[c] = ids.get(String(value))!;
        else if (to) {
          const kind = at.get(String(value));
          row[c] = value !== null && kind && (to === '*' || to === kind) ? ids.get(String(value))! : null;
        } else if (typeof value === 'string' && WITH_IDS.has(c)) row[c] = packed.has(`${part}.${c}`) ? pack(moved(c, unpack(value))) : moved(c, value);
        else row[c] = value;
      }
      if ('version' in row) row['version'] = 1;
      return row;
    });
  }
  return { rows: out, ids };
}

export const insertRows = (ctx: DbCtx, part: string, list: Row[]): void => {
  for (const r of list) {
    const columns = Object.keys(r);
    ctx.sqlite.prepare(`INSERT INTO "${part}" (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...Object.values(r));
  }
};

/**
 * Makes a new project out of an archive, for this person. `fetch` gives the bytes of a picture or
 * file by its name in the archive; what is missing there is left out. All of it is made, or nothing.
 * `same`: it goes on as the same project on several devices, see `renumber`.
 */
export async function importProject(ctx: DbCtx, userId: string, given: Rows, fetch: (name: string) => Promise<Buffer | null>, step?: (done: number, total: number) => void, same = false): Promise<string> {
  checkTrees(given);
  const [first] = given['project']!;
  dropLoose(given);
  const { rows, ids } = renumber(ctx, given, same);
  const root = rows['project']!.find((p) => p['id'] === ids.get(String(first!['id'])))!;
  // Everything hangs below the one project, whatever was written there.
  for (const p of rows['project']!) if (p !== root && p['parent_id'] === null) p['parent_id'] = root['id']!;
  root['parent_id'] = null;
  if (rows['project']!.length > 1) checkTrees(rows);

  const raw = new Map(rows['project']!.filter((p) => p['sealed']).map((p) => [String(p['id']), newKey()]));
  const keys = new Map<string, Key>();
  for (const [id, key] of raw) keys.set(id, await importKey(key));

  const store = imageStore(ctx);
  const written: string[] = [];
  const put = async (key: string, bytes: Buffer, mime: string): Promise<void> => {
    written.push(key);
    await store.put(key, bytes, mime);
  };
  const seal = async (home: string, bytes: Buffer): Promise<Buffer> => (keys.has(home) ? Buffer.from(await sealFile(keys.get(home)!, home, new Uint8Array(bytes) as Bytes)) : bytes);
  try {
    const total = given['image']!.length + given['file']!.length;
    let done = 0;
    const seen = new Set<string>();
    const there: { image: Row[]; file: Row[] } = { image: [], file: [] };
    for (const old of given['image']!) {
      step?.(done++, total);
      const row = rows['image']!.find((r) => r['id'] === ids.get(String(old['id'])));
      if (!row) continue;
      const png = row['mime'] === 'image/png';
      const big = await fetch(`${old['id']}${png ? '.png' : '.webp'}`);
      const size = big && sizeOf(big);
      // Only what really is such a picture: browsers show these bytes from our address.
      if (!big || !size || png !== (big[0] === 0x89)) continue;
      row['mime'] = png ? 'image/png' : 'image/webp';
      const preview = await fetch(`${old['id']}-small.webp`);
      const small = preview && sizeOf(preview) ? preview : big;
      const [home, id] = [String(row['project_id']), String(row['id'])];
      const key = keys.get(home);
      const hash = key ? await sealedHash(key, home, new Uint8Array(big) as Bytes) : hashOf(big);
      if (seen.has(`${home} ${hash}`)) continue;
      seen.add(`${home} ${hash}`);
      const [bytes, thumb] = [await seal(home, big), await seal(home, small)];
      await put(bigKey(storageKey(home, id), row['mime']), bytes, row['mime']);
      await put(smallKey(storageKey(home, id)), thumb, 'image/webp');
      there.image.push({ ...row, hash, size: bytes.length, width: size.width, height: size.height, sealed: key ? home : null });
    }
    for (const old of given['file']!) {
      step?.(done++, total);
      const row = rows['file']!.find((r) => r['id'] === ids.get(String(old['id'])));
      if (!row || !/^[a-z0-9]{1,8}$/.test(String(row['ext']))) continue;
      const plain = await fetch(`${old['id']}.${old['ext']}`);
      if (!plain) continue;
      const home = String(row['project_id']);
      const bytes = await seal(home, plain);
      await put(fileKey(home, String(row['id'])), bytes, 'application/octet-stream');
      there.file.push({ ...row, size: bytes.length, sealed: keys.has(home) ? home : null });
    }
    Object.assign(rows, there);
    const pictures = new Set(there.image.map((r) => r['id']));
    for (const [part, p] of Object.entries(PARTS))
      for (const [c, to] of Object.entries(p.refs ?? {})) if (to === 'image') for (const r of rows[part]!) if (!pictures.has(r[c]!)) r[c] = null;
    await turnTexts(rows, keys, (key, home, value, label) => (label ? sealName : sealText)(key, home, asText(value)));

    ctx.sqlite.transaction(() => {
      // Rows name each other in both directions; at the end everything has to be there.
      ctx.sqlite.pragma('defer_foreign_keys = ON');
      root['sort_order'] = ctx.sqlite.prepare('SELECT coalesce(max(sort_order), 0) + 1 FROM project').pluck().get() as number;
      for (const part of Object.keys(PARTS)) insertRows(ctx, part, rows[part]!);
      for (const [id, key] of raw) setProjectKey(ctx, id, toBase64Url(key));
      const all = rows['project']!.map((p) => String(p['id']));
      for (const id of all) claim(ctx, id, userId);
      // A copy does not say who did what; it is counted for the one who brings it back.
      const IN = 'project_id IN (SELECT value FROM json_each(?))';
      for (const part of ['task', 'milestone']) ctx.sqlite.prepare(`UPDATE ${part} SET done_by = ? WHERE status = 'done' AND ${IN}`).run(userId, JSON.stringify(all));
      ctx.sqlite.prepare(`UPDATE note SET created_by = ? WHERE ${IN}`).run(userId, JSON.stringify(all));
      // If the server cannot read it, it must not stay: the person's app would not start any more.
      loadBootstrap(ctx, all);
    })();
    return String(root['id']);
  } catch (e) {
    await Promise.all(written.map((key) => store.delete(key).catch(() => undefined)));
    throw e;
  }
}
