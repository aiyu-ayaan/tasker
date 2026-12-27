/** Puts into the database what a merge (`mergeRows.ts`) has made of a project here and its copy elsewhere. */
import { getTableColumns } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { KINDS, type Kind } from '../shared/api.js';
import { REF_PATTERN } from '../shared/refs.js';
import { fromBase64Url, importKey, newKey, sealFile, sealName, sealText, sealedHash, toBase64Url, type Bytes, type Key } from '../shared/sealed.js';
import { asText } from '../shared/sealedFields.js';
import { tx } from '../shared/i18n/index.js';
import { claim } from './access.js';
import type { DbCtx } from './db.js';
import { fileKey } from './files.js';
import { GithubError } from './githubApi.js';
import { newId } from './ids.js';
import { sizeOf } from './imageSize.js';
import { bigKey, hashOf, smallKey, storageKey, trashImage } from './images.js';
import { imageStore } from './imageStore.js';
import { diffRows, differing, keyColumns, type RowChange } from './mergeRows.js';
import { ArchiveError, ID, PARTS, WITH_REFS, checkTrees, damaged, dropLoose, insertRows, numbersHere, treeOf, turnTexts, type Archive, type Row, type Rows } from './projectArchive.js';
import { loadBootstrap, remove } from './repo.js';
import { keysOf, setProjectKey } from './sealing.js';

/** Tells whether anything of a project has changed. */
export function stampOf(ctx: DbCtx, id: string): string {
  const ids = JSON.stringify(treeOf(ctx, id));
  return hashOf(Buffer.from(JSON.stringify(Object.entries(PARTS).map(([name, p]) => ctx.sqlite.prepare(`SELECT * FROM "${name}" WHERE ${p.where}`).all({ ids })))));
}

/**
 * Both sides give out numbers by themselves. Where one is given twice, the thing from `theirs` gets another one. What both
 * have goes by the number from there. Texts follow, on both sides. Changes `theirs`, and gives back `mine` as it is to be merged.
 */
export function freeNumbers(ctx: DbCtx, base: Rows, mine: Rows, theirs: Rows): Rows {
  const numbered = (rows: Rows): Row[] => [...(rows['milestone'] ?? []), ...(rows['task'] ?? [])].filter((r) => typeof r['ref'] === 'number');
  const before = new Set(numbered(base).map((r) => r['id']));
  const there = numbered(theirs);
  const known = new Set(there.map((r) => r['id']));
  const here = numbersHere(ctx);
  const seq = ctx.sqlite.prepare('SELECT next FROM ref_seq WHERE id = 1').pluck().get() as number;
  let next = there.reduce((n, r) => Math.max(n, Number(r['ref']) + 1), seq);
  const moved = new Map<number, number>();
  for (const r of there) {
    const holder = here.get(r['ref'] as number);
    // Without a name: in the trash. What was deleted here and is still there has its own number in it.
    if (holder === undefined || (holder ? known.has(holder) : before.has(r['id']!))) continue;
    moved.set(r['ref'] as number, next);
    r['ref'] = next++;
  }
  const follow = (rows: Rows, to: Map<number, number>): void => {
    if (!to.size) return;
    for (const [part, list] of Object.entries(rows)) {
      const old = new Map((base[part] ?? []).map((r) => [r['id'], r]));
      for (const r of list)
        for (const [c, value] of Object.entries(r)) {
          // What was there already cannot mean something that got its number later.
          if (!WITH_REFS.has(c) || typeof value !== 'string' || (r['id'] !== undefined && old.get(r['id'])?.[c] === value)) continue;
          r[c] = value.replace(REF_PATTERN, (all, pre: string, n: string) => (to.has(Number(n)) ? `${pre}$${to.get(Number(n))}` : all));
        }
    }
  };
  follow(theirs, moved);
  const view = structuredClone(mine);
  const now = new Map(there.map((r) => [r['id'], r['ref'] as number]));
  const renamed = new Map<number, number>();
  for (const r of numbered(view)) {
    const to = now.get(r['id']!);
    if (to === undefined || to === r['ref']) continue;
    renamed.set(r['ref'] as number, to);
    r['ref'] = to;
  }
  follow(view, renamed);
  return view;
}

/** Puts right what no longer fits together after two sides have changed it. */
function settle(mine: Rows, merged: Rows, root: string): Rows {
  const rows = structuredClone(merged);
  try {
    checkTrees(rows);
  } catch {
    // Each side has put one below the other: then everything lies where it lay here.
    for (const [part, p] of Object.entries(PARTS)) {
      if (p.refs?.['parent_id'] !== part) continue;
      const up = new Map(mine[part]!.map((r) => [r['id'], r['parent_id']]));
      for (const r of rows[part]!) if (up.has(r['id']!)) r['parent_id'] = up.get(r['id']!)!;
    }
    checkTrees(rows);
  }
  const idsOf = (from: Rows): Set<unknown> => new Set(Object.entries(PARTS).flatMap(([part, p]) => (p.prefix ? from[part]!.map((r) => r['id']) : [])));
  const [had, there] = [idsOf(mine), idsOf(rows)];
  for (const [part, p] of Object.entries(PARTS)) {
    const needed = new Set((Object.values(getTableColumns(p.table)) as SQLiteColumn[]).filter((c) => c.notNull).map((c) => c.name));
    const known = new Set(mine[part]!.map((r) => r['id']));
    for (const r of rows[part]!)
      for (const c of Object.keys(p.refs ?? {})) {
        const to = r[c] ?? null;
        // Something here may name what lies in the trash; that is left alone.
        if (to !== null && !there.has(to) && !needed.has(c) && part !== 'drawing' && (had.has(to) || !known.has(r['id']!))) r[c] = null;
      }
  }
  for (const r of rows['project']!) if (r['id'] !== root && r['parent_id'] === null) r['parent_id'] = root;
  dropLoose(rows);
  return rows;
}

/**
 * Makes a project here what `merged` says; `mine` is how it was read when the `stamp` was taken. Ids stay. What goes lies
 * in the trash. `also` runs in the same transaction. Gives back what became different.
 */
export async function applyMerged(
  ctx: DbCtx,
  o: { user: string; id: string; stamp: string; mine: Archive; merged: Rows; fetch: (name: string) => Promise<Buffer | null>; also: () => void; step?: (done: number, total: number) => void },
): Promise<RowChange[]> {
  const { id, mine } = o;
  const rows = settle(mine.rows, o.merged, id);
  const changes = diffRows(mine.rows, rows);
  const nameOf = (part: string, r: Row): string => `${part} ${keyColumns(part, r).map((c) => String(r[c])).join(' ')}`;
  const named = (x: Rows): Map<string, Row> => new Map(Object.entries(x).flatMap(([part, list]) => list.map((r) => [nameOf(part, r), r] as const)));
  const [was, now] = [named(mine.rows), named(rows)];
  const at = (m: Map<string, Row>, c: RowChange): Row => m.get(`${c.part} ${c.id}`)!;

  const raw = new Map(Object.entries(keysOf(ctx, treeOf(ctx, id))).map(([p, key]) => [p, fromBase64Url(key)]));
  const fresh = changes.filter((c) => c.part === 'project' && c.what === 'added' && at(now, c)['sealed']).map((c) => c.id);
  for (const p of fresh) raw.set(p, newKey());
  const keys = new Map<string, Key>();
  for (const p of rows['project']!) {
    if (!p['sealed']) continue;
    const key = raw.get(String(p['id']));
    if (!key) throw new ArchiveError(tx('github.locked'));
    keys.set(String(p['id']), await importKey(key));
  }

  const store = imageStore(ctx);
  const own = new Map(mine.assets.map((a) => [a.name, a.read]));
  const read = async (name: string): Promise<Buffer | null> => (await own.get(name)?.()) ?? o.fetch(name);
  const seal = async (home: string, bytes: Buffer): Promise<Buffer> => (keys.has(home) ? Buffer.from(await sealFile(keys.get(home)!, home, new Uint8Array(bytes) as Bytes)) : bytes);
  /** What only this device knows about a picture or file. */
  const stored = new Map<string, Row>();
  const written: string[] = [];
  const put = async (key: string, bytes: Buffer, mime: string): Promise<void> => {
    // What was there before belongs to something in the trash, and must outlive a failure.
    if (!(await store.get(key))) written.push(key);
    await store.put(key, bytes, mime);
  };
  try {
    const moved = (c: RowChange): boolean => at(was, c)['project_id'] !== at(now, c)['project_id'];
    const wanted = changes.filter((c) => (c.part === 'image' || c.part === 'file') && c.what !== 'removed' && (c.what === 'added' || moved(c)));
    for (const [i, c] of wanted.entries()) {
      o.step?.(i, wanted.length);
      const r = at(now, c);
      const home = String(r['project_id']);
      const sealed = keys.has(home) ? home : null;
      if (!ID.test(c.id)) throw damaged(`${c.part}.id`);
      if (c.part === 'file') {
        if (!/^[a-z0-9]{1,8}$/.test(String(r['ext']))) throw damaged('file.ext');
        const plain = await read(`${c.id}.${r['ext']}`);
        const bytes = plain && (await seal(home, plain));
        if (bytes) await put(fileKey(home, c.id), bytes, 'application/octet-stream');
        stored.set(c.id, { sealed, size: bytes?.length ?? Number(r['size']) });
        continue;
      }
      const png = r['mime'] === 'image/png';
      const big = await read(`${c.id}${png ? '.png' : '.webp'}`);
      const size = big && sizeOf(big);
      // Only what really is such a picture: browsers show these bytes from our address.
      if (big && (!size || png !== (big[0] === 0x89))) throw damaged('image');
      if (!big) {
        // Too large for GitHub, so it is not there. The entry stays, or it would vanish on the other device too.
        stored.set(c.id, { sealed, hash: `missing.${c.id}` });
        continue;
      }
      const mime = png ? 'image/png' : 'image/webp';
      const preview = await read(`${c.id}-small.webp`);
      const key = keys.get(home);
      const [bytes, thumb] = [await seal(home, big), await seal(home, preview && sizeOf(preview) ? preview : big)];
      await put(bigKey(storageKey(home, c.id), mime), bytes, mime);
      await put(smallKey(storageKey(home, c.id)), thumb, 'image/webp');
      stored.set(c.id, { mime, sealed, size: bytes.length, hash: key ? await sealedHash(key, home, new Uint8Array(big) as Bytes) : hashOf(big) });
    }
    const secret = structuredClone(rows);
    await turnTexts(secret, keys, (key, home, value, label) => (label ? sealName : sealText)(key, home, asText(value)));
    // By their place, because sealing changes a label, which is part of its own name.
    const toWrite = new Map(Object.entries(rows).flatMap(([part, list]) => list.map((r, i) => [nameOf(part, r), secret[part]![i]!] as const)));

    ctx.sqlite.transaction(() => {
      if (stampOf(ctx, id) !== o.stamp) throw new GithubError(tx('github.changedMeanwhile'), 409);
      ctx.sqlite.pragma('defer_foreign_keys = ON');
      const run = (sql: string, ...p: unknown[]): number => ctx.sqlite.prepare(sql).run(...p).changes;
      const where = (part: string, r: Row): [string, unknown[]] => [keyColumns(part, r).map((c) => `"${c}" IS ?`).join(' AND '), keyColumns(part, r).map((c) => r[c])];
      // Two things may change numbers with each other, and no number may stand there twice, not even for a moment.
      for (const c of changes) if (c.what === 'changed' && 'ref' in at(now, c) && at(was, c)['ref'] !== at(now, c)['ref']) run(`UPDATE "${c.part}" SET ref = NULL WHERE id = ?`, c.id);
      for (const c of changes) {
        if (c.what === 'removed') continue;
        const r: Row = { ...at(toWrite, c), ...stored.get(c.id) };
        if (c.what === 'added') {
          // It lies in the trash here, and was changed there.
          if (c.part === 'image' && run('DELETE FROM image WHERE id = ? AND deleted_at IS NOT NULL', c.id)) run("DELETE FROM trash WHERE kind = 'image' AND instr(payload, ?) > 0", c.id);
          insertRows(ctx, c.part, [r]);
          if (c.part === 'project') claim(ctx, c.id, o.user);
          continue;
        }
        const [old, plain] = [at(was, c), at(now, c)];
        const columns = [...new Set([...differing(old, plain), ...Object.keys(stored.get(c.id) ?? {})])];
        // One more than either side has, so that nobody writes over it from an older state.
        const rise = 'version' in plain ? `, version = ${Math.max(Number(old['version']), Number(plain['version'])) + 1}, updated_at = '${new Date().toISOString()}'` : '';
        const [by, values] = where(c.part, plain);
        run(`UPDATE "${c.part}" SET ${columns.map((x) => `"${x}" = ?`).join(', ')}${rise} WHERE ${by}`, ...columns.map((x) => r[x] ?? null), ...values);
      }
      for (const p of fresh) setProjectKey(ctx, p, toBase64Url(raw.get(p)!));

      const gone = changes.filter((c) => c.what === 'removed');
      const going = new Set(gone.map((c) => c.id));
      // What takes others along goes first, so that they come back with it.
      const depth = (c: RowChange): number => (c.part === 'project' ? 0 : going.has(String(at(was, c)['parent_id'])) ? 2 : 1);
      for (const c of gone.sort((a, b) => depth(a) - depth(b))) {
        const r = at(was, c);
        const kind = { release_stage: 'stage', release_heading: 'heading' }[c.part] ?? c.part;
        if (c.part === 'image') trashImage(ctx, c.id, newId('x'));
        else if ((KINDS as readonly string[]).includes(kind)) {
          if (ctx.sqlite.prepare(`SELECT 1 FROM "${c.part}" WHERE id = ?`).get(c.id) && !(c.part === 'group' && r['kind'] === 'sidequest')) remove(ctx, kind as Kind, c.id);
        } else if (c.part !== 'task_tag' && c.part !== 'section_log') {
          const [by, values] = where(c.part, r);
          run(`DELETE FROM "${c.part}" WHERE ${by}`, ...values);
        }
      }
      // A sealed label has no name to look for, so all labels of such a task are written anew.
      for (const task of new Set(changes.filter((c) => c.part === 'task_tag' && c.what === 'removed').map((c) => String(at(was, c)['task_id'])))) {
        run('DELETE FROM task_tag WHERE task_id = ?', task);
        insertRows(ctx, 'task_tag', secret['task_tag']!.filter((r) => r['task_id'] === task));
      }
      run('UPDATE ref_seq SET next = max(next, (SELECT coalesce(max(ref), 0) + 1 FROM (SELECT ref FROM task UNION ALL SELECT ref FROM milestone))) WHERE id = 1');
      o.also();
      // If the server cannot read it, it must not stay: the person's app would not start any more.
      loadBootstrap(ctx, treeOf(ctx, id));
    })();
    return changes;
  } catch (e) {
    await Promise.all(written.map((key) => store.delete(key).catch(() => undefined)));
    throw e;
  }
}
