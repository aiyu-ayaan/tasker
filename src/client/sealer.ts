import type { Kind } from '@shared/api.js';
import { tx } from '@shared/i18n/index.js';
import { fromBase64Url, importKey, openText, sealedFor, sealName, sealText, type Key } from '@shared/sealed.js';
import { asText, asValue, textSlots, type TextKind } from '@shared/sealedFields.js';

/**
 * Between the app and the server: what comes is opened, what goes is sealed. The app itself knows
 * nothing of encryption. Without encrypted projects nothing is looked at.
 */

type Fields = Record<string, unknown>;

const isFields = (x: unknown): x is Fields => typeof x === 'object' && x !== null && !Array.isArray(x);
const byText = (key: string) => (a: Fields, b: Fields) => {
  const [x, y] = [a, b].map((o) => String(o[key]).toLowerCase()) as [string, string];
  return x < y ? -1 : x > y ? 1 : 0;
};

export class Sealer {
  private keys = new Map<string, Key>();
  /** The same as they came, to see whether one is new. */
  private raw = new Map<string, string>();
  private sealed = new Set<string>();
  /** No longer encrypted, but were. */
  private reopened = new Set<string>();
  /** What each thing belongs to, up to its project. Requests often name only the thing. */
  private above = new Map<string, string>();
  /** A project was encrypted or is no longer, or a key has come. */
  onChange: (() => void) | null = null;

  setKey(project: string, key: Key): void {
    this.keys.set(project, key);
    this.onChange?.();
  }
  /** As they come from the server. */
  async takeKeys(keys: Record<string, string>): Promise<void> {
    for (const [project, raw] of Object.entries(keys)) {
      if (this.keys.has(project) && this.raw.get(project) === raw) continue;
      try {
        this.setKey(project, await importKey(fromBase64Url(raw)));
        this.raw.set(project, raw);
      } catch (e) {
        // This one stays closed, for example because browsers offer no encryption over plain http.
        console.error(`Key of ${project}:`, e);
      }
    }
  }
  /** The keys as they came, for the local copy. */
  get given(): Record<string, string> {
    return Object.fromEntries(this.raw);
  }
  /** This device has just encrypted it. */
  turnedOn(project: string, key: Key): void {
    this.reopened.delete(project);
    this.sealed.add(project);
    this.setKey(project, key);
  }
  keyOf(project: string): Key | undefined {
    return this.keys.get(project);
  }
  get locked(): string[] {
    return [...this.sealed].filter((p) => !this.keys.has(p));
  }

  get any(): boolean {
    return this.sealed.size > 0;
  }

  isSealed(project: string): boolean {
    return this.sealed.has(project);
  }

  /** The project something is in, encrypted or not. */
  homeOf(id: unknown): string | null {
    let up = typeof id === 'string' ? this.above.get(id) : undefined;
    for (let i = 0, next = up; next && i < 5; i++, next = this.above.get(next)) up = next;
    return up ?? null;
  }

  /** The encrypted project something is in, or `null`. */
  projectOf(id: unknown): string | null {
    // Nothing lies deeper than that; it ends also if the data goes in a circle.
    for (let i = 0; typeof id === 'string' && i < 5; i++) {
      if (this.sealed.has(id)) return id;
      id = this.above.get(id);
    }
    return null;
  }

  /* ------------------------------------------------------------- What comes */

  /** Whether an answer needs a look at all. */
  concerns(raw: string): boolean {
    return this.sealed.size > 0 || raw.includes('"sealed":true') || raw.includes('tsk1.');
  }

  learn(x: unknown): void {
    const before = [...this.sealed].join();
    let moved = false;
    const walk = (o: unknown): void => {
      if (Array.isArray(o)) return o.forEach(walk);
      if (!isFields(o)) return;
      const { id } = o;
      if (typeof id === 'string') {
        if (typeof o['sealed'] === 'boolean') {
          // Encrypted again after it was not, it has another key. Until then its files may need the old one.
          if (o['sealed'] && this.reopened.delete(id)) this.keys.delete(id);
          if (!o['sealed'] && this.sealed.delete(id)) this.reopened.add(id);
          if (o['sealed']) this.sealed.add(id);
        }
        const above = o['projectId'] ?? o['taskId'] ?? o['milestoneId'] ?? o['releaseId'];
        if (typeof above === 'string') {
          moved ||= (this.above.get(id) ?? above) !== above;
          this.above.set(id, above);
        }
      }
      for (const [k, v] of Object.entries(o)) if (k !== 'undo') walk(v);
    };
    walk(x);
    if (moved || [...this.sealed].join() !== before) this.onChange?.();
  }

  /**
   * Opens everything in `x` in place. Not the steps to undo something: they go back as they came,
   * and the server has signed some of them.
   */
  async open<T>(x: T): Promise<T> {
    const jobs: Promise<void>[] = [];
    const after: (() => void)[] = [];
    const plain = async (s: string): Promise<string> =>
      openText(s, (p) => this.keys.get(p), { locked: tx('sealing.locked'), removed: tx('images.imageWasDeleted') });
    const at = (o: Fields, k: string): void => {
      const v = o[k];
      if (typeof v === 'string') {
        if (v.includes('tsk1.')) jobs.push(plain(v).then((s) => void (o[k] = sealedFor(v) ? asValue(s) : s)));
      } else if (Array.isArray(v)) {
        // The server sorts by the sealed text.
        if (k === 'tags' && v.some((t) => String(t).includes('tsk1.'))) after.push(() => v.sort());
        if (k === 'terms' && this.sealed.size) after.push(() => v.sort(byText('term')));
        if (k === 'catalogs' && this.sealed.size) after.push(() => v.sort(byText('name')));
        v.forEach((_, i) => at(v as unknown as Fields, String(i)));
      } else if (isFields(v)) walk(v, o, k);
    };
    const walk = (o: Fields, within?: Fields, as?: string): void => {
      const only = Array.isArray(o['elements']) && o['elements'].length === 1 ? (o['elements'][0] as unknown) : null;
      if (within && as && typeof only === 'string' && sealedFor(only)) {
        // A drawing: the whole scene is one sealed text.
        jobs.push(
          plain(only).then((s) => {
            within[as] = this.keys.has(sealedFor(only) as string) ? JSON.parse(s) : { elements: [] };
          }),
        );
        return;
      }
      for (const k of Object.keys(o)) {
        // `texts` are opened one by one by whoever asked for them.
        if (k === 'undo' || k === 'texts') continue;
        at(o, k);
        if (k.includes('tsk1.')) {
          jobs.push(
            plain(k).then((s) => {
              o[s] = o[k];
              delete o[k];
            }),
          );
        }
      }
    };
    const box: Fields = { x };
    at(box, 'x');
    await Promise.all(jobs);
    for (const f of after) f();
    return box['x'] as T;
  }

  /* ------------------------------------------------------------- What goes */

  need(project: string): Key {
    const key = this.keys.get(project);
    if (!key) throw new Error(tx('sealing.needsKey'));
    return key;
  }

  /** Seals the texts of `fields` in place. What is sealed already stays as it is. */
  async sealFields(project: string, kind: TextKind, fields: Fields): Promise<void> {
    const slots = textSlots(kind, fields).filter((s) => s.value !== '' && sealedFor(String(s.value)) !== project);
    if (!slots.length) return;
    const key = this.need(project);
    const texts = await Promise.all(slots.map((s) => (s.label ? sealName : sealText)(key, project, asText(s.value))));
    slots.forEach((s, i) => s.set(texts[i] as string));
  }

  /** The body of a request as it may leave. */
  async seal(path: string, body: string): Promise<string> {
    if (!this.sealed.size) return body;
    const [, area, a, b] = path.replace(/^\/api/, '').split(/[?/]/) as [string, string, string?, string?];
    const o = JSON.parse(body) as Fields;
    const fields = async (id: unknown, kind: TextKind, what: unknown): Promise<void> => {
      const project = this.projectOf(id);
      if (project && isFields(what)) await this.sealFields(project, kind, what);
    };
    if (area === 'kind') await (b ? fields(b, a as Kind, o['changes']) : fields(o['projectId'] ?? o['releaseId'], a as Kind, o));
    else if (area === 'drawings') await (a ? fields(a, 'drawing', o['changes']) : fields(o['taskId'] ?? o['milestoneId'], 'drawing', o));
    else if (area === 'bildordner') await fields(a ?? o['projectId'], 'folder', o);
    else if (area === 'canvas') {
      for (const item of o['items'] as Fields[]) if (item['data'] !== null) await fields(a, 'canvas', item);
      if ('text' in o) {
        const words = { desc: o['text'] };
        await fields(a, 'note', words);
        o['text'] = words.desc;
      }
    } else if (area === 'duplicate') await fields(o['id'], 'task', o);
    else if (area === 'steps') {
      for (const s of o['steps'] as Fields[]) if (s['op'] === 'patch') await fields(s['id'], s['kind'] as Kind, s['changes']);
    } else if (area === 'bulk') {
      const action = o['action'] as Fields;
      const project = this.projectOf((o['items'] as Fields[])[0]?.['id']);
      if (project && action['type'] === 'tag') action['tag'] = await sealName(this.need(project), project, String(action['tag']));
    } else return body;
    return JSON.stringify(o);
  }
}

export const sealer = new Sealer();
