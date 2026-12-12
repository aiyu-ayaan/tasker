/**
 * Offene Fragen in einer Beschreibung (Wunsch des Nutzers): `- ? Frage` ist
 * eine Frage-Zeile. Solange eine Frage offen ist, gilt die Aufgabe oder der
 * Milestone als „Unklar“ – der Status wird nicht mehr von Hand gesetzt,
 * sondern hängt an diesen Zeilen.
 *
 * Beantwortet ist eine Frage, wenn direkt unter ihr eine eingerückte Zeile
 * mit `→` (oder `->`) steht:
 *
 *     - ? Wo wird Player Data definiert?
 *       → im PlayerController
 *
 * Wie bei den Checklisten zählen Zeilen in Code-Blöcken nicht.
 */

/** Listenzeichen, dann `?` und Leerraum oder Zeilenende. */
export const QUESTION_RE = /^(\s*(?:[-*+]|\d+[.)])\s+)\?(?=\s|$)/;
const ANSWER_RE = /^(\s*)(?:→|->)\s?(.*)$/;
const FENCE = /^\s*(```|~~~)/;

export type Question = {
  /** Nummer der Frage in Reihenfolge – so zählt auch das gerenderte HTML. */
  n: number;
  /** Zeile der Frage und die Zeile hinter allem, was zu ihr gehört. */
  from: number;
  to: number;
  text: string;
  /** Zeile der Antwort, falls es eine gibt. */
  answerLine: number | null;
  answer: string | null;
};

/** Tabs zählen wie vier Leerzeichen. */
const indentOf = (line: string): number =>
  /^[ \t]*/.exec(line)?.[0].replace(/\t/g, '    ').length ?? 0;

export function questions(s: string | null | undefined): Question[] {
  const lines = (s ?? '').split('\n');
  const out: Question[] = [];
  let fence: string | null = null;

  lines.forEach((line, i) => {
    const f = FENCE.exec(line)?.[1] ?? null;
    if (f) {
      fence = fence === f ? null : (fence ?? f);
      return;
    }
    if (fence) return;
    const m = QUESTION_RE.exec(line);
    if (!m) return;

    // Was tiefer eingerückt ist, gehört zur Frage – auch über Leerzeilen hinweg.
    const width = indentOf(line);
    let to = i + 1;
    let inner: string | null = null;
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j] as string;
      const g = FENCE.exec(l)?.[1] ?? null;
      if (inner) {
        if (g === inner) inner = null;
        to = j + 1;
        continue;
      }
      if (!l.trim()) continue;
      if (indentOf(l) <= width) break;
      if (g) inner = g;
      to = j + 1;
    }

    // Die Antwort ist die erste Zeile darunter, wenn sie mit → beginnt.
    let answerLine: number | null = null;
    let answer: string | null = null;
    const next = i + 1 < to ? (lines[i + 1] as string) : null;
    const a = next !== null && indentOf(next) > width ? ANSWER_RE.exec(next) : null;
    if (a) {
      answerLine = i + 1;
      answer = (a[2] ?? '').trim();
    }

    out.push({ n: out.length, from: i, to, text: line.slice(m[0].length).trim(), answerLine, answer });
  });
  return out;
}

export const openQuestions = (s: string | null | undefined): Question[] =>
  questions(s).filter((q) => q.answerLine === null);

export const hasOpenQuestion = (s: string | null | undefined): boolean => openQuestions(s).length > 0;

/** Löscht die n-te Frage samt allem, was zu ihr gehört. */
export function removeQuestion(s: string, n: number): string {
  const q = questions(s)[n];
  if (!q) return s;
  const lines = s.split('\n');
  lines.splice(q.from, q.to - q.from);
  return lines.join('\n');
}

/**
 * Setzt die Antwort der n-ten Frage – eine leere Antwort nimmt sie weg, die
 * Frage ist dann wieder offen.
 */
export function answerQuestion(s: string, n: number, answer: string): string {
  const q = questions(s)[n];
  if (!q) return s;
  const lines = s.split('\n');
  const line = lines[q.from] as string;
  const lead = (QUESTION_RE.exec(line)?.[1] ?? '').replace(/\t/g, '    ');
  const text = answer.trim().replace(/\s*\n\s*/g, ' ');
  const answerText = `${' '.repeat(lead.length)}→ ${text}`;
  if (q.answerLine !== null) {
    if (text) lines[q.answerLine] = answerText;
    else lines.splice(q.answerLine, 1);
  } else if (text) {
    lines.splice(q.from + 1, 0, answerText);
  }
  return lines.join('\n');
}

/** Fügt eine offene Frage oben in die Beschreibung ein. */
export function prependQuestion(s: string | null | undefined, text: string): string {
  const desc = s ?? '';
  return `- ? ${text}${desc.trim() ? `\n\n${desc.replace(/^\n+/, '')}` : ''}`;
}
