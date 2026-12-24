import type { Kind } from '@shared/api.js';
import { mergeText } from '@shared/mergeText.js';
import type { Bootstrap } from './api.js';
import { Clash, find, rebase, same, type Fields, type Work } from './work.js';

/** Two versions that do not fit together: a person has to say which one it is to be. */
export type Unsettled = { key: string; kind: Kind; id: string; title: string } & (
  | {
      /** The same field was changed on both sides. */
      field: string;
      mine: unknown;
      theirs: unknown;
      /** Texts only: where they meet, one after the other. */
      both?: string;
      /** What the server has. */
      now: unknown;
    }
  /** Changed here, and no longer there. `why`: keeping it did not work. */
  | { field: null; changes: Fields; was: Fields; why?: string }
);
type Edit = { kind: Kind; id: string; changes: Fields; was: Fields };

const nameIn = (x: object): string => {
  const { title, name, term } = x as Record<'title' | 'name' | 'term', string | undefined>;
  return title || name || term || '';
};
export const nameOf = (x: object | undefined): string => (x ? nameIn(x) : '');

let made = 0;
const newKey = (): string => String(++made);

/** Null if there is something among them that is no plain edit: that can only be refused as a whole. */
function editsOf(works: Work[]): Edit[] | null {
  const edits: Edit[] = [];
  for (const w of works) {
    if (w.do === 'edit') edits.push(w);
    else if (w.do === 'steps')
      for (const [i, s] of w.steps.entries()) {
        if (s.op !== 'patch') return null;
        edits.push({ kind: s.kind, id: s.id, changes: s.changes, was: w.seen[i] ?? {} });
      }
    else return null;
  }
  return edits;
}

/**
 * What to do about works the server has refused: what to ask, and what can go out again by itself. If there is nothing
 * to ask they were refused for another reason, and must not be sent again.
 */
export function sortOut(works: Work[], boot: Bootstrap, title: string, why?: string): { ask: Unsettled[]; again: Work[] } {
  const ask: Unsettled[] = [];
  const again: Work[] = [];
  for (const { kind, id, changes, was } of editsOf(works) ?? []) {
    const now = find(boot, kind, id) as unknown as Fields | undefined;
    if (!now) {
      ask.push({ key: newKey(), kind, id, title, field: null, changes, was, why });
      continue;
    }
    const rest: Fields = {};
    for (const [field, mine] of Object.entries(changes)) {
      if (same(now[field], mine)) continue;
      try {
        // Only where it says what was there before can somebody else have changed it.
        if (field in was) rebase(now, was, { [field]: mine });
        rest[field] = mine;
      } catch (e) {
        if (!(e instanceof Clash)) throw e;
        ask.push({ key: newKey(), kind, id, title: nameIn(now), field, mine, theirs: now[field], now: now[field] });
      }
    }
    if (Object.keys(rest).length) again.push({ do: 'edit', kind, id, changes: rest, was: Object.fromEntries(Object.keys(rest).map((k) => [k, k in was ? was[k] : now[k]])) });
  }
  return ask.length ? { ask, again } : { ask, again: [] };
}

/** A text both wrote in at the same place. The merged one, with one's own words there, is what the server has. */
export function textClash(t: { kind: Kind; id: string; base: string; ours: string; theirs: string }, title: string): Unsettled {
  const mine = mergeText(t.base, t.ours, t.theirs).text;
  return {
    key: newKey(), kind: t.kind, id: t.id, title, field: 'desc', mine, now: mine,
    theirs: mergeText(t.base, t.theirs, t.ours).text,
    both: mergeText(t.base, t.ours, t.theirs, true).text,
  };
}

/** Puts it at the end. A field changed again while the question is open asks only once, about the newest. */
export function added(list: Unsettled[], next: Unsettled): Unsettled[] {
  const i = list.findIndex((c) => c.kind === next.kind && c.id === next.id && c.field === next.field);
  const old = list[i];
  // Of a text every version is kept: the one before is nowhere else.
  if (!old || next.field === 'desc') return [...list, next];
  const one = old.field === null && next.field === null ? { ...next, changes: { ...old.changes, ...next.changes }, was: { ...next.was, ...old.was } } : next;
  return list.map((c) => (c === old ? { ...one, key: old.key } : c));
}

/** The change that makes it say `value`; none if it does already. */
export const settling = (c: Unsettled, value: unknown): Work | null =>
  c.field === null || same(value, c.now) ? null : { do: 'edit', kind: c.kind, id: c.id, changes: { [c.field]: value }, was: { [c.field]: c.now } };
