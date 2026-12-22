import { useMemo } from 'react';
import {
  numbered,
  sectionRows,
  type Moved,
  type OutlineRow,
  movedMessage,
} from '@shared/design.js';
import { sectionInfo, type SectionInfo } from '@shared/designStats.js';
import type { Catalog, Pillar, Release, Task, Term } from '@shared/model.js';
import type { Workspace } from '@shared/workspace.js';
import { api } from '../api.js';
import { useStore } from '../store.js';
import { tx } from '../../shared/i18n/index.js';

/** Alles, was das Designbuch eines Projekts zeigt – einmal je Stand ausgerechnet. */
export type Book = {
  projectId: string;
  sections: SectionInfo[];
  byId: Map<string, SectionInfo>;
  rows: OutlineRow[];
  pillars: Pillar[];
  terms: Term[];
  catalogs: Catalog[];
  /** Aufgaben des Projekts ohne Abschnitt (Ü3) – keine Abschnitte, nichts Erledigtes vorn. */
  orphans: Task[];
  /** Zuletzt veröffentlichtes Release: alle Kanäle haben ein Datum (V2, A5). */
  release: { release: Release; at: string } | null;
};

export function lastPublished(ws: Workspace, projectId: string): { release: Release; at: string } | null {
  let best: { release: Release; at: string } | null = null;
  for (const r of ws.releases) {
    if (r.projectId !== projectId) continue;
    const stages = ws.releaseStages(r.id);
    if (!stages.length || stages.some((s) => !s.doneAt)) continue;
    const at = stages.map((s) => s.doneAt as string).sort().at(-1) as string;
    if (!best || at > best.at) best = { release: r, at };
  }
  return best;
}

export function buildBook(
  ws: Workspace,
  projectId: string,
  extra: { pillars: Pillar[]; terms: Term[]; catalogs: Catalog[] },
): Book {
  const rows = numbered(sectionRows(ws, projectId));
  const linked = new Map<string, Task[]>();
  for (const t of ws.tasks) {
    if (!t.sectionId || !ws.isActive(t)) continue;
    const list = linked.get(t.sectionId) ?? [];
    list.push(t);
    linked.set(t.sectionId, list);
  }
  const sections = rows.map((r) =>
    sectionInfo(
      r.task,
      r.level,
      r.num,
      (linked.get(r.id) ?? []).map((t) => ({ id: t.id, ref: t.ref, title: t.title, status: t.status })),
    ),
  );
  const orphans = ws.tasks
    .filter((t) => t.projectId === projectId && ws.isActive(t) && !t.sectionId && !ws.isDoc(t) && !t.parentId)
    .sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || b.ref - a.ref);
  return {
    projectId,
    sections,
    byId: new Map(sections.map((s) => [s.id, s])),
    rows: rows.map(({ id, level }) => ({ id, level })),
    pillars: extra.pillars.filter((p) => p.projectId === projectId).sort((a, b) => a.order - b.order),
    terms: extra.terms.filter((t) => t.projectId === projectId),
    catalogs: extra.catalogs.filter((c) => c.projectId === projectId),
    orphans,
    release: lastPublished(ws, projectId),
  };
}

export function useBook(projectId: string | null): Book | null {
  const ws = useStore((s) => s.ws);
  const pillars = useStore((s) => s.boot?.pillars);
  const terms = useStore((s) => s.boot?.terms);
  const catalogs = useStore((s) => s.boot?.catalogs);
  return useMemo(
    () =>
      ws && projectId
        ? buildBook(ws, projectId, { pillars: pillars ?? [], terms: terms ?? [], catalogs: catalogs ?? [] })
        : null,
    [ws, projectId, pillars, terms, catalogs],
  );
}

/* --------------------------------------------------------------- Ändern */

const toast = (message: string): void => useStore.getState().say(message);
const fail = (e: unknown, fallback: string): void => toast(e instanceof Error ? e.message : fallback);

/**
 * Einen Umbau der Gliederung speichern (O3–O11): die Zeilen gehen an den
 * Server, der die Ebenen selbst prüft; danach die Meldung mit Rückgängig.
 */
export async function saveOutline(book: Book, id: string, moved: Moved | null): Promise<void> {
  if (!moved) return;
  const before = book.byId.get(id);
  const after = numbered(moved.rows).find((r) => r.id === id);
  if (!before || !after) return;
  if (moved.rows.every((r, i) => r.id === book.rows[i]?.id && r.level === book.rows[i]?.level)) return;
  try {
    const { undo } = await api.outline(book.projectId, moved.rows);
    await useStore.getState().load();
    const msg = movedMessage(before.num, after.num, before.task.title, moved.flattened) ?? tx('data.outlineRebuilt');
    useStore.getState().sayUndo(msg, undo);
  } catch (e) {
    fail(e, tx('data.restructuringFailed'));
  }
}

/** Säule, Begriff oder Katalog anlegen; die Antwort kommt mit dem neuen Stand. */
export async function createDesign<T extends { id: string }>(
  kind: 'pillar' | 'term' | 'catalog',
  input: Record<string, unknown>,
): Promise<T | null> {
  try {
    const created = await api.create<T>(kind, input);
    await useStore.getState().load();
    return created;
  } catch (e) {
    fail(e, tx('data.couldNotCreate'));
    return null;
  }
}

/** Einen Abschnitt anlegen – als letztes Kapitel oder unter einem Abschnitt. */
export async function addSection(
  projectId: string,
  title: string,
  parentId: string | null = null,
): Promise<string | null> {
  return useStore.getState().addTask({ projectId, title, doc: true, maturity: 'idee', ...(parentId ? { parentId } : {}) });
}
