import type { SetStatus, Status, Task } from './model.js';
import { blockNotes, ownBlocked } from './blockNotes.js';
import { hasOpenQuestion, openQuestions } from './questions.js';
import type { Workspace } from './workspace.js';
import { tx } from './i18n/index.js';

/**
 * Wie sich der Status einer Eltern-Aufgabe ändert, wenn eine ihrer Unteraufgaben
 * einen neuen Status bekommt.
 *
 * Eine Eltern-Aufgabe ist mehr als eine Gruppe – sie hat eigene Arbeit und
 * einen eigenen Status (Wunsch des Nutzers). Sie geht deshalb weder in Arbeit,
 * weil eine Unteraufgabe es tut, noch fällt sie zurück, wenn keine mehr
 * angefangen ist, und erledigt wird sie auch nie von selbst. Nur eines zieht
 * mit: Wird bei einer erledigten Eltern-Aufgabe eine Unteraufgabe wieder
 * aufgemacht, ist sie nicht mehr erledigt, sondern wieder in Arbeit.
 *
 * `kids` sind die Status aller (nicht archivierten) direkten Unteraufgaben,
 * die geänderte schon mit ihrem neuen Status. `null` heißt: bleibt, wie es ist.
 */
export function parentStatusAfter(
  parent: SetStatus,
  child: SetStatus,
  _kids: readonly SetStatus[],
): SetStatus | null {
  if (parent === 'done' && child !== 'done') return 'progress';
  return null;
}

/** Hat noch offene Fragen und ist weder erledigt noch blockiert. */
const unclear = (x: { status: SetStatus; desc: string }): boolean =>
  x.status !== 'done' && !ownBlocked(x) && hasOpenQuestion(x.desc);

/**
 * Was ein Task zusätzlich zu seinem eigenen Status anzeigt – nur Anzeige,
 * nichts wird gespeichert:
 *
 * - Steht in seiner Beschreibung ein Blockiert-Block (`!>`, siehe
 *   `blockNotes.ts`) oder ist eine Unteraufgabe so blockiert, erscheint ein
 *   nicht erledigter Task blockiert. Blockiert gewinnt.
 * - Sonst erscheint er unklar, wenn in seiner Beschreibung oder der einer
 *   nicht erledigten Unteraufgabe eine Frage offen ist (`- ?`, siehe
 *   `questions.ts`). Auch „In Progress“ mit offener Frage zeigt sich so.
 * - Dass unter einem Task gearbeitet wird, macht ihn nicht „in Arbeit“ – er hat
 *   eigene Arbeit und zeigt seinen eigenen Status (Wunsch des Nutzers).
 * - Ein bereiter Task mit einer noch offenen Unteraufgabe erscheint offen –
 *   fertig geplant ist er erst, wenn alles darunter es ist.
 *
 * `null` heißt: nur der eigene Status zählt.
 */
export function implicitStatus(ws: Workspace, t: Task): Status | null {
  if (t.status === 'done') return null;
  const desc = ws.desc(t);
  if (ownBlocked(t) || desc.some(ownBlocked)) return 'blocked';
  if (unclear(t) || desc.some(unclear)) return 'unclear';
  if (t.status === 'ready' && desc.some((d) => d.status === 'open')) return 'open';
  return null;
}

/**
 * Der Status, nach dem gefiltert wird: der eigene, nur dass ein eigener
 * Blockiert-Block ihn blockiert und eigene offene Fragen ihn unklar machen. Was
 * von Unteraufgaben kommt, zählt hier nicht.
 */
export const ownStatus = (x: { status: SetStatus; desc: string }): Status =>
  ownBlocked(x) ? 'blocked' : unclear(x) ? 'unclear' : x.status;

/** Eigene offene Fragen – dann ist „Unklar“ kein geerbter Status, sondern der eigene. */
export const ownUnclear = unclear;

/**
 * Kommt der angezeigte Status aus der eigenen Beschreibung (Block oder Frage)
 * und nicht von den Unteraufgaben?
 */
export const ownImplicit = (t: Task, implicit: Status | null): boolean =>
  (implicit === 'unclear' && unclear(t)) || (implicit === 'blocked' && ownBlocked(t));

const WHY: Partial<Record<Status, string>> = {
  blocked: tx('parentStatus.aSubtaskIsBlocked'),
  unclear: tx('parentStatus.aSubtaskHasAnOpen'),
  open: tx('parentStatus.aSubtaskIsStillOpen'),
};

/** Warum ein Task sich anders zeigt als sein eigener Status – für den Tooltip. */
export function implicitWhy(t: Task, implicit: Status | null): string | undefined {
  if (!implicit) return undefined;
  if (implicit === 'unclear' && unclear(t)) {
    const n = openQuestions(t.desc).length;
    return n === 1 ? tx('parentStatus.aQuestionIsOpen') : tx('parentStatus.questionsAreOpen', n);
  }
  if (implicit === 'blocked' && ownBlocked(t)) {
    const why = blockNotes(t.desc).map((b) => b.text).filter(Boolean).join(' · ');
    return why ? tx('parentStatus.blockedBecause', why) : tx('parentStatus.blocked');
  }
  return WHY[implicit];
}
