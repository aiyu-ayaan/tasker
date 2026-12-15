/**
 * Das Designbuch: ein Game Design Document je Projekt. Seine Abschnitte sind
 * die Aufgaben mit `doc` – Titel, Text, feste Nummer ($215) und Papierkorb
 * bringen sie mit. Hier steht, was das Designbuch darüber hinaus rechnet:
 * Gliederung mit höchstens drei Ebenen, Nummern (§3.2) und das Umbauen.
 *
 * Nummern werden nie gespeichert. Sie ergeben sich allein aus Reihenfolge und
 * Ebene; ein Verweis hängt am Abschnitt ($215), nicht an seiner Nummer.
 */
import type { Maturity, Task } from './model.js';
import type { Workspace } from './workspace.js';

export const MAX_LEVEL = 3;

export const MATURITIES = ['idee', 'entwurf', 'fest', 'verworfen'] as const satisfies readonly Maturity[];
export const MATURITY_LABEL: Record<Maturity, string> = {
  idee: 'Idee',
  entwurf: 'Entwurf',
  fest: 'Festgelegt',
  verworfen: 'Verworfen',
};
export const LEVEL_NAME = ['', 'Kapitel', 'Unterabschnitt', 'Unter-Unterabschnitt'] as const;

/** Eine Zeile der Gliederung: welcher Abschnitt, auf welcher Ebene. */
export type OutlineRow = { id: string; level: number };
export type NumberedRow = OutlineRow & { num: string };

/* ---------------------------------------------------------- Aus dem Bestand */

/** Die Abschnitte eines Projekts in Lesereihenfolge, mit Ebene – Tiefe über 3 zählt als 3. */
export function sectionRows(ws: Workspace, projectId: string): (OutlineRow & { task: Task })[] {
  const out: (OutlineRow & { task: Task })[] = [];
  const walk = (list: Task[], level: number): void => {
    for (const t of list) {
      out.push({ id: t.id, level: Math.min(level, MAX_LEVEL), task: t });
      walk(ws.kids(t.id).filter((k) => ws.isActive(k)), level + 1);
    }
  };
  walk(
    ws.tasks
      .filter((t) => t.projectId === projectId && t.doc && !t.parentId && ws.isActive(t))
      .sort((a, b) => a.order - b.order),
    1,
  );
  return out;
}

/** §3, §3.3, §3.3.1 – aus Reihenfolge und Ebene. */
export function numbered<R extends OutlineRow>(rows: R[]): (R & { num: string })[] {
  const c = [0, 0, 0, 0];
  return rows.map((r) => {
    c[r.level] = (c[r.level] ?? 0) + 1;
    for (let l = r.level + 1; l <= MAX_LEVEL; l++) c[l] = 0;
    return { ...r, num: c.slice(1, r.level + 1).join('.') };
  });
}

/** Die Nummer eines Abschnitts („3.2“) oder `null`, wenn es keiner ist. */
export function sectionNumber(ws: Workspace, t: Task): string | null {
  if (!ws.isDoc(t) || !ws.isActive(t)) return null;
  return numbered(sectionRows(ws, t.projectId)).find((r) => r.id === t.id)?.num ?? null;
}

/**
 * Was der Server prüft: oben nur Kapitel, jede Zeile höchstens eine Ebene
 * tiefer als die davor, nie tiefer als drei.
 */
export function validOutline(rows: OutlineRow[]): boolean {
  let prev = 0;
  for (const r of rows) {
    if (!Number.isInteger(r.level) || r.level < 1 || r.level > MAX_LEVEL || r.level > prev + 1) return false;
    prev = r.level;
  }
  return true;
}

/** Eltern und Platz je Zeile – so steht die Gliederung in der Datenbank. */
export function outlineToTree(rows: OutlineRow[]): { id: string; parentId: string | null; order: number }[] {
  const stack: string[] = [];
  const counts = new Map<string | null, number>();
  return rows.map((r) => {
    stack.length = r.level - 1;
    const parentId = r.level > 1 ? (stack[r.level - 2] ?? null) : null;
    stack[r.level - 1] = r.id;
    const order = counts.get(parentId) ?? 0;
    counts.set(parentId, order + 1);
    return { id: r.id, parentId, order };
  });
}

/* ------------------------------------------------------- Gliederung umbauen */

/** Ende des Teilbaums: der nächste Abschnitt auf gleicher oder höherer Ebene. */
export function subEnd(rows: OutlineRow[], i: number): number {
  const L = rows[i]!.level;
  let j = i + 1;
  while (j < rows.length && rows[j]!.level > L) j++;
  return j;
}

export function parentIdx(rows: OutlineRow[], i: number): number {
  const L = rows[i]!.level;
  for (let j = i - 1; j >= 0; j--) if (rows[j]!.level < L) return j;
  return -1;
}

export function prevSib(rows: OutlineRow[], i: number): number {
  const L = rows[i]!.level;
  for (let j = i - 1; j >= 0; j--) {
    if (rows[j]!.level === L) return j;
    if (rows[j]!.level < L) return -1;
  }
  return -1;
}

export function nextSib(rows: OutlineRow[], i: number): number {
  const j = subEnd(rows, i);
  return j < rows.length && rows[j]!.level === rows[i]!.level ? j : -1;
}

/** Der Abschnitt und alles darunter. */
export function subtreeIds(rows: OutlineRow[], id: string): string[] {
  const i = rows.findIndex((r) => r.id === id);
  return i < 0 ? [] : rows.slice(i, subEnd(rows, i)).map((r) => r.id);
}

/** Ergebnis eines Umbaus. `flattened`: so viele rückten auf Ebene 3 hoch (O8). */
export type Moved = { rows: OutlineRow[]; flattened: number };

/** Nimmt den Teilbaum heraus – Kopien, die Eingabe bleibt unberührt. */
function extract(rows: OutlineRow[], id: string): { rest: OutlineRow[]; block: OutlineRow[] } {
  const i = rows.findIndex((r) => r.id === id);
  const end = subEnd(rows, i);
  return {
    rest: [...rows.slice(0, i), ...rows.slice(end)].map((r) => ({ ...r })),
    block: rows.slice(i, end).map((r) => ({ ...r })),
  };
}

/**
 * Setzt einen Teilbaum an `pos` ein: höchstens eine Ebene tiefer als der
 * Abschnitt davor, ganz oben nur als Kapitel, nie mitten in einen fremden
 * Teilbaum (O9), nie tiefer als drei (O8).
 */
export function insertAt(rest: OutlineRow[], block: OutlineRow[], pos: number, level: number): Moved {
  const maxHere = pos === 0 ? 1 : rest[pos - 1]!.level + 1;
  const lv = Math.max(1, Math.min(level, maxHere, MAX_LEVEL));
  let p = pos;
  while (p < rest.length && rest[p]!.level > lv) p++;
  const d = lv - block[0]!.level;
  let flattened = 0;
  const moved = block.map((r) => {
    let l = r.level + d;
    if (l > MAX_LEVEL) {
      l = MAX_LEVEL;
      flattened++;
    }
    return { ...r, level: l };
  });
  return { rows: [...rest.slice(0, p), ...moved, ...rest.slice(p)], flattened };
}

const at = (rows: OutlineRow[], id: string): number => rows.findIndex((r) => r.id === id);

/** Unter einen Abschnitt, als letzter darunter (O4). */
export function moveUnder(rows: OutlineRow[], id: string, targetId: string): Moved | null {
  if (subtreeIds(rows, id).includes(targetId)) return null;
  const level = rows[at(rows, targetId)]!.level + 1;
  const { rest, block } = extract(rows, id);
  return insertAt(rest, block, subEnd(rest, at(rest, targetId)), level);
}

/** Eine Ebene höher, direkt hinter den bisherigen Elternabschnitt (Shift+Tab). */
export function outdent(rows: OutlineRow[], id: string): Moved | null {
  const i = at(rows, id);
  const p = parentIdx(rows, i);
  if (p < 0) return null;
  const pid = rows[p]!.id;
  const level = rows[i]!.level - 1;
  const { rest, block } = extract(rows, id);
  return insertAt(rest, block, subEnd(rest, at(rest, pid)), level);
}

/** Als eigenes Kapitel hinter das Kapitel, in dem es bisher stand. */
export function makeChapter(rows: OutlineRow[], id: string): Moved | null {
  let top = at(rows, id);
  if (rows[top]!.level === 1) return null;
  while (rows[top]!.level > 1) top = parentIdx(rows, top);
  const topId = rows[top]!.id;
  const { rest, block } = extract(rows, id);
  return insertAt(rest, block, subEnd(rest, at(rest, topId)), 1);
}

/** Warum Einrücken nicht geht – oder `null`, wenn es geht (O11). */
export function indentBlocked(rows: OutlineRow[], id: string): string | null {
  const i = at(rows, id);
  if (rows[i]!.level >= MAX_LEVEL) return 'Tiefer als drei Ebenen geht es nicht';
  if (prevSib(rows, i) < 0) return 'Darüber steht kein Abschnitt auf gleicher Ebene, unter den es rücken könnte';
  return null;
}

/** Unter den Abschnitt darüber gleicher Ebene (Tab). */
export function indent(rows: OutlineRow[], id: string): Moved | null {
  if (indentBlocked(rows, id)) return null;
  return moveUnder(rows, id, rows[prevSib(rows, at(rows, id))]!.id);
}

/**
 * Zwischen Geschwistern verschieben (Alt+↑/↓). Am Rand wandert er zum
 * Nachbarn des Elternabschnitts: als letzter darunter beim vorigen, als
 * erster beim nächsten.
 */
export function step(rows: OutlineRow[], id: string, dir: -1 | 1): Moved | null {
  const i = at(rows, id);
  const L = rows[i]!.level;
  let targetId: string;
  let where: 'before' | 'after' | 'lastIn' | 'firstIn';
  if (dir < 0) {
    const ps = prevSib(rows, i);
    if (ps >= 0) {
      targetId = rows[ps]!.id;
      where = 'before';
    } else {
      const p = parentIdx(rows, i);
      const pps = p >= 0 ? prevSib(rows, p) : -1;
      if (pps < 0) return null;
      targetId = rows[pps]!.id;
      where = 'lastIn';
    }
  } else {
    const ns = nextSib(rows, i);
    if (ns >= 0) {
      targetId = rows[ns]!.id;
      where = 'after';
    } else {
      const p = parentIdx(rows, i);
      const pns = p >= 0 ? nextSib(rows, p) : -1;
      if (pns < 0) return null;
      targetId = rows[pns]!.id;
      where = 'firstIn';
    }
  }
  const { rest, block } = extract(rows, id);
  const t = at(rest, targetId);
  const pos = where === 'before' ? t : where === 'firstIn' ? t + 1 : subEnd(rest, t);
  return insertAt(rest, block, pos, L);
}

/**
 * Ziehen in der Gliederung (O5): losgelassen vor oder hinter `targetId`, auf
 * der Ebene, die der Abstand nach rechts ergibt.
 */
export function dropAt(rows: OutlineRow[], id: string, targetId: string, after: boolean, level: number): Moved | null {
  if (subtreeIds(rows, id).includes(targetId)) return null;
  const { rest, block } = extract(rows, id);
  return insertAt(rest, block, at(rest, targetId) + (after ? 1 : 0), level);
}

/** Welche Ebene beim Ziehen gilt: je weiter rechts, desto tiefer, höchstens eine unter dem davor. */
export function dropLevel(rows: OutlineRow[], id: string, targetId: string, after: boolean, x: number): number {
  const block = subtreeIds(rows, id);
  const t = at(rows, targetId);
  const above = after ? rows[t] : rows[t - 1];
  const aboveLevel = above
    ? block.includes(above.id)
      ? (rows[at(rows, block[0]!) - 1]?.level ?? 0)
      : above.level
    : 0;
  return Math.min(x > 100 ? 3 : x > 64 ? 2 : 1, aboveLevel + 1, MAX_LEVEL);
}

/** Die Meldung nach einem Umbau (O10) – ohne Nummernwechsel keine. */
export function movedMessage(before: string, after: string, title: string, flattened: number): string | null {
  if (before === after) return null;
  const many = flattened === 1 ? 'ein Abschnitt darunter rückt' : `${flattened} Abschnitte darunter rücken`;
  const extra = flattened ? `, ${many} auf Ebene 3 hoch (tiefer geht es nicht)` : '';
  return `§${before} ${title || 'Ohne Titel'} ist jetzt §${after}${extra} – Verweise im Text ziehen mit`;
}

/* ------------------------------------------------------------- Vorlagen */

/** Vorlagen für ein neues Designbuch (E3): Ebene, Titel, Leitfrage. */
export const TEMPLATES = {
  gdd: {
    name: 'GDD-Vorlage',
    desc: 'Die üblichen Kapitel, jedes mit einer Leitfrage.',
    secs: [
      [1, 'Vision', 'Worum geht es, in zwei Sätzen? Für wen ist das Spiel?'],
      [2, 'Spielgefühl & Zielgruppe', 'Wie soll es sich anfühlen? Welche Spiele kommen dem nahe?'],
      [1, 'Core Loop', 'Was tut man in den ersten 30 Sekunden – und was immer wieder?'],
      [1, 'Mechaniken', 'Ein Unterabschnitt je System: Steuerung, Kampf, Fortschritt …'],
      [1, 'Inhalte', 'Gegner, Level, Gegenstände – am besten als Katalog.'],
      [1, 'Welt & Ton', 'Stil, Stimmung, Musik. Bilder aus der Galerie oder eine Zeichnung.'],
      [1, 'UI & Steuerung', 'Was sieht man auf dem Bildschirm? Welche Tasten, welcher Controller?'],
      [1, 'Umfang & Technik', 'Plattformen, Grenzen – und was bewusst nicht drin ist.'],
    ],
  },
  pitch: {
    name: 'Kurzer Pitch',
    desc: 'Drei Abschnitte, um eine Idee festzuhalten.',
    secs: [
      [1, 'Vision', 'Worum geht es, in zwei Sätzen?'],
      [1, 'Core Loop', 'Was tut man immer wieder?'],
      [1, 'Was wir noch nicht wissen', 'Offene Fragen sammeln: Zeile mit „- ?“ beginnen.'],
    ],
  },
  empty: { name: 'Leer', desc: 'Ein Abschnitt, den Rest baust du selbst.', secs: [[1, 'Neuer Abschnitt', 'Hier schreiben …']] },
} as const satisfies Record<string, { name: string; desc: string; secs: readonly (readonly [number, string, string])[] }>;
export type TemplateKey = keyof typeof TEMPLATES;

/**
 * Die Leitfrage eines leeren Abschnitts (T3). Sie wird nicht gespeichert: ein
 * Abschnitt, der wie ein Vorlagen-Kapitel heißt, zeigt dessen Frage, alle
 * anderen „Hier schreiben …“.
 */
export function guideQuestion(title: string): string {
  const t = title.trim().toLowerCase();
  for (const tpl of Object.values(TEMPLATES)) {
    for (const [, name, q] of tpl.secs) if (name.toLowerCase() === t) return q;
  }
  return 'Hier schreiben …';
}

/* ---------------------------------------------------------- Säulen-Farben */

/** Farben der Säulen, der Reihe nach vergeben (S3). */
export const PILLAR_COLORS = ['#e6ae58', '#e57a66', '#6fa8dc', '#ae9be0', '#6cc08c'] as const;
export const MAX_PILLARS = 5;
export const pillarLetter = (i: number): string => String.fromCharCode(65 + i);
export const pillarColor = (i: number): string => PILLAR_COLORS[i % PILLAR_COLORS.length]!;
