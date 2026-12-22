/**
 * Das Designbuch im Server: Gliederung mit höchstens drei Ebenen, Verknüpfung
 * Aufgabe → Abschnitt und der Verlauf eines Abschnitts. Die Abschnitte selbst
 * sind Aufgaben mit `doc` – Anlegen, Ändern und Papierkorb laufen über `repo.ts`.
 */
import { MAX_LEVEL, outlineToTree, validOutline, type OutlineRow } from '../shared/design.js';
import type { Step } from '../shared/api.js';
import type { DbCtx } from './db.js';
import { tx } from '../shared/i18n/index.js';

const ACTIVE = 'hidden_by IS NULL AND archived_at IS NULL';
const nowIso = (): string => new Date().toISOString();

type Node = { id: string; parent_id: string | null; doc: number; project_id: string };

/** Die Ebene eines Abschnitts (1–…), oder 0, wenn es keiner ist. */
export function sectionDepth(ctx: DbCtx, id: string): number {
  const get = ctx.sqlite.prepare('SELECT id, parent_id, doc, project_id FROM task WHERE id = ?');
  let row = get.get(id) as Node | undefined;
  let depth = 0;
  while (row) {
    depth++;
    if (!row.parent_id) return row.doc ? depth : 0;
    row = get.get(row.parent_id) as Node | undefined;
  }
  return 0;
}

/** Eine Aufgabe setzt höchstens einen Abschnitt um – einen aktiven im eigenen Projekt. */
export function checkSectionLink(ctx: DbCtx, projectId: string, sectionId: string): void {
  const row = ctx.sqlite
    .prepare(`SELECT project_id FROM task WHERE id = ? AND ${ACTIVE}`)
    .get(sectionId) as { project_id: string } | undefined;
  if (!row || !sectionDepth(ctx, sectionId)) throw new Error(tx('design.notASectionOfThe'));
  if (row.project_id !== projectId) throw new Error(tx('design.theSectionBelongsToAnother'));
}

/** Die Gliederung eines Projekts, wie sie in der Datenbank steht – Ebenen ungekappt. */
function rawOutline(ctx: DbCtx, projectId: string): OutlineRow[] {
  const rows = ctx.sqlite
    .prepare(`SELECT id, parent_id, doc FROM task WHERE project_id = ? AND ${ACTIVE} ORDER BY sort_order, id`)
    .all(projectId) as { id: string; parent_id: string | null; doc: number }[];
  const kids = new Map<string | null, typeof rows>();
  for (const r of rows) {
    const list = kids.get(r.parent_id) ?? [];
    list.push(r);
    kids.set(r.parent_id, list);
  }
  const out: OutlineRow[] = [];
  const walk = (parent: string, level: number): void => {
    for (const k of kids.get(parent) ?? []) {
      out.push({ id: k.id, level });
      walk(k.id, level + 1);
    }
  };
  for (const root of (kids.get(null) ?? []).filter((r) => r.doc)) {
    out.push({ id: root.id, level: 1 });
    walk(root.id, 2);
  }
  return out;
}

/** Schreibt eine Gliederung: Eltern, Platz, `doc`. Nur was sich ändert, bekommt eine neue Version. */
function writeOutline(ctx: DbCtx, rows: OutlineRow[]): void {
  const get = ctx.sqlite.prepare('SELECT parent_id, sort_order, doc, maturity FROM task WHERE id = ?');
  const put = ctx.sqlite.prepare(
    `UPDATE task SET parent_id = ?, sort_order = ?, doc = 1, maturity = coalesce(maturity, 'idee'),
       milestone_id = NULL, group_id = NULL, updated_at = ?, version = version + 1 WHERE id = ?`,
  );
  for (const r of outlineToTree(rows)) {
    const cur = get.get(r.id) as { parent_id: string | null; sort_order: number; doc: number; maturity: string | null };
    if (cur.parent_id === r.parentId && cur.sort_order === r.order && cur.doc && cur.maturity) continue;
    put.run(r.parentId, r.order, nowIso(), r.id);
  }
}

/**
 * Was tiefer als Ebene 3 steht, rückt auf Ebene 3 (O8) – in seiner
 * Reihenfolge. Beim Start und nach Umzügen, die Abschnitte bringen.
 * Gibt die Zahl der hochgerückten Abschnitte zurück.
 */
export function flattenSections(ctx: DbCtx, projectId?: string): number {
  const projects = projectId
    ? [projectId]
    : (ctx.sqlite.prepare('SELECT id FROM project').all() as { id: string }[]).map((p) => p.id);
  let moved = 0;
  ctx.sqlite.transaction(() => {
    for (const p of projects) {
      const rows = rawOutline(ctx, p);
      const deep = rows.filter((r) => r.level > MAX_LEVEL).length;
      if (!deep) continue;
      writeOutline(
        ctx,
        rows.map((r) => ({ ...r, level: Math.min(r.level, MAX_LEVEL) })),
      );
      moved += deep;
    }
  })();
  return moved;
}

/**
 * Die Gliederung umbauen (O3–O11): der Client schickt die ganze neue
 * Reihenfolge mit Ebenen, gerechnet mit denselben Funktionen aus
 * `shared/design.ts`. Der Server prüft, dass es genau die Abschnitte des
 * Projekts sind und die Ebenen stimmen. Rücknahme: die alte Gliederung.
 */
export function setOutline(ctx: DbCtx, projectId: string, rows: OutlineRow[]): { count: number; undo: Step[] } {
  return ctx.sqlite.transaction(() => {
    const before = rawOutline(ctx, projectId);
    const have = new Set(before.map((r) => r.id));
    if (rows.length !== have.size || rows.some((r) => !have.has(r.id)) || new Set(rows.map((r) => r.id)).size !== rows.length) {
      throw new Error(tx('design.theOutlineHasChangedIn'));
    }
    if (!validOutline(rows)) throw new Error(tx('design.deeperThanThreeLevelsIs'));
    writeOutline(ctx, rows);
    return {
      count: rows.length,
      undo: [{ op: 'outline' as const, projectId, rows: before.map((r) => ({ ...r, level: Math.min(r.level, MAX_LEVEL) })) }],
    };
  })();
}

/* ---------------------------------------------------------------- Verlauf */

/** Was kurz hintereinander geschrieben wird, landet in einem Eintrag – sonst wäre jeder Tastendruck einer. */
const MERGE_MS = 10 * 60 * 1000;

export function logSection(ctx: DbCtx, taskId: string, kind: 'desc' | 'maturity' | 'title', before: string, after: string): void {
  const last = ctx.sqlite
    .prepare('SELECT id, at, kind, before FROM section_log WHERE task_id = ? ORDER BY id DESC LIMIT 1')
    .get(taskId) as { id: number; at: string; kind: string; before: string } | undefined;
  const now = nowIso();
  if (last && last.kind === kind && Date.parse(now) - Date.parse(last.at) < MERGE_MS) {
    // Zurück auf den Stand vor dem Eintrag: dann war es keine Änderung.
    if (last.before === after) ctx.sqlite.prepare('DELETE FROM section_log WHERE id = ?').run(last.id);
    else ctx.sqlite.prepare('UPDATE section_log SET at = ?, after = ? WHERE id = ?').run(now, after, last.id);
    return;
  }
  ctx.sqlite
    .prepare('INSERT INTO section_log (task_id, at, kind, before, after) VALUES (?, ?, ?, ?, ?)')
    .run(taskId, now, kind, before, after);
}

export type SectionLogEntry = { at: string; kind: 'desc' | 'maturity' | 'title'; before: string; after: string };

/** Der Verlauf eines Abschnitts, neueste zuerst – `since` schneidet ab (Verlauf seit dem letzten Release). */
export function sectionLog(ctx: DbCtx, taskId: string, since: string | null): SectionLogEntry[] {
  return ctx.sqlite
    .prepare(
      `SELECT at, kind, before, after FROM section_log WHERE task_id = ? AND (? IS NULL OR at > ?)
       ORDER BY id DESC LIMIT 100`,
    )
    .all(taskId, since, since) as SectionLogEntry[];
}

/** Wie viele Einträge im Verlauf seit `since` – für „Stand Release x + k Änderungen“. */
export function changesSince(
  ctx: DbCtx,
  projectId: string,
  since: string | null,
): { count: number; last: string | null; sections: Record<string, string> } {
  const row = ctx.sqlite
    .prepare(
      `SELECT count(*) AS n FROM section_log l JOIN task t ON t.id = l.task_id
       WHERE t.project_id = ? AND (? IS NULL OR l.at > ?)`,
    )
    .get(projectId, since, since) as { n: number };
  // Je Abschnitt die letzte Änderung überhaupt – für „geändert TT.MM.“ (T2) und „zuletzt geändert“ (A5).
  const per = ctx.sqlite
    .prepare(
      `SELECT l.task_id AS id, max(l.at) AS at FROM section_log l JOIN task t ON t.id = l.task_id
       WHERE t.project_id = ? GROUP BY l.task_id`,
    )
    .all(projectId) as { id: string; at: string }[];
  const sections = Object.fromEntries(per.map((p) => [p.id, p.at]));
  const last = per.reduce<string | null>((m, p) => (m && m > p.at ? m : p.at), null);
  return { count: row.n, last, sections };
}
