import type { BackupAdmin, BackupChannel, BackupFiles, BackupTarget, Schedule } from '@shared/backup.js';
import type { z } from 'zod';
import type { Preview } from '@shared/links.js';
import type { AiAdmin, aiGroupBody, aiPersonPatch, aiProviderBody, aiProviderPatch, AiBody, AiLine, AiModel, aiModelsBody, AiState, AiUsage } from '@shared/ai.js';
import { FILE } from './file.js';
import type {
  ProjectAccess,
  SharedNote,
  ShareInfo,
  ShareLevel,
  ShareRole,
  BulkAction,
  BulkItem,
  CodecksRefsResult,
  CodecksSummary,
  GraphLayout,
  Kind,
  Step,
  Stub,
  Undoable,
} from '@shared/api.js';
import type { LogEntry } from '@shared/burnup.js';
import type { Github, GithubAdmin, GithubCode, GithubLinkBody, GithubRepo, GithubRestoreBody, GithubWhen } from '@shared/github.js';
import type { ServerHealth } from '@shared/health.js';
import type { AddonPresence } from '@shared/events.js';
import type { ChangelogData } from '@shared/changelog.js';
import type { CanvasBody, CanvasRow } from '@shared/canvas.js';
import { CLIENT_HEADER } from '@shared/events.js';
import type { Profile } from '@shared/profile.js';
import type { Data, Mark, Milestone, Task } from '@shared/model.js';
import type { RefStub } from '@shared/refs.js';
import type { StoredText, StrayFile, SwappedText } from '@shared/sealedFields.js';
import { bringTexts, crossings } from './crossing.js';
import { fixFiles, sealUpload } from './sealedFiles.js';
import { tx } from '@shared/i18n/index.js';
import { sealer } from './sealer.js';

/**
 * Jeder Tab bekommt eine eigene Kennung und schickt sie bei jeder Anfrage mit.
 * Der Änderungs-Strom trägt sie zurück, sodass ein Tab seinen eigenen Hall
 * erkennt und übergeht.
 */
export const CLIENT_ID = Math.random().toString(36).slice(2, 10);

export type Account = { id: string; email: string; name: string; avatar: string; admin: boolean; owner: boolean; /** The desktop app runs the server for one person: no sign-in and nobody to share with. */ local?: boolean };

/** An account elsewhere to sign in with; the names stand in `login.with.*`. */
export type Provider = 'google' | 'github' | 'microsoft';

/** How people get in, as the administrator sets it. */
export type ServerInfo = { signup: boolean; providers: { provider: Provider; clientId: string; hasSecret: boolean }[] };

/** Where else one can sign in from, with the address there. */
export type Connections = { connected: { provider: Provider; email: string; /** Whether there is one to take over. */ picture: boolean }[]; available: Provider[]; password: boolean };

/** Signed in there, but not connected to an account here yet. `taken`: one here has the same email. */
export type PendingSignIn = { provider: Provider; email: string; taken: boolean };

/** Somebody with an account here, as the administrator sees them. */
export type Person = Account & { createdAt: string; lastSeenAt: string | null; projects: number; providers: Provider[] };

/** Ein Zugangs-Token für den MCP-Endpunkt – ohne das Token selbst. */
export type ApiToken = { id: string; name: string; hint: string; createdAt: string; lastUsedAt: string | null };

export type Scene = { elements: unknown[]; files?: Record<string, unknown> };

export type DrawingMeta = {
  id: string;
  version: number;
  /** Genau eins von beiden ist gesetzt. */
  taskId: string | null;
  milestoneId: string | null;
  name: string;
  order: number;
  updatedAt: string;
  /** Liegt ein Bild für Godot vor? Sonst zeichnet die Web-App es nach (`previews.ts`). */
  preview: boolean;
};

export type Drawing = DrawingMeta & { scene: Scene };

/** Wem eine Zeichnung gehört – einer Aufgabe oder einem Milestone. */
export type DrawingOwner = { kind: 'task' | 'milestone'; id: string };

const OWNER_KEY = { task: 'taskId', milestone: 'milestoneId' } as const;

/** Die Zeichnungen eines Besitzers aus den Namen im Startpaket. */
export const drawingsOf = (metas: DrawingMeta[] | undefined, ownerId: string): DrawingMeta[] =>
  (metas ?? []).filter((d) => (d.taskId ?? d.milestoneId) === ownerId);

export type Bootstrap = Data & {
  stubs: Stub[];
  refStubs: RefStub[];
  archiveCounts: Record<string, number>;
  /** Nur die Namen – die Szenen holt der Editor einzeln. */
  drawings: DrawingMeta[];
  /** Burnup-Protokoll je aktivem Milestone; den heutigen Stand rechnet der Client selbst. */
  milestoneLog: Record<string, LogEntry[]>;
  /** Welche Editor-Addons (Godot) gerade verbunden sind. */
  addons?: AddonPresence[];
  /** Pictures and files that do not have the key of their project yet. */
  strays?: StrayFile[];
  /** Whether there is a live server: notes are edited together, and changes come from there. */
  /** `null` as long as no administrator has set it up. */
  ai?: AiState;
  /** `null`: no Dwell server is set up. */
  dwell?: DwellState | null;
  live?: boolean;
  /** What one may do in each project. */
  access: Record<string, ProjectAccess>;
  /** Pages others shared alone, without their project. */
  sharedNotes: SharedNote[];
  /** Own projects and pages that others may open. */
  shared: string[];
};

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Bei 409: der Stand, den der Server inzwischen hat. */
    readonly current?: unknown,
    /** What the server says besides the message. */
    readonly more?: { ask?: string; reconnect?: boolean },
  ) {
    super(message);
  }
}

/** The server itself has not answered: no connection, or something in between speaks for it. As in `Outbox.run`. */
export const unanswered = (e: unknown): boolean => {
  const status = (e as Partial<ApiError> | null)?.status ?? 0;
  return status < 300 || status >= 502;
};

/** What is still on its way may be about the same things: it goes first. Set by the store. */
let ahead: () => Promise<void> = async () => {};
export const goesFirst = (fn: typeof ahead): void => void (ahead = fn);
const once = (key?: string): { headers?: Record<string, string> } => (key ? { headers: { 'idempotency-key': key } } : {});

export async function request<T>(path: string, init?: RequestInit, before?: (body: unknown) => Promise<void>): Promise<T> {
  if ((init?.method ?? 'GET') !== 'GET' && !init?.headers) await ahead();
  // Bei FormData setzt der Browser den Inhaltstyp selbst – samt Grenze zwischen
  // den Teilen. Schreibt man ihn hier hin, fehlt sie und der Server versteht nichts.
  const form = init?.body instanceof FormData;
  let sent = init?.body;
  if (typeof sent === 'string' && sealer.any) {
    const fields = JSON.parse(sent) as Record<string, unknown>;
    const moves = crossings(path, fields);
    if (moves.size) sent = JSON.stringify({ ...fields, moving: await bringTexts(moves) });
  }
  const res = await fetch(path, {
    ...init,
    ...(typeof sent === 'string' ? { body: await sealer.seal(path, sent) } : {}),
    headers: {
      ...(form ? {} : { 'content-type': 'application/json' }),
      [CLIENT_HEADER]: CLIENT_ID,
      ...init?.headers,
    },
  }).catch((e: unknown) => {
    // The browser's own words ("Failed to fetch") say nothing to people.
    throw e instanceof TypeError ? new ApiError(tx('app.noConnection'), 0) : e;
  });
  const raw = await res.text().catch(() => '');
  let body: { error?: string; current?: unknown; ask?: string; reconnect?: boolean } | null = null;
  try {
    body = JSON.parse(raw);
  } catch {
    // For example a page of the proxy; the status says enough.
  }
  const concerns = sealer.concerns(raw);
  if (concerns) sealer.learn(body);
  await before?.(body);
  if (concerns) body = await sealer.open(body);
  if (!res.ok) throw new ApiError(body?.error ?? `HTTP ${res.status}`, res.status, body?.current, body ?? undefined);
  return body as T;
}

/** Asks the AI. `onText` gets the answer piece by piece; `cut`: it became too long and stops in the middle. */
export async function askAi(body: AiBody, onText: (piece: string) => void, signal: AbortSignal): Promise<{ cut: boolean }> {
  const res = await fetch('/api/ai', { method: 'POST', signal, body: JSON.stringify(body), headers: { 'content-type': 'application/json', [CLIENT_HEADER]: CLIENT_ID } });
  if (!res.ok || !res.body) {
    if (res.status === 429) aiLeft?.(0);
    throw new ApiError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${res.status}`, res.status);
  }
  const left = res.headers.get('x-ai-left');
  if (left) aiLeft?.(Number(left));
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let rest = ''; ; ) {
    const { value, done } = await reader.read();
    const lines = (rest + (value ?? '')).split('\n');
    rest = lines.pop() ?? '';
    for (const l of lines) {
      const line = JSON.parse(l) as AiLine;
      if ('error' in line) throw new ApiError(line.error, 502);
      if ('done' in line) return { cut: line.cut };
      onText(line.text);
    }
    if (done) throw new ApiError(tx('ai.brokeOff'), 0);
  }
}
let aiLeft: ((left: number) => void) | null = null;
/** Gets how many prompts are left today. */
export const onAiLeft = (fn: typeof aiLeft): void => void (aiLeft = fn);

const post = <T>(path: string, body?: unknown, key?: string): Promise<T> =>
  request<T>(path, { method: 'POST', ...once(key), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

export type ArchiveEntry = {
  kind: 'task' | 'milestone';
  id: string;
  projectId: string;
  title: string;
  archivedAt: string;
  parentTitle: string | null;
  milestoneTitle: string | null;
};

/** Eine Seite des Archivs samt Unterbaum – für Aufklappen und Inspektor. */
export type ArchivePage = {
  total: number;
  entries: ArchiveEntry[];
  tasks: Task[];
  milestones: Milestone[];
};

export type TrashEntry = {
  id: string;
  kind: string;
  title: string;
  projectId: string | null;
  deletedAt: string;
  taskCount: number;
  noteCount: number;
  where: string;
  drawingCount: number;
  milestoneCount: number;
  color: string | null;
  /** Nur bei einem Bild: darüber holt die Ansicht die Vorschau. */
  imageId: string | null;
  /** The ids of what comes back with it. */
  holds: string[];
};

export type TrashList = { days: number; entries: TrashEntry[] };

/** Das Ergebnis eines endgültigen Löschens; `images` fällt nicht unter „Rückgängig“. */
export type Purged = Undoable & { images: number };

/** Somebody who can open a project, as others there see them. */
export type ProjectPerson = { id: string; name: string; avatar: string };

export type FileMeta = { id: string; name: string; mime: string; size: number; url: string };

export type ImageMeta = {
  id: string;
  projectId: string | null;
  /** Der Ordner der Galerie; `null` heißt: ganz oben. */
  folderId: string | null;
  name: string;
  mime: string;
  width: number;
  height: number;
  size: number;
  createdAt: string;
  deletedAt: string | null;
};

/** Wo ein Bild steckt, getrennt nach dem Zustand des Umgebenden. */
export type ImageUse = {
  /** Projekt und Markierung: dort ist es die Vorgabe für Titelbilder. */
  kind: 'task' | 'milestone' | 'project' | 'mark' | 'note';
  id: string;
  title: string;
};
export type ImageUsage = { live: ImageUse[]; archived: ImageUse[]; trashed: ImageUse[] };

/** Ein Bild in der Galerie: Angaben plus Verwendungen, nie die Bytes. */
export type ImageEntry = ImageMeta & { usage: ImageUsage | null };

/** Ein Ordner der Galerie – sie liegen ineinander und gehören einem Projekt. */
export type ImageFolder = {
  id: string;
  projectId: string | null;
  parentId: string | null;
  name: string;
  createdAt: string;
};

/** Was hochgeladen wird – im Browser bereits verkleinert und als WebP. */
export type ImageUpload = {
  blob: Blob;
  thumb: Blob;
  width: number;
  height: number;
  name: string;
  projectId: string | null;
  /** Der Ordner, in dem die Galerie gerade steht. */
  folderId?: string | null;
};

/** Die Adresse eines Bildes. Der Hash im Pfad macht sie für immer gültig. */
export const imageUrl = (id: string, size: 'gross' | 'klein' = 'gross'): string =>
  `/api/bilder/${id}${size === 'klein' ? '?v=klein' : ''}`;

/** So steht ein Bild in einer Beschreibung – gewöhnliches Markdown. */
export const imageMarkdown = (m: { id: string; name: string }): string =>
  `![${m.name.replace(/[[\]]/g, '')}](${imageUrl(m.id)})`;

/**
 * The server cannot search in sealed titles, so the search happens here.
 * shortcut: brings the whole archive for every search, keep it for a moment if archives of thousands get slow.
 */
async function searchArchive(text: string, o: { projectId?: string; offset?: number }): Promise<ArchivePage> {
  const all: ArchivePage = { total: 0, entries: [], tasks: [], milestones: [] };
  let page: ArchivePage;
  do {
    page = await api.archivePage({ ...(o.projectId ? { projectId: o.projectId } : {}), offset: all.entries.length, limit: 200 });
    all.entries.push(...page.entries);
    all.tasks.push(...page.tasks);
    all.milestones.push(...page.milestones);
  } while (page.entries.length && all.entries.length < page.total);
  const found = all.entries.filter((e) => e.title.toLowerCase().includes(text.toLowerCase()));
  return { ...all, total: found.length, entries: found.slice(o.offset ?? 0, (o.offset ?? 0) + 50) };
}

export type { Settings } from '@shared/model.js';
import type { AgentSettings, Cap } from '@shared/agents.js';
import type { DwellAdmin, DwellState } from '@shared/dwell.js';
import type { Settings } from '@shared/model.js';

export const api = {
  me: () => request<{ account: Account | null }>('/api/me'),

  login: (email: string, password: string, keepSignedIn: boolean) =>
    post<{ account: Account }>('/api/login', { email, password, keepSignedIn }),

  signupOpen: () => request<{ open: boolean; setup: boolean; providers: Provider[]; pending: PendingSignIn | null }>('/api/signup'),
  connectPending: (email: string, password: string, keepSignedIn: boolean) =>
    post<{ account: Account }>('/api/oauth/connect', { email, password, keepSignedIn }),
  createPending: () => post<{ account: Account }>('/api/oauth/create', {}),
  cancelPending: () => post<{ ok: true }>('/api/oauth/cancel', {}),

  signUp: (input: { email: string; name: string; password: string }) =>
    post<{ account: Account }>('/api/signup', input),

  /** Sets a new password with the link from the administrator. */
  resetPassword: (token: string, password: string) => post<{ ok: true }>('/api/reset', { token, password }),

  users: () => request<{ users: Person[] }>('/api/users'),

  profile: () => request<Profile>(`/api/profile?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone ?? '')}`),
  connections: () => request<Connections>('/api/connections'),
  disconnect: (p: Provider) => request<Connections>(`/api/connections/${p}`, { method: 'DELETE' }),
  createUser: (email: string) => post<{ id: string; token: string }>('/api/users', { email }),
  setAdmin: (id: string, admin: boolean) =>
    request<{ ok: true }>(`/api/users/${id}`, { method: 'PATCH', body: JSON.stringify({ admin }) }),
  handOver: (id: string, password: string) => post<{ ok: true }>('/api/server/owner', { id, password }),
  removeUser: (id: string) => request<{ ok: true }>(`/api/users/${id}`, { method: 'DELETE' }),
  server: () => request<ServerInfo>('/api/server'),
  updateServer: (patch: { signup?: boolean; provider?: { name: Provider; clientId: string; clientSecret?: string; origin: string } }) =>
    request<ServerInfo>('/api/server', { method: 'PATCH', body: JSON.stringify(patch) }),
  serverHealth: () => request<ServerHealth>('/api/admin/health'),
  /* Backups, for administrators. */
  backup: () => request<BackupAdmin>('/api/admin/backup'),
  setBackupSchedule: (s: Schedule) => request<BackupAdmin>('/api/admin/backup/schedule', { method: 'PUT', body: JSON.stringify(s) }),
  /** Adds one without an `id`. A secret that is left out stays. */
  saveBackupItem: (list: 'targets' | 'channels', id: string | null, x: Omit<BackupTarget | BackupChannel, 'id' | 'secrets' | 'error'>) =>
    request<BackupAdmin>(`/api/admin/backup/${list}${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify(x) }),
  removeBackupItem: (list: 'targets' | 'channels', id: string) => request<BackupAdmin>(`/api/admin/backup/${list}/${id}`, { method: 'DELETE' }),
  testBackupItem: (list: 'targets' | 'channels', id: string) => post<{ error: string | null; overview: BackupAdmin }>(`/api/admin/backup/${list}/${id}/test`, {}),
  runBackup: () => post<BackupAdmin>('/api/admin/backup/run', {}),
  backupFiles: () => request<{ places: BackupFiles }>('/api/admin/backup/files'),
  uploadBackup: (file: File) => request<{ size: number }>('/api/admin/backup/upload', { method: 'POST', body: file, headers: { 'content-type': 'application/zip' } }),
  restoreBackup: (target: string, name: string, password: string) => post<BackupAdmin>('/api/admin/backup/restore', { target, name, password }),
  /* The AI, for administrators. */
  dwellToken: () => request<{ token: string | null }>('/api/dwell/token'),
  answerDwell: (a: { agreed?: boolean; feedbackAsked?: true }) => request<DwellState | null>('/api/dwell', { method: 'PATCH', body: JSON.stringify(a) }),
  dwellAdmin: () => request<DwellAdmin>('/api/admin/dwell'),
  setDwell: (patch: Partial<Omit<DwellAdmin, 'hasSignKey'>> & { signKey?: string | null }) => request<DwellAdmin>('/api/admin/dwell', { method: 'PATCH', body: JSON.stringify(patch) }),

  preview: (url: string) => request<{ preview: Preview | null }>(`/api/preview?url=${encodeURIComponent(url)}`),
  icons: (q: string, colorful: boolean) => request<{ icons: { name: string; svg: string }[] }>(`/api/icons?q=${encodeURIComponent(q)}&colorful=${colorful ? 1 : 0}`),
  /** The bytes behind an address, fetched by the server. */
  pictureAt: async (url: string): Promise<Blob> => {
    const res = await fetch(`/api/picture?url=${encodeURIComponent(url)}`);
    if (!res.ok) throw new ApiError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? res.statusText, res.status);
    return res.blob();
  },
  ai: () => request<AiAdmin>('/api/admin/ai'),
  setAi: (on: boolean) => request<AiAdmin>('/api/admin/ai', { method: 'PATCH', body: JSON.stringify({ on }) }),
  addAiProvider: (p: z.input<typeof aiProviderBody>) => post<AiAdmin>('/api/admin/ai/providers', p),
  changeAiProvider: (id: string, p: z.input<typeof aiProviderPatch>) => request<AiAdmin>(`/api/admin/ai/providers/${id}`, { method: 'PATCH', body: JSON.stringify(p) }),
  orderAiProviders: (ids: string[]) => request<AiAdmin>('/api/admin/ai/providers/order', { method: 'PUT', body: JSON.stringify({ ids }) }),
  removeAiProvider: (id: string) => request<AiAdmin>(`/api/admin/ai/providers/${id}`, { method: 'DELETE' }),
  aiUsage: (days: number) => request<{ people: AiUsage }>(`/api/admin/ai/usage?days=${days}`),
  aiModels: (b: z.input<typeof aiModelsBody>) => post<{ models: AiModel[] }>('/api/admin/ai/models', b),
  testAiProvider: (id: string) => post<{ ok: boolean; text: string }>(`/api/admin/ai/providers/${id}/test`),
  addAiGroup: (g: z.input<typeof aiGroupBody>) => post<AiAdmin>('/api/admin/ai/groups', g),
  changeAiGroup: (id: string, g: z.input<typeof aiGroupBody>) => request<AiAdmin>(`/api/admin/ai/groups/${id}`, { method: 'PATCH', body: JSON.stringify(g) }),
  removeAiGroup: (id: string) => request<AiAdmin>(`/api/admin/ai/groups/${id}`, { method: 'DELETE' }),
  changeAiPerson: (id: string, p: z.input<typeof aiPersonPatch>) => request<AiAdmin>(`/api/admin/ai/people/${id}`, { method: 'PATCH', body: JSON.stringify(p) }),

  createResetToken: (userId: string) => post<{ token: string }>(`/api/users/${userId}/reset`),

  logout: () => post<{ ok: true }>('/api/logout'),

  uploadPicture: (picture: Blob) => request<{ account: Account }>('/api/account/picture', { method: 'PUT', headers: { 'content-type': picture.type }, body: picture }),
  takePicture: (from: Provider) => post<{ account: Account }>(`/api/account/picture/${from}`, {}),
  updateAccount: (patch: { name?: string; avatar?: string }) =>
    request<{ account: Account }>('/api/account', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  changePassword: (current: string, next: string) =>
    post<{ ok: true }>('/api/password', { current, next }),

  createToken: (name: string, access: Cap[] | null) => post<ApiToken & { token: string }>('/api/tokens', { name, access }),

  /* What the agents behind the tokens may do. */
  agents: () => request<AgentSettings>('/api/agents'),
  setAgentDefault: (caps: Cap[]) => request<AgentSettings>('/api/agents', { method: 'PATCH', body: JSON.stringify({ default: caps }) }),
  changeAgent: (id: string, patch: { access?: Cap[] | null; mayCreateProjects?: boolean; grants?: Record<string, Cap[] | null> }) =>
    request<AgentSettings>(`/api/agents/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  decideAgent: (id: string, d: { approve: boolean; projectId?: string; caps?: Cap[] }) => post<AgentSettings>(`/api/agents/requests/${id}`, d),

  revokeToken: (id: string) => request<{ ok: true }>(`/api/tokens/${id}`, { method: 'DELETE' }),

  status: () => request<{ database: string; boots: number; firstBootAt: string }>('/api/status'),

  /** Brings the keys to encrypted projects along. They open what comes with them. */
  bootstrap: (file = FILE) =>
    request<Bootstrap>(`/api/bootstrap${file ? `?file=${file}` : ''}`, undefined, async (body) => {
      const boot = body as { keys?: Record<string, string> } | null;
      await sealer.takeKeys(boot?.keys ?? {});
      if (boot) delete boot.keys;
    }),

  share: (id: string) => request<ShareInfo>(`/api/share/${id}`),

  setShareLink: (id: string, level: ShareLevel, role: ShareRole, subs?: string[]) =>
    request<ShareInfo>(`/api/share/${id}`, { method: 'PUT', body: JSON.stringify({ level, role, subs }) }),

  /** Adds somebody, or changes what they may do. */
  sharePerson: (id: string, email: string, role: ShareRole) => post<ShareInfo>(`/api/share/${id}/people`, { email, role }),

  unsharePerson: (id: string, userId: string) => request<ShareInfo>(`/api/share/${id}/people/${userId}`, { method: 'DELETE' }),

  /** Private again: the link and everybody listed go. */
  unshare: (id: string) => request<ShareInfo>(`/api/share/${id}`, { method: 'DELETE' }),

  /** Milestones und Aufgaben eines Releases samt Archiviertem – die Grundlage des Changelogs. */
  changelog: (releaseId: string) => request<ChangelogData>(`/api/changelog/${releaseId}`),

  create: <T>(kind: Kind, input: Record<string, unknown>, key?: string) => post<T>(`/api/kind/${kind}`, input, key),

  patch: <T>(kind: Kind, id: string, version: number, changes: Record<string, unknown>, key?: string) =>
    request<T>(`/api/kind/${kind}/${id}`, {
      method: 'PATCH',
      ...once(key),
      body: JSON.stringify({ version, changes }),
    }),

  remove: (kind: Kind, id: string) =>
    request<{ trashId: string }>(`/api/kind/${kind}/${id}`, { method: 'DELETE' }),

  archive: <T>(kind: 'task' | 'milestone', id: string) => post<T>(`/api/kind/${kind}/${id}/archive`),

  restore: <T>(kind: 'task' | 'milestone', id: string) =>
    post<T & { moved?: true }>(`/api/kind/${kind}/${id}/restore`),

  putEncryption: (project: string, body: { hold: string | null; key: string | null; texts: SwappedText[] }) =>
    request<{ ok: true }>(`/api/encryption/${project}`, { method: 'PUT', body: JSON.stringify(body) }),

  /** Gives pictures and files the key their project has now. */
  fixFiles: (files: StrayFile[], left: (n: number) => void) =>
    fixFiles(
      {
        get: async (url) => {
          const res = await fetch(url, { cache: 'no-store' });
          if (!res.ok) throw new ApiError(`HTTP ${res.status}`, res.status);
          return res.blob();
        },
        put: (path, form) => request(path, { method: 'PUT', body: form }),
      },
      files,
      left,
    ),

  /** All stored texts of tasks and milestones, or of a project, to bring them along into the projects `to`. */
  texts: (ids: string[], to: string[]) => post<{ hold: string | null; texts: StoredText[]; marks: Mark[] }>('/api/texts', { ids, to }),

  move: <T>(id: string, version: number, target: Record<string, unknown>) =>
    post<T>('/api/move', { id, version, ...target }),

  duplicate: (id: string, title?: string) => post<{ id: string }>('/api/duplicate', { id, ...(title === undefined ? {} : { title }) }),

  /** „In Milestone umwandeln“ – gibt den neuen Milestone und die Rücknahme zurück. */
  convert: (id: string, version: number) =>
    post<{ id: string; count: number; undo: Step[] }>('/api/convert', { id, version }),
  /** „In Task umwandeln“ – gibt den neuen Task und die Rücknahme zurück. */
  convertMilestone: (id: string, version: number) =>
    post<{ id: string; count: number; undo: Step[] }>('/api/convert-milestone', { id, version }),

  /**
   * Checkboxen der Beschreibung zu Unteraufgaben – ohne `items` alle offenen;
   * mit `headings` die Abschnitte unter diesen Überschriften.
   */
  checklist: (id: string, version: number, items?: number[], headings?: number[]) =>
    post<Undoable>('/api/checklist', {
      id,
      version,
      ...(items ? { items } : {}),
      ...(headings ? { headings } : {}),
    }),

  bulk: async (items: BulkItem[], action: BulkAction, key?: string): Promise<Undoable> => {
    const groups = new Map<string | null, BulkItem[]>();
    for (const i of items) {
      const project = action.type === 'tag' ? sealer.projectOf(i.id) : null;
      groups.set(project, [...(groups.get(project) ?? []), i]);
    }
    // Every encrypted project seals a label with its own key, so each needs its own request.
    const all: Undoable = { count: 0, undo: [] };
    for (const [project, some] of groups) {
      const r = await post<Undoable>('/api/bulk', { items: some, action }, key && project ? `${key}-${project}` : key);
      all.count += r.count;
      all.undo.unshift(...r.undo);
    }
    return all;
  },

  steps: (steps: Step[], key?: string) => post<Undoable>('/api/steps', { steps }, key),

  /** Die Gliederung des Designbuchs als Ganzes – gerechnet mit `shared/design.ts`. */
  outline: (projectId: string, rows: { id: string; level: number }[]) =>
    post<Undoable>('/api/design/gliederung', { projectId, rows }),
  /** Verlauf eines Abschnitts, auf Wunsch erst ab `since` (ISO-Zeitpunkt). */
  sectionLog: (id: string, since: string | null) =>
    request<{ entries: { at: string; kind: 'desc' | 'maturity' | 'title'; before: string; after: string }[] }>(
      `/api/design/verlauf/${encodeURIComponent(id)}${since ? `?since=${encodeURIComponent(since)}` : ''}`,
    ),
  /** Wie viele Änderungen im Designbuch seit `since`, und wann die letzte war. */
  designStand: (projectId: string, since: string | null) =>
    request<{ count: number; last: string | null; sections: Record<string, string> }>(
      `/api/design/stand/${encodeURIComponent(projectId)}${since ? `?since=${encodeURIComponent(since)}` : ''}`,
    ),

  /** Das verbundene Godot bitten, eine Aufgabe zu verfeinern. */
  refineInGodot: (taskId: string, prompt?: string) =>
    post<{ requestId: string }>('/api/godot/refine', { taskId, mode: 'rewrite', ...(prompt ? { prompt } : {}) }),

  importCodecks: (csv: string, dryRun: boolean) =>
    post<CodecksSummary>('/api/import/codecks', { csv, dryRun }),

  convertCodecksRefs: (csvs: string[], dryRun: boolean) =>
    post<CodecksRefsResult>('/api/import/codecks-refs', { csvs, dryRun }),

  archivePage: async (params: { q?: string; projectId?: string; offset?: number; limit?: number }): Promise<ArchivePage> => {
    if (params.q && sealer.any) return searchArchive(params.q, params);
    const q = new URLSearchParams();
    if (params.limit) q.set('limit', String(params.limit));
    if (params.offset) q.set('offset', String(params.offset));
    if (params.q) q.set('q', params.q);
    if (params.projectId) q.set('projectId', params.projectId);
    if (FILE) q.set('file', FILE);
    return request<ArchivePage>(`/api/archive?${q}`);
  },

  github: () => request<Github>('/api/github'),
  githubStartCode: () => post<Github & { code: GithubCode }>('/api/github/device', {}),
  githubPollCode: () => post<Github & { waiting: boolean }>('/api/github/device/poll', {}),
  githubLink: (project: string, body: GithubLinkBody) => request<Github & { key: string | null }>(`/api/github/projects/${project}`, { method: 'PUT', body: JSON.stringify(body) }),
  githubSend: (project: string, replace = false) => post<Github>(`/api/github/projects/${project}/sync`, { replace }),
  githubAnswer: (project: string, answers: Record<string, 'mine' | 'theirs'>) => post<Github>(`/api/github/projects/${project}/answers`, { answers }),
  githubWhen: (project: string, when: GithubWhen) => request<Github>(`/api/github/projects/${project}`, { method: 'PATCH', body: JSON.stringify({ when }) }),
  githubStop: (project: string) => request<Github>(`/api/github/projects/${project}`, { method: 'DELETE' }),
  githubKey: (project: string) => request<Github & { key: string | null }>(`/api/github/projects/${project}/key`),
  /** Now a readable copy may be replaced by the encrypted one. */
  githubKeySaved: (project: string) => post<Github>(`/api/github/projects/${project}/key-saved`),
  githubRepos: () => request<Github & { repos: GithubRepo[] }>('/api/github/repos'),
  githubRestore: (body: GithubRestoreBody) => post<Github>('/api/github/restore', body),
  githubForgetRestore: () => request<Github>('/api/github/restore', { method: 'DELETE' }),
  githubDisconnect: () => request<Github>('/api/github/account', { method: 'DELETE' }),
  githubAdmin: () => request<GithubAdmin>('/api/admin/github'),
  turnGithub: (on: boolean) => request<GithubAdmin>('/api/admin/github', { method: 'PUT', body: JSON.stringify({ on }) }),

  trash: () => request<TrashList>('/api/trash'),

  restoreTrash: (id: string, key?: string) =>
    post<{ restored: number; kind: string; id: string; label: string }>(`/api/trash/${id}/restore`, undefined, key),

  /** `images` zählt, wie viele Bilder dabei endgültig fielen – die kommen nicht zurück. */
  purgeTrash: (id: string) => request<Purged>(`/api/trash/${id}`, { method: 'DELETE' }),

  /** „Papierkorb leeren“ – nur was die Ansicht gerade zeigt. */
  emptyTrash: (ids: string[], key?: string) => post<Purged>('/api/trash/purge', { ids }, key),

  canvas: (noteId: string) => request<{ items: CanvasRow[] }>(`/api/canvas/${noteId}`),
  changeCanvas: (noteId: string, body: CanvasBody) => post<{ ok: true }>(`/api/canvas/${noteId}`, body),

  drawings: (owner: DrawingOwner) =>
    request<{ drawings: Drawing[] }>(`/api/drawings?${OWNER_KEY[owner.kind]}=${encodeURIComponent(owner.id)}`),

  addDrawing: (owner: DrawingOwner, name?: string) =>
    post<Drawing>('/api/drawings', { [OWNER_KEY[owner.kind]]: owner.id, ...(name ? { name } : {}) }),

  saveDrawing: (id: string, version: number, changes: { name?: string; scene?: Scene; svg?: string }) =>
    request<Drawing>(`/api/drawings/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ version, changes }),
    }),

  deleteDrawing: (id: string) => request<Undoable>(`/api/drawings/${id}`, { method: 'DELETE' }),

  images: () => request<{ images: ImageEntry[]; folders: ImageFolder[] }>(`/api/bilder${FILE ? `?file=${FILE}` : ''}`),

  people: (projectId: string) => request<{ people: ProjectPerson[] }>(`/api/people/${projectId}`),

  addFile: async (projectId: string, file: File) => {
    const form = new FormData();
    form.append('projectId', projectId);
    const sealed = await sealUpload(projectId, file.name, file);
    if (sealed) {
      form.append('name', sealed.name);
      // The server delivers by it: a video plays, everything else is a download.
      form.append('ext', /\.([a-z0-9]{1,8})$/.exec(file.name.toLowerCase())?.[1] ?? 'bin');
    }
    form.append('file', sealed?.blobs[0] ?? file, sealed ? 'x' : file.name);
    return request<FileMeta>('/api/files', { method: 'POST', body: form });
  },

  /**
   * Das Bild ist beim Hochladen schon fertig – verkleinert und als WebP. Hier
   * geht deshalb `FormData` raus und kein JSON; den Inhaltstyp setzt der
   * Browser selbst, samt Grenze zwischen den Teilen.
   */
  addImage: async (p: ImageUpload) => {
    const form = new FormData();
    const sealed = await sealUpload(p.projectId, p.name, p.blob, p.thumb);
    form.append('bild', sealed?.blobs[0] ?? p.blob, sealed ? 'x' : p.name);
    form.append('vorschau', sealed?.blobs[1] ?? p.thumb, 'vorschau.webp');
    form.append('name', sealed?.name ?? p.name);
    if (sealed) form.append('hash', sealed.hash);
    form.append('breite', String(p.width));
    form.append('hoehe', String(p.height));
    if (p.projectId) form.append('projekt', p.projectId);
    if (p.folderId) form.append('ordner', p.folderId);
    return request<ImageMeta>('/api/bilder', { method: 'POST', body: form });
  },

  /** Löschen heißt Papierkorb – der Platz wird erst beim Leeren frei. */
  trashImage: (id: string) =>
    post<ImageMeta & { trashId: string }>(`/api/bilder/${id}/loeschen`),

  restoreImage: (id: string) => post<ImageMeta>(`/api/bilder/${id}/zurueck`),

  /* --------------------------------------------- Ordner der Galerie */

  addFolder: (p: { projectId: string | null; parentId: string | null; name: string }) =>
    post<ImageFolder>('/api/bildordner', p),

  patchFolder: (id: string, changes: { name?: string; parentId?: string | null }) =>
    request<ImageFolder>(`/api/bildordner/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(changes),
    }),

  /**
   * Ohne `withContents` rückt der Inhalt eine Ebene höher; mit ihm wandern die
   * Bilder des ganzen Astes in den Papierkorb.
   */
  deleteFolder: (id: string, withContents = false) =>
    request<{ images: number }>(
      `/api/bildordner/${id}${withContents ? '?inhalt=weg' : ''}`,
      { method: 'DELETE' },
    ),

  sortIntoFolder: (ids: string[], folderId: string | null) =>
    // In den Ordner eines anderen Projekts wird kopiert, nicht verschoben.
    post<{ moved: number; copied: number }>('/api/bildordner/einsortieren', { ids, folderId }),

  settings: () => request<Settings>('/api/settings'),

  /** Die Positionen je Ausgangspunkt – ID des Tasks oder Milestones. */
  graph: (id: string) => request<GraphLayout>(`/api/graph/${id}`),

  putGraph: (id: string, layout: GraphLayout) =>
    request<GraphLayout>(`/api/graph/${id}`, { method: 'PUT', body: JSON.stringify(layout) }),

  putSettings: (patch: Partial<Settings>) =>
    request<Settings>('/api/settings', { method: 'PATCH', body: JSON.stringify(patch) }),
};
