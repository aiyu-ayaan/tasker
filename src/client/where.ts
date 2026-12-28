import type { Person } from './liveSocket.js';

export const VIEWS = [
  'skilltree',
  'plan',
  'design',
  'timeline',
  'notes',
  'diagrams',
  'drawings',
  'bilder',
  'archive',
  'trash',
] as const;
export type View = (typeof VIEWS)[number];

/** The view and the item somebody has open; travels as their cursor in the room of a project. */
export type Where = { view: View; item: string | null; writing: boolean };
export type Present = { person: Person; where: Where | null };

export const encodeWhere = (w: Where): string => JSON.stringify({ v: w.view, ...(w.item ? { i: w.item } : {}), ...(w.writing ? { w: 1 } : {}) });

/** Comes from other people's browsers, so nothing in it is taken as given. */
export function decodeWhere(cursor: string | null): Where | null {
  try {
    const { v, i, w } = JSON.parse(cursor ?? 'null') as { v?: unknown; i?: unknown; w?: unknown };
    if (!(VIEWS as readonly unknown[]).includes(v)) return null;
    return { view: v as View, item: typeof i === 'string' && /^[\w-]{1,64}$/.test(i) ? i : null, writing: w === 1 };
  } catch {
    return null;
  }
}

/** Somebody can be in several rooms; the one that knows the item counts. */
export function presentIn(rooms: { others: Person[] }[]): Present[] {
  const out = new Map<number, Present>();
  for (const room of rooms)
    for (const person of room.others) {
      const where = decodeWhere(person.cursor);
      if (!out.get(person.id)?.where?.item) out.set(person.id, { person, where });
    }
  return [...out.values()];
}
