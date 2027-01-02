/** Answer of `GET /api/profile`; the same in `Profile` of the Android engine. Days are `YYYY-MM-DD` where the person is. */
export type Profile = {
  /** When the account was made. */
  since: string;
  today: string;
  projects: { own: number; shared: number };
  pages: number;
  canvases: number;
  /** All tasks in the own projects, whoever finished them. */
  tasks: { open: number; ready: number; progress: number; done: number };
  /** What the person finished, in every project; so are the numbers below. */
  finished: number;
  /** What the person finished (tasks, milestones) and made (pages, canvases) in the last 53 weeks. */
  mix: { tasks: number; milestones: number; pages: number; canvases: number };
  milestones: { active: number; done: number };
  /** In the last 7 and 30 days, today included. */
  week: number;
  month: number;
  /** Days in a row with something finished. */
  streak: { now: number; best: number };
  /** The days of the last 53 weeks on which something was finished. */
  days: { day: string; n: number }[];
  /** Where most was finished in the last 30 days. */
  busiest: { id: string; done: number; open: number }[];
};
