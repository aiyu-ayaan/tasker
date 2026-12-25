import type { CanvasChange } from '@shared/canvas.js';
import { tx } from '../shared/i18n/index.js';
import type { Settings } from '@shared/model.js';
import type { Account, Bootstrap } from './api.js';
import type { Unsettled } from './clash.js';
import type { Change } from './outbox.js';
import type { KeptPage } from './liveSocket.js';
import { newKey } from './work.js';
import type { Work } from './work.js';

/**
 * What the server last said and what it does not know yet, kept in the browser. The browser itself keeps every server
 * (origin) apart, the keys in here every person. All of it is sealed with a key of this browser that no script can read
 * out, so encrypted projects and their keys may lie here too. Where browsers offer no encryption (plain http), encrypted
 * projects are left out. Nothing in here may stop the app, so whatever fails counts as "nothing there".
 */

export type Storage = {
  get: (key: string) => Promise<unknown>;
  put: (key: string, value: unknown) => Promise<void>;
  /** Only if nothing is there yet. */
  add: (key: string, value: unknown) => Promise<void>;
  /** Everything whose key begins like that, in the order of the keys. */
  list: (prefix: string) => Promise<[string, unknown][]>;
  remove: (key: string) => Promise<void>;
};

/** `keys`: of encrypted projects, as the server gives them. */
export type Kept = { boot: Bootstrap; settings: Settings; keys?: Record<string, string> };
/** A change as plain data. With `ask` it is a question that is still open. */
export type SavedChange = { key: string; title: string; many?: number; works: Work[]; restores?: boolean; ask?: Unsettled; undoes?: Change['undoes'] };

const PARTS = ['marks', 'groups', 'milestones', 'releases', 'tasks', 'pillars', 'terms', 'catalogs', 'notes'] as const;

/** Only what lies in projects known not to be encrypted. Names every part, so that a new one is not kept by accident. */
export function readable(boot: Bootstrap): Bootstrap {
  const projects = boot.projects.filter((p) => p.sealed === false);
  const open = new Set(projects.map((p) => p.id));
  const inside = <T extends { projectId: string }>(list: T[]): T[] => list.filter((x) => open.has(x.projectId));
  const parts = Object.fromEntries(PARTS.map((k) => [k, inside(boot[k] as { projectId: string }[])])) as unknown as Pick<Bootstrap, (typeof PARTS)[number]>;
  const releases = new Set(parts.releases.map((r) => r.id));
  const archivedTasks = inside(boot.archivedTasks ?? []);
  const owners = new Set([...parts.tasks, ...parts.milestones, ...archivedTasks].map((x) => x.id));
  // These do not say which project they are from.
  const unsure = <T>(list: T[]): T[] => (projects.length === boot.projects.length ? list : []);
  return {
    ...parts,
    projects,
    archivedTasks,
    stages: boot.stages.filter((s) => releases.has(s.releaseId)),
    headings: boot.headings.filter((h) => releases.has(h.releaseId)),
    drawings: boot.drawings.filter((d) => owners.has(d.taskId ?? d.milestoneId ?? '')),
    milestoneLog: Object.fromEntries(Object.entries(boot.milestoneLog).filter(([id]) => owners.has(id))),
    stubs: unsure(boot.stubs),
    refStubs: unsure(boot.refStubs),
    sharedNotes: unsure(boot.sharedNotes),
    archiveCounts: boot.archiveCounts,
    ai: boot.ai,
    live: boot.live,
    access: Object.fromEntries(Object.entries(boot.access).filter(([id]) => open.has(id))),
    shared: boot.shared,
  };
}

const idsIn = (boot: Bootstrap): string[] =>
  [boot.projects, boot.stages, boot.headings, ...PARTS.map((k) => boot[k])].flatMap((list) => (list as { id: string }[]).map((x) => x.id));

/** Everything a work is about or goes to. */
export const namedIn = (w: Work): unknown[] => {
  const ends = (o: object): unknown[] => ['projectId', 'parentId', 'milestoneId', 'groupId', 'releaseId'].map((k) => (o as Record<string, unknown>)[k]);
  if (w.do === 'create') return [w.input.id, ...ends(w.input)];
  if (w.do === 'edit') return [w.id, ...ends(w.changes)];
  if (w.do === 'place') return [...w.ids, ...ends(w.target)];
  // Only the trash knows what these are about; they hold no text.
  if (w.do === 'purge' || w.do === 'restore' || w.do === 'empty') return [];
  return w.steps.flatMap((s) => [
    ...('id' in s ? [s.id] : []),
    ...(s.op === 'outline' ? s.rows.map((r) => r.id) : []),
    ...(s.op === 'move' ? ends(s.target) : s.op === 'patch' ? ends(s.changes) : []),
  ]);
};

/** Whether nothing in it is from an encrypted project. `boots`: before and after it. What is unknown counts as encrypted. */
export function mayKeep(works: Work[], boots: Bootstrap[]): boolean {
  if (boots.every((b) => b.projects.every((p) => p.sealed === false))) return true;
  const open = new Set(boots.flatMap((b) => idsIn(readable(b))));
  for (const b of boots) {
    const here = new Set(idsIn(readable(b)));
    for (const id of idsIn(b)) if (!here.has(id)) open.delete(id);
  }
  return works.flatMap(namedIn).every((id) => id === null || id === undefined || open.has(id as string));
}

type Shut = { shut: Uint8Array<ArrayBuffer> };
const isShut = (x: unknown): x is Shut => typeof x === 'object' && x !== null && 'shut' in x;
const IV = 12;
async function shutBytes(key: CryptoKey, data: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(IV));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data as Uint8Array<ArrayBuffer>));
  const out = new Uint8Array(IV + sealed.length);
  out.set(iv);
  out.set(sealed, IV);
  return out;
}
const openBytes = async (key: CryptoKey, b: Uint8Array): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, IV) }, key, b.slice(IV)));

const SLOW_MS = 3000;

const PATIENCE_MS = 2000;
/** For when there is a copy to show: a server that neither answers nor refuses counts as no connection. */
export const soon = <T>(asked: Promise<T>, ms = PATIENCE_MS): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, fail) => void (timer = setTimeout(fail, ms, new Error(tx('localCopy.noAnswer')))));
  return Promise.race([asked, late]).finally(() => clearTimeout(timer));
};

/** `shut`: sealed with the key of the browser. */
type SavedPage = KeptPage & { stamp: string; shut?: boolean };

export class LocalCopy {
  private user: string | null = null;
  /** One after the other, so that something is not removed before it is there. */
  private line: Promise<unknown> = Promise.resolve();
  /** Where each change lies. */
  private places = new Map<string, string>();
  private written = new Set<string>();
  private last = 0;
  /** The key of this browser for this person. */
  private guard: CryptoKey | null = null;
  /** Texts that wait lie apart for each tab, so that none writes over another. */
  private readonly tab = newKey();
  /** What of a page was read or written as waiting, to remove just that. */
  private texts = new Map<string, Map<string, string>>();

  constructor(
    private readonly storage: Storage | null,
    private readonly slow = SLOW_MS,
  ) {}

  private then<T>(fn: (s: Storage) => Promise<T>): Promise<T | undefined> {
    const { storage } = this;
    if (!storage) return Promise.resolve(undefined);
    // Browsers may never answer, for example with a damaged profile.
    const run = this.line.then(() => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<undefined>((go) => void (timer = setTimeout(go, this.slow, undefined)));
      return Promise.race([fn(storage), late]).finally(() => clearTimeout(timer));
    });
    const safe = run.catch((e: unknown) => void console.warn('Local copy:', e));
    this.line = safe;
    return safe as Promise<T | undefined>;
  }

  /** Whether encrypted projects may lie here. */
  get guarded(): boolean {
    return !!this.guard;
  }
  /** In the same job as finding out who it is, so that whatever comes after it can open what lies here. */
  private async findGuard(s: Storage): Promise<void> {
    const { user } = this;
    this.guard = null;
    if (!user || typeof crypto === 'undefined' || !crypto.subtle) return;
    const place = `guard/${user}`;
    try {
      if (!(await s.get(place))) await s.add(place, await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']));
      // Another tab may have been first.
      const key = (await s.get(place)) as CryptoKey | undefined;
      if (this.user === user) this.guard = key ?? null;
    } catch (e) {
      console.warn('Local copy, key:', e);
    }
  }
  private async shut(value: unknown): Promise<unknown> {
    const { guard } = this;
    return guard ? ({ shut: await shutBytes(guard, new TextEncoder().encode(JSON.stringify(value))) } satisfies Shut) : value;
  }
  /** What cannot be opened is not there. */
  private async opened(value: unknown): Promise<unknown> {
    if (!isShut(value)) return value;
    if (!this.guard) return undefined;
    return openBytes(this.guard, value.shut).then((b) => JSON.parse(new TextDecoder().decode(b)) as unknown, () => undefined);
  }

  /** Who is signed in as far as the server says; `null`: nobody, so nobody gets in without it either. */
  async signedIn(account: Account | null): Promise<void> {
    this.user = account?.id ?? null;
    await this.then(async (s) => {
      await (account ? s.put('last', account) : s.remove('last'));
      await this.findGuard(s);
    });
  }
  /** Who was signed in last, for when the server does not answer. */
  async lastAccount(): Promise<Account | null> {
    this.user = null;
    const account = await this.then(async (s) => {
      const last = (await s.get('last')) as Account | undefined;
      this.user = last?.id ?? null;
      await this.findGuard(s);
      return last;
    });
    return account ?? null;
  }

  async keep(boot: Bootstrap, settings: Settings, keys: Record<string, string> = {}): Promise<void> {
    const { user } = this;
    if (!user) return;
    await this.then(async (s) => {
      // Somebody else may have signed in in another tab: what the server says is then for them.
      if (((await s.get('last')) as Account | undefined)?.id === user) await s.put(`boot/${user}`, await this.shut((this.guard ? { boot, settings, keys } : { boot: readable(boot), settings }) satisfies Kept));
    });
  }
  async kept(): Promise<Kept | null> {
    const { user } = this;
    return user ? (((await this.then(async (s) => this.opened(await s.get(`boot/${user}`)))) as Kept | undefined) ?? null) : null;
  }

  async add({ key, title, many, works, restores, ask, undoes }: SavedChange): Promise<void> {
    const { user } = this;
    if (!user) return;
    // Each lies by itself, so that two tabs do not overwrite each other. A clock set back must not change the order.
    this.last = Math.max(this.last + 1, Date.now());
    const place = this.places.get(key) ?? `change/${user}/${String(this.last).padStart(16, '0')}/${key}`;
    this.places.set(key, place);
    await this.then(async (s) => {
      await s.put(place, await this.shut({ key, title, many, works, restores, ask, undoes }));
      this.written.add(key);
    });
  }
  /** Whether it is safe to close the page. */
  has(key: string): boolean {
    return this.written.has(key);
  }
  /** What the last time left, in the order it was made. */
  async changes(): Promise<SavedChange[]> {
    const { user } = this;
    if (!user) return [];
    const all = await this.then(async (s) => Promise.all((await s.list(`change/${user}/`)).map(async ([place, value]) => [place, await this.opened(value)] as const)));
    const found = (all ?? []).filter(([, value]) => value);
    for (const [place, value] of found) {
      const { key } = value as SavedChange;
      this.places.set(key, place);
      this.written.add(key);
      this.last = Math.max(this.last, Number(place.split('/')[2]));
    }
    return found.map(([, value]) => value as SavedChange);
  }
  /** Forgets those that are not on their way any more. */
  only(keys: Set<string>): void {
    for (const [key, place] of this.places) {
      if (keys.has(key)) continue;
      this.places.delete(key);
      this.written.delete(key);
      void this.then((s) => s.remove(place));
    }
  }

  /* ------------------------------------------------------------- Pages */

  private text(id: string, place: string, stamp: string): void {
    this.texts.set(id, (this.texts.get(id) ?? new Map<string, string>()).set(place, stamp));
  }
  private async openPage(page: SavedPage): Promise<KeptPage | null> {
    const { guard } = this;
    // From before there was a key of the browser: sealed with that of the project, if at all.
    if (!page.shut) return { ...page, sealed: !!page.project };
    if (!guard) return null;
    const open = (b: Uint8Array): Promise<Uint8Array> => openBytes(guard, b);
    return Promise.all([open(page.state), page.confirmed && open(page.confirmed)]).then(([state, confirmed]) => ({ ...page, state, confirmed }), () => null);
  }
  async readPage(id: string): Promise<{ page: KeptPage; waits: boolean }[]> {
    const { user } = this;
    if (!user) return [];
    const waiting: { page: KeptPage; waits: boolean }[] = [];
    for (const [place, saved] of ((await this.then((s) => s.list(`text/${user}/${id}/`))) ?? []) as [string, SavedPage][]) {
      const page = await this.openPage(saved);
      if (!page) continue;
      this.text(id, place, saved.stamp);
      waiting.push({ page, waits: true });
    }
    if (waiting.length) return waiting;
    const saved = (await this.then((s) => s.get(`page/${user}/${id}`))) as SavedPage | undefined;
    const page = saved && (await this.openPage(saved));
    return page ? [{ page, waits: false }] : [];
  }
  async keepPage(id: string, page: KeptPage, waits: boolean): Promise<boolean> {
    const { user } = this;
    const { guard } = this;
    if (!user || (page.project && !guard)) return false;
    const place = waits ? `text/${user}/${id}/${this.tab}` : `page/${user}/${id}`;
    const stamp = newKey();
    if (waits) this.text(id, place, stamp);
    const old = waits ? undefined : this.texts.get(id);
    if (old) this.texts.delete(id);
    let done = false;
    await this.then(async (s) => {
      const shut = guard && { shut: true, state: await shutBytes(guard, page.state), confirmed: page.confirmed && (await shutBytes(guard, page.confirmed)) };
      await s.put(place, { ...page, ...shut, stamp } satisfies SavedPage);
      done = true;
      // Only once the new one is there, and not what another tab has written since.
      for (const [at, was] of old ?? []) if (((await s.get(at)) as { stamp?: string } | undefined)?.stamp === was) await s.remove(at);
    });
    return done;
  }
  /** Pages with something in them the server may not have. */
  async waitingPages(): Promise<string[]> {
    const { user } = this;
    const found = (user && (await this.then((s) => s.list(`text/${user}/`)))) || [];
    return [...new Set(found.map(([place]) => place.split('/')[2] as string))];
  }
  /* ---------------------------------------------------------- Canvases */

  /** `waits`: only what this tab has not sent yet; nothing in it: all of it has arrived. Otherwise the whole canvas. */
  async keepCanvas(id: string, items: CanvasChange[], waits: boolean, sealed: boolean): Promise<boolean> {
    const { user } = this;
    if (!user || (sealed && !this.guard)) return false;
    const place = waits ? `ink/${user}/${id}/${this.tab}` : `canvas/${user}/${id}`;
    let done = false;
    await this.then(async (s) => {
      await (waits && !items.length ? s.remove(place) : s.put(place, await this.shut(items)));
      done = true;
    });
    return done;
  }
  async readCanvas(id: string): Promise<CanvasChange[] | null> {
    const { user } = this;
    return user ? (((await this.then(async (s) => this.opened(await s.get(`canvas/${user}/${id}`)))) as CanvasChange[] | undefined) ?? null) : null;
  }
  /** What tabs that are closed by now have left, and may still be written by one that is open. Forgotten here: whoever takes it keeps it as its own. */
  async takeInk(id: string): Promise<CanvasChange[]> {
    const { user } = this;
    if (!user) return [];
    const found = await this.then(async (s) => {
      const all: CanvasChange[] = [];
      for (const [place, value] of await s.list(`ink/${user}/${id}/`)) {
        all.push(...(((await this.opened(value)) as CanvasChange[] | undefined) ?? []));
        const mine = `ink/${user}/${id}/${this.tab}`;
        if (all.length) await s.put(mine, await this.shut(all));
        if (place !== mine) await s.remove(place);
      }
      return all;
    });
    return found ?? [];
  }
  async waitingInk(): Promise<string[]> {
    const { user } = this;
    const found = (user && (await this.then((s) => s.list(`ink/${user}/`)))) || [];
    return [...new Set(found.map(([place]) => place.split('/')[2] as string))];
  }

  /** Removes readable pages of what is encrypted by now. What waits goes when it is sent. */
  async dropReadable(sealed: (id: string) => boolean): Promise<void> {
    const { user } = this;
    if (!user) return;
    await this.then(async (s) => {
      for (const [place, page] of await s.list(`page/${user}/`)) if (!(page as SavedPage).project && !(page as SavedPage).shut && sealed(place.split('/')[2] as string)) await s.remove(place);
      for (const [place, canvas] of await s.list(`canvas/${user}/`)) if (!isShut(canvas) && sealed(place.split('/')[2] as string)) await s.remove(place);
    });
  }

  /** Signed out: nothing of this person stays, and nothing comes after it. */
  async forget(): Promise<void> {
    const { user } = this;
    this.user = null;
    this.guard = null;
    this.places.clear();
    this.written.clear();
    this.texts.clear();
    await this.then(async (s) => {
      await s.remove('last');
      if (!user) return;
      await s.remove(`boot/${user}`);
      await s.remove(`guard/${user}`);
      for (const area of ['change', 'page', 'text', 'canvas', 'ink']) for (const [place] of await s.list(`${area}/${user}/`)) await s.remove(place);
    });
  }
}

const answer = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((go, fail) => {
    r.onsuccess = () => go(r.result);
    r.onerror = () => fail(r.error);
  });

function browserStorage(): Storage | null {
  if (typeof indexedDB === 'undefined') return null;
  let db: Promise<IDBDatabase> | null = null;
  const open = (): Promise<IDBDatabase> => {
    const r = indexedDB.open('tasker', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('copy');
    return answer(r);
  };
  const at = async (mode: IDBTransactionMode): Promise<IDBObjectStore> => (await (db ??= open())).transaction('copy', mode).objectStore('copy');
  /** Only when the transaction is through is it really there. */
  const write = async (fn: (s: IDBObjectStore) => void): Promise<void> => {
    const store = await at('readwrite');
    fn(store);
    await new Promise<void>((go, fail) => {
      store.transaction.oncomplete = () => go();
      store.transaction.onabort = () => fail(store.transaction.error);
    });
  };
  return {
    get: async (key) => answer((await at('readonly')).get(key)),
    put: (key, value) => write((s) => s.put(value, key)),
    add: (key, value) =>
      write((s) => {
        // One transaction, so that no other tab gets in between.
        const there = s.getKey(key);
        there.onsuccess = () => void (there.result === undefined && s.add(value, key));
      }),
    list: async (prefix) => {
      const store = await at('readonly');
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      const [keys, values] = await Promise.all([answer(store.getAllKeys(range)), answer(store.getAll(range))]);
      return keys.map((k, i) => [String(k), values[i]]);
    },
    remove: (key) => write((s) => s.delete(key)),
  };
}

export const localCopy = new LocalCopy(browserStorage());
