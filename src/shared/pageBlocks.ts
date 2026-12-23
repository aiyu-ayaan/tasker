import type { Note } from './model.js';

/**
 * Blocks of a page that have no syntax of their own in Markdown. They are ordinary text that both
 * clients show in a special way, so every other reader still gets something sensible:
 *
 * - toggle:            a list entry that begins with `▾ ` (open) or `▸ ` (closed)
 * - callout:           a quote that begins with an emoji
 * - table of contents: a line with nothing but `[TOC]`
 * - link to a page:    `[Title](/s/<id>)`, shown with the title the page has now
 *
 * The Android client has the same rules in `PageBlocks.kt`.
 */
export const OPEN = '▾';
export const CLOSED = '▸';
export const CALLOUT = '💡';
export const TOC = '[TOC]';

/** Is this the title of a toggle, and is it open? `null`: an ordinary entry. */
export const toggleOpen = (text: string): boolean | null =>
  text.startsWith(`${OPEN} `) ? true : text.startsWith(`${CLOSED} `) ? false : null;

export const isCallout = (text: string): boolean => /^[\u{1F000}-\u{1FAFF}\u2600-\u27BF\u2B00-\u2BFF\u2139\u203C]/u.test(text);

export const pageHref = (id: string): string => `/s/${id}`;
/** The page (or project) a link in a text leads to. */
export const pageIdOf = (href: string): string | null => /^\/s\/([\w-]{1,64})$/.exec(href)?.[1] ?? null;

/** What a link to a page is stored with; a bracket would end it. */
export const linkText = (title: string): string => title.replace(/[[\]\n]/g, '').trim();

/** Pages for the picker: those of this project first, then the ones whose title begins with the words. */
export function searchPages(notes: Note[], query: string, projectId: string, self: string | null, max = 8): Note[] {
  const q = query.trim().toLowerCase();
  const score = (n: Note): number => (n.projectId === projectId ? 0 : 2) + (q && !n.title.toLowerCase().startsWith(q) ? 1 : 0);
  return notes
    .filter((n) => n.id !== self && n.title.toLowerCase().includes(q))
    .sort((a, b) => score(a) - score(b) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, max);
}
