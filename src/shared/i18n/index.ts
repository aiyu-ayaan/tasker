import en from './en.json' with { type: 'json' };

/**
 * All user-facing text lives in en.json. To add a language: copy en.json,
 * translate the values (keep the {0}, {1} placeholders), and register it below.
 */
const LOCALES = { en } satisfies Record<string, Partial<typeof en>>;

export type Key = keyof typeof en;

const table: Partial<Record<Key, string>> = LOCALES.en;

/** BCP 47 tag used for dates and numbers. */
export const LOCALE = 'en-GB';

export function tx(key: Key, ...args: unknown[]): string {
  return (table[key] ?? en[key]).replace(/\{(\d+)\}/g, (m, i) => String(args[Number(i)] ?? m));
}
