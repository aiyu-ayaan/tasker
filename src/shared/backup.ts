import { z } from 'zod';

/** What the admin panel and the server both know about backups: which places and channels there are, and what each needs. */

/** `secret`: never leaves the server again. `url`: with another one the secrets have to be entered again. */
export type BackupField = { key: BackupFieldKey; secret?: true; url?: true; optional?: true };
export type BackupFieldKey =
  | 'path' | 'endpoint' | 'region' | 'bucket' | 'prefix' | 'accessKeyId' | 'secretAccessKey'
  | 'davUrl' | 'user' | 'password' | 'botToken' | 'chatId' | 'topicUrl' | 'accessToken' | 'serverUrl' | 'appToken' | 'webhookUrl';

export const TARGET_FIELDS = {
  folder: [{ key: 'path', optional: true }],
  s3: [
    { key: 'endpoint', url: true },
    { key: 'region', optional: true },
    { key: 'bucket' },
    { key: 'prefix', optional: true },
    { key: 'accessKeyId' },
    { key: 'secretAccessKey', secret: true },
  ],
  webdav: [{ key: 'davUrl', url: true }, { key: 'user', optional: true }, { key: 'password', secret: true, optional: true }],
  // Connected in the browser, with the Google app that also signs people in.
  drive: [],
} satisfies Record<string, BackupField[]>;

export const CHANNEL_FIELDS = {
  telegram: [{ key: 'botToken', secret: true }, { key: 'chatId' }],
  ntfy: [{ key: 'topicUrl', url: true }, { key: 'accessToken', secret: true, optional: true }],
  gotify: [{ key: 'serverUrl', url: true }, { key: 'appToken', secret: true }],
  // Whoever knows such an address can write there, so the address itself is the secret.
  discord: [{ key: 'webhookUrl', secret: true }],
  slack: [{ key: 'webhookUrl', secret: true }],
  webhook: [{ key: 'webhookUrl', secret: true }],
} satisfies Record<string, BackupField[]>;

export type TargetKind = keyof typeof TARGET_FIELDS;
export type ChannelKind = keyof typeof CHANNEL_FIELDS;
export const TARGET_KINDS = Object.keys(TARGET_FIELDS) as TargetKind[];
export const CHANNEL_KINDS = Object.keys(CHANNEL_FIELDS) as ChannelKind[];
export const fieldsOf = (kind: TargetKind | ChannelKind): BackupField[] =>
  ({ ...TARGET_FIELDS, ...CHANNEL_FIELDS } as Record<string, BackupField[]>)[kind] ?? [];

const shared = { name: z.string().trim().min(1).max(80), on: z.boolean(), fields: z.record(z.string().max(40), z.string().trim().max(2000)) };
export const targetBody = z.object({ kind: z.enum(TARGET_KINDS), keep: z.number().int().min(1).max(365), ...shared });
export const channelBody = z.object({ kind: z.enum(CHANNEL_KINDS), when: z.enum(['always', 'failed']), ...shared });
export const scheduleBody = z.object({ on: z.boolean(), cron: z.string().trim().min(1).max(100), zone: z.string().min(1).max(64) });

export type Schedule = z.infer<typeof scheduleBody>;

/** A schedule as the form asks for it. Only what it needs of `time`, `weekday` and `day` counts. */
export type Plan = { every: 'hours' | 'day' | 'week' | 'month'; hours: number; time: string; weekday: number; day: number };
/** Hours that divide the day evenly. */
export const EVERY_HOURS = [1, 2, 3, 4, 6, 8, 12];
export const PLAN: Plan = { every: 'day', hours: 6, time: '03:00', weekday: 0, day: 1 };

export function cronOf(p: Plan): string {
  if (p.every === 'hours') return p.hours === 1 ? '0 * * * *' : `0 */${p.hours} * * *`;
  const [h, m] = p.time.split(':').map(Number);
  return `${m} ${h} ${p.every === 'month' ? p.day : '*'} * ${p.every === 'week' ? p.weekday : '*'}`;
}

/** `null`: the form cannot show this one, only the expression itself can. */
export function planOf(cron: string): Plan | null {
  const hours = cron === '0 * * * *' ? 1 : Number(/^0 \*\/(\d+) \* \* \*$/.exec(cron)?.[1]);
  if (EVERY_HOURS.includes(hours)) return { ...PLAN, every: 'hours', hours };
  const [, m, h, day, weekday] = /^([0-5]?\d) ([01]?\d|2[0-3]) (\*|[1-9]|1\d|2[0-8]) \* (\*|[0-6])$/.exec(cron) ?? [];
  if (!m || !h || !day || !weekday || (day !== '*' && weekday !== '*')) return null;
  const time = `${h.padStart(2, '0')}:${m.padStart(2, '0')}`;
  if (day !== '*') return { ...PLAN, every: 'month', time, day: Number(day) };
  return weekday === '*' ? { ...PLAN, time } : { ...PLAN, every: 'week', time, weekday: Number(weekday) };
}
type Stored = { id: string; name: string; on: boolean; /** Without the secrets. */ fields: Record<string, string>; /** The secrets that are there. */ secrets: string[]; error: string | null };
export type BackupTarget = Stored & { kind: TargetKind; keep: number };
export type BackupChannel = Stored & { kind: ChannelKind; when: 'always' | 'failed' };

export type BackupRun = {
  at: string;
  what: 'manual' | 'schedule' | 'restore';
  ms: number;
  name: string;
  size: number;
  /** What went wrong before any target was tried. */
  error: string | null;
  targets: { name: string; error: string | null }[];
  /** What was done, a line for each step. Runs from before there was a log have none. */
  log?: string[];
};
export const runFailed = (r: BackupRun): boolean => !!r.error || r.targets.some((t) => t.error);

export type BackupAdmin = {
  /** Whether there is a `BACKUP_KEY`. */
  key: boolean;
  /** There is one, but it is too short to be used. */
  keyShort: boolean;
  /** Where a local folder without a path of its own is. */
  folder: string;
  /** Whether a Google app is set up, which Google Drive needs. */
  google: boolean;
  schedule: Schedule;
  next: string | null;
  running: 'backup' | 'restore' | null;
  targets: BackupTarget[];
  channels: BackupChannel[];
  runs: BackupRun[];
};

export type BackupFiles = { target: string; name: string; error: string | null; files: { name: string; size: number }[] }[];

export const sizeText = (bytes: number): string =>
  bytes < 1024 ** 2
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : bytes < 1024 ** 3
      ? `${(bytes / 1024 ** 2).toFixed(1)} MB`
      : `${(bytes / 1024 ** 3).toFixed(1)} GB`;

const NAME = /^tasker-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)Z(-before-restore)?\.zip$/;
export const isBackupName = (name: string): boolean => NAME.test(name);
/** One of the regular ones, of which only so many are kept. */
export const isRegular = (name: string): boolean => NAME.exec(name)?.[5] === undefined && isBackupName(name);
export const backupName = (at: Date, suffix = ''): string => `tasker-${at.toISOString().slice(0, 19).replace(/:/g, '-')}Z${suffix}.zip`;
export const backupTime = (name: string): Date | null => {
  const m = NAME.exec(name);
  return m ? new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : null;
};
