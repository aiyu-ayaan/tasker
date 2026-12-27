/** The server as the overview in the admin panel shows it: states, numbers and drives, nothing of what people wrote. */
export type ServerHealth = {
  version: string;
  /** Seconds since the start. */
  uptime: number;
  database: boolean;
  /** `null`: not set up. */
  live: boolean | null;
  imageStore: { kind: 'folder' | 's3'; ok: boolean };
  /** `null`: not set up. `last`: the latest one, whoever started it. */
  backup: { key: boolean; next: string | null; last: { at: string; ok: boolean; /** What went wrong. */ why: string | null } | null } | null;
  /** In bytes; `null`: could not be read. */
  storage: { database: number | null; images: number | null; files: number | null; drives: Drive[] };
  /** `null` when the database does not answer. */
  numbers: ServerNumbers | null;
};

/** A drive with data of Tasker on it. `device` and `type` are empty where the system does not tell (only Linux does). */
export type Drive = { device: string; mount: string; type: string; free: number; size: number; holds: ('database' | 'images')[] };

export type ServerNumbers = {
  people: number;
  /** Seen in the last days, by the sessions there are. Signing out deletes a session, so it can be more. */
  active7: number;
  projects: number;
  tasks: number;
  status: Record<'open' | 'ready' | 'progress' | 'done', number>;
  pages: number;
  /** The last `DAYS` days in UTC, oldest first, today at the end: tasks finished, tasks and pages created. */
  days: { day: string; done: number; tasks: number; pages: number }[];
};

/** Twelve weeks. */
export const DAYS = 84;
