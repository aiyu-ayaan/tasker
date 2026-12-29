import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  LANGUAGES,
  LOCALE,
  RTL_LANGUAGES,
  getLocale,
  getLocaleChoice,
  isRtl,
  languageName,
  pluralCategory,
  resolveLanguage,
  setLocale,
  tx,
  txPlural,
} from './index.js';

describe('i18n infrastructure', () => {
  const origStorage = globalThis.localStorage;
  const origDocument = globalThis.document;

  afterEach(async () => {
    Object.defineProperty(globalThis, 'localStorage', { value: origStorage, configurable: true });
    Object.defineProperty(globalThis, 'document', { value: origDocument, configurable: true });
    await setLocale('en');
  });

  it('registers all 27 languages and marks ar/ur as RTL', () => {
    assert.equal(LANGUAGES.length, 27);
    assert.deepEqual([...RTL_LANGUAGES].sort(), ['ar', 'ur']);
    assert.equal(isRtl('ar'), true);
    assert.equal(isRtl('ur'), true);
    assert.equal(isRtl('en'), false);
    assert.equal(isRtl('hi'), false);
  });

  it('resolves languages with region, Chinese script, and Portuguese fallbacks', () => {
    assert.equal(resolveLanguage(['es-MX']), 'es');
    assert.equal(resolveLanguage(['pt-PT']), 'pt-BR');
    assert.equal(resolveLanguage(['pt']), 'pt-BR');
    assert.equal(resolveLanguage(['zh-TW']), 'zh-TW');
    assert.equal(resolveLanguage(['zh-HK']), 'zh-TW');
    assert.equal(resolveLanguage(['zh-MO']), 'zh-TW');
    assert.equal(resolveLanguage(['zh-CN']), 'zh-CN');
    assert.equal(resolveLanguage(['zh-SG']), 'zh-CN');
    assert.equal(resolveLanguage(['zh']), 'zh-CN');
    assert.equal(resolveLanguage(['en-US', 'de']), 'en');
    assert.equal(resolveLanguage(['xx-Invalid', 'fr-CA']), 'fr');
    assert.equal(resolveLanguage(['xx']), 'en');
    assert.equal(resolveLanguage([]), 'en');
  });

  it('persists locale choice, sets <html lang> and dir, and updates LOCALE', async () => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
      configurable: true,
    });
    const documentElement = { lang: 'en', dir: 'ltr' };
    Object.defineProperty(globalThis, 'document', {
      value: { documentElement },
      configurable: true,
    });

    await setLocale('ar');
    assert.equal(getLocale(), 'ar');
    assert.equal(getLocaleChoice(), 'ar');
    assert.equal(LOCALE, 'ar');
    assert.equal(documentElement.lang, 'ar');
    assert.equal(documentElement.dir, 'rtl');

    await setLocale('de');
    assert.equal(getLocale(), 'de');
    assert.equal(LOCALE, 'de');
    assert.equal(documentElement.lang, 'de');
    assert.equal(documentElement.dir, 'ltr');

    await setLocale('');
    assert.equal(getLocaleChoice(), '');
    assert.equal(store.has('tasker.language'), false);
    assert.equal(LOCALE, 'en-GB');
    assert.equal(documentElement.lang, 'en');
    assert.equal(documentElement.dir, 'ltr');
  });

  it('formats placeholders and falls back to English', () => {
    assert.equal(typeof languageName('es'), 'string');
    assert.ok(languageName('es').length > 0);
    assert.equal(tx('settings.title'), 'Settings');
    assert.equal(tx('settings.connectedAs', 'a@b.c'), 'You can sign in as a@b.c.');
  });

  it('selects CLDR plural categories for complex languages and formats txPlural', async () => {
    assert.equal(pluralCategory(1, 'en'), 'one');
    assert.equal(pluralCategory(2, 'en'), 'other');
    assert.equal(pluralCategory(0, 'ar'), 'zero');
    assert.equal(pluralCategory(1, 'ar'), 'one');
    assert.equal(pluralCategory(2, 'ar'), 'two');
    assert.equal(pluralCategory(3, 'ar'), 'few');
    assert.equal(pluralCategory(11, 'ar'), 'many');
    assert.equal(pluralCategory(1, 'ru'), 'one');
    assert.equal(pluralCategory(2, 'ru'), 'few');
    assert.equal(pluralCategory(5, 'ru'), 'many');
    assert.equal(pluralCategory(1, 'pl'), 'one');
    assert.equal(pluralCategory(2, 'pl'), 'few');
    assert.equal(pluralCategory(5, 'pl'), 'many');
    assert.equal(pluralCategory(0, 'hi'), 'one');
    assert.equal(pluralCategory(2, 'hi'), 'other');

    // Falls back cleanly to base key when _one/_other variants are not defined
    assert.equal(txPlural('diagrams.count', 5), 'Diagrams: 5');
  });
});
