import { z } from 'zod';

/** Keeping a project in a repository on GitHub, as the clients see it. */

export const REPO = /^[\w.-]{1,39}\/[\w.-]{1,100}$/;

/** When a project is sent. By changes, what is left goes once a day. */
export const githubWhen = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('manual') }),
  z.object({ mode: z.literal('time'), hours: z.union([z.literal(1), z.literal(6), z.literal(24)]) }),
  z.object({ mode: z.literal('changes'), count: z.union([z.literal(10), z.literal(25), z.literal(100)]) }),
]);
export type GithubWhen = z.infer<typeof githubWhen>;
export const githubWhenBody = z.object({ when: githubWhen });

export const githubLinkBody = z.object({
  /** Only its name; it belongs to the person. */
  name: z.string().trim().regex(/^[\w.-]{1,100}$/).refine((n) => n !== '.' && n !== '..'),
  private: z.boolean(),
  encrypted: z.boolean(),
  /** There is a project of Tasker in it already, and it may be written over. */
  replace: z.boolean().default(false),
  when: githubWhen.default({ mode: 'time', hours: 1 }),
});
export type GithubLinkBody = z.input<typeof githubLinkBody>;

export const githubRestoreBody = z.object({
  repo: z.string().trim().regex(REPO),
  key: z.string().max(200).optional(),
  /** Go on keeping the new project in this repository. */
  keep: z.boolean().default(false),
});
export type GithubRestoreBody = z.input<typeof githubRestoreBody>;

/** What happened to one thing with the last sending or fetching. `in`: it came from GitHub. */
export type GithubFile = { name: string; what: 'added' | 'changed' | 'removed'; way: 'in' | 'out' };
/** Changed here and on another device. `column` is `null` if one side has deleted it. */
export type GithubClash = { key: string; part: string; name: string; column: string | null; mine: string | null; theirs: string | null };
export const githubAnswersBody = z.object({ answers: z.record(z.string().max(300), z.enum(['mine', 'theirs'])) });

export type GithubSync = {
  projectId: string;
  repo: string;
  private: boolean;
  encrypted: boolean;
  /** When it was sent last. */
  at: string | null;
  error: string | null;
  running: boolean;
  /** Somebody else has changed Tasker's files there. Nothing is sent until the person says whether to write over that. */
  changedThere: boolean;
  /**
   * The readable copy at GitHub is to become an encrypted one. `key`: it stays as it is until the person says that they
   * have saved the key. `go`: being replaced; until that is complete the readable copy is still there.
   */
  turning: 'key' | 'go' | null;
  when: GithubWhen;
  /** How many things have changed since it was sent. */
  changes: number;
  /** When it goes by itself the next time. */
  next: string | null;
  /** Before then not even the button sends anything, so that GitHub does not take the person for a spammer. */
  waitUntil: string | null;
  /** Only in the app for one person, where changes of other devices are fetched too. */
  both?: { step: 'look' | 'fetch' | 'merge' | 'send' | null; done: number; total: number; files: GithubFile[]; clashes: GithubClash[] };
};
export type GithubRestore = { repo: string; done: number; total: number; projectId: string | null; error: string | null };
/** `on`: the administrator has set it up. Otherwise clients show nothing of it. */
export type GithubCode = { userCode: string; url: string; /** Seconds between two questions. */ interval: number };
/** `device`: connecting goes with a code. */
export type Github = { on: boolean; device?: boolean; account: { login: string } | null; syncs: GithubSync[]; restore: GithubRestore | null };
export type GithubRepo = { repo: string; private: boolean; /** Tasker has made it. */ tasker: boolean };
/** What an administrator sees. No names of repositories: they are the business of their owners. */
export type GithubAdmin = { on: boolean; /** Signing in with GitHub is set up. */ ready: boolean; people: number; projects: number; failing: number };
