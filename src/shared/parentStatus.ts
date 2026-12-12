import type { SetStatus, Status, Task } from './model.js';
import { hasOpenQuestion, openQuestions } from './questions.js';
import type { Workspace } from './workspace.js';

/** Noch nicht angefangen: offen oder fertig geplant. */
const notStarted = (s: SetStatus): boolean => s === 'open' || s === 'ready';

/**
 * Wie sich der Status einer Eltern-Aufgabe ändert, wenn eine ihrer Unteraufgaben
 * einen neuen Status bekommt (Wunsch des Nutzers):
 *
 * - Geht eine Unteraufgabe in Arbeit oder wird erledigt, ist die offene oder
 *   bereite Eltern-Aufgabe „In Progress“.
 * - Ist keine Unteraufgabe mehr angefangen, fällt die Eltern-Aufgabe zurück:
 *   auf „Bereit“, wenn alle bereit sind, sonst auf „Offen“. Eine Eltern-Aufgabe,
 *   die selbst noch nicht angefangen ist, bleibt dabei, wie sie ist.
 * - Sind alle erledigt, wird die Eltern-Aufgabe **nicht** von selbst erledigt –
 *   das bleibt eine eigene Entscheidung.
 * - Wird bei einer erledigten Eltern-Aufgabe eine Unteraufgabe wieder
 *   aufgemacht, ist sie nicht mehr erledigt.
 *
 * „Blockiert“ wird nur ausdrücklich gesetzt und bleibt stehen; „Unklar“ wird
 * gar nicht gesetzt (siehe ).
 * `kids` sind die Status aller (nicht archivierten) direkten Unteraufgaben,
 * die geänderte schon mit ihrem neuen Status. `null` heißt: bleibt, wie es ist.
 */
export function parentStatusAfter(
  parent: SetStatus,
  child: SetStatus,
  kids: readonly SetStatus[],
): SetStatus | null {
  if (!notStarted(parent) && parent !== 'progress' && parent !== 'done') return null;
  if (kids.length && kids.every(notStarted)) {
    if (notStarted(parent)) return null;
    return kids.every((s) => s === 'ready') ? 'ready' : 'open';
  }
  if (notStarted(parent) && (child === 'progress' || child === 'done')) return 'progress';
  if (parent === 'done' && child !== 'done') return 'progress';
  return null;
}

/** Hat noch offene Fragen und ist weder erledigt noch blockiert. */
const unclear = (x: { status: SetStatus; desc: string }): boolean =>
  x.status !== 'done' && x.status !== 'blocked' && hasOpenQuestion(x.desc);

/**
 * Was ein Task zusätzlich zu seinem eigenen Status anzeigt – nur Anzeige,
 * nichts wird gespeichert:
 *
 * - Ist eine Unteraufgabe blockiert, erscheint ein offener, bereiter oder
 *   laufender Task blockiert. Blockiert gewinnt.
 * - Sonst erscheint er unklar, wenn in seiner Beschreibung oder der einer
 *   nicht erledigten Unteraufgabe eine Frage offen ist (`- ?`, siehe
 *   `questions.ts`). Auch „In Progress“ mit offener Frage zeigt sich so.
 * - Ein offener oder bereiter Task, unter dem gearbeitet wird, erscheint in Arbeit.
 * - Ein bereiter Task mit einer noch offenen Unteraufgabe erscheint offen –
 *   fertig geplant ist er erst, wenn alles darunter es ist.
 *
 * `null` heißt: nur der eigene Status zählt.
 */
export function implicitStatus(ws: Workspace, t: Task): Status | null {
  if (!notStarted(t.status) && t.status !== 'progress') return null;
  const desc = ws.desc(t);
  if (desc.some((d) => d.status === 'blocked')) return 'blocked';
  if (unclear(t) || desc.some(unclear)) return 'unclear';
  if (notStarted(t.status) && desc.some((d) => d.status === 'progress')) return 'progress';
  if (t.status === 'ready' && desc.some((d) => d.status === 'open')) return 'open';
  return null;
}

/**
 * Der Status, nach dem gefiltert wird: der eigene, nur dass eigene offene
 * Fragen ihn unklar machen. Was von Unteraufgaben kommt, zählt hier nicht.
 */
export const ownStatus = (x: { status: SetStatus; desc: string }): Status =>
  unclear(x) ? 'unclear' : x.status;


/** Eigene offene Fragen – dann ist „Unklar“ kein geerbter Status, sondern der eigene. */
export const ownUnclear = unclear;

const WHY: Partial<Record<Status, string>> = {
  progress: 'eine Unteraufgabe ist in Arbeit',
  blocked: 'eine Unteraufgabe ist blockiert',
  unclear: 'eine Unteraufgabe hat eine offene Frage',
  open: 'eine Unteraufgabe ist noch offen',
};

/** Warum ein Task sich anders zeigt als sein eigener Status – für den Tooltip. */
export function implicitWhy(t: Task, implicit: Status | null): string | undefined {
  if (!implicit) return undefined;
  if (implicit === 'unclear' && unclear(t)) {
    const n = openQuestions(t.desc).length;
    return n === 1 ? 'eine Frage ist offen' : `${n} Fragen sind offen`;
  }
  return WHY[implicit];
}
