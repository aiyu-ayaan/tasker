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
  backup: { key: boolean; next: string | null; last: { at: string; ok: boolean } | null } | null;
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
  active30: number;
  projects: number;
  tasks: number;
  /** How many of them are finished. */
  done: number;
  pages: number;
  /** The last weeks, oldest first; `from` is a Monday, in UTC. */
  weeks: { from: string; done: number }[];
};
