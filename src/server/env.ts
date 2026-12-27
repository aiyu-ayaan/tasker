import { dirname, isAbsolute, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';
import { tx } from '../shared/i18n/index.js';

// Railway setzt PORT selbst und erwartet, dass wir darauf und auf 0.0.0.0 hören.
export const PORT = Number(process.env.PORT ?? 3000);
export const HOST = process.env.HOST ?? '0.0.0.0';

/** The live server; without a secret there is none, and notes are saved with a version check as everything else. */
export const LIVE_SECRET = process.env.LIVE_SECRET ?? '';
export const LIVE_URL = process.env.LIVE_URL ?? `http://127.0.0.1:${process.env.LIVE_PORT || 3001}`;

/** Set by the desktop app when it runs the server for one person: whoever has it is signed in without a password. */
export const LOCAL_KEY = process.env.TASKER_LOCAL_KEY ?? '';

export const PRODUCTION = process.env.NODE_ENV === 'production';

// Das Dateisystem von Railway ist bei jedem Deploy leer. Die Datenbank muss deshalb
// auf einem gemounteten Volume liegen – lokal reicht eine Datei neben dem Projekt.
const RAW_DATABASE_PATH = process.env.DATABASE_PATH ?? './data/tasker.db';
export const DATABASE_PATH = resolve(RAW_DATABASE_PATH);

export function ensureDataDir(): void {
  mkdirSync(dirname(DATABASE_PATH), { recursive: true });
}

/**
 * Ein relativer Pfad landet im Container-Dateisystem und ist nach dem nächsten
 * Deploy weg. Das fällt sonst erst auf, wenn die Daten schon fehlen.
 */
export function warnIfNotPersistent(): void {
  if (!PRODUCTION) return;
  if (!isAbsolute(RAW_DATABASE_PATH)) {
    console.warn(
      tx('env.warningDatabasePathIsRelative', RAW_DATABASE_PATH, DATABASE_PATH) +
        tx('env.unlessThatIsOnA') +
        tx('env.setDatabasePathToThe'),
    );
  }
}
