type Change = { from: number; to: number; text: string };

/** The one stretch of `base` that differs in `next`. */
function change(base: string, next: string): Change {
  const max = Math.min(base.length, next.length);
  let from = 0;
  while (from < max && base[from] === next[from]) from++;
  let tail = 0;
  while (tail < max - from && base[base.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  return { from, to: base.length - tail, text: next.slice(from, next.length - tail) };
}

/** Beyond this many pairs of lines, two versions count as different in one stretch. */
const MAX_PAIRS = 4_000_000;

/** The stretches of lines of `base` that differ in `next`: from, to (exclusive), and what stands there now. */
function hunks(base: string[], next: string[]): { from: number; to: number; lines: string[] }[] {
  let head = 0;
  while (head < base.length && head < next.length && base[head] === next[head]) head++;
  let tail = 0;
  while (tail < Math.min(base.length, next.length) - head && base[base.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  const n = base.length - tail - head;
  const m = next.length - tail - head;
  if (!n && !m) return [];
  if (n * m > MAX_PAIRS) return [{ from: head, to: head + n, lines: next.slice(head, head + m) }];
  // Longest common subsequence of what is left.
  const w = m + 1;
  const len = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      len[i * w + j] =
        base[head + i] === next[head + j] ? len[(i + 1) * w + j + 1]! + 1 : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!);
  const out: { from: number; to: number; lines: string[] }[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && base[head + i] === next[head + j]) {
      i++;
      j++;
      continue;
    }
    const at = [i, j] as const;
    while ((i < n || j < m) && !(i < n && j < m && base[head + i] === next[head + j])) {
      if (j < m && (i === n || len[i * w + j + 1]! >= len[(i + 1) * w + j]!)) j++;
      else i++;
    }
    out.push({ from: head + at[0], to: head + i, lines: next.slice(head + at[1], head + j) });
  }
  return out;
}

/**
 * Two devices changed the same text. Changes in different places are both kept;
 * where they overlap, `ours` wins and `lost` says that theirs was dropped. With `both`, theirs then follows ours.
 */
export function mergeText(base: string, ours: string, theirs: string, both = false): { text: string; lost: boolean } {
  const whole = mergeSpot(base, ours, theirs);
  if (!whole.lost) return whole;
  // Each may have changed several places: line by line, only where they meet has to be decided.
  const lines = base.split('\n');
  const a = hunks(lines, ours.split('\n'));
  const b = hunks(lines, theirs.split('\n'));
  const out: string[] = [];
  let at = 0;
  let lost = false;
  while (a.length || b.length) {
    const from = Math.min(a[0]?.from ?? Infinity, b[0]?.from ?? Infinity);
    let to = from;
    const mine: typeof a = [];
    const other: typeof b = [];
    // Everything that overlaps belongs to one spot.
    for (let grew = true; grew; ) {
      grew = false;
      for (const [list, taken] of [[a, mine], [b, other]] as const)
        while (list[0] && (list[0].from < to || list[0].from === from)) {
          to = Math.max(to, list[0].to);
          taken.push(list.shift()!);
          grew = true;
        }
    }
    const as = (changes: typeof a): string => {
      const now: string[] = [];
      let k = from;
      for (const h of changes) {
        now.push(...lines.slice(k, h.from), ...h.lines);
        k = h.to;
      }
      return [...now, ...lines.slice(k, to)].join('\n');
    };
    const spot = mergeSpot(lines.slice(from, to).join('\n'), as(mine), as(other));
    lost ||= spot.lost;
    if (both && spot.lost) spot.text = [as(mine), as(other)].filter(Boolean).join('\n');
    out.push(...lines.slice(at, from));
    // No line at all is something else than an empty one.
    if (spot.text || [...mine, ...other].some((h) => h.lines.length)) out.push(spot.text);
    at = to;
  }
  return { text: [...out, ...lines.slice(at)].join('\n'), lost };
}

/** As if each had changed one stretch. */
function mergeSpot(base: string, ours: string, theirs: string): { text: string; lost: boolean } {
  if (ours === theirs || theirs === base) return { text: ours, lost: false };
  if (ours === base) return { text: theirs, lost: false };
  const a = change(base, ours);
  const b = change(base, theirs);
  if (a.to > b.from && b.to > a.from) return { text: ours, lost: true };
  const [first, second] = a.to <= b.from ? [a, b] : [b, a];
  return {
    text: base.slice(0, first.from) + first.text + base.slice(first.to, second.from) + second.text + base.slice(second.to),
    lost: false,
  };
}
