import type { CompactEmoji } from 'emojibase';
import { useEffect, useMemo, useState } from 'react';
import { tx } from '../../shared/i18n/index.js';
import { findEmoji } from './emojiSearch.js';

/** All emoji with a search, inside a menu. The list is fetched when the picker is first shown. */
export function EmojiPicker({ current, onPick }: { current: string; onPick: (emoji: string) => void }) {
  const [all, setAll] = useState<CompactEmoji[]>([]);
  const [query, setQuery] = useState('');
  useEffect(() => {
    void import('emojibase-data/en/compact.json').then((m) =>
      // Without a group are the single letters of flags, group 2 the bare skin tones and hair.
      setAll((m.default as CompactEmoji[]).filter((e) => e.group !== undefined && e.group !== 2).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))),
    );
  }, []);
  const found = useMemo(() => findEmoji(all, query), [all, query]);

  return (
    <div className="ctx-emoji">
      <input
        className="ctx-input"
        value={query}
        placeholder={tx('notes.searchEmoji')}
        aria-label={tx('notes.searchEmoji')}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          // One the list does not know may have been pasted. The server takes 16 characters.
          const picked = found[0]?.unicode ?? (/\p{Extended_Pictographic}/u.test(query) ? query.trim().slice(0, 16) : '');
          if (picked && query.trim()) onPick(picked);
        }}
      />
      <div className="ctx-emoji-grid">
        {found.map((e) => (
          <button key={e.hexcode} role="menuitemradio" aria-checked={current === e.unicode} className={current === e.unicode ? 'on' : ''} title={e.label} aria-label={e.label} onClick={() => onPick(e.unicode)}>
            {e.unicode}
          </button>
        ))}
      </div>
    </div>
  );
}
