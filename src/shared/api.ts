import { z } from 'zod';
import { CATALOG_COLUMN_TYPES, FONTS, MATURITY, MILESTONE_STATUS, NOTE_JOBS, NOTE_TYPES, PROJECT_MODES, TASK_STATUS } from './model.js';
import { sealedFor } from './sealed.js';
import { FIELDS, type TextKind } from './sealedFields.js';
import { tx } from './i18n/index.js';

/** Was der Client anlegen und ändern darf – die Grenze zwischen außen und innen. */

const id = z.string().min(1).max(64);
/** Text up to a length. Sealed it is longer: up to four times, plus what it refers to. */
export const text = (max: number, min = 0) =>
  z
    .string()
    .min(min)
    .refine((s) => s.length <= max || (s.length <= max * 6 + 200 && sealedFor(s) !== null), { message: tx('api.textTooLong', max) })
    .meta({ maxLength: max });
const title = text(500);
const desc = text(200_000);
const prio = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
const tag = text(60, 1);
const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, tx('api.dateMustBeYyyyMm'))
  .nullable();

export const KINDS = [
  'project',
  'mark',
  'group',
  'release',
  'stage',
  'heading',
  'milestone',
  'task',
  'pillar',
  'term',
  'catalog',
  'note',
] as const;
export type Kind = (typeof KINDS)[number];
export const kindSchema = z.enum(KINDS);

/** What the ids of a kind start with. */
export const ID_PREFIX = {
  project: 'p',
  mark: 'k',
  group: 'g',
  release: 'r',
  stage: 's',
  heading: 'h',
  milestone: 'm',
  task: 't',
  pillar: 'v',
  term: 'w',
  catalog: 'y',
  note: 'n',
} as const satisfies Record<Kind, string>;

/**
 * Eine Aufgabe von außen hereinreichen (`POST /api/intake/task`, etwa aus dem
 * Godot-Addon). Bewusst eng und `strict`: wohin die Aufgabe kommt, legt der
 * Server fest – ein Feld darüber hinaus ist ein Fehler, kein stilles Weglassen.
 */
export const intakeTask = z
  .object({
    projectId: id,
    title: text(500, 1),
    desc: desc.optional(),
    markId: id.optional(),
    /** Kategorien gibt es nicht mehr – ältere Godot-Addons schicken sie noch mit; sie wird übergangen. */
    categoryId: id.optional(),
    prio: prio.optional(),
    /** Als Unteraufgabe dieser Aufgabe – nur eine aktive Aufgabe desselben Projekts, keine Doku-Seite. */
    parentId: id.optional(),
    /** Mit Claude angelegt – dann bekommt die Aufgabe das Label `ai-created`. Vorgabe: ja. */
    aiCreated: z.boolean().optional(),
  })
  .strict();

/**
 * Was ein Zugangs-Token an Aufgaben und Milestones ändern darf (`PATCH
 * /kind/…`) – einzeln aufgezählt, damit ein neues Feld nicht von selbst
 * mitgeht. Das Godot-Addon setzt damit um, was man in der Web-App täte.
 */
export const TOKEN_PATCH_FIELDS: Partial<Record<Kind, readonly string[]>> = {
  task: ['title', 'desc', 'status', 'prio', 'markId', 'tags', 'deps'],
  milestone: ['title', 'desc', 'status', 'startDate', 'endDate', 'endAuto', 'qorder'],
};

/** Die Web-App bittet das verbundene Godot, eine Aufgabe zu verfeinern – nur Aufgabe und Modus. */
export const refineBody = z
  .object({
    taskId: id,
    mode: z.enum(['rewrite']),
    /** Was der Nutzer geändert haben will – ohne überarbeitet Claude nach eigenem Ermessen. */
    prompt: z.string().trim().max(2000).optional(),
  })
  .strict();

/** Das Addon meldet, wie es um einen Auftrag steht. */
export const refineStatusBody = z
  .object({
    requestId: z.string().min(1).max(64),
    state: z.enum(['accepted', 'working', 'done', 'failed']),
    message: z.string().max(300).optional(),
  })
  .strict();

/** One emoji, or empty. Joined emoji are longer than they look. */
const icon = text(16).describe('One emoji, or empty');

const job = z
  .enum(NOTE_JOBS)
  .describe(
    'What a text page does for its reader: links = saved links to open later, todo = a to-do list, meeting = notes whose action items become tasks, journal = one subpage per day. Empty = an ordinary page, plain = one that is never to be offered a job. See the guide, topic "pages", for how to write each',
  );

export const catalogColumns = z
  .array(z.object({ id: z.string().min(1).max(40), name: text(100), type: z.enum(CATALOG_COLUMN_TYPES) }))
  .max(40);
export const catalogRows = z
  .array(
    z.object({
      id: z.string().min(1).max(40),
      cells: z.record(z.string().max(40), z.union([text(5000), z.number(), z.null()])),
    }),
  )
  .max(2000);

export const createSchemas = {
  project: z.object({ name: title, color: z.string().max(32).optional(), icon: icon.optional(), mode: z.enum(PROJECT_MODES).optional(), noteTypes: z.enum(NOTE_TYPES).optional(), parentId: id.nullable().optional() }),
  mark: z.object({ projectId: id, emoji: text(8, 1), name: title }),
  group: z.object({ projectId: id, title }),
  // `name` ist die Versionsbezeichnung („0.4.0“). Die Kanäle bringt das neue
  // Release vom vorherigen im Projekt mit.
  release: z.object({ projectId: id, name: title.optional(), title: title.optional(), desc: desc.optional() }),
  stage: z.object({ releaseId: id, name: title }),
  // Eine Überschrift im Changelog; sie reiht sich hinten ein.
  heading: z.object({ releaseId: id, title: title.optional() }),
  milestone: z.object({
    projectId: id,
    title,
    desc: desc.optional(),
    /** Gleich einem Release zuordnen – damit steht der Milestone im Plan. */
    releaseId: id.optional(),
  }),
  // Die Schnell-Erfassung setzt schon beim Anlegen mehr als nur den Titel,
  // deshalb darf `create` dieselben Felder wie `patch` entgegennehmen.
  task: z.object({
    projectId: id,
    title: title.optional(),
    desc: desc.optional(),
    parentId: id.nullable().optional(),
    milestoneId: id.nullable().optional(),
    groupId: id.nullable().optional(),
    doc: z.boolean().optional(),
    prio: prio.optional(),
    status: z.enum(TASK_STATUS).optional(),
    markId: id.nullable().optional(),
    tags: z.array(tag).optional(),
    deps: z.array(id).optional(),
    maturity: z.enum(MATURITY).optional(),
    sectionId: id.nullable().optional(),
    pillars: z.array(id).max(5).optional(),
  }),
  pillar: z.object({ projectId: id, name: title.optional(), desc: desc.optional() }),
  term: z.object({ projectId: id, term: title.optional(), desc: desc.optional() }),
  catalog: z.object({
    projectId: id,
    name: title,
    columns: catalogColumns.optional(),
    rows: catalogRows.optional(),
  }),
  note: z.object({
    projectId: id,
    /** The page it sits under; must belong to the same project. */
    parentId: id.nullable().optional(),
    type: z.enum(['page', 'canvas']).optional().describe('canvas = an endless surface to draw on; only people draw there. It cannot be changed later'),
    job: job.optional(),
    icon: icon.optional(),
    title: title.optional(),
    desc: desc.optional(),
  }),
} satisfies Record<Kind, z.ZodType>;

export const patchSchemas = {
  // `coverImageId`: Vorgabe für das Titelbild der Karten – ID eines Galeriebildes.
  project: z
    .object({
      name: title,
      color: z.string().max(32),
      icon,
      iconImageId: id.nullable().describe('An image of this project’s gallery as its icon, by id. It goes before the emoji; null removes it'),
      order: z.number(),
      coverImageId: id.nullable(),
      // Bilder der Labels an Abschnitten des Designbuchs – immer die ganze Zuordnung.
      labelCovers: z.record(tag, id),
      mode: z.enum(PROJECT_MODES),
      noteTypes: z.enum(NOTE_TYPES).describe('What new pages are offered as: text pages, canvases or both'),
      parentId: id.nullable(),
    })
    .partial(),
  mark: z
    .object({ emoji: text(8, 1), name: title, order: z.number(), coverImageId: id.nullable() })
    .partial(),
  group: z.object({ title, order: z.number() }).partial(),
  // Archiviert wird wie beim Kanal über den Zeitpunkt – `null` holt zurück.
  release: z
    .object({ name: title, title, desc, order: z.number(), archivedAt: z.iso.datetime().nullable() })
    .partial(),
  heading: z.object({ title, order: z.number() }).partial(),
  // Abgehakt wird über den Zeitpunkt – `null` nimmt den Haken zurück.
  stage: z.object({ name: title, order: z.number(), doneAt: z.iso.datetime().nullable() }).partial(),
  milestone: z
    .object({
      title,
      desc,
      /** „In anderes Projekt“: der Milestone nimmt seine Wurzelaufgaben mit, sein Release bleibt zurück. */
      projectId: id,
      /** Nur ein Release aus dem eigenen Projekt. */
      releaseId: id.nullable(),
      status: z.enum(MILESTONE_STATUS),
      order: z.number(),
      qorder: z.number(),
      startDate: isoDay,
      endDate: isoDay,
      endAuto: z.boolean(),
      deps: z.array(id),
    })
    .partial(),
  task: z
    .object({
      title,
      desc,
      prio,
      status: z.enum(TASK_STATUS),
      order: z.number(),
      markId: id.nullable(),
      /** Titelbild der Karte – ID eines Galeriebildes. */
      coverImageId: id.nullable(),
      /** Platz in deiner Reihenfolge („Als Nächstes“, „Jetzt“). */
      playOrder: z.number().int(),
      /** Stand in „Als Nächstes“ des früheren Boards – wird nirgends mehr gesetzt. */
      upNext: z.boolean(),
      /** Die Zeile fürs Changelog; `changelogSkip` heißt: bewusst keine. */
      changelog: title,
      changelogSkip: z.boolean(),
      /** Platz in der Liste des Releases. */
      changelogOrder: z.number(),
      doc: z.boolean(),
      tags: z.array(tag),
      deps: z.array(id),
      /** Nur bei Abschnitten des Designbuchs. */
      maturity: z.enum(MATURITY),
      /** Welchen Abschnitt die Aufgabe umsetzt – `null` löst die Verknüpfung. */
      sectionId: id.nullable(),
      pillars: z.array(id).max(5),
    })
    .partial(),
  pillar: z.object({ name: title, desc, order: z.number() }).partial(),
  term: z.object({ term: title, desc }).partial(),
  catalog: z
    .object({ name: title, columns: catalogColumns, rows: catalogRows, view: z.enum(['table', 'cards']) })
    .partial(),
  note: z.object({ title, desc, icon, job, parentId: id.nullable(), order: z.number() }).partial(),
} satisfies Record<Kind, z.ZodType>;

/** Jede Änderung nennt die Version, auf der sie beruht – sonst 409. */
export const patchBody = z.object({
  version: z.number().int().positive(),
  changes: z.record(z.string(), z.unknown()),
});

/** Wohin eine Aufgabe wandert – ohne zu sagen, welche. */
export const moveTarget = z.object({
  parentId: id.nullable().optional(),
  milestoneId: id.nullable().optional(),
  groupId: id.nullable().optional(),
  /** Nur nötig, wenn das Ziel kein eigenes Projekt mitbringt (Unsortiert). */
  projectId: id.optional(),
  /** In die Dokumentation oder heraus. Fehlt das Feld, bleibt es, wie es war. */
  doc: z.boolean().optional(),
  /** Ins Release gezogen (nur lose Wurzeln); `null` löst. Fehlt das Feld, bleibt es. */
  releaseId: id.nullable().optional(),
  order: z.number().optional(),
  /** Platz unter den künftigen Geschwistern; der Server nummeriert danach neu. */
  index: z.number().int().min(0).optional(),
});

/** Codecks-Export als CSV-Text; mit `dryRun` nur zählen, was ankäme. */
export const codecksImportBody = z.object({
  csv: z.string().min(1).max(20_000_000),
  dryRun: z.boolean().optional(),
});

/** Codecks-Verweise ($3yw) in schon importierten Texten umwandeln – mit allen Exporten auf einmal. */
export const codecksRefsBody = z.object({
  csvs: z.array(z.string().min(1).max(20_000_000)).min(1).max(20),
  dryRun: z.boolean().optional(),
});

/** Ein Codecks-Verweis in einem Text und was aus ihm wird. */
export type CodecksRefChange = {
  code: string;
  /** Die Tasker-Nummer des Ziels – oder null, wenn es keins eindeutig gibt. */
  ref: number | null;
  /** Titel des Ziels in Tasker. */
  target: string | null;
  /** Ohne Ziel: Link auf die Karte in Codecks. */
  link: string | null;
  /** Warum es kein Ziel gibt. */
  reason: string | null;
};

export type CodecksRefsResult = {
  texts: { kind: 'task' | 'milestone'; id: string; title: string; changes: CodecksRefChange[] }[];
  /** Projekte, deren Verweise schon umgewandelt wurden – sie bleiben unberührt. */
  skipped: string[];
  /** Projekte aus dem Export, die es in Tasker nicht gibt. */
  unknownProjects: string[];
};

/** Was ein Codecks-Import anlegt – bei der Vorschau: anlegen würde. */
export type CodecksSummary = {
  projects: string[];
  /** Aus den Decks werden Abschnitte im Designbuch. */
  sections: string[];
  labels: string[];
  milestones: string[];
  tasks: number;
  subtasks: number;
  docs: number;
  unclear: number;
};

/** „Duplizieren“ aus dem Kontextmenü: eine Aufgabe samt allem, was daran hängt. */
/** `title`: of the copy. In an encrypted project only the client can make it. */
export const duplicateBody = z.object({ id, title: title.optional() });

/** „In Milestone umwandeln“: aus dem Task wird ein vorbereiteter Milestone. */
export const convertBody = z.object({ id, version: z.number().int().positive() });

/** „In Task umwandeln“: aus dem Milestone wird ein Task im Backlog. */
export const convertMilestoneBody = convertBody;

/**
 * Checkboxen der Beschreibung zu Unteraufgaben machen. Ohne `items` alle
 * offenen der obersten Ebene, sonst die Checkboxen mit diesen Nummern. Mit
 * `headings` werden stattdessen die Abschnitte unter diesen Überschriften
 * umgewandelt.
 */
export const checklistBody = convertBody.extend({
  items: z.array(z.number().int().min(0)).min(1).max(1000).optional(),
  headings: z.array(z.number().int().min(0)).min(1).max(1000).optional(),
});

/** Tasks and milestones, or a project, whose stored texts a client wants, to give them back sealed anew. */
export const textsBody = z.object({ ids: z.array(id).min(1).max(2000), to: z.array(id).max(100) });
const swapped = z.object({
  kind: z.enum(Object.keys(FIELDS) as [TextKind, ...TextKind[]]),
  /** In the trash: entry, part and place. */
  id: z.string().max(100),
  was: z.string().max(64),
  texts: z.array(z.union([z.string(), z.number()])),
});
/** Comes with a request that moves something between projects with different keys. */
export const movingBody = z.object({ hold: id.nullable(), texts: z.array(swapped), marks: z.record(id, id) });

/** Turns encryption on (with its key) or off. `texts` are all the project has. */
export const encryptionBody = z.object({ hold: id.nullable(), key: z.string().regex(/^[\w-]{43}$/).nullable(), texts: z.array(swapped) });

/** Verschieben innerhalb des Baums: neuer Platz plus neue Reihenfolge. */
export const moveBody = moveTarget.extend({
  id,
  version: z.number().int().positive(),
});

/**
 * Mehrfachauswahl: eine Handlung auf vielen Aufgaben, als eine Transaktion.
 * Jede Aufgabe nennt ihre Version – passt eine nicht, bleibt alles, wie es war.
 *
 * Verschieben, Archivieren und In-den-Papierkorb nehmen Unteraufgaben ohnehin
 * mit; der Server überspringt deshalb Ausgewählte, deren Vorfahre auch dabei
 * ist. Das ist `topSelected` aus dem Prototyp.
 */
export const bulkBody = z.object({
  items: z.array(z.object({ id, version: z.number().int().positive() })).min(1).max(1000),
  action: z.discriminatedUnion('type', [
    z.object({
      type: z.literal('patch'),
      changes: z
        .object({
          status: z.enum(TASK_STATUS),
          prio,
          markId: id.nullable(),
        })
        .partial(),
    }),
    z.object({ type: z.literal('tag'), tag, add: z.boolean() }),
    z.object({ type: z.literal('move'), target: moveTarget }),
    z.object({ type: z.literal('archive') }),
    z.object({ type: z.literal('trash') }),
  ]),
});

export type BulkAction = z.infer<typeof bulkBody>['action'];
export type BulkItem = z.infer<typeof bulkBody>['items'][number];

/**
 * Ein einzelner Schritt für `POST /api/steps`: eine Liste kleiner Operationen,
 * die zusammen in einer Transaktion laufen.
 *
 * Zwei Dinge brauchen das. „Erledigte archivieren“ fasst Milestones **und**
 * Aufgaben in einem Rutsch – das kann `/api/bulk` nicht, der kennt nur
 * Aufgaben. Und die **Rücknahme**: jede schreibende Route liefert die
 * Gegen-Schritte gleich mit, der Client legt sie auf seinen Stapel und schickt
 * sie bei „Rückgängig“ hierher zurück. Der Server führt damit keinen eigenen
 * Verlauf – er weiß nur, wie man etwas rückwärts tut.
 */
/** Eine Zeile des Papierkorbs, so wie sie in der Datenbank steht. */
export const trashRow = z.object({
  id,
  kind: z.string().max(20),
  title: text(2000),
  project_id: id.nullable(),
  payload: z.string(),
  deleted_at: z.string().max(40),
  /** Set by the server; a changed row is refused. */
  sig: z.string().max(100),
});

export type TrashRow = z.infer<typeof trashRow>;

/** „Endgültig löschen“ für einen oder mehrere Einträge („Papierkorb leeren“). */
export const purgeBody = z.object({ ids: z.array(id).min(1).max(10_000) });

/* ---------------------------------------------------- Ordner der Galerie */

const folderName = text(120, 1);

export const folderCreate = z.object({
  projectId: id.nullable().default(null),
  parentId: id.nullable().default(null),
  name: folderName,
});

export const folderPatch = z
  .object({ name: folderName, parentId: id.nullable() })
  .partial()
  .refine((b) => b.name !== undefined || b.parentId !== undefined, {
    message: tx('api.nothingToChange'),
  });

/** Bilder in einen Ordner legen – `folderId: null` heißt: ganz nach oben. */
export const folderSort = z.object({
  ids: z.array(id).min(1).max(1000),
  folderId: id.nullable(),
});

/** Die Gliederung des Designbuchs: alle Abschnitte eines Projekts in Lesereihenfolge. */
export const outlineRows = z.array(z.object({ id, level: z.number().int().min(1).max(3) })).max(5000);
export const outlineBody = z.object({ projectId: id, rows: outlineRows });

export const stepSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('patch'),
    kind: kindSchema,
    id,
    version: z.number().int().positive(),
    changes: z.record(z.string(), z.unknown()),
  }),
  z.object({
    op: z.literal('move'),
    id,
    version: z.number().int().positive(),
    target: moveTarget,
  }),
  z.object({ op: z.literal('archive'), kind: z.enum(['task', 'milestone']), id }),
  z.object({ op: z.literal('unarchive'), kind: z.enum(['task', 'milestone']), id }),
  z.object({ op: z.literal('trash'), kind: kindSchema, id }),
  /**
   * Weg, ohne Umweg über den Papierkorb – für Zwischenstände, die nur eine
   * Rücknahme wieder loswerden muss, etwa der Milestone aus „In Milestone
   * umwandeln“. Im Papierkorb wäre er nur Ballast.
   */
  z.object({ op: z.literal('purge'), kind: kindSchema, id }),
  z.object({ op: z.literal('untrash'), trashId: id }),
  /**
   * Endgültig Gelöschtes zurück in den Papierkorb – wie im Prototyp, wo auch
   * „Endgültig löschen“ ein „Rückgängig“ hat. Die Zeilen kennt nur noch der
   * Client, also schickt er sie mit.
   */
  z.object({ op: z.literal('unpurge'), rows: z.array(trashRow).min(1).max(1000) }),
  /** Die Gliederung des Designbuchs als Ganzes – Reihenfolge und Ebene je Abschnitt. */
  z.object({ op: z.literal('outline'), projectId: id, rows: outlineRows }),
]);

export const stepsBody = z.object({ steps: z.array(stepSchema).min(1).max(1000) });

export type Step = z.infer<typeof stepSchema>;

/** Was eine schreibende Route zurückgibt, wenn sie rückgängig gemacht werden kann. */
export type Undoable = { count: number; undo: Step[] };

/**
 * Zeichnungen: die Szene ist der Excalidraw-Zustand und wird am Stück
 * gespeichert. Geprüft wird nur die Form, nicht jedes einzelne Element –
 * das Format gehört Excalidraw, nicht uns.
 */
export const sceneSchema = z.object({
  elements: z.array(z.unknown()).max(20_000),
  files: z.record(z.string(), z.unknown()).optional(),
});

/** Eine Zeichnung gehört einer Aufgabe oder einem Milestone – genau einem von beiden. */
export const drawingCreate = z
  .object({ taskId: id.optional(), milestoneId: id.optional(), name: title.optional() })
  .refine((b) => !b.taskId !== !b.milestoneId, { message: tx('api.specifyTaskidOrMilestoneid') });

export const drawingPatch = z.object({
  version: z.number().int().positive(),
  // `svg` ist die Zeichnung als fertiges Bild, von der Web-App gezeichnet und
  // zusammen mit der Szene geschickt – siehe drawings.ts.
  changes: z
    .object({ name: title, scene: sceneSchema, svg: text(30_000_000), order: z.number() })
    .partial(),
});

export const settingsBody = z
  .object({
    velocity: z.number().int().min(1).max(200),
    theme: z.enum(['system', 'light', 'dark']),
    font: z.enum(FONTS),
    imageMaxKb: z.number().int().min(50).max(5000),
    imageMaxEdge: z.number().int().min(400).max(8000),
    designImageFolder: z.string().trim().min(1).max(120),
    coverImageFolder: z.string().trim().min(1).max(120),
    headingTitles: z.boolean(),
  })
  .partial();

/**
 * Wo die Knoten des Abhängigkeits-Boards liegen und wie die Pfeile laufen – je
 * Task oder Milestone, von dem aus es geöffnet wird. Die Pfeile selbst sind die
 * `deps`, hier steht nur ihr Verlauf.
 */
const point = z.object({ x: z.number().finite(), y: z.number().finite() });
export const graphLayout = z.object({
  nodes: z
    .record(id, point)
    .refine((n) => Object.keys(n).length <= 5000, { message: tx('api.tooManyNodes') }),
  /** Die Knickpunkte der Pfeile aus „Neu anordnen“ – je `quelle>ziel`. */
  edges: z
    .record(z.string().max(200), z.array(point).max(200))
    .refine((e) => Object.keys(e).length <= 10000, { message: tx('api.tooManyArrows') })
    .optional(),
});
export type GraphLayout = z.infer<typeof graphLayout>;

export const archiveQuery = z.object({
  q: z.string().max(200).optional(),
  projectId: id.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * Verweise ins Archiv: eine aktive Aufgabe darf von einer archivierten
 * abhängen. Damit der Inspektor den Titel zeigen kann, kommt dieser Platzhalter
 * mit – statt das ganze Archiv zu laden.
 */
export type Stub = { id: string; title: string; archived: true };

/* ------------------------------------------------------------------ Sharing */

export type ShareRole = 'view' | 'edit';
/** What somebody may do with a project or note. Only the owner shares and deletes it. */
export type Role = ShareRole | 'owner';
export type ShareLevel = 'restricted' | 'account' | 'everyone';

const shareRole = z.enum(['view', 'edit']);
export const shareLinkBody = z.object({ level: z.enum(['restricted', 'account', 'everyone']), role: shareRole, subs: z.array(z.string().max(64)).max(1000).optional() });
export const sharePersonBody = z.object({ email: z.string().trim().toLowerCase().min(1).max(200), role: shareRole });

export type SharePerson = { id: string; name: string; email: string; avatar: string; role: ShareRole };

/** Who may open a project or note, for its owner. */
export type ShareInfo = {
  level: ShareLevel;
  role: ShareRole;
  people: SharePerson[];
  /** Where it is open to others as well: a page above, or its project. */
  inherited: { id: string; title: string; kind: 'project' | 'note' }[];
  /** The sub-projects for the link and the people. */
  subs: string[];
};

/** A project of the start data: what one may do there, and whose it is. */
export type ProjectAccess = { role: Role; owner: { name: string; avatar: string } | null };

/** A single page somebody else shared by name. */
export type SharedNote = { id: string; title: string; icon: string; role: ShareRole; owner: string };
