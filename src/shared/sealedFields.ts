import type { Kind } from './api.js';

/** Which fields of the data hold text that an encrypted project seals. Clients seal by it, the server checks by it. */

/** `log`: an entry in the history of a section. `trash`: what the trash calls an entry, and where it was; the server may have put both together from several texts. */
export type TextKind = Kind | 'drawing' | 'log' | 'trash' | 'folder' | 'image' | 'file' | 'canvas';

export const FIELDS: Record<TextKind, readonly string[]> = {
  project: ['name', 'icon'],
  mark: ['emoji', 'name'],
  group: ['title'],
  release: ['name', 'title', 'desc'],
  stage: ['name'],
  heading: ['title'],
  milestone: ['title', 'desc'],
  task: ['title', 'desc', 'changelog'],
  pillar: ['name', 'desc'],
  term: ['term', 'desc'],
  catalog: ['name'],
  note: ['title', 'desc', 'icon'],
  drawing: ['name', 'svg'],
  log: ['before', 'after'],
  trash: ['title', 'where'],
  folder: ['name'],
  image: ['name'],
  file: ['name'],
  canvas: ['data'],
};

/** One place that holds text. `label`: the server compares it, so it is sealed with `sealName`. */
export type TextSlot = { value: string | number; label: boolean; set: (value: string | number) => void };

type Fields = Record<string, unknown>;

/** Every text in `fields`, as a request or an answer has them. `set` changes `fields` itself. */
export function textSlots(kind: TextKind, fields: Fields): TextSlot[] {
  const out: TextSlot[] = [];
  const at = (o: Fields, k: string, label = false): void => {
    const value = o[k];
    if (typeof value === 'string' || typeof value === 'number') out.push({ value, label, set: (v) => void (o[k] = v) });
  };
  for (const f of FIELDS[kind]) at(fields, f);
  if (kind === 'task' && Array.isArray(fields['tags'])) {
    const tags = fields['tags'] as string[];
    tags.forEach((_, i) => at(tags as unknown as Fields, String(i), true));
  }
  if (kind === 'project' && fields['labelCovers']) {
    // Here the label is the key.
    const covers = fields['labelCovers'] as Fields;
    for (const label of Object.keys(covers)) {
      out.push({
        value: label,
        label: true,
        set: (v) => {
          const image = covers[label];
          delete covers[label];
          covers[v] = image;
        },
      });
    }
  }
  if (kind === 'catalog') {
    for (const c of (fields['columns'] as Fields[] | undefined) ?? []) at(c, 'name');
    for (const r of (fields['rows'] as { cells: Fields }[] | undefined) ?? []) for (const k of Object.keys(r.cells)) at(r.cells, k);
  }
  if (kind === 'drawing' && fields['scene']) {
    // Sealed, the whole scene is the only element.
    const scene = fields['scene'] as { elements: unknown[]; files?: unknown };
    const [only] = scene.elements;
    const sealed = scene.elements.length === 1 && typeof only === 'string' && !scene.files;
    if (scene.elements.length) {
      out.push({ value: sealed ? only : JSON.stringify(scene), label: false, set: (v) => void (fields['scene'] = { elements: [v] }) });
    }
  }
  return out;
}

/** Numbers in catalogs are content as well. Sealed they are texts, marked so that they become numbers again. */
const NUMBER = '\u0000#';
export const asText = (v: string | number): string => (typeof v === 'number' ? NUMBER + v : v);
export const asValue = (s: string): string | number => (s.startsWith(NUMBER) ? Number(s.slice(NUMBER.length)) : s);

/**
 * All texts of one stored item, in a fixed order. `was` says whether it is still the same item when they come back,
 * `up` what it hangs below, `mark` which mark it carries.
 */
export type StoredText = { up: string | null; mark: string | null; kind: TextKind; id: string; was: string; texts: { value: string | number; label: boolean }[] };
export type SwappedText = Pick<StoredText, 'kind' | 'id' | 'was'> & { texts: (string | number)[] };

/** A picture or file whose bytes do not have the key of its project (yet). */
export type StrayFile = { kind: 'image' | 'file'; id: string; projectId: string; name: string; url: string };
