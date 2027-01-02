import { useState } from 'react';
import type { Project } from '@shared/model.js';
import { tx } from '../../shared/i18n/index.js';
import { api } from '../api.js';
import { useStore } from '../store.js';
import { uploadCover } from './Cards.js';

/** Found icons come with the colour of the project; those with colours of their own keep them. */
const iconUrl = (name: string, color: string, size: number): string =>
  `https://api.iconify.design/${name.replace(':', '/')}.svg?height=${size}&color=${encodeURIComponent(color)}`;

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

/** A new icon of a project from elsewhere: words search for one, an address fetches the picture behind it. */
export function IconSearch({ project }: { project: Project }) {
  const say = useStore((s) => s.say);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  const take = async (address: string): Promise<void> => {
    let blob = await api.pictureAt(address);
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
            await take(q);
            setQuery('');
          } else setFound((await api.icons(q)).icons);
        });
      }}
    >
      <input className="ctx-input" value={query} maxLength={2000} placeholder={tx('cards.searchIcons')} aria-label={tx('cards.searchIcons')} onChange={(e) => setQuery(e.target.value)} />
      {found && !found.length && <p className="hint">{tx('cards.noIconsFound')}</p>}
      {!!found?.length && (
        <div className="icon-picks">
          {found.map((name) => (
            <button key={name} type="button" title={name} aria-label={name} disabled={busy} onClick={() => run(() => take(iconUrl(name, project.color, EDGE)))}>
              <img src={iconUrl(name, project.color, 48)} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </form>
  );
}
