const en = require('../src/shared/i18n/en.json');

const LANGUAGES = new Set([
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
]);

const RTL = new Set(['ar', 'ur']);

function loadCatalog(tag) {
  if (!tag || tag === 'en' || !LANGUAGES.has(tag)) return en;
  try {
    return require(`../src/shared/i18n/${tag}.json`);
  } catch {
    return null;
  }
}

/**
 * The first requested language that has a catalog, else English. A region falls back to its language
 * (`es-MX` to `es`); Chinese goes by script, so Hong Kong, Macau and Taiwan read Traditional; every Portuguese reads `pt-BR`.
 * The same rule is in `src/shared/i18n/index.ts`.
 */
function resolveLanguage(requested) {
  for (const tag of requested) {
    if (!tag) continue;
    let base = String(tag).split('-')[0].toLowerCase();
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
    if (LANGUAGES.has(candidate) && loadCatalog(candidate)) return candidate;
  }
  return 'en';
}

let language = 'en';
let catalog = en;

/** Takes the system's languages in order of preference. */
const setLanguage = (...requested) => {
  language = resolveLanguage(requested.flat());
  catalog = loadCatalog(language) ?? en;
};

const getLanguage = () => language;
const isRtl = () => RTL.has(language);
const messages = () => catalog;

/** Looks up a message in the active catalog (falling back to English) and fills `{0}` placeholders. */
function t(key, ...args) {
  const text = catalog[key] || en[key] || key;
  return text.replace(/\{(\d+)\}/g, (m, i) => String(args[Number(i)] ?? m));
}

module.exports = { en, t, setLanguage, getLanguage, isRtl, messages, resolveLanguage };
