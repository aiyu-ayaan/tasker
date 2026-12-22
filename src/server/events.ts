import type { ChangeEvent, Envelope } from '../shared/events.js';

/**
 * Der Änderungs-Verteiler. Ein Prozess – deshalb genügt eine Liste von
 * Zuhörern im Speicher; kein Redis, kein Pub/Sub.
 *
 * Verloren gehen darf eine Nachricht trotzdem (abgebrochene Verbindung,
 * schlafendes Handy). Deshalb ist der Strom eine Bequemlichkeit und keine
 * Wahrheit: die Versionsprüfung beim Schreiben bleibt der Schutz gegen stillen
 * Datenverlust.
 */
/** Whom a change concerns: whoever may open one of these projects, or one person. */
export type Audience = { projects: string[]; /** Also them, whatever they may open. */ people?: string[] } | { user: string };

type Listener = (e: Envelope, to: Audience) => void;

export class EventBus {
  private listeners = new Set<Listener>();
  private next = 1;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  publish(event: ChangeEvent, origin: string | null, to: Audience): Envelope {
    const envelope: Envelope = { id: this.next++, origin, event };
    for (const l of [...this.listeners]) {
      try {
        l(envelope, to);
      } catch {
        // Ein hängender Zuhörer darf das Schreiben nicht scheitern lassen.
      }
    }
    return envelope;
  }

  get count(): number {
    return this.listeners.size;
  }
}

/** Der Verteiler der Anwendung. Tests bauen sich ihren eigenen. */
export const appEvents = new EventBus();
