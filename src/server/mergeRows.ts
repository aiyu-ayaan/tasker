/**
 * Merges the rows of an archive (`projectArchive.ts`) as two copies have them, against what both had before. Nothing is
 * lost without being named: where both changed the same field, the clash is reported and waits for an answer.
 */
import { mergeText } from '../shared/mergeText.js';
import { canvasText, readItem } from '../shared/canvas.js';
import type { Row, Rows } from './projectArchive.js';

export type Clash = { part: string; id: string; /** `null`: deleted on one side, changed on the other. */ column: string | null; mine: Row[string]; theirs: Row[string] };
export type RowChange = { part: string; id: string; what: 'added' | 'changed' | 'removed' };
export type Side = 'mine' | 'theirs';
/** By `clashKey`. */
export type Answers = ReadonlyMap<string, Side>;
export const clashKey = (c: Pick<Clash, 'part' | 'id' | 'column'>): string => `${c.part} ${c.id} ${c.column ?? ''}`;
/** `changes`: what becomes different for mine. */
export type Merged = { rows: Rows; clashes: Clash[]; changes: RowChange[] };

/** Tables whose rows are not named by an `id`. `null`: by all they hold. */
const KEYS: Record<string, string[] | null> = {
  section_pillar: ['task_id', 'pillar_id'],
  task_tag: ['task_id', 'tag'],
  dependency: ['kind', 'from_id', 'to_id'],
  milestone_log: ['milestone_id', 'at'],
  section_log: null,
};
export const keyColumns = (part: string, r: Row): string[] => (part in KEYS ? KEYS[part]! : ['id']) ?? Object.keys(r).sort();
/** Counted up by both sides; the higher one goes on. */
const RISING = new Set(['version', 'updated_at']);
/** Each device has its own: whether it encrypts a project, and how long the encrypted files are. */
const OWN = new Set(['sealed', 'size']);
/** Follows from something else, or is not worth a question: mine stays, unless the person chose theirs for this row. */
const QUIET = /(^|_)order$|_at$|^(width|height|mime|data)$/;
const TEXTS = new Set(['desc', 'changelog']);

const keyOf = (part: string, r: Row): string => keyColumns(part, r).map((c) => String(r[c])).join(' ');
const byKey = (part: string, list: Row[] = []): Map<string, Row> => new Map(list.map((r) => [keyOf(part, r), r]));
const columnsOfBoth = (a: Row, b: Row): Set<string> => new Set([...Object.keys(a), ...Object.keys(b)]);
/** The columns in which they differ, leaving out what does not count. */
export const differing = (a: Row, b: Row): string[] => [...columnsOfBoth(a, b)].filter((c) => !RISING.has(c) && !OWN.has(c) && (a[c] ?? null) !== (b[c] ?? null));
const same = (a: Row, b: Row): boolean => !differing(a, b).length;

/** What has to happen to `from` for it to become `to`. */
export function diffRows(from: Rows, to: Rows): RowChange[] {
  const out: RowChange[] = [];
  for (const part of new Set([...Object.keys(from), ...Object.keys(to)])) {
    const [a, b] = [byKey(part, from[part]), byKey(part, to[part])];
    for (const [id, r] of a) if (!b.has(id)) out.push({ part, id, what: 'removed' });
      else if (!same(r, b.get(id)!)) out.push({ part, id, what: 'changed' });
    for (const id of b.keys()) if (!a.has(id)) out.push({ part, id, what: 'added' });
  }
  return out;
}

export function mergeRows(base: Rows, mine: Rows, theirs: Rows, answers: Answers = new Map()): Merged {
  const rows: Rows = {};
  const clashes: Clash[] = [];
  /** What the person said, or nothing: then it is a question. */
  const ask = (c: Clash): Side => {
    const said = answers.get(clashKey(c));
    if (!said) clashes.push(c);
    return said ?? 'mine';
  };
  for (const part of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const [was, ours, other] = [byKey(part, base[part]), byKey(part, mine[part]), byKey(part, theirs[part])];
    const list: Row[] = [];
    for (const id of new Set([...ours.keys(), ...other.keys()])) {
      const [b, m, t] = [was.get(id), ours.get(id), other.get(id)];
      if (!m || !t) {
        const left = (m ?? t)!;
        // New on one side; or deleted on the other, which only counts if this one was left alone.
        if (b && same(b, left)) continue;
        // A stroke somebody changed stays; nobody could answer a question about one of a thousand.
        const side = b && part !== 'canvas_item' ? ask({ part, id, column: null, mine: m ? 'changed' : null, theirs: t ? 'changed' : null }) : null;
        if (!side || side === (m ? 'mine' : 'theirs')) list.push(left);
        // Unanswered it is not applied, but it must not look deleted either.
        else if (!answers.has(clashKey({ part, id, column: null }))) list.push(left);
        continue;
      }
      const row: Row = { ...m };
      const quiet: string[] = [];
      let theirsChosen = false;
      for (const c of columnsOfBoth(m, t)) {
        const [x, y, z] = [m[c] ?? null, t[c] ?? null, b?.[c] ?? null];
        if (x === y || OWN.has(c)) continue;
        if (RISING.has(c)) {
          if (y! > x!) row[c] = y;
        } else if (b && x === z) row[c] = y;
        else if (b && y === z) continue;
        // Follows from what lies on the canvas, see below.
        else if (QUIET.test(c) || (c === 'desc' && m['type'] === 'canvas')) quiet.push(c);
        else {
          if (b && TEXTS.has(c) && typeof x === 'string' && typeof y === 'string') {
            const both = mergeText(String(z ?? ''), x, y);
            if (!both.lost) {
              row[c] = both.text;
              continue;
            }
          }
          if (ask({ part, id, column: c, mine: x, theirs: y }) === 'theirs') {
            row[c] = y;
            theirsChosen = true;
          }
        }
      }
      if (theirsChosen) for (const c of quiet) row[c] = t[c] ?? null;
      list.push(row);
    }
    rows[part] = list;
  }
  // What both wrote on a canvas is in its text now, the same on each device.
  const changed = new Set(diffRows(mine, rows).concat(diffRows(theirs, rows)).filter((c) => c.part === 'canvas_item').map((c) => c.id));
  const touched = new Set([...(mine['canvas_item'] ?? []), ...(rows['canvas_item'] ?? [])].filter((r) => changed.has(String(r['id']))).map((r) => r['note_id']));
  for (const n of rows['note'] ?? [])
    if (touched.has(n['id']!)) n['desc'] = canvasText((rows['canvas_item'] ?? []).flatMap((r) => (r['note_id'] === n['id'] ? (readItem(String(r['data'])) ?? []) : [])));
  return { rows, clashes, changes: diffRows(mine, rows) };
}
