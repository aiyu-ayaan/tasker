import type { Note } from './model.js';

/**
 * Blocks of a page that have no syntax of their own in Markdown. They are ordinary text that both
 * clients show in a special way, so every other reader still gets something sensible:
 *
 * - toggle:            a list entry that begins with `▾ ` (open) or `▸ ` (closed)
 * - callout:           a quote that begins with an emoji
 * - table of contents: a line with nothing but `[TOC]`
 * - link to a page:    `[Title](/s/<id>)`, shown with the title the page has now
 * - synced block:      such a link alone in its paragraph, its text beginning with `⟳ `
 * - columns:           a bullet list in which every entry begins with `▥ `
 * - equation:          a code block `math`, in a line `` $`E=mc^2`$ ``
 * - colour:            `[text](color:red)`, `[text](color:red-bg)`
 * - button:            `[Label](button:task?title=Call%20Bob)`
 * - person:            `[@Name](person:<user id>)`, shown with the name the person has now
 * - file:              `[name.ext](/api/files/<id>.<ext>)`, alone in its paragraph a player or a card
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

/* ------------------------------------------------------- Synced, columns, signs */

export const SYNCED = '⟳';
export const COLUMN = '▥';

/** A column whose title was emptied is read back without the space. */
export const isColumn = (text: string): boolean => text === COLUMN || text.startsWith(`${COLUMN} `);

/** How much of a line is the sign that makes it a toggle, column or callout. Colour must not swallow it. */
export const signLength = (text: string): number =>
  /^[▾▸▥](?: |$)/.exec(text)?.[0].length ?? (isCallout(text) ? /^\S+\s*/.exec(text)![0].length : 0);

/* ------------------------------------------------- Links that are no addresses */

export const COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const;

/** The CSS class for `color:red` or `color:red-bg`; `null` for any other address. */
export const toneOf = (href: string): string | null => {
  const m = /^color:([a-z]+)(-bg)?$/.exec(href);
  return m && (COLORS as readonly string[]).includes(m[1]!) ? `tone tone-${m[1]}${m[2] ?? ''}` : null;
};

/** Addresses with a meaning only in our texts. They must never reach the browser as a URL. */
export const isOwnHref = (href: string): boolean => /^(?:color|button|person):/i.test(href);

/** The CSS class such a link gets; '' if it is to look like plain text. */
export const ownClass = (href: string): string =>
  toneOf(href) ?? (/^button:/i.test(href) ? 'page-btn' : personIdOf(href) ? 'page-person' : '');

export const BUTTON_ACTIONS = ['task', 'page', 'todo'] as const;
export type ButtonAction = (typeof BUTTON_ACTIONS)[number];

export const buttonHref = (action: ButtonAction, title: string): string =>
  `button:${action}?title=${encodeURIComponent(title).replace(/[()!'*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

/** `null` also for an action we do not know. */
export function buttonOf(href: string): { action: ButtonAction; title: string } | null {
  const m = /^button:([a-z]+)\?title=([^&#]*)$/.exec(href);
  if (!m || !(BUTTON_ACTIONS as readonly string[]).includes(m[1]!)) return null;
  try {
    return { action: m[1] as ButtonAction, title: decodeURIComponent(m[2]!) };
  } catch {
    return null;
  }
}

export const personHref = (id: string): string => `person:${id}`;
export const personIdOf = (href: string): string | null => /^person:([\w-]{1,64})$/.exec(href)?.[1] ?? null;

/** What an uploaded file is shown as; `null` if the address is not one of a file. */
export function fileKind(href: string): 'video' | 'audio' | 'file' | null {
  const ext = /^\/api\/files\/[\w-]{1,64}\.([a-z0-9]{1,8})$/.exec(href)?.[1];
  if (!ext) return null;
  return /^(?:mp4|webm|mov)$/.test(ext) ? 'video' : /^(?:mp3|m4a|ogg|wav)$/.test(ext) ? 'audio' : 'file';
}

/** For Markdown that leaves the app: links to pages with the title the page has now. Code stays as it is. */
export const freshLinkTitles = (markdown: string, titleOf: (id: string) => string | null | undefined): string =>
  markdown.replace(
    /(^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ *\2|$(?![\s\S]))|(`+)(?!`)[^\n]*?[^`\n]\3(?!`))|(?<![!\\])\[((?:[^[\]\\\n]|\\.)*)\]\((\/s\/[\w-]{1,64})\)/gm,
    (all, code: string | undefined, _f, _t, text: string, href: string) => {
      const title = code === undefined && linkText(titleOf(pageIdOf(href)!) ?? '');
      if (!title) return all;
      return `[${text.startsWith(`${SYNCED} `) ? `${SYNCED} ` : ''}${title.replace(/[\\`*_~]/g, '\\$&')}](${href})`;
    },
  );
