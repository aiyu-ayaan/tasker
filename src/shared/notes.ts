import type { Note } from './model.js';
import { refsIn } from './refs.js';

/** The page tree of the notes – pure logic, shared by sidebar and page view. */
export type TreeNode<T> = { note: T; kids: TreeNode<T>[] };
export type NoteNode = TreeNode<Note>;
/** What sits in a tree: pages, and projects with their sub-projects. */
type Placed = Pick<Note, 'id' | 'parentId' | 'order'>;

const byOrder = (a: Placed, b: Placed): number => a.order - b.order || a.id.localeCompare(b.id);

/** Emphasis only around words: snake_case and 2*3 keep their signs. */
const EMPHASIS = /(^|[^\p{L}\p{N}\\])(\*{1,3}|_{1,3}|~~)(?=\S)(.*?[^\s\\])\2(?![\p{L}\p{N}])/gmu;

/** A line of Markdown as the words one reads. */
const wordsOf = (line: string): string =>
  line
    .replace(/[ \t]+#+[ \t]*$/, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/==([^\n]*?)==\(\$\d+\)/g, '$1')
    .replace(/\$`([^`]*)`\$/g, '$1')
    .replace(/(?<!\\)`/g, '')
    .replace(EMPHASIS, '$1$3')
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .trim();

/** The words of the first heading outside code blocks; '' without one. `headingOf` in `Notes.kt` is the same. */
export function headingOf(md: string): string {
  let fence = '';
  for (const line of md.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark) {
      if (!fence) fence = mark;
      else if (mark.startsWith(fence)) fence = '';
      continue;
    }
    const text = fence ? undefined : /^ {0,3}#{1,6}[ \t]+(.*)/.exec(line)?.[1];
    const words = text === undefined ? '' : wordsOf(text);
    if (words) return words.slice(0, 500);
  }
  return '';
}

/** The first words of a page without the Markdown around them. `Excerpt.kt` follows the same rules. */
export function excerpt(md: string): string {
  // What stands in formulas and in code is not Markdown.
  const kept: string[] = [];
  return md
    .slice(0, 600)
    .replace(/\$`([^`\n]*)`\$|(?<!`)`([^`\n]+)`(?!`)|^[ \t]*```math[ \t]*\n([\s\S]*?)(?:\n[ \t]*```[ \t]*$|$(?![\s\S]))/gm, (_, ...m: string[]) => `\0${kept.push(m[0] ?? m[1] ?? m[2] ?? '') - 1}\0`)
    // The line under a table's head, and rules across the page.
    .replace(/^[ \t]*\|?[ \t]*:?-{3,}[-:| \t]*(?:\n|$)/gm, '')
    .replace(/!\[[^\]]*\]\([^)]*\)|!\[\[[^\]]*\]\]|\[!\w+\]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:[-*+>]\s+|\d+\.\s+|#+\s+)?(?:\[[ xX]\]\s+)?/gm, '')
    // The signs of toggles, columns and synced pages.
    .replace(/^\s*[▾▸▥⟳] |\[TOC\]/gm, '')
    // Twice, for emphasis inside emphasis.
    .replace(EMPHASIS, '$1$3')
    .replace(EMPHASIS, '$1$3')
    .replace(/[`|]+|~{3,}|\\(?=[!-/:-@[-`{-~])/g, '')
    .replace(/\0(\d+)\0/g, (_, i: string) => kept[Number(i)] ?? '')
    .trim();
}

/**
 * Pages as they are called: one without a name of its own goes by its first heading, if the person wants that.
 * The name is never stored, so it follows the heading, in live and in encrypted text too.
 */
export const named = <T extends Pick<Note, 'title' | 'desc'>>(notes: T[], fromHeading: boolean): T[] =>
  fromHeading ? notes.map((n) => (n.title ? n : { ...n, title: headingOf(n.desc) })) : notes;

/** Pages whose parent is missing stand at the top, so that none is ever hidden. */
export function noteTree<T extends Placed>(notes: T[]): TreeNode<T>[] {
  const nodes = new Map(notes.map((note) => [note.id, { note, kids: [] as TreeNode<T>[] }]));
  const roots: TreeNode<T>[] = [];
  for (const note of [...notes].sort(byOrder)) {
    const node = nodes.get(note.id) as TreeNode<T>;
    (nodes.get(note.parentId ?? '')?.kids ?? roots).push(node);
  }
  return roots;
}

/** From the top page down to this one; empty if it does not exist. */
export function notePath<T extends Placed>(notes: T[], id: string | null): T[] {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const out: T[] = [];
  for (let at = byId.get(id ?? ''); at && !out.includes(at); at = byId.get(at.parentId ?? '')) out.unshift(at);
  return out;
}

export type NoteDrop = 'before' | 'after' | 'into';

/** Where a page ends up when dropped on another; `null` if it cannot go there. */
export function placeNote(
  notes: Note[],
  id: string,
  targetId: string,
  where: NoteDrop,
): { parentId: string | null; order: number } | null {
  const target = notes.find((n) => n.id === targetId);
  const self = notes.find((n) => n.id === id);
  if (!target || !self || target.projectId !== self.projectId) return null;
  if (notePath(notes, targetId).some((n) => n.id === id)) return null;

  const parentId = where === 'into' ? target.id : target.parentId;
  const kids = notes
    .filter((n) => n.parentId === parentId && n.projectId === self.projectId && n.id !== id)
    .sort(byOrder);
  const index = where === 'into' ? kids.length : kids.indexOf(target) + (where === 'after' ? 1 : 0);
  const before = kids[index - 1]?.order;
  const after = kids[index]?.order;
  const order =
    before === undefined ? (after === undefined ? 0 : after - 1) : after === undefined ? before + 1 : (before + after) / 2;
  return { parentId, order };
}

const localDay = (d: Date): string => d.toLocaleDateString('sv');

/** The pages by the local day they were last edited, newest first. `ago` counts whole days back from now. */
export function notesByDay(notes: Note[], now = new Date()): { day: string; ago: number; notes: Note[] }[] {
  const today = Date.parse(localDay(now));
  const out: { day: string; ago: number; notes: Note[] }[] = [];
  for (const note of [...notes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    const day = localDay(new Date(note.updatedAt));
    if (out.at(-1)?.day !== day) out.push({ day, ago: Math.round((today - Date.parse(day)) / 86_400_000), notes: [] });
    out.at(-1)?.notes.push(note);
  }
  return out;
}

const mentions = new WeakMap<Note[], Map<number, Note[]>>();

/** Which pages mention a task or milestone, by its number. Counted once per state of the notes. */
export function notesByRef(notes: Note[]): Map<number, Note[]> {
  let map = mentions.get(notes);
  if (!map) {
    map = new Map();
    for (const note of notes) {
      for (const ref of new Set(refsIn(note.desc))) map.set(ref, [...(map.get(ref) ?? []), note]);
    }
    mentions.set(notes, map);
  }
  return map;
}

/** Nothing in it to keep: no name, icon, text or page below. A shared one stays, somebody may have the link. So does a canvas: its ink is not in the text. */
export const isBlankPage = (note: Note, all: Note[], shared: string[]): boolean =>
  note.type !== 'canvas' && !note.title.trim() && !note.icon && !note.desc.trim() && !all.some((n) => n.parentId === note.id) && !shared.includes(note.id);
