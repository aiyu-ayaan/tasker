/**
 * Blockiert-Notizen in einer Beschreibung (Wunsch des Nutzers): Zeilen, die
 * mit `!>` beginnen, sind ein Block wie ein Zitat und sagen, *warum* etwas
 * blockiert ist. Solange so ein Block dasteht, gilt die Aufgabe oder der
 * Milestone als „Blockiert“ – wie „Unklar“ an offenen Fragen hängt (siehe
 * `questions.ts`), wird „Blockiert“ nicht mehr von Hand gesetzt.
 *
 *     !> Wartet auf das Feedback vom Publisher
 *     !> zum Kampfsystem
 *
 * Aufeinanderfolgende `!>`-Zeilen sind ein Block. Wie bei den Checklisten
 * zählen Zeilen in Code-Blöcken nicht.
 */

/** Einrückung, dann `!>` und Leerraum oder Zeilenende. */
export const BLOCK_RE = /^( *)!>(?: |(?=\s|$))/;
const FENCE = /^\s*(```|~~~)/;

export type BlockNote = {
  /** Nummer des Blocks in Reihenfolge – so zählt auch das gerenderte HTML. */
  n: number;
  /** Erste Zeile des Blocks und die Zeile dahinter. */
  from: number;
  to: number;
  /** Der Grund, ohne die `!>`, Zeilen mit Umbruch verbunden. */
  text: string;
};

export function blockNotes(s: string | null | undefined): BlockNote[] {
  const lines = (s ?? '').split('\n');
  const out: BlockNote[] = [];
  let fence: string | null = null;
  let open: BlockNote | null = null;
  const body: string[] = [];

  const close = (i: number): void => {
    if (!open) return;
    open.to = i;
    open.text = body.join('\n').trim();
    out.push(open);
    open = null;
    body.length = 0;
  };

  lines.forEach((line, i) => {
    const f = FENCE.exec(line)?.[1] ?? null;
    if (f) {
      close(i);
      fence = fence === f ? null : (fence ?? f);
      return;
    }
    const m = fence ? null : BLOCK_RE.exec(line);
    if (!m) {
      close(i);
      return;
    }
    open ??= { n: out.length, from: i, to: i + 1, text: '' };
    body.push(line.slice(m[0].length));
  });
  close(lines.length);
  return out;
}

export const hasBlockNote = (s: string | null | undefined): boolean => blockNotes(s).length > 0;

/** Selbst blockiert: ein `!>`-Block steht in der Beschreibung, und erledigt ist es nicht. */
export const ownBlocked = (x: { status: string; desc: string }): boolean =>
  x.status !== 'done' && hasBlockNote(x.desc);

/** Löscht den n-ten Block; eine Leerzeile, die dadurch doppelt stünde, geht mit. */
export function removeBlockNote(s: string, n: number): string {
  const b = blockNotes(s)[n];
  if (!b) return s;
  const lines = s.split('\n');
  const from = b.from;
  let to = b.to;
  if (!lines[to]?.trim() && (from === 0 || !lines[from - 1]?.trim())) to = Math.min(lines.length, to + 1);
  lines.splice(from, to - from);
  return lines.join('\n');
}

/** Fügt einen Block oben in die Beschreibung ein. */
export function prependBlockNote(s: string | null | undefined, text: string): string {
  const desc = s ?? '';
  return `!> ${text}${desc.trim() ? `\n\n${desc.replace(/^\n+/, '')}` : ''}`;
}
