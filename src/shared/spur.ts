import { isArchived, isDone, type Milestone, type Task } from './model.js';
import type { Step } from './api.js';
import { doneRefusal, inCurrentRelease, playRefusal } from './tisch.js';
import type { Workspace } from './workspace.js';

/**
 * Die Spur (Wunsch des Nutzers, Konzept A des Kanban-Entwurfs): die Arbeit der
 * aktiven Milestones und der bereiten Nebenquests in vier Spalten, jede in der
 * Form, die zu ihr passt – Vorrat (Baum aus Stapeln), Als Nächstes (deine
 * Reihenfolge), Jetzt, Erledigt. Hier steht, was wohin gehört; gezeichnet wird
 * in `Spur.tsx`. Die Punkte der Verhaltensliste stehen jeweils dabei.
 */

/** Die Kennung der Nebenquests als Gruppe (Filter, Vorrat). */
export const SIDE = 'side';

/** Die Farben der Familien, in der Reihenfolge der Stapel vergeben (L2). */
export const FAM_COLORS = [
  '#e8915a',
  '#e07aa8',
  '#5cc8d8',
  '#b6cf62',
  '#b89ae6',
  '#d9b36c',
  '#7aa8e6',
  '#e6d35a',
  '#8fd1a8',
  '#d98a8a',
];

/** So viele erledigte Aufgaben stehen in „Erledigt“, der Rest heißt „+ n ältere“ (E3). */
export const DONE_SHOWN = 12;

export type SpurGroup = {
  /** Milestone-ID oder `SIDE`. */
  id: string;
  milestone: Milestone | null;
  /** Die obersten Aufgaben der Gruppe in Plan-Reihenfolge. */
  roots: Task[];
  /** Erledigt / gesamt über die Aufgaben ohne Unteraufgaben (F1, F5). */
  done: number;
  total: number;
};

export type SpurLayout = {
  /** Alle Gruppen – für die Filterleiste. */
  groups: SpurGroup[];
  /** Die gewählten Gruppen – für den Vorrat. */
  shown: SpurGroup[];
  /** Als Nächstes: Bereit, in deiner Reihenfolge (N1). */
  queue: Task[];
  /** Jetzt: In Progress, in deiner Reihenfolge (J1). */
  now: Task[];
  /** Erledigt, das zuletzt Erledigte zuerst (E3). */
  done: Task[];
  /** Stapel, unter denen alles erledigt ist, die selbst aber noch nicht (E2). */
  finished: Task[];
  /** „Vorrat n“: Offen, Unklar, Blockiert (V8). */
  openCount: number;
  /** Familienfarbe je oberster Aufgabe (L2). */
  famColor: Map<string, string>;
};

const isLeaf = (ws: Workspace, t: Task): boolean => ws.kids(t.id).length === 0;

/** Die Aufgaben ohne Unteraufgaben unter `t` (oder `t` selbst). */
export function leavesOf(ws: Workspace, t: Task): Task[] {
  const kids = ws.kids(t.id);
  return kids.length ? kids.flatMap((k) => leavesOf(ws, k)) : [t];
}

/**
 * Gehört eine Aufgabe ohne Unteraufgaben in die Spur? Aus den Milestones alles;
 * aus den Nebenquests nur Bereites, Laufendes und im laufenden Release Erledigtes
 * – der Rest bleibt im Backlog (W4, wie auf dem Board).
 */
export function inSpur(ws: Workspace, t: Task, side: boolean): boolean {
  if (isArchived(t) || ws.isDoc(t)) return false;
  if (!side) return true;
  return t.status === 'ready' || t.status === 'progress' || (isDone(t) && inCurrentRelease(ws, t));
}

/** Ein Stapel, unter dem alles erledigt ist, der selbst aber noch nicht (V6, E2). */
export const isFinished = (ws: Workspace, t: Task): boolean =>
  !isDone(t) && !isLeaf(ws, t) && leavesOf(ws, t).every(isDone);

/** Ohne Platz (0) kommt eine Aufgabe hinter alle mit Platz (D3). */
const orderKey = (t: Task): number => (t.playOrder > 0 ? t.playOrder : Number.MAX_SAFE_INTEGER);

/**
 * Die Spur eines Projekts. `filter`: die gewählten Gruppen (Milestone-IDs oder
 * `SIDE`); leer heißt „Alle“ (F2, F3).
 */
export function spurLayout(ws: Workspace, ms: Milestone[], sideRoots: Task[], filter: ReadonlySet<string>): SpurLayout {
  const groups: SpurGroup[] = [
    ...ms.map((m) => group(ws, m.id, m, ws.msRoots(m).filter((t) => !ws.isDoc(t)), false)),
    group(ws, SIDE, null, sideRoots, true),
  ];
  const shown = groups.filter((g) => !filter.size || filter.has(g.id));

  // Die Familienfarbe hängt an der Reihenfolge aller obersten Aufgaben, nicht am Filter –
  // sonst wechselte ein Stapel beim Filtern die Farbe.
  const famColor = new Map<string, string>();
  let i = 0;
  for (const g of groups) for (const r of g.roots) famColor.set(r.id, FAM_COLORS[i++ % FAM_COLORS.length] as string);

  const leaves: Task[] = [];
  const finished: Task[] = [];
  for (const g of shown) {
    const side = g.id === SIDE;
    for (const r of g.roots) {
      for (const t of [r, ...ws.desc(r)]) {
        if (isLeaf(ws, t)) {
          if (inSpur(ws, t, side)) leaves.push(t);
        } else if (isFinished(ws, t) && (!side || leavesOf(ws, t).some((l) => inSpur(ws, l, true)))) finished.push(t);
      }
    }
  }

  const queue = leaves.filter((t) => t.status === 'ready');
  const now = leaves.filter((t) => t.status === 'progress');
  const tree = new Map(leaves.map((t, n) => [t.id, n]));
  const byOrder = (a: Task, b: Task): number => orderKey(a) - orderKey(b) || (tree.get(a.id) ?? 0) - (tree.get(b.id) ?? 0);
  queue.sort(byOrder);
  now.sort(byOrder);
  // Ohne Zeitpunkt ist es gerade eben erledigt worden – das gehört obenauf.
  const at = (t: Task): string => t.doneAt ?? '￿';
  const done = leaves.filter(isDone).sort((a, b) => at(b).localeCompare(at(a)));
  const openCount = leaves.filter((t) => !isDone(t) && t.status !== 'ready' && t.status !== 'progress').length;

  return { groups, shown, queue, now, done, finished, openCount, famColor };
}

function group(ws: Workspace, id: string, milestone: Milestone | null, roots: Task[], side: boolean): SpurGroup {
  const leaves = roots.flatMap((r) => leavesOf(ws, r)).filter((t) => inSpur(ws, t, side));
  return { id, milestone, roots, done: leaves.filter(isDone).length, total: leaves.length };
}

/** Wie eine Aufgabe im Baum des Vorrats steht (V3–V6). */
export type VorratKind = 'hidden' | 'stack' | 'strip' | 'ref';

export function vorratKind(ws: Workspace, t: Task, side: boolean): VorratKind {
  if (isLeaf(ws, t)) {
    if (isDone(t) || !inSpur(ws, t, side)) return 'hidden';
    return t.status === 'ready' || t.status === 'progress' ? 'ref' : 'strip';
  }
  if (isDone(t) || isFinished(ws, t)) return 'hidden';
  // Ein Stapel ohne etwas Offenes in der Spur (bei den Nebenquests möglich) bleibt weg.
  return leavesOf(ws, t).some((l) => !isDone(l) && inSpur(ws, l, side)) ? 'stack' : 'hidden';
}

/** Die erledigten obersten Aufgaben einer Gruppe – unter dem Baum gesammelt (V7). */
export function closedRoots(ws: Workspace, g: SpurGroup): Task[] {
  return g.roots.filter((r) => isDone(r) && (g.id !== SIDE || inCurrentRelease(ws, r)));
}

/** Ist das Enddatum des Milestones vorbei? `today` als JJJJ-MM-TT in Ortszeit (V1, D8). */
export const isLate = (m: Milestone, today: string): boolean => !!m.endDate && m.status !== 'done' && m.endDate < today;

/* ------------------------------------------------------------ Ablegen (Z, N5, J4, V9, E4, E5) */

/** Die Spalte, in die abgelegt wird – benannt nach dem Status, den sie setzt. */
export type SpurColumn = 'open' | 'ready' | 'progress' | 'done';

/** Offen, Unklar und Blockiert stehen alle im Vorrat. */
const inVorrat = (t: Task): boolean => t.status === 'open' || t.status === 'unclear' || t.status === 'blocked';

/**
 * Warum eine Aufgabe nicht in diese Spalte darf – `null` heißt: sie darf (W3, wie auf dem
 * Board): nach „Jetzt“ nur Bereites ohne Kette, nach „Erledigt“ nur, wo nichts mehr offen ist.
 */
export function spurRefusal(ws: Workspace, t: Task, to: SpurColumn): string | null {
  if (to === 'progress' && t.status !== 'progress') return playRefusal(ws, t);
  if (to === 'done' && !isDone(t)) return doneRefusal(ws, t);
  return null;
}

export type SpurMove = { steps: Step[] } | { refusal: string } | 'same';

/**
 * Was das Ablegen von `t` in `to` tut. `before`: die Aufgabe, vor der sie landet, `null`
 * hinten. `all`: die Spur ohne Filter – die Reihenfolge zählt über alle Gruppen, sonst
 * kämen sich gefilterte und sichtbare Plätze in die Quere.
 *
 * Vorrat und Erledigt kennen keinen Platz, dort wechselt nur der Status (V9, E4). In „Als
 * Nächstes“ und „Jetzt“ wird die Reihe neu durchgezählt; wer neu hineinkommt, bekommt den
 * Status gleich mit, wer schon drin ist, wird nur umsortiert (N5, J4, Z7).
 */
export function spurMove(ws: Workspace, all: SpurLayout, t: Task, to: SpurColumn, before: string | null): SpurMove {
  const refusal = spurRefusal(ws, t, to);
  if (refusal) return { refusal };
  const patch = (x: Task, changes: Record<string, unknown>): Step => ({
    op: 'patch',
    kind: 'task',
    id: x.id,
    version: x.version,
    changes,
  });
  if (to === 'open') return inVorrat(t) ? 'same' : { steps: [patch(t, { status: 'open' })] };
  if (to === 'done') return isDone(t) ? 'same' : { steps: [patch(t, { status: 'done' })] };

  const row = (to === 'ready' ? all.queue : all.now).filter((x) => x.id !== t.id);
  const found = before === null ? -1 : row.findIndex((x) => x.id === before);
  row.splice(found < 0 ? row.length : found, 0, t);
  const steps = row.flatMap((x, i) => {
    const enters = x.status !== to;
    if (!enters && x.playOrder === i + 1) return [];
    return [patch(x, { ...(enters ? { status: to } : {}), playOrder: i + 1 })];
  });
  return steps.length ? { steps } : 'same';
}

/* ------------------------------------------------------------ Leertaste (T3–T5, B1, B5) */

const FLOW: SpurColumn[] = ['open', 'ready', 'progress', 'done'];

/** Die Meldung, wenn die Leertaste einen Stapel trifft, der noch nicht fertig ist (T5). */
export const STACK_STAYS = 'Stapel wandern nicht selbst – ihre Unteraufgaben schon.';

/**
 * Die Leertaste schaltet einen Status weiter (`dir` 1) oder zurück (-1): Offen → Bereit →
 * In Progress → Erledigt, an beiden Enden ist Schluss (T3). Aus Unklar oder Blockiert geht es
 * erst auf Offen (B1). Wer nach Bereit oder In Progress kommt, reiht sich hinten ein (T4).
 * Ein Stapel wird nur abgeschlossen, wenn unter ihm alles erledigt ist (T5, B5).
 */
export function spurStep(ws: Workspace, all: SpurLayout, t: Task, dir: 1 | -1): SpurMove {
  const patch = (status: SpurColumn): SpurMove => ({
    steps: [{ op: 'patch', kind: 'task', id: t.id, version: t.version, changes: { status } }],
  });
  if (!isLeaf(ws, t)) {
    if (dir < 0 || !isFinished(ws, t)) return { refusal: STACK_STAYS };
    const why = doneRefusal(ws, t);
    return why ? { refusal: why } : patch('done');
  }
  const at = FLOW.indexOf(t.status as SpurColumn);
  const next = at < 0 ? 'open' : (FLOW[Math.max(0, Math.min(FLOW.length - 1, at + dir))] as SpurColumn);
  if (next === t.status) return 'same';
  const refusal = spurRefusal(ws, t, next);
  if (refusal) return { refusal };
  return next === 'ready' || next === 'progress' ? spurMove(ws, all, t, next, null) : patch(next);
}
