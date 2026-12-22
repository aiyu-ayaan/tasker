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

/**
 * Two devices changed the same text. Changes in different places are both kept;
 * where they overlap, `ours` wins and `lost` says that theirs was dropped.
 */
export function mergeText(base: string, ours: string, theirs: string): { text: string; lost: boolean } {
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
