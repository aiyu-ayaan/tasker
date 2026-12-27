/**
 * Merges the rows of an archive (`projectArchive.ts`) as two copies have them, against what both had before. Nothing is
 * lost without being named: where both changed the same field, mine stays and the clash is reported.
 */
import type { Row, Rows } from './projectArchive.js';

export type Clash = { part: string; id: string; /** `null`: deleted on one side, changed on the other. */ column: string | null; mine: Row[string]; theirs: Row[string] };
/** What becomes different for mine. */
export type Merged = { rows: Rows; clashes: Clash[]; changes: { part: string; id: string; what: 'added' | 'changed' | 'removed' }[] };

/** Tables whose rows are not named by an `id`. `null`: by all they hold. */
const KEYS: Record<string, string[] | null> = {
  section_pillar: ['task_id', 'pillar_id'],
  task_tag: ['task_id', 'tag'],
  dependency: ['kind', 'from_id', 'to_id'],
  milestone_log: ['milestone_id', 'at'],
  section_log: null,
};
/** Counted up by both sides; the higher one goes on. */
const RISING = new Set(['version', 'updated_at']);

const keyOf = (part: string, r: Row): string => {
  const by = part in KEYS ? KEYS[part]! : ['id'];
  return (by ?? Object.keys(r).sort()).map((c) => String(r[c])).join(' ');
};
const byKey = (part: string, list: Row[] = []): Map<string, Row> => new Map(list.map((r) => [keyOf(part, r), r]));
const same = (a: Row, b: Row): boolean => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((c) => RISING.has(c) || (a[c] ?? null) === (b[c] ?? null));

export function mergeRows(base: Rows, mine: Rows, theirs: Rows): Merged {
  const out: Merged = { rows: {}, clashes: [], changes: [] };
  for (const part of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const [was, ours, other] = [byKey(part, base[part]), byKey(part, mine[part]), byKey(part, theirs[part])];
    const list: Row[] = [];
    for (const id of new Set([...ours.keys(), ...other.keys()])) {
      const [b, m, t] = [was.get(id), ours.get(id), other.get(id)];
      if (!m || !t) {
        const one = (m ?? t)!;
        // New on one side; or deleted on the other, which only counts if this one was left alone.
        if (b && same(b, one)) {
          if (m) out.changes.push({ part, id, what: 'removed' });
          continue;
        }
        if (b) out.clashes.push({ part, id, column: null, mine: m ? 'changed' : null, theirs: t ? 'changed' : null });
        if (t) out.changes.push({ part, id, what: 'added' });
        list.push(one);
        continue;
      }
      const row: Row = { ...m };
      let changed = false;
      for (const c of new Set([...Object.keys(m), ...Object.keys(t)])) {
        const [x, y, z] = [m[c] ?? null, t[c] ?? null, b?.[c] ?? null];
        if (x === y) continue;
        const take = RISING.has(c) ? y! > x! : b !== undefined && x === z;
        if (take) {
          row[c] = y;
          changed ||= !RISING.has(c);
        } else if (!RISING.has(c) && !(b !== undefined && y === z)) out.clashes.push({ part, id, column: c, mine: x, theirs: y });
      }
      if (changed) out.changes.push({ part, id, what: 'changed' });
      list.push(row);
    }
    out.rows[part] = list;
    // Numbers are given out on each side by itself, so two new things may carry the same one.
    const numbers = new Map<number, string>();
    for (const r of list) {
      if (typeof r['ref'] !== 'number') continue;
      const first = numbers.get(r['ref']);
      if (first) out.clashes.push({ part, id: String(r['id']), column: 'ref', mine: first, theirs: r['ref'] });
      else numbers.set(r['ref'], String(r['id']));
    }
  }
  return out;
}
