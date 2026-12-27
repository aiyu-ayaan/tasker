export type Address = { from: number; to: number; href: string };

const ADDRESS = /(?:https?:\/\/|www\.)[^\s<>"'`￼]+/gi;

/** Addresses that stand in a text as they are. A full stop after one, or a bracket around it, is not part of it. */
export function addressesIn(text: string): Address[] {
  const out: Address[] = [];
  for (const m of text.matchAll(ADDRESS)) {
    // In the middle of a word it is none.
    if (m.index && /[\p{L}\p{N}_/.@-]/u.test(text[m.index - 1]!)) continue;
    let url = m[0];
    for (;;) {
      const last = url.at(-1)!;
      const open = { ')': '(', ']': '[', '}': '{' }[last];
      if (open ? url.split(last).length > url.split(open).length : /[.,;:!?*_~|\\]/.test(last)) url = url.slice(0, -1);
      else break;
    }
    const href = /^www\./i.test(url) ? `https://${url}` : url;
    if (!URL.canParse(href) || !/^(?:https?:\/\/)?(?:www\.)?[^/.]/i.test(url)) continue;
    out.push({ from: m.index, to: m.index + url.length, href });
  }
  return out;
}

/** The address, if the text is one and nothing else. */
export function loneAddress(text: string): string | null {
  const t = text.trim();
  const [a] = addressesIn(t);
  return a && a.from === 0 && a.to === t.length ? a.href : null;
}

/** What the page behind an address says about itself. `image` is a data address. */
export type Preview = { title: string; description: string; site: string; image: string | null };
