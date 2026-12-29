import { PAGE_JOBS, type Note, type PageJob } from './model.js';

/**
 * What a page can do for its reader (`note.job`). The text stays ordinary Markdown, so that every other
 * reader still gets a sensible page:
 *
 * - links:   saved links are open entries of a checklist, `- [ ] https://…`; ticked is opened
 * - todo:    a checklist; what is done shows below what is open, the text keeps its order
 * - meeting: the open entries below a heading "Action items" can become tasks
 * - journal: one subpage per day, its title the day as `2026-12-29`
 *
 * `PageJobs.kt` holds the same rules for the Android client.
 */

/** From how many entries on a page is taken for a list of links or a to-do list. */
const ENOUGH = 3;
/** After how many pages of one kind in a project an empty page there offers it first. */
const HABIT = 3;

type Line = { text: string; fenced: boolean };

function linesOf(md: string): Line[] {
  let fence = '';
  return md.split('\n').map((text) => {
    const mark = /^\s*(`{3,}|~{3,})/.exec(text)?.[1];
    const inside = !!fence;
    if (mark) {
      if (!fence) fence = mark;
      else if (mark.startsWith(fence)) fence = '';
    }
    return { text, fenced: inside || !!mark };
  });
}

const ITEM = /^\s*(?:[-*+]|\d+[.)])[ \t]+(?:\[([ xX])\](?:[ \t]+|$))?(.*)$/;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;

/** The one link a line consists of; `null` if there is anything else in it. */
export function linkOf(text: string): { url: string; title: string } | null {
  const t = text.trim();
  const named = /^\[((?:[^[\]\\]|\\.)*)\]\((https?:\/\/[^\s)]+(?:\([^\s)]*\)[^\s)]*)*)\)$/i.exec(t);
  if (named) return { url: named[2]!, title: named[1]!.replace(/\\(.)/g, '$1') };
  const bare = /^<?(https?:\/\/[^\s<>]+)>?$/i.exec(t)?.[1];
  return bare ? { url: bare, title: '' } : null;
}

export type SavedLink = { url: string; title: string; opened: boolean };

/** The links of a page that stand in the checklist. */
export function savedLinks(md: string): SavedLink[] {
  const out: SavedLink[] = [];
  for (const { text, fenced } of linesOf(md)) {
    const m = fenced ? null : ITEM.exec(text);
    const link = m?.[1] === undefined ? null : linkOf(m[2]!);
    if (link) out.push({ ...link, opened: m![1] !== ' ' });
  }
  return out;
}

/** How much of a checklist is done. */
export function checkedOf(md: string): { done: number; all: number; open: string[] } {
  const items = linesOf(md).flatMap(({ text, fenced }) => {
    const m = fenced ? null : ITEM.exec(text);
    return m?.[1] === undefined || !m[2]!.trim() ? [] : [{ on: m[1] !== ' ', text: m[2]!.trim() }];
  });
  const open = items.filter((i) => !i.on).map((i) => i.text);
  return { done: items.length - open.length, all: items.length, open };
}

const words = (s: string): string => s.replace(/[*_`:：]/g, '').trim().toLowerCase();

/** `names`: what the heading may be called in the language of the reader. English always counts. */
const isActions = (heading: string, names: string[]): boolean => ['action items', 'actions', 'next steps', ...names.map(words)].includes(words(heading));

/** The entries below "Action items" that are not done and not tasks yet. */
export function actionItems(md: string, names: string[] = []): string[] {
  const out: string[] = [];
  let level = 0;
  for (const { text, fenced } of linesOf(md)) {
    if (fenced) continue;
    const h = HEADING.exec(text);
    if (h) {
      if (isActions(h[2]!, names)) level = h[1]!.length;
      else if (h[1]!.length <= level) level = 0;
      continue;
    }
    const m = level ? ITEM.exec(text) : null;
    if (m && (m[1] ?? ' ') === ' ' && m[2]!.trim() && !/\$\d+/.test(m[2]!)) out.push(m[2]!.trim());
  }
  return out;
}

/** What a page is becoming; `null` as long as that is not clear. */
export function noticeJob(md: string, names: string[] = []): PageJob | null {
  const lines = linesOf(md).filter((l) => l.text.trim() && !HEADING.test(l.text));
  let links = 0;
  let checks = 0;
  let done = 0;
  for (const { text, fenced } of lines) {
    if (fenced) continue;
    const m = ITEM.exec(text);
    if (linkOf(m ? m[2]! : text)) links++;
    else if (m?.[1] !== undefined && m[2]!.trim()) {
      checks++;
      if (m[1] !== ' ') done++;
    }
  }
  // A page with other things in it only happens to have a list.
  const most = (n: number): boolean => n >= ENOUGH && n * 3 >= lines.length * 2;
  if (most(links)) return 'links';
  if (actionItems(md, names).length) return 'meeting';
  return most(checks) && done >= 2 ? 'todo' : null;
}

/** What the last pages of a project were for, if that is always the same. An empty page offers it first. */
export function habitOf(notes: Note[], projectId: string): PageJob | null {
  const days = new Set(notes.filter((n) => n.job === 'journal').map((n) => n.id));
  const last = notes
    .filter((n) => n.projectId === projectId && n.type !== 'canvas' && n.desc.trim() && !days.has(n.parentId ?? ''))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, HABIT * 2);
  return PAGE_JOBS.find((j) => last.filter((n) => n.job === j).length >= HABIT) ?? null;
}

/* ----------------------------------------------------------------- Changes */

const ENTRY = '- [ ] ';
const entryOf = (l: { url: string; title: string }): string => `${ENTRY}${l.title ? `[${l.title.replace(/[[\]\\]/g, '\\$&')}](${l.url})` : `<${l.url}>`}`;

/** Makes entries of the checklist out of links that have a line to themselves. */
export function asLinkList(md: string): string {
  const out: { text: string; made: boolean }[] = [];
  for (const { text, fenced } of linesOf(md)) {
    const m = fenced ? null : ITEM.exec(text);
    // The sign of a line break at the end is not part of the address.
    const link = fenced || m?.[1] !== undefined ? null : linkOf((m ? m[2]! : text).replace(/\\$/, ''));
    if (!link) {
      out.push({ text, made: false });
      continue;
    }
    // Entries that follow each other are one list.
    if (out.at(-1)?.text === '' && out.at(-2)?.made) out.pop();
    out.push({ text: entryOf(link), made: true });
  }
  return out.map((l) => l.text).join('\n');
}

/** Ticks a saved link: it was opened. */
export function tickLink(md: string, url: string): string {
  let found = false;
  return linesOf(md)
    .map(({ text, fenced }) => {
      const m = fenced || found ? null : ITEM.exec(text);
      if (m?.[1] !== ' ' || linkOf(m[2]!)?.url !== url) return text;
      found = true;
      return text.replace('[ ]', '[x]');
    })
    .join('\n');
}

/** Puts new entries behind the last one of the checklist, or at the end. */
function append(md: string, entries: string[]): string {
  if (!entries.length) return md;
  const lines = linesOf(md);
  let at = -1;
  lines.forEach(({ text, fenced }, i) => {
    const m = fenced ? null : ITEM.exec(text);
    // An empty entry is there to be filled.
    if (m?.[1] !== undefined && !/^\s/.test(text)) at = m[2]!.trim() ? i + 1 : i;
  });
  if (at < 0) return `${md.trimEnd()}${md.trim() ? '\n\n' : ''}${entries.join('\n')}\n`;
  const all = lines.map((l) => l.text);
  const empty = ITEM.exec(all[at] ?? '');
  // What belongs to the last entry stands indented below it.
  if (!(empty && empty[1] !== undefined && !empty[2]!.trim())) while (/^\s+\S/.test(all[at] ?? '')) at++;
  all.splice(at, empty && empty[1] !== undefined && !empty[2]!.trim() ? 1 : 0, ...entries);
  return all.join('\n');
}

/** Saves links, each address once. */
export function addLinks(md: string, links: { url: string; title?: string }[]): string {
  const known = new Set(savedLinks(md).map((l) => l.url));
  const fresh = links.filter((l) => !known.has(l.url) && known.add(l.url));
  return append(md, fresh.map((l) => entryOf({ url: l.url, title: l.title ?? '' })));
}

export const addTodos = (md: string, todos: string[]): string => {
  const known = new Set(checkedOf(md).open);
  return append(md, todos.filter((t) => !known.has(t)).map((t) => ENTRY + t));
};

/** The entry became a task: its number stands there instead. */
export function asTask(md: string, item: string, ref: number, names: string[] = []): string {
  let level = 0;
  let found = false;
  return linesOf(md)
    .map(({ text, fenced }) => {
      if (fenced || found) return text;
      const h = HEADING.exec(text);
      if (h) {
        if (isActions(h[2]!, names)) level = h[1]!.length;
        else if (h[1]!.length <= level) level = 0;
        return text;
      }
      const m = level ? ITEM.exec(text) : null;
      if (!m || (m[1] ?? ' ') !== ' ' || m[2]!.trim() !== item) return text;
      found = true;
      return `${/^\s*(?:[-*+]|\d+[.)])/.exec(text)![0]} $${ref}`;
    })
    .join('\n');
}

/** An entry as the title of a task: without the signs of Markdown. */
export const titleOf = (item: string): string =>
  item
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .trim()
    .slice(0, 500);

/* ----------------------------------------------------------------- Journal */

/** The day as the title of its page: the same on every device, whatever its language. */
export const dayTitle = (d = new Date()): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The page of today, and what was left open on the last one before it. */
export function journalOf(notes: Note[], id: string, today = dayTitle()): { today: Note | null; left: string[] } {
  const days = notes.filter((n) => n.parentId === id && /^\d{4}-\d\d-\d\d$/.test(n.title)).sort((a, b) => b.title.localeCompare(a.title));
  const before = days.find((n) => n.title < today);
  return { today: days.find((n) => n.title === today) ?? null, left: before ? checkedOf(before.desc).open : [] };
}

/* ---------------------------------------------------------- Use this again */

/** `Date: 5 May` and `**Who:** Anna`: a name, and what was written behind it. */
const LABEL = /^(\s*(?:[-*+][ \t]+)?)(\*\*|__)?([\p{L}\p{N}][^:*_\n]{0,39}):(\*\*|__)?(?:[ \t]+(.*))?$/u;
const SIGN = /^[▾▸▥] /;

/** The structure of a page without what was written: headings, names of fields, one empty entry of each list. */
export function skeleton(md: string): string {
  const out: string[] = [];
  /** What the last kept line was, so that a list leaves one entry and a table one row. */
  let last: 'item' | 'table' | '' = '';
  let rows = 0;
  for (const { text, fenced } of linesOf(md)) {
    if (!text.trim()) {
      if (out.length && out.at(-1) !== '') out.push('');
      continue;
    }
    if (fenced) continue;
    if (/^\s*\|/.test(text)) {
      rows = last === 'table' ? rows + 1 : 1;
      last = 'table';
      if (rows <= 2) out.push(text);
      else if (rows === 3) out.push(text.replace(/(?<!\\)\|(?:[^|\\]|\\.)*(?=\|)/g, '|  '));
      continue;
    }
    const label = LABEL.exec(text);
    if (label) {
      out.push(`${label[1]}${label[2] ?? ''}${label[3]}:${label[4] ?? ''}`);
      last = '';
      continue;
    }
    const item = ITEM.exec(text);
    if (item) {
      if (SIGN.test(item[2]!)) out.push(text);
      else if (last !== 'item') {
        // An entry that became a task stood in a checklist.
        out.push(item[1] === undefined && !/^\$\d+$/.test(item[2]!.trim()) ? /^\s*\S+/.exec(text)![0].trim() : '- [ ] ');
        last = 'item';
      }
      continue;
    }
    if (HEADING.test(text) || text.trim() === '[TOC]' || /^\[[^\]]*\]\(button:/.test(text.trim())) out.push(text);
    last = '';
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
}

/** The names of the fields to ask for. */
export const blanksOf = (md: string): string[] => [
  ...new Set(linesOf(md).flatMap(({ text, fenced }) => {
    const m = fenced ? null : LABEL.exec(text);
    return m && !m[5]?.trim() ? [m[3]!] : [];
  })),
];

/** Puts the answers behind the names. What was left out stays empty. */
export const fillBlanks = (md: string, answers: Record<string, string>): string =>
  linesOf(md)
    .map(({ text, fenced }) => {
      const m = fenced ? null : LABEL.exec(text);
      const answer = m && !m[5]?.trim() ? answers[m[3]!]?.replace(/\s+/g, ' ').trim() : '';
      return answer ? `${text.trimEnd()} ${answer}` : text;
    })
    .join('\n');

/** A name with a day in it gets the day of today. */
export const titleAgain = (title: string, today = dayTitle()): string => {
  const [y, m, d] = today.split('-');
  return title.replace(/\b\d{4}-\d\d-\d\d\b/, today).replace(/\b\d\d\.\d\d\.\d{4}\b/, `${d}.${m}.${y}`);
};
