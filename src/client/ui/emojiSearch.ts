import type { CompactEmoji } from 'emojibase';

/** The emoji whose name or keywords hold every word of the query. */
export function findEmoji(all: CompactEmoji[], query: string): CompactEmoji[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter((e) => {
    const text = `${e.label} ${(e.tags ?? []).join(' ')}`.toLowerCase();
    return words.every((w) => text.includes(w) || e.unicode === w);
  });
}
