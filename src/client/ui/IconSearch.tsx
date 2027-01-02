import { useState } from 'react';
import type { Project } from '@shared/model.js';
import { tx } from '../../shared/i18n/index.js';
import { api } from '../api.js';
import { useStore } from '../store.js';
import { uploadCover } from './Cards.js';
import { PROJECT_COLORS } from './rowMenu.js';

const EDGE = 256;

/** The gallery takes no SVG: it is drawn as a square picture first. */
async function drawn(svg: Blob): Promise<Blob> {
  const url = URL.createObjectURL(svg);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || EDGE;
    const h = img.naturalHeight || EDGE;
    const f = EDGE / Math.max(w, h);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = EDGE;
    canvas.getContext('2d')!.drawImage(img, (EDGE - w * f) / 2, (EDGE - h * f) / 2, w * f, h * f);
    return await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error())), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Icons of one colour are drawn in `currentColor`. */
const painted = (svg: string, tint: string | null): string => (tint ? svg.replaceAll('currentColor', tint) : svg);

const TINTS: [string, string][] = [...PROJECT_COLORS, ['#000000', '#000000'], ['#ffffff', '#ffffff']];

/** A new icon of a project from elsewhere: words search for one, an address fetches the picture behind it. */
export function IconSearch({ project }: { project: Project }) {
  const say = useStore((s) => s.say);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ words: string; icons: { name: string; svg: string }[] } | null>(null);
  /** `null`: icons with colours of their own. */
  const [tint, setTint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const take = async (blob: Blob): Promise<void> => {
    if (blob.type === 'image/svg+xml') blob = await drawn(blob);
    await uploadCover({ kind: 'icon', item: project }, [new File([blob], 'icon', { type: blob.type })]);
  };
  const run = (what: () => Promise<void>): void => {
    if (busy) return;
    setBusy(true);
    void what()
      .catch((e: unknown) => say(e instanceof Error && e.message ? e.message : tx('cards.theImageCouldNotBe')))
      .finally(() => setBusy(false));
  };
  const search = async (words: string, colorful: boolean): Promise<void> => setFound({ words, icons: (await api.icons(words, colorful)).icons });
  /** Colourful and one colour are different icons: then it searches again. */
  const choose = (to: string | null): void => {
    setTint(to);
    if (found && (to === null) !== (tint === null)) run(() => search(found.words, to === null));
  };

  return (
    <form
      className="icon-search"
      aria-busy={busy}
      onSubmit={(e) => {
        e.preventDefault();
        const q = query.trim();
        if (!q) return;
        run(async () => {
          if (/^https?:\/\//i.test(q)) {
            await take(await api.pictureAt(q));
            setQuery('');
          } else await search(q.slice(0, 100), tint === null);
        });
      }}
    >
      <input className="ctx-input" value={query} maxLength={2000} placeholder={tx('cards.searchIcons')} aria-label={tx('cards.searchIcons')} onChange={(e) => setQuery(e.target.value)} />
      <div className="icon-tints" role="group" aria-label={tx('cards.iconColour')}>
        <button type="button" className="icon-colorful" aria-pressed={tint === null} onClick={() => choose(null)}>
          {tx('cards.colourful')}
        </button>
        {TINTS.map(([color, name]) => (
          <button key={color} type="button" style={{ background: color }} title={name} aria-label={name} aria-pressed={tint === color} onClick={() => choose(color)} />
        ))}
        <input type="color" title={tx('cards.iconColour')} aria-label={tx('cards.iconColour')} value={tint ?? project.color} onChange={(e) => choose(e.target.value)} />
      </div>
      {found && !found.icons.length && <p className="hint">{tx('cards.noIconsFound')}</p>}
      {!!found?.icons.length && (
        <div className="icon-picks">
          {found.icons.map(({ name, svg }) => (
            <button key={name} type="button" title={name} aria-label={name} disabled={busy} onClick={() => run(() => take(new Blob([painted(svg, tint)], { type: 'image/svg+xml' })))}>
              <img src={`data:image/svg+xml,${encodeURIComponent(painted(svg, tint))}`} alt="" />
            </button>
          ))}
        </div>
      )}
    </form>
  );
}
