import { follow, reach, type Get } from './preview.js';

/** Icons from elsewhere: a search at Iconify (free, no key), and the picture behind an address. */

const SEARCH_MAX = 1024 * 1024;
const PICTURE_MAX = 8 * 1024 * 1024;

/** Names like `mdi:home`; the picture of one is at `https://api.iconify.design/mdi/home.svg`. `null`: not reached. */
export async function searchIcons(query: string, get: Get = reach): Promise<string[] | null> {
  try {
    const url = new URL(`https://api.iconify.design/search?limit=60&query=${encodeURIComponent(query)}`);
    const found = await follow(get, url, 'application/json', SEARCH_MAX, true, AbortSignal.timeout(8000));
    const bytes = await found?.res.body();
    if (!bytes) return null;
    const { icons } = JSON.parse(bytes.toString('utf8')) as { icons?: unknown };
    return Array.isArray(icons) ? icons.filter((n): n is string => typeof n === 'string' && /^[a-z0-9-]+:[a-z0-9-]+$/.test(n)) : null;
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
