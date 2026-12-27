import type { Note } from './model.js';

/** The word behind ``` that makes a code block a diagram. */
export const DIAGRAM = 'mermaid';

/** The sources of the diagrams in a Markdown text. One inside another code block is only an example. */
export function diagramsIn(text: string): string[] {
  const out: string[] = [];
  let open: { fence: string; indent: number; lines: string[]; diagram: boolean } | null = null;
  for (const line of text.split('\n')) {
    const m = /^([\s>]*(?:[-*+] |\d+[.)] )?\s*)(`{3,}|~{3,})\s*([^\s`]*)\s*(.*)$/.exec(line);
    if (open) {
      if (m && m[2]![0] === open.fence[0] && m[2]!.length >= open.fence.length && !m[3]) {
        if (open.diagram) out.push(open.lines.join('\n').trim());
        open = null;
      } else open.lines.push(line.slice(0, open.indent).trim() ? line.trimStart() : line.slice(open.indent));
    } else if (m) open = { fence: m[2]!, indent: m[1]!.length, lines: [], diagram: m[3]!.toLowerCase() === DIAGRAM };
  }
  return out.filter(Boolean);
}

/** The icon that makes a page a folder in the tab Diagrams even while no diagram is below it. */
export const FOLDER_ICON = '📁';

type Page = Pick<Note, 'id' | 'parentId' | 'icon' | 'desc' | 'order'>;

/**
 * One level of the tab Diagrams. Folders are nothing of their own: a page with diagrams somewhere below it is one, and
 * it is a card as well when it holds a diagram itself.
 */
export function diagramLevel<T extends Page>(notes: T[], at: string | null): { folders: { note: T; count: number }[]; cards: { note: T; source: string; i: number; of: number }[] } {
  const ids = new Set(notes.map((n) => n.id));
  const kids = new Map<string | null, T[]>();
  for (const n of notes) {
    // Shared without the page above it.
    const above = n.parentId && ids.has(n.parentId) ? n.parentId : null;
    kids.set(above, [...(kids.get(above) ?? []), n]);
  }
  const below = (id: string): number => (kids.get(id) ?? []).reduce((sum, n) => sum + diagramsIn(n.desc).length + below(n.id), 0);
  const here = (kids.get(at) ?? []).sort((a, b) => a.order - b.order);
  return {
    folders: here.map((note) => ({ note, count: below(note.id) })).filter((f) => f.count || f.note.icon === FOLDER_ICON),
    cards: here.flatMap((note) => diagramsIn(note.desc).map((source, i, all) => ({ note, source, i, of: all.length }))),
  };
}
