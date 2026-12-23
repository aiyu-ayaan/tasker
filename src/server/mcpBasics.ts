import { z } from 'zod';
import { Conflict, NotFound, type Bootstrap } from './repo.js';
import type { Milestone, Task } from '../shared/model.js';
import { tx } from '../shared/i18n/index.js';

/** What the tools of the MCP endpoint share. */

/** The data routes as the user of the token, with all their checks and events. Throws what they refuse. */
export type Api = (method: string, path: string, body?: unknown) => Promise<unknown>;

/** Eine Aufgabe oder ein Milestone per ID ("t…"/"m…") oder Nummer ("$142" oder "142"). */
export const key = z.string().min(1).max(64);

/**
 * Manche Clients (etwa der JetBrains-Assistent) schicken jedes Feld mit, auch
 * die nicht gebrauchten – als "" oder null. Beides heißt deshalb überall
 * „nicht angegeben“; wer etwas ausdrücklich entfernen will, schreibt `NONE`.
 */
export const opt = <T extends z.ZodType>(s: T) =>
  z.preprocess((v) => (v === '' || v === null ? undefined : v), s.optional());
export const NONE = 'none';

/** Labels, an denen man sieht, was über MCP angelegt oder geändert wurde. */
export const AI_CREATED = 'ai-created';
export const AI_UPDATED = 'ai-updated';
export const withLabel = (tags: string[], label: string): string[] => [...new Set([...tags, label])];
export const unlessNone = (v: string | undefined): string | null | undefined => (v === NONE ? null : v);

/** Marks and groups come as a bare id; it has to be one of the user's own. */
export function known(list: { id: string }[], id: string): void {
  if (!list.some((x) => x.id === id)) throw new Error(tx('mcp.unknownId', id));
}

export function find<T extends { id: string; ref: number }>(list: T[], k: string): T | undefined {
  const n = k.match(/^\$?(\d+)$/)?.[1];
  return n ? list.find((x) => x.ref === Number(n)) : list.find((x) => x.id === k);
}

export function taskOf(boot: Bootstrap, k: string): Task {
  const t = find(boot.tasks, k);
  if (!t) throw new Error(tx('mcp.taskDoesNotExistOr', k));
  return t;
}

export function milestoneOf(boot: Bootstrap, k: string): Milestone {
  const m = find(boot.milestones, k);
  if (!m) throw new Error(tx('mcp.milestoneDoesNotExistOr', k));
  return m;
}

/** Ein Projekt per ID oder Name – Modelle kennen oft nur den Namen. */
export function projectOf(boot: Bootstrap, k: string): string {
  const p =
    boot.projects.find((x) => x.id === k) ??
    boot.projects.find((x) => x.name.trim().toLowerCase() === k.trim().toLowerCase());
  if (!p) throw new Error(tx('mcp.projectDoesNotExistAvailable', k, boot.projects.map((x) => x.name).join(', ')));
  return p.id;
}

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
});

/** Fehler gehen als Werkzeug-Ergebnis zurück, damit das Modell sie lesen und reagieren kann. */
export async function safely(fn: () => unknown) {
  try {
    return text(await fn());
  } catch (e) {
    const message =
      e instanceof NotFound
        ? tx('mcp.notFound')
        : e instanceof Conflict
          ? tx('mcp.changedElsewhereInTheMeantime')
          : e instanceof Error
            ? e.message
            : tx('mcp.error');
    return { ...text(message), isError: true };
  }
}
