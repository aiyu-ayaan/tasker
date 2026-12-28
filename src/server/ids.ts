import { randomBytes } from 'node:crypto';

/**
 * IDs behalten das Präfix aus dem Prototyp ('t' für Task, 'm' für Milestone …).
 * Das ist beim Lesen von Logs und beim Debuggen in der Datenbankdatei viel wert
 * und kostet nichts.
 */
export type IdPrefix = 'p' | 'c' | 'k' | 'g' | 'r' | 's' | 'h' | 'm' | 't' | 'd' | 'x' | 'o' | 'v' | 'w' | 'y' | 'n' | 'u' | 'f' | 'q' | 'i';

/** Whether a client may have made this id: the same shape as `newId`. */
export const isIdOf = (prefix: IdPrefix, id: string): boolean => id.startsWith(prefix) && /^[\w-]{13}$/.test(id);

export const newId = (prefix: IdPrefix): string => prefix + randomBytes(9).toString('base64url');
