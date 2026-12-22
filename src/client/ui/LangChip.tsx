import { useDictationLang } from './dictation.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * Das Kürzel neben dem Mikrofon: in welcher Sprache diktiert wird. Ein Klick
 * stellt zwischen Deutsch und Englisch um – für alle Diktierknöpfe zugleich.
 * Es nimmt dem Textfeld den Fokus nicht.
 */
export function LangChip() {
  const [lang, toggle] = useDictationLang();
  const name = lang === 'de' ? tx('langChip.german') : tx('langChip.english');
  return (
    <button
      type="button"
      className="d-lang"
      title={tx('langChip.dictatingInClickToSwitch', name)}
      aria-label={tx('langChip.dictationLanguageSwitch', name)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={toggle}
    >
      {lang.toUpperCase()}
    </button>
  );
}
