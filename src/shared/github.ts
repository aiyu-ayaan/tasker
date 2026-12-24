import { z } from 'zod';

/** Keeping a project in a repository on GitHub, as the clients see it. */

export const REPO = /^[\w.-]{1,39}\/[\w.-]{1,100}$/;

export const githubLinkBody = z.object({
  /** Only its name; it belongs to the person. */
  name: z.string().trim().regex(/^[\w.-]{1,100}$/).refine((n) => n !== '.' && n !== '..'),
  private: z.boolean(),
  encrypted: z.boolean(),
  /** There is a project of Tasker in it already, and it may be written over. */
  replace: z.boolean().default(false),
});
export type GithubLinkBody = z.input<typeof githubLinkBody>;

export const githubRestoreBody = z.object({
  repo: z.string().trim().regex(REPO),
  key: z.string().max(200).optional(),
  /** Go on keeping the new project in this repository. */
  keep: z.boolean().default(false),
});
export type GithubRestoreBody = z.input<typeof githubRestoreBody>;

export type GithubSync = {
  projectId: string;
  repo: string;
  private: boolean;
  encrypted: boolean;
  /** When it was sent last. */
  at: string | null;
  error: string | null;
  running: boolean;
};
export type GithubRestore = { repo: string; done: number; total: number; projectId: string | null; error: string | null };
/** `on`: the administrator has set it up. Otherwise clients show nothing of it. */
export type Github = { on: boolean; account: { login: string } | null; syncs: GithubSync[]; restore: GithubRestore | null };
export type GithubRepo = { repo: string; private: boolean; /** Tasker has made it. */ tasker: boolean };
/** What an administrator sees. No names of repositories: they are the business of their owners. */
export type GithubAdmin = { on: boolean; /** Signing in with GitHub is set up. */ ready: boolean; people: number; projects: number; failing: number };
