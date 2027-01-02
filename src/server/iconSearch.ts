import { follow, reach, type Get } from './preview.js';

/** Icons from elsewhere: a search at Iconify (free, no key), and the picture behind an address. */

const SEARCH_MAX = 1024 * 1024;
const PICTURE_MAX = 8 * 1024 * 1024;

export type FoundIcon = { name: string; svg: string };

/** Iconify answers under more than one name: an address over its limit (429) on one may still get through on another. */
const HOSTS = ['https://api.iconify.design', 'https://api.simplesvg.com'];

async function askIconify(path: string, get: Get, signal: AbortSignal): Promise<unknown> {
  for (const host of HOSTS) {
    const found = await follow(get, new URL(host + path), 'application/json', SEARCH_MAX, true, signal).catch(() => null);
    const bytes = await found?.res.body();
    if (bytes) return JSON.parse(bytes.toString('utf8'));
  }
  return null;
}

type Box = { left?: number; top?: number; width?: number; height?: number };
type IconSet = Box & { icons?: Record<string, Box & { body: string }>; aliases?: Record<string, { parent: string }> };

/**
 * Icons for `query` with their drawing, fetched set by set: one request per picture would run into Iconify's limit,
 * and this way the app never asks there itself. `colorful`: sets with colours of their own, otherwise those in
 * `currentColor`, which the app paints. `null`: not reached.
 */
export async function searchIcons(query: string, colorful: boolean, get: Get = reach): Promise<FoundIcon[] | null> {
  try {
    const signal = AbortSignal.timeout(8000);
    const found = (await askIconify(`/search?limit=48&query=${encodeURIComponent(`${query} palette=${colorful}`)}`, get, signal)) as { icons?: unknown } | null;
    if (!Array.isArray(found?.icons)) return null;
    const names = found.icons.filter((n): n is string => typeof n === 'string' && /^[a-z0-9-]+:[a-z0-9-]+$/.test(n));
    const byPrefix = new Map<string, string[]>();
    for (const name of names) {
      const [prefix, id] = name.split(':') as [string, string];
      byPrefix.set(prefix, [...(byPrefix.get(prefix) ?? []), id]);
    }
    const sets = new Map(
      await Promise.all(
        [...byPrefix].map(async ([prefix, ids]) => {
          const set = (await askIconify(`/${prefix}.json?icons=${ids.join(',')}`, get, signal).catch(() => null)) as IconSet | null;
          return [prefix, set] as const;
        }),
      ),
    );
    return names.flatMap((name) => {
      const [prefix, id] = name.split(':') as [string, string];
      const set = sets.get(prefix);
      // shortcut: an alias that turns or mirrors its parent shows it as it is.
      const icon = set?.icons?.[set.aliases?.[id]?.parent ?? id];
      if (!set || !icon) return [];
      const n = (key: keyof Box, or: number): number => Number(icon[key] ?? set[key] ?? or);
      const box = `${n('left', 0)} ${n('top', 0)} ${n('width', 16)} ${n('height', 16)}`;
      return [{ name, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="${box}">${icon.body}</svg>` }];
    });
  } catch {
    return null;
  }
}

/** Public addresses only, as for link previews. `null` whatever the reason. */
export async function pictureAt(address: string, get: Get = reach): Promise<{ type: string; bytes: Buffer } | null> {
  try {
    const found = await follow(get, new URL(address), 'image/*', PICTURE_MAX, true, AbortSignal.timeout(8000));
    const type = found?.res.type.split(';')[0]!.trim().toLowerCase() ?? '';
    if (!found || !/^image\/[\w.+-]+$/.test(type)) return null;
    const bytes = await found.res.body();
    return bytes?.length ? { type, bytes } : null;
  } catch {
    return null;
  }
}
