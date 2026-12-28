import type { Kind } from './api.js';
import type { CanvasChange } from './canvas.js';
import type { Settings } from './model.js';

/**
 * Was der Server über den Änderungs-Strom schickt. Zwei Tabs oder Handy plus
 * Rechner sind der Normalfall, sobald das Tool auf einem Server läuft; ohne
 * Push sähe der zweite Tab noch den Stand von vorhin.
 *
 * Kleine Änderungen tragen das geänderte Objekt bei sich – der Empfänger tauscht
 * es aus und rendert neu. Änderungen, die viele Zeilen auf einmal betreffen
 * (Archivieren, Verschieben eines Astes, Papierkorb), melden nur, dass neu zu
 * laden ist: das ehrlich zu sagen ist billiger, als einen halben Teilbaum
 * einzeln nachzuführen und dabei etwas zu übersehen.
 */
export type ChangeEvent =
  | { type: 'upsert'; kind: Kind; object: unknown }
  | { type: 'delete'; kind: Kind; id: string }
  | { type: 'reload'; reason: string }
  /** Who may open something has changed; what one sees has to be asked for again. */
  | { type: 'access' }
  | { type: 'settings'; settings: Settings }
  /** An agent asks for something, or what one may do has changed. */
  | { type: 'agents' }
  /** The person answered about usage data or feedback on another device. */
  | { type: 'dwell' }
  /** Zeichnungen einer Aufgabe haben sich geändert (Name, Anzahl, Inhalt). */
  | { type: 'drawings'; ownerId: string }
  /** Items of a canvas. Without `items` there are many: ask for the whole canvas. */
  | { type: 'canvas'; noteId: string; items?: CanvasChange[] }
  /** Welche Editor-Addons gerade verbunden sind – immer die ganze Liste. */
  | { type: 'addons'; addons: AddonPresence[] }
  /** Wie es um einen Auftrag „In Godot verfeinern“ steht. */
  | { type: 'godot'; requestId: string; taskId: string; state: RefineState; message: string | null };

/** Ein verbundenes Editor-Addon, siehe `addons.ts` im Server. */
export type AddonPresence = {
  projectId: string;
  addon: 'godot';
  /** Wie sich das Addon nennt, etwa der Name des Godot-Projekts. */
  name: string;
  /** Seit wann es verbunden ist – über kurze Aussetzer hinweg. */
  since: string;
};

/** `sent`: verschickt, noch nicht angenommen. */
export type RefineState = 'sent' | 'accepted' | 'working' | 'done' | 'failed';

/** Jede Nachricht sagt, von welchem Tab sie stammt – der eigene Hall wird übergangen. */
export type Envelope = { id: number; origin: string | null; event: ChangeEvent };

/** Der Header, mit dem ein Tab seine schreibenden Anfragen kennzeichnet. */
export const CLIENT_HEADER = 'x-tasker-client';
