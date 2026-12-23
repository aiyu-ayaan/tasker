import { tx } from './i18n/index.js';

/** Namen müssen je Besitzer eindeutig sein, damit `![[zeichnung:Name]]` trifft. */
export function uniqueName(wanted: string | undefined, existing: { name: string }[]): string {
  const base = (wanted ?? '').trim() || tx('drawings.drawing');
  const taken = new Set(existing.map((d) => d.name));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`)) return `${base} ${i}`;
}

/** Nimmt die Einbettung heraus, wie der Prototyp: ohne Lücke von Leerzeilen. */
export const stripEmbed = (desc: string, name: string): string =>
  desc
    .split(`![[zeichnung:${name}]]`)
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
