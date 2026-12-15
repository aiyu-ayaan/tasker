/**
 * Glossar des Designbuchs. Begriffe werden im Text von selbst erkannt (L5):
 * Groß- und Kleinschreibung egal, bis zu drei Buchstaben Endung („Wellen“ →
 * Welle), nur ganze Wörter. Unterstrichen wird je Abschnitt nur das erste
 * Vorkommen, damit der Text ruhig bleibt. Nur im Designbuch (L5a).
 */

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Ein Treffer im Text: Anfang und Ende in Zeichen, dazu der Begriff, wie er im Glossar steht. */
export type TermHit = { from: number; to: number; term: string };

/** Der Ausdruck für eine Liste von Begriffen – längere zuerst, damit „Bosswelle“ vor „Welle“ greift. */
export function termRegex(terms: readonly string[]): RegExp | null {
  const list = [...new Set(terms.map((t) => t.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!list.length) return null;
  return new RegExp(`(?<![\\p{L}\\p{N}])(${list.map(escape).join('|')})([a-zäöüß]{0,3})(?![\\p{L}\\p{N}])`, 'giu');
}

/** Der Glossar-Eintrag zu einem Wort im Text – Groß/Klein egal. */
export const findTerm = <T extends { term: string }>(list: readonly T[], word: string): T | undefined =>
  list.find((x) => x.term.trim().toLowerCase() === word.trim().toLowerCase());

/**
 * Alle Treffer in einem Text. Mit `seen` nur die ersten je Begriff: `seen`
 * sammelt über mehrere Absätze eines Abschnitts hinweg (kleingeschrieben).
 */
export function termHits(text: string, terms: readonly string[], seen?: Set<string>): TermHit[] {
  const re = termRegex(terms);
  if (!re) return [];
  const out: TermHit[] = [];
  for (const m of text.matchAll(re)) {
    const word = m[1]!;
    const term = terms.find((t) => t.trim().toLowerCase() === word.toLowerCase()) ?? word;
    const key = term.trim().toLowerCase();
    if (seen) {
      if (seen.has(key)) continue;
      seen.add(key);
    }
    out.push({ from: m.index!, to: m.index! + m[0].length, term });
  }
  return out;
}

/** Wie oft ein Begriff in den Texten vorkommt (L2). */
export function termCount(term: string, texts: readonly string[]): number {
  const re = termRegex([term]);
  if (!re) return 0;
  return texts.reduce((n, t) => n + [...t.matchAll(re)].length, 0);
}

/** Steht der Begriff schon im Glossar, auch anders geschrieben (L4)? */
export const hasTerm = (list: readonly { term: string }[], word: string): boolean => !!findTerm(list, word);
