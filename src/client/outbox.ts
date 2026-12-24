import type { Kind, Step } from '@shared/api.js';
import type { Bootstrap, TrashList } from './api.js';
import type { Work } from './work.js';

type Entries = TrashList['entries'];
export type Sent = { undo: Step[]; images?: number };

/**
 * Something one has done that the server does not know yet. `over` and `overTrash` say how things look with it; both
 * must do no harm when the server has it already. Everything in here has its counterpart in `Outbox.kt`.
 */
export type Change = {
  /** For the message if the server refuses. */
  title: string;
  many?: number;
  /** The same each time it is sent: the server does it only once. */
  key: string;
  works?: Work[];
  over?: (boot: Bootstrap) => Bootstrap;
  overTrash?: (entries: Entries) => Entries;
  /** "There is no such thing (any more)" counts as a refusal. */
  mustExist?: boolean;
  /** Takes back what the change with this key did. `was` and `is`: what looked different before and after it. */
  undoes?: { key: string; was: Lost; is: Lost };
  /** Lies in the local copy too. */
  kept?: boolean;
  /** Brings something back from the trash first. */
  restores?: boolean;
  /** Afterwards everything has to be loaded, not only the trash. With `over` it is anyway. */
  reload?: boolean;
  /** The answer said everything there is to know; nothing has to be loaded. */
  known?: boolean;
  send: (self: Change) => Promise<Sent>;
  started?: boolean;
  /** What the server said; there once it is done. */
  sent?: Sent;
};

type Failure = { status: number; message: string };
const statusOf = (e: unknown): number => (e as Partial<Failure> | null)?.status ?? 0;

const PAUSE_MS = 2000;

/** Sends the changes one after another, in the order they were made. */
export class Outbox {
  /** With those the data does not contain yet. */
  changes: Change[] = [];
  private busy = false;
  private wake: (() => void) | null = null;
  private waiting: { go: () => void; patient: boolean }[] = [];

  constructor(
    private readonly on: {
      /** What is laid over the data is different now. */
      changed: () => void;
      /** The server does not want it: it has been taken out. */
      refused: (change: Change, message: string, status: number) => void;
      /** It has to wait. */
      held: (status: number) => void;
      /** Loads what the server has now, once everything is sent. True if that worked. */
      settle: (done: Change[]) => Promise<boolean>;
    },
    private readonly pause = PAUSE_MS,
  ) {}

  add(...changes: Change[]): void {
    if (!changes.length) return;
    this.changes = [...this.changes, ...changes];
    this.on.changed();
    if (!this.busy) void this.run();
  }

  /** Takes it out again. False if it is on its way already. */
  cancel(change: Change): boolean {
    if (change.started) return false;
    this.drop([change]);
    return true;
  }

  /**
   * Resolves when everything is sent, or when it is stuck: what then goes out by itself fails by itself.
   * `patient`: only when everything is sent, however long that takes.
   */
  flushed(patient = false): Promise<void> {
    if ((this.wake && !patient) || this.changes.every((c) => c.sent)) return Promise.resolve();
    return new Promise((go) => this.waiting.push({ go, patient }));
  }
  private free(stuck = false): void {
    const now = this.waiting.filter((w) => !stuck || !w.patient);
    this.waiting = this.waiting.filter((w) => !now.includes(w));
    now.forEach((w) => w.go());
  }

  /** The connection is back. */
  hurry(): void {
    this.wake?.();
  }

  private drop(gone: Change[]): void {
    this.changes = this.changes.filter((c) => !gone.includes(c));
    this.on.changed();
  }

  private async run(): Promise<void> {
    this.busy = true;
    let pause = this.pause;
    try {
      for (;;) {
        const next = this.changes.find((c) => !c.sent);
        if (!next) {
          this.free();
          const done = this.changes;
          if (!done.length) return;
          if (await this.on.settle(done)) this.drop(done);
          // What could not be loaded stays laid over until the next time.
          if (this.changes.every((c) => c.sent)) return;
          continue;
        }
        next.started = true;
        try {
          next.sent = await next.send(next);
          pause = this.pause;
        } catch (e) {
          const status = statusOf(e);
          // Below 300: something in between has answered, such as the sign-in page of a public network.
          if (status < 300 || status === 401 || status === 429 || status >= 502) {
            if (pause === this.pause) this.on.held(status);
            await new Promise<void>((go) => {
              const timer = setTimeout(go, pause);
              this.wake = () => (clearTimeout(timer), go());
              this.free(true);
            });
            this.wake = null;
            pause = Math.min(pause * 2, 60_000);
          } else if (status === 404 && !next.mustExist) next.sent = { undo: [] };
          else {
            next.sent = { undo: [] };
            this.drop([next]);
            this.on.refused(next, e instanceof Error ? e.message : '', status);
          }
        }
      }
    } finally {
      this.busy = false;
    }
  }
}

/** These and everything under them. */
export function below(roots: string[], all: { id: string; parentId: string | null }[]): Set<string> {
  const kids = new Map<string | null, string[]>();
  for (const x of all) kids.set(x.parentId, [...(kids.get(x.parentId) ?? []), x.id]);
  const found = new Set<string>();
  const add = (x: string): void => {
    if (found.has(x)) return;
    found.add(x);
    kids.get(x)?.forEach(add);
  };
  roots.forEach(add);
  return found;
}

/** Without this object and what goes to the trash with it; as `remove` in `src/server/repo.ts`. */
export function without(boot: Bootstrap, kind: Kind, id: string): Bootstrap {
  const forget = (b: Bootstrap, ids: Set<string>): Bootstrap => ({
    ...b,
    tasks: b.tasks
      .filter((t) => !ids.has(t.id))
      .map((t) =>
        (t.sectionId && ids.has(t.sectionId)) || t.deps.some((d) => ids.has(d))
          ? { ...t, sectionId: t.sectionId && ids.has(t.sectionId) ? null : t.sectionId, deps: t.deps.filter((d) => !ids.has(d)) }
          : t,
      ),
    milestones: b.milestones
      .filter((m) => !ids.has(m.id))
      .map((m) => (m.deps.some((d) => ids.has(d)) ? { ...m, deps: m.deps.filter((d) => !ids.has(d)) } : m)),
  });
  const withoutReleases = (ids: Set<string>): Bootstrap => ({
    ...boot,
    releases: boot.releases.filter((r) => !ids.has(r.id)),
    stages: boot.stages.filter((s) => !ids.has(s.releaseId)),
    headings: boot.headings.filter((h) => !ids.has(h.releaseId)),
    milestones: boot.milestones.map((m) => (m.releaseId && ids.has(m.releaseId) ? { ...m, releaseId: null } : m)),
    tasks: boot.tasks.map((t) => (t.releaseId && ids.has(t.releaseId) ? { ...t, releaseId: null } : t)),
  });
  const other = (x: { id: string }): boolean => x.id !== id;
  const outside = (x: { projectId: string }): boolean => x.projectId !== id;

  switch (kind) {
    case 'task':
      return forget(boot, below([id], boot.tasks));
    case 'milestone': {
      // Only an archived one takes its tasks along.
      if (boot.milestones.find((m) => m.id === id)?.archivedAt) {
        return forget(boot, below([id, ...boot.tasks.filter((t) => t.milestoneId === id).map((t) => t.id)], boot.tasks));
      }
      const left = forget(boot, new Set([id]));
      return { ...left, tasks: left.tasks.map((t) => (t.milestoneId === id ? { ...t, milestoneId: null } : t)) };
    }
    case 'group':
      return { ...boot, groups: boot.groups.filter(other), tasks: boot.tasks.map((t) => (t.groupId === id ? { ...t, groupId: null } : t)) };
    case 'release':
      return withoutReleases(new Set([id]));
    case 'mark':
      return { ...boot, marks: boot.marks.filter(other), tasks: boot.tasks.map((t) => (t.markId === id ? { ...t, markId: null } : t)) };
    case 'pillar':
      return {
        ...boot,
        pillars: boot.pillars.filter(other),
        tasks: boot.tasks.map((t) => (t.pillars.includes(id) ? { ...t, pillars: t.pillars.filter((p) => p !== id) } : t)),
      };
    case 'note': {
      const gone = below([id], boot.notes);
      return { ...boot, notes: boot.notes.filter((n) => !gone.has(n.id)) };
    }
    case 'project': {
      const inside = <T extends { id: string; projectId: string }>(list: T[]): string[] => list.filter((x) => !outside(x)).map((x) => x.id);
      const left = forget(withoutReleases(new Set(inside(boot.releases))), new Set([...inside(boot.tasks), ...inside(boot.milestones)]));
      return {
        ...left,
        projects: left.projects.filter(other).map((p) => (p.parentId === id ? { ...p, parentId: null } : p)),
        marks: left.marks.filter(outside),
        groups: left.groups.filter(outside),
        pillars: left.pillars.filter(outside),
        terms: left.terms.filter(outside),
        catalogs: left.catalogs.filter(outside),
        notes: left.notes.filter(outside),
      };
    }
    case 'stage':
      return { ...boot, stages: boot.stages.filter(other) };
    case 'heading':
      return { ...boot, headings: boot.headings.filter(other) };
    case 'term':
      return { ...boot, terms: boot.terms.filter(other) };
    case 'catalog':
      return { ...boot, catalogs: boot.catalogs.filter(other) };
  }
}

const LISTS = ['tasks', 'milestones', 'releases', 'stages', 'headings', 'projects', 'groups', 'marks', 'pillars', 'terms', 'catalogs', 'notes'] as const;
type Thing = { id: string };
export type Lost = Partial<Record<(typeof LISTS)[number], { whole: Thing[]; parts: Thing[] }>>;

/** What is gone in `after`, and of what is different the fields that are. */
export function lostIn(before: Bootstrap, after: Bootstrap): Lost {
  const lost: Lost = {};
  for (const key of LISTS) {
    if (before[key] === after[key]) continue;
    const now = new Map((after[key] as Thing[]).map((x) => [x.id, x as Record<string, unknown>]));
    const old = before[key] as Thing[];
    const whole = old.filter((x) => !now.has(x.id));
    const parts = old.flatMap((x) => {
      const y = now.get(x.id);
      const other = y && y !== x ? Object.entries(x).filter(([k, v]) => k !== 'version' && y[k] !== v) : [];
      return other.length ? { id: x.id, ...Object.fromEntries(other) } : [];
    });
    if (whole.length || parts.length) lost[key] = { whole, parts };
  }
  return lost;
}

export function putBack(boot: Bootstrap, lost: Lost): Bootstrap {
  const next = { ...boot } as Record<string, unknown>;
  for (const [key, { whole, parts }] of Object.entries(lost)) {
    const back = new Map(parts.map((x) => [x.id, x]));
    const list = (next[key] as Thing[]).map((x) => (back.has(x.id) ? { ...x, ...back.get(x.id) } : x));
    next[key] = [...list, ...whole.filter((x) => !list.some((y) => y.id === x.id))];
  }
  return next as Bootstrap;
}
