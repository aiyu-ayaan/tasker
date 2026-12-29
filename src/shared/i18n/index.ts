import en from './en.json' with { type: 'json' };

/**
 * All user-facing text lives in en.json. To add a language: copy en.json,
 * translate the values (keep the {0}, {1} placeholders), and add its tag to LANGUAGES.
 */
export const LANGUAGES = [
  'en',
  'hi',
  'es',
  'pt-BR',
  'id',
  'ar',
  'fr',
  'ru',
  'de',
  'tr',
  'ja',
  'ko',
  'it',
  'vi',
  'th',
  'zh-CN',
  'zh-TW',
  'pl',
  'bn',
  'ta',
  'te',
  'mr',
  'gu',
  'kn',
  'ml',
  'pa',
  'ur',
] as const;

export type Language = (typeof LANGUAGES)[number];
export type Key = keyof typeof en;
type Catalog = Partial<Record<Key, string>>;

/** Written right to left; the page direction follows. */
export const RTL_LANGUAGES: ReadonlySet<string> = new Set(['ar', 'ur']);

const SUPPORTED: ReadonlySet<string> = new Set(LANGUAGES);
const CHOICE_KEY = 'tasker.language';

/**
 * One chunk per language, fetched only for the language in use, so the entry carries English alone.
 * Guarded because Node/tsx/esbuild do not implement Vite's `import.meta.glob`.
 */
let loaders: Record<string, () => Promise<Catalog>> = {};
try {
  loaders = import.meta.glob<Catalog>(['./*.json', '!./en.json'], { import: 'default' });
} catch {
  // Non-Vite environments (Node, tsx, esbuild) fall back to English or host-provided catalogs.
}

const loaderOf = (tag: string): (() => Promise<Catalog>) | undefined => loaders[`./${tag}.json`];

interface DesktopLanguage {
  language?: string;
  languageChoice?: string;
  setLanguage?(tag: string): void;
}

const getDesktop = (): DesktopLanguage | undefined => (globalThis as { desktop?: DesktopLanguage }).desktop;

const browserLanguages = (): readonly string[] =>
  typeof navigator === 'undefined' ? [] : (navigator.languages ?? (navigator.language ? [navigator.language] : []));

export function getLocaleChoice(): string {
  const desktop = getDesktop();
  if (desktop?.setLanguage) return desktop.languageChoice ?? '';
  try {
    return typeof localStorage !== 'undefined' ? (localStorage.getItem(CHOICE_KEY) ?? '') : '';
  } catch {
    return '';
  }
}

/**
 * The first requested language that has a catalog, else English. A region falls back to its language
 * (`es-MX` to `es`); Chinese goes by script, so Hong Kong, Macau and Taiwan read Traditional; every Portuguese reads `pt-BR`.
 */
export function resolveLanguage(
  requested?: readonly (string | undefined)[],
  supported: (tag: string) => boolean = (tag) => SUPPORTED.has(tag),
): string {
  const list = requested ?? [getLocaleChoice(), getDesktop()?.language, ...browserLanguages()];
  for (const tag of list) {
    if (!tag) continue;
    let base = tag.split('-')[0]!.toLowerCase();
    let script = '';
    try {
      const locale = new Intl.Locale(tag).maximize();
      base = locale.language;
      script = locale.script ?? '';
    } catch {
      /* not a language tag: the plain split above is all we have */
    }
    if (base === 'en') return 'en';
    const candidate = base === 'zh' ? (script === 'Hant' ? 'zh-TW' : 'zh-CN') : base === 'pt' ? 'pt-BR' : base;
    if (supported(candidate)) return candidate;
  }
  return 'en';
}

let activeLanguage = 'en';
let table: Catalog = en;

/** BCP 47 tag used for dates and numbers. */
export let LOCALE = 'en-GB';

export function getLocale(): string {
  return activeLanguage;
}

export function isRtl(tag: string = activeLanguage): boolean {
  return RTL_LANGUAGES.has(tag);
}

function applyDocumentLocale(tag: string): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = tag;
  document.documentElement.dir = isRtl(tag) ? 'rtl' : 'ltr';
}

async function loadCatalog(tag: string): Promise<void> {
  activeLanguage = tag;
  LOCALE = tag === 'en' ? 'en-GB' : tag;
  applyDocumentLocale(tag);
  if (tag === 'en') {
    table = en;
    return;
  }
  const load = loaderOf(tag);
  if (!load) {
    table = en;
    return;
  }
  table = await load().catch(() => en);
}

/** Resolves the active language and loads its catalog before the UI mounts. */
export async function initLocale(): Promise<string> {
  const tag = resolveLanguage();
  await loadCatalog(tag);
  return tag;
}

/** Saves the choice ('' follows the system), updates `<html lang>` / `dir`, and loads the catalog. */
export async function setLocale(tag: string): Promise<string> {
  const desktop = getDesktop();
  if (desktop?.setLanguage) {
    desktop.setLanguage(tag);
  }
  try {
    if (typeof localStorage !== 'undefined') {
      if (tag) localStorage.setItem(CHOICE_KEY, tag);
      else localStorage.removeItem(CHOICE_KEY);
    }
  } catch {
    /* storage is blocked */
  }
  const resolved = resolveLanguage(tag ? [tag] : [desktop?.language, ...browserLanguages()]);
  await loadCatalog(resolved);
  return resolved;
}

/** A language's own name ("Español"), readable whatever language the app is in. */
export function languageName(tag: string): string {
  try {
    const name = new Intl.DisplayNames([tag], { type: 'language' }).of(tag) ?? tag;
    return name.charAt(0).toLocaleUpperCase(tag) + name.slice(1);
  } catch {
    return tag;
  }
}

const format = (template: string, args: readonly unknown[]): string =>
  template.replace(/\{(\d+)\}/g, (m, i) => String(args[Number(i)] ?? m));

const pluralRulesCache = new Map<string, Intl.PluralRules>();

function getPluralRules(tag: string): Intl.PluralRules {
  let rules = pluralRulesCache.get(tag);
  if (!rules) {
    try {
      rules = new Intl.PluralRules(tag);
    } catch {
      rules = new Intl.PluralRules('en');
    }
    pluralRulesCache.set(tag, rules);
  }
  return rules;
}

/** Returns the CLDR plural category (`zero`, `one`, `two`, `few`, `many`, `other`) for `count`. */
export function pluralCategory(count: number, tag: string = activeLanguage): Intl.LDMLPluralRule {
  return getPluralRules(tag).select(count);
}

export function tx(key: Key, ...args: unknown[]): string {
  const value = table[key];
  return format(value ? value : en[key], args);
}

/**
 * Formats a pluralized message by looking up `${baseKey}_${category}` (`zero`/`one`/`two`/`few`/`many`/`other`),
 * falling back to `${baseKey}_other`, then `${baseKey}` in the active catalog and English.
 * `{0}` receives `count`, and `{1}`, `{2}`, ... receive `args`.
 */
export function txPlural(baseKey: string, count: number, ...args: unknown[]): string {
  const category = pluralCategory(count);
  const candidates = [`${baseKey}_${category}`, `${baseKey}_other`, baseKey] as Key[];
  const template =
    candidates.map((k) => table[k]).find((v) => Boolean(v)) ??
    candidates.map((k) => en[k]).find((v) => Boolean(v)) ??
    baseKey;
  return format(template, [count, ...args]);
}
