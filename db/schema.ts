/**
 * Drizzle-Schema für Tasker. Abgeleitet aus dem Prototyp-State (`S` in
 * prototype/index.html), siehe PHASE-2.md, Abschnitt 3.
 *
 * Konventionen:
 * - `id` ist ein Text-Schlüssel, so wie im Prototyp ('t1', 'm3', …).
 * - Zeitpunkte sind ISO-Strings, Tage sind 'YYYY-MM-DD'. Beides bleibt in der
 *   Datenbankdatei lesbar, was bei einer Datei, die man selbst sichert, viel wert ist.
 * - `version` zählt bei jeder Änderung hoch und dient der Konflikterkennung,
 *   wenn mehrere Tabs oder Geräte gleichzeitig offen sind.
 * - Reiner Anzeigezustand (Auswahl, geöffneter Inspektor, zugeklappte Zeilen)
 *   steht bewusst NICHT hier, sondern im Client.
 */
import { relations, sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  blob,
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/**
 * Die Fortschrittskette; „Bereit“ gibt es nur bei Aufgaben. „Unklar“ hängt an offenen Fragen,
 * „Blockiert“ an `!>`-Blöcken in der Beschreibung.
 */
export const TASK_STATUS = ['open', 'ready', 'progress', 'done'] as const;
export const MILESTONE_STATUS = ['open', 'progress', 'done'] as const;

const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

/** Spalten, die jede inhaltliche Tabelle hat. */
const tracked = {
  createdAt: text('created_at').notNull().default(now),
  updatedAt: text('updated_at').notNull().default(now),
  version: integer('version').notNull().default(1),
};

/* ------------------------------------------------------------------ Projekte */

export const projects = sqliteTable('project', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  color: text('color').notNull().default('#2A6B5A'),
  /** One emoji, shown instead of the dot in the project's colour; empty: the dot. */
  icon: text('icon').notNull().default(''),
  /** A picture of its gallery, shown instead of the emoji. Without a foreign key, like `coverImageId`. */
  iconImageId: text('icon_image_id'),
  order: integer('sort_order').notNull().default(0),
  /**
   * Vorgabe für das Titelbild der Karten (Kartenansicht, Versuch) – greift, wenn
   * weiter unten in der Kette Projekt → Markierung → Kategorie → Task nichts
   * gesetzt ist. Ohne Fremdschlüssel wie am Task.
   */
  coverImageId: text('cover_image_id'),
  /**
   * Bilder der Labels, die an Abschnitten des Designbuchs hängen: JSON
   * `{ Label: Bild-ID }`. Greifen in der Kette nach dem Abschnitt, vor dem Projekt.
   */
  labelCovers: text('label_covers').notNull().default('{}'),
  /** What the project is for: tasks, notes or both. Decides which tabs it shows. */
  mode: text('mode', { enum: ['both', 'tasks', 'notes'] }).notNull().default('both'),
  /** What its pages may be: text, canvases or both. Decides what is offered, not what is allowed. */
  noteTypes: text('note_types', { enum: ['both', 'page', 'canvas'] }).notNull().default('both'),
  /** The project it sits under; sub-projects of a deleted one move to the top. */
  parentId: text('parent_id').references((): AnySQLiteColumn => projects.id, { onDelete: 'set null' }),
  /** Encrypted: its texts are sealed on the devices (`src/shared/sealed.ts`), and readable ones are refused. */
  sealed: integer('sealed', { mode: 'boolean' }).notNull().default(false),
  ...tracked,
});

/**
 * Altlast: Kategorien gibt es nicht mehr – Migration 0029 hat sie in Abschnitte
 * des Designbuchs umgewandelt. Tabelle und `task.category_id` bleiben leer
 * stehen, weil die Spalte nur mit Neuaufbau der Task-Tabelle wegginge.
 */
export const categories = sqliteTable(
  'category',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    order: integer('sort_order').notNull().default(0),
    /** Vorgabe für das Titelbild der Karten – siehe `projects.coverImageId`. */
    coverImageId: text('cover_image_id'),
    ...tracked,
  },
  (t) => [index('category_project_idx').on(t.projectId)],
);

/**
 * Markierungen (Emoji + Name) gehören wie die Kategorien zu einem Projekt –
 * jedes Projekt ist selbst für seine zuständig (Wunsch des Nutzers). Ein neues
 * Projekt bekommt Bug und Refactoring vorgegeben.
 */
export const marks = sqliteTable(
  'mark',
  {
    id: text('id').primaryKey(),
    /** In der Datenbank ohne NOT NULL – siehe Migration 0014; gesetzt ist es immer. */
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    emoji: text('emoji').notNull(),
    name: text('name').notNull(),
    order: integer('sort_order').notNull().default(0),
    /** Vorgabe für das Titelbild der Karten – siehe `projects.coverImageId`. */
    coverImageId: text('cover_image_id'),
    ...tracked,
  },
  (t) => [index('mark_project_idx').on(t.projectId)],
);

/* ------------------------------------------------------------------ Releases */

/**
 * Ein Release fasst Milestones zu einer Version zusammen (siehe PHASE-2.md,
 * „Releases“). Seine Stages sind die zugeordneten Milestones – über
 * `milestone.release_id` – und je Kanal eine Zeile in `release_stage`.
 */
export const releases = sqliteTable(
  'release',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /**
     * Die Versionsbezeichnung, freier Text wie „0.4.0“ – gerechnet wird damit
     * nicht. Heißt `name`, weil `version` schon die Konflikterkennung ist.
     */
    name: text('name').notNull().default(''),
    title: text('title').notNull().default(''),
    /** Die Einleitung fürs Changelog. */
    desc: text('desc').notNull().default(''),
    order: integer('sort_order').notNull().default(0),
    /**
     * Wann alle Milestones fertig sein sollten – die Prognose in dem Moment, in
     * dem das Release begonnen wurde (YYYY-MM-DD). Leer: noch nie begonnen.
     */
    readyPlanned: text('ready_planned'),
    archivedAt: text('archived_at'),
    ...tracked,
  },
  (t) => [index('release_project_idx').on(t.projectId)],
);

/** Eine Veröffentlichung je Kanal (itch-Seite, Steam-Demo, …), einzeln abhakbar. */
export const releaseStages = sqliteTable(
  'release_stage',
  {
    id: text('id').primaryKey(),
    releaseId: text('release_id')
      .notNull()
      .references(() => releases.id, { onDelete: 'cascade' }),
    name: text('name').notNull().default(''),
    order: integer('sort_order').notNull().default(0),
    /** Gesetzt, sobald auf diesem Kanal veröffentlicht ist. */
    doneAt: text('done_at'),
    ...tracked,
  },
  (t) => [index('release_stage_release_idx').on(t.releaseId)],
);

/**
 * Überschriften im Changelog eines Releases. Sie teilen sich die Reihenfolge
 * mit den Einträgen der Tasks (`task.changelog_order`): beides zusammen ist
 * die Liste, die der Nutzer von Hand ordnet.
 */
export const releaseHeadings = sqliteTable(
  'release_heading',
  {
    id: text('id').primaryKey(),
    releaseId: text('release_id')
      .notNull()
      .references(() => releases.id, { onDelete: 'cascade' }),
    title: text('title').notNull().default(''),
    order: integer('sort_order').notNull().default(0),
    ...tracked,
  },
  (t) => [index('release_heading_release_idx').on(t.releaseId)],
);

/* ---------------------------------------------------------------- Milestones */

export const milestones = sqliteTable(
  'milestone',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** Das Release, zu dem dieser Milestone gehört – höchstens eines. */
    releaseId: text('release_id').references(() => releases.id, { onDelete: 'set null' }),
    /** Kurze, feste Nummer für Verweise im Text – siehe `refSeq`. */
    ref: integer('ref'),
    title: text('title').notNull(),
    desc: text('desc').notNull().default(''),
    status: text('status', { enum: MILESTONE_STATUS }).notNull().default('open'),
    order: integer('sort_order').notNull().default(0),
    /** Reihenfolge in der Planungsansicht, unabhängig von der Listenreihenfolge. */
    qorder: integer('queue_order').notNull().default(0),
    startDate: text('start_date'),
    endDate: text('end_date'),
    /** Enddatum stammt aus der Prognose, nicht von Hand gesetzt. */
    endAuto: integer('end_auto', { mode: 'boolean' }).notNull().default(false),
    /** Verschiebungen des Enddatums, solange der Milestone lief: JSON `[{ at, from, to }]`. */
    endChanges: text('end_changes', { mode: 'json' }).notNull().default('[]'),
    doneAt: text('done_at'),
    /** Who finished it, as in `tasks`. */
    doneBy: text('done_by'),
    archivedAt: text('archived_at'),
    ...tracked,
  },
  (t) => [
    index('milestone_project_idx').on(t.projectId),
    index('milestone_release_idx').on(t.releaseId),
    uniqueIndex('milestone_ref_idx').on(t.ref),
  ],
);

/** Gruppen sind die leichte Zwischenebene im Backlog. */
export const groups = sqliteTable(
  'group',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    order: integer('sort_order').notNull().default(0),
    /**
     * `sidequest`: die Nebenquests des Projekts – je Projekt genau eine, vom
     * Server angelegt und nicht löschbar (siehe `src/server/sidequests.ts`).
     */
    kind: text('kind', { enum: ['sidequest'] }),
    ...tracked,
  },
  (t) => [index('group_project_idx').on(t.projectId)],
);

/* --------------------------------------------------------------------- Tasks */

/**
 * Ein einziger Task-Typ, beliebig tief verschachtelt (Hierarchie-Modell A).
 * Ein Task hängt entweder an einem Elternteil, an einem Milestone, an einer
 * Gruppe – oder an nichts, dann liegt er lose im Backlog.
 *
 * `done` gibt es bewusst nicht mehr: im Prototyp war es immer `status === 'done'`
 * und damit eine zweite Wahrheit, die auseinanderlaufen kann.
 */
export const tasks = sqliteTable(
  'task',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    parentId: text('parent_id').references((): AnySQLiteColumn => tasks.id, { onDelete: 'cascade' }),
    milestoneId: text('milestone_id').references(() => milestones.id, { onDelete: 'set null' }),
    groupId: text('group_id').references(() => groups.id, { onDelete: 'set null' }),
    /** Kurze, feste Nummer für Verweise im Text – siehe `refSeq`. */
    ref: integer('ref'),
    /** Dokument statt Aufgabe – eigene Ansicht, eigener Inspektor. */
    doc: integer('doc', { mode: 'boolean' }).notNull().default(false),
    title: text('title').notNull().default(''),
    desc: text('desc').notNull().default(''),
    /** 0 = keine, 1 = hoch, 2 = mittel, 3 = niedrig (wie im Prototyp). */
    prio: integer('prio').notNull().default(0),
    status: text('status', { enum: TASK_STATUS }).notNull().default('open'),
    doneAt: text('done_at'),
    /** Who finished it, for the numbers on the profile. No foreign key: a task in the trash may outlive the account. */
    doneBy: text('done_by'),
    order: integer('sort_order').notNull().default(0),
    /** Altlast, immer leer – siehe `categories`. */
    categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
    markId: text('mark_id').references(() => marks.id, { onDelete: 'set null' }),
    /**
     * Titelbild der Karte (Kartenansicht, Versuch). Wie beim Bild selbst ohne
     * Fremdschlüssel: das endgültige Löschen eines Bildes leert das Feld.
     */
    coverImageId: text('cover_image_id'),
    /**
     * Platz in „Im Spiel“ auf dem Tisch – dort lässt sich von Hand sortieren,
     * quer über alle Stapel. Wer ins Spiel kommt, reiht sich hinten ein.
     */
    playOrder: integer('play_order').notNull().default(0),
    /**
     * Steht in „Als Nächstes“ der Spur – ein Platz auf dem Board, kein Status:
     * Bereit heißt nur „fertig ausgefüllt“. Fällt weg, sobald sie in Arbeit kommt.
     */
    upNext: integer('up_next', { mode: 'boolean' }).notNull().default(false),
    /**
     * Die Zeile fürs Changelog des Releases, in Spielersprache. Leer und ohne
     * `changelogSkip` heißt: noch nicht entschieden.
     */
    changelog: text('changelog').notNull().default(''),
    /** Bewusst kein Eintrag – etwa weil zu technisch. */
    changelogSkip: integer('changelog_skip', { mode: 'boolean' }).notNull().default(false),
    /** Platz in der Liste des Releases – gemeinsam mit `release_heading.sort_order`. */
    changelogOrder: integer('changelog_order').notNull().default(0),
    /** Gesetzt nur beim ausdrücklich archivierten Eintrag. */
    archivedAt: text('archived_at'),
    /**
     * ID des archivierten Vorfahren (Task oder Milestone), wenn dieser Task nur
     * mitgegangen ist. Abgeleitet, aber gespeichert: so ist „was ist aktiv?“ ein
     * indizierter Filter statt einer rekursiven Abfrage bei jedem Laden.
     * Gepflegt beim Archivieren, Wiederherstellen und Verschieben.
     */
    hiddenBy: text('hidden_by'),
    /**
     * Mit welchem Release die Aufgabe rausgeht – gestempelt, sobald sie in
     * Arbeit geht oder erledigt wird. Nur für Aufgaben außerhalb von
     * Release-Milestones; dort gilt das Release des Milestones (siehe
     * `src/server/sidequests.ts`).
     */
    releasedIn: text('released_in').references(() => releases.id, { onDelete: 'set null' }),
    /** Begonnen oder erledigt, als es kein aktives Release gab – wird nachgestempelt. */
    releasePending: integer('release_pending', { mode: 'boolean' }).notNull().default(false),
    /**
     * Ins Release gezogen (Wunsch des Nutzers, 20.12.2026): die Aufgabe gehört
     * fest zum Release und zählt wie ein Milestone für „bereit“. Nur an losen
     * Wurzeln – Unteraufgaben gehen mit ihrer Wurzel, in Milestones gilt dessen Release.
     */
    releaseId: text('release_id').references(() => releases.id, { onDelete: 'set null' }),
    /** Nur bei Abschnitten des Designbuchs: Idee, Entwurf, Festgelegt, Verworfen. */
    maturity: text('maturity', { enum: ['idee', 'entwurf', 'fest', 'verworfen'] }),
    /** Der Abschnitt des Designbuchs, den diese Aufgabe umsetzt – höchstens einer. */
    sectionId: text('section_id').references((): AnySQLiteColumn => tasks.id, { onDelete: 'set null' }),
    ...tracked,
  },
  (t) => [
    index('task_section_idx').on(t.sectionId),
    index('task_project_idx').on(t.projectId),
    index('task_parent_idx').on(t.parentId),
    index('task_milestone_idx').on(t.milestoneId),
    index('task_group_idx').on(t.groupId),
    index('task_status_idx').on(t.status),
    index('task_active_idx').on(t.hiddenBy, t.archivedAt),
    uniqueIndex('task_ref_idx').on(t.ref),
  ],
);

/* ---------------------------------------------------------------- Designbuch */

/** Die Säulen des Designbuchs: höchstens fünf Sätze, an denen sich jede Idee misst. */
export const pillars = sqliteTable(
  'pillar',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull().default(''),
    desc: text('desc').notNull().default(''),
    order: integer('sort_order').notNull().default(0),
    ...tracked,
  },
  (t) => [index('pillar_project_idx').on(t.projectId)],
);

/** Welchen Säulen ein Abschnitt dient. */
export const sectionPillars = sqliteTable(
  'section_pillar',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    pillarId: text('pillar_id')
      .notNull()
      .references(() => pillars.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.pillarId] }), index('section_pillar_pillar_idx').on(t.pillarId)],
);

/** Das Glossar des Designbuchs. Begriffe werden im Text von selbst erkannt. */
export const terms = sqliteTable(
  'term',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    term: text('term').notNull().default(''),
    desc: text('desc').notNull().default(''),
    ...tracked,
  },
  (t) => [index('term_project_idx').on(t.projectId)],
);

/**
 * Kataloge im Designbuch (Gegner, Level, Gegenstände). Spalten und Einträge
 * stehen als JSON am Katalog – er wird am Stück gelesen und geschrieben.
 */
export const catalogs = sqliteTable(
  'catalog',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull().default(''),
    columns: text('columns').notNull().default('[]'),
    rows: text('rows').notNull().default('[]'),
    view: text('view', { enum: ['table', 'cards'] }).notNull().default('table'),
    ...tracked,
  },
  (t) => [index('catalog_project_idx').on(t.projectId)],
);

/**
 * Notes: Markdown pages of a project, nested to any depth. `sort_order` is a
 * real so that a page can be placed between two others without renumbering.
 */
export const notes = sqliteTable(
  'note',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    parentId: text('parent_id').references((): AnySQLiteColumn => notes.id, { onDelete: 'cascade' }),
    /** Chosen when it is made. The `desc` of a canvas holds the words on it, for everything that reads pages. */
    type: text('type', { enum: ['page', 'canvas'] }).notNull().default('page'),
    /** What a page does (`src/shared/pageJobs.ts`): '' = nothing yet, `plain` = it was asked and is to stay an ordinary page. */
    job: text('job', { enum: ['', 'plain', 'links', 'todo', 'meeting', 'journal'] }).notNull().default(''),
    icon: text('icon').notNull().default(''),
    title: text('title').notNull().default(''),
    desc: text('desc').notNull().default(''),
    /** Who made it, for the numbers on the profile. No foreign key, as `tasks.doneBy`. */
    createdBy: text('created_by'),
    order: real('sort_order').notNull().default(0),
    ...tracked,
  },
  (t) => [index('note_project_idx').on(t.projectId), index('note_parent_idx').on(t.parentId)],
);

/** What lies on a canvas, one row for each stroke, text or picture (`src/shared/canvas.ts`). */
export const canvasItems = sqliteTable(
  'canvas_item',
  {
    id: text('id').primaryKey(),
    noteId: text('note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    data: text('data').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [index('canvas_item_note_idx').on(t.noteId)],
);

/**
 * Verlauf eines Abschnitts: Text, Reifegrad, Titel. Kurz hintereinander
 * Geschriebenes landet in einem Eintrag (siehe `logSection`).
 */
export const sectionLog = sqliteTable(
  'section_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    at: text('at').notNull(),
    kind: text('kind', { enum: ['desc', 'maturity', 'title'] }).notNull(),
    before: text('before').notNull().default(''),
    after: text('after').notNull().default(''),
  },
  (t) => [index('section_log_task_idx').on(t.taskId, t.at)],
);

/** Labels. Im Prototyp ein Array am Task, hier eine Zuordnung – abfragbar und zählbar. */
export const taskTags = sqliteTable(
  'task_tag',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    tag: text('tag').notNull(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.tag] }), index('task_tag_tag_idx').on(t.tag)],
);

/**
 * Aufgaben, die über den Eingang (`/api/intake/task`) angelegt wurden. Nur sie
 * darf ein Zugangs-Token wieder löschen – fürs „Rückgängig“ im Godot-Addon,
 * und nur, solange sie seitdem niemand angefasst hat (die Version prüft das).
 */
export const intakeTasks = sqliteTable('intake_task', {
  taskId: text('task_id')
    .primaryKey()
    .references(() => tasks.id, { onDelete: 'cascade' }),
});

/**
 * Abhängigkeiten für Tasks und Milestones in einer Tabelle. `kind` sagt, worauf
 * sich die IDs beziehen; deshalb gibt es hier bewusst keinen Fremdschlüssel.
 * „from hängt ab von to“, also wird `from` durch `to` blockiert.
 */
export const dependencies = sqliteTable(
  'dependency',
  {
    kind: text('kind', { enum: ['task', 'milestone'] }).notNull(),
    fromId: text('from_id').notNull(),
    toId: text('to_id').notNull(),
    createdAt: text('created_at').notNull().default(now),
  },
  (t) => [
    primaryKey({ columns: [t.kind, t.fromId, t.toId] }),
    index('dependency_to_idx').on(t.kind, t.toId),
  ],
);

/**
 * Zeichnungen gehören zu einem Task oder einem Milestone (genau eins von
 * beiden) und werden über ![[zeichnung:Name]] eingebettet.
 */
export const drawings = sqliteTable(
  'drawing',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id').references(() => tasks.id, { onDelete: 'cascade' }),
    milestoneId: text('milestone_id').references(() => milestones.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    order: integer('sort_order').notNull().default(0),
    /** Die Formen als JSON – sie werden nie einzeln abgefragt, nur als Ganzes. */
    shapes: text('shapes', { mode: 'json' }).notNull().default(sql`'[]'`),
    /**
     * Die Zeichnung als fertiges SVG, so wie die Web-App sie beim Speichern
     * gezeichnet hat – daraus macht der Server das Bild für Clients ohne
     * Excalidraw. Gehört zur Szene daneben: wird die ohne SVG geändert, ist
     * dieses Feld wieder leer. So kann das Bild fehlen, aber nie veraltet sein.
     */
    previewSvg: text('preview_svg'),
    ...tracked,
  },
  (t) => [
    index('drawing_task_idx').on(t.taskId),
    index('drawing_milestone_idx').on(t.milestoneId),
    // Ohne Tabellennamen, sonst zeigt die Regel nach dem Umbenennen in der Migration ins Leere.
    check('drawing_owner', sql`(task_id IS NULL) <> (milestone_id IS NULL)`),
  ],
);

/**
 * Bilder liegen anders als Zeichnungen niemandem zu eigen: sie bilden einen
 * Bestand, und wer sie verwendet, ergibt sich aus den Verweisen in den
 * Beschreibungen. Deshalb keine `task_id`.
 *
 * Der Schlüssel ist der Inhalts-Hash. Dasselbe Bild zweimal eingefügt ist eine
 * Zeile, und weil der Schlüssel den Inhalt bestimmt, darf die Auslieferung
 * `immutable` sein – jeder Browser lädt ein Bild genau einmal.
 *
 * `project_id` trägt bewusst keinen Fremdschlüssel: Beim Löschen eines Projekts
 * sollen die Bytes nicht stillschweigend mitgehen. Die Galerie zeigt solche
 * Bilder unter „Ohne Projekt“, und ein wiederhergestelltes Projekt hat seine
 * Bilder wieder.
 */
/**
 * Ordner der Galerie. Sie gehören einem Projekt und dürfen ineinander liegen;
 * ein Bild liegt in genau einem oder in keinem.
 *
 * Wie beim Bild selbst steht hier bewusst kein Fremdschlüssel auf das Projekt:
 * ein gelöschtes Projekt soll die Ordner nicht stillschweigend mitnehmen.
 */
export const imageFolders = sqliteTable(
  'image_folder',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id'),
    /** Der übergeordnete Ordner; `null` heißt: ganz oben. */
    parentId: text('parent_id'),
    name: text('name').notNull(),
    ...tracked,
  },
  (t) => [
    index('image_folder_project_idx').on(t.projectId),
    index('image_folder_parent_idx').on(t.parentId),
  ],
);

export const images = sqliteTable(
  'image',
  {
    /**
     * Aus Projekt und Inhalts-Hash gebildet (siehe `imageId`): dasselbe Bild in
     * zwei Projekten sind zwei Bilder. Ältere Bilder tragen noch den reinen
     * Inhalts-Hash als ID – deshalb steht der Hash zusätzlich in `hash`.
     */
    id: text('id').primaryKey(),
    projectId: text('project_id'),
    /** Inhalts-Hash, gekürzt – damit erkennt ein Projekt ein Bild wieder, das es schon hat. */
    hash: text('hash').notNull(),
    /** Der Ordner der Galerie; `null` heißt: ganz oben. */
    folderId: text('folder_id'),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    /** Größe von `bytes`, damit die Galerie nicht die Bilder selbst laden muss. */
    size: integer('size').notNull(),
    // Die Bytes – Bild und Vorschau (lange Seite 400) – liegen in der Bild-Ablage, siehe imageStore.ts.
    /**
     * Eine Kopie aus einem anderen Projekt, deren Bytes noch nicht umkopiert
     * sind: der Ablage-Schlüssel des Originals (ohne Endung). Bis der Abgleich
     * kopiert hat, wird von dort ausgeliefert.
     */
    copyFrom: text('copy_from'),
    /** The project whose key the bytes are sealed with; for a while it may not fit the project, see `sealedFiles.ts`. */
    sealed: text('sealed'),
    /** Im Papierkorb: die Bytes bleiben liegen, bis er geleert wird. */
    deletedAt: text('deleted_at'),
    ...tracked,
  },
  (t) => [
    index('image_project_idx').on(t.projectId),
    index('image_deleted_idx').on(t.deletedAt),
    index('image_folder_idx').on(t.folderId),
    uniqueIndex('image_project_hash_idx').on(t.projectId, t.hash),
  ],
);

/**
 * Was in der Bild-Ablage noch gelöscht werden muss. Das endgültige Löschen
 * passiert in einer Datenbank-Transaktion, die den Bucket nicht einschließen
 * kann – deshalb merkt es sich hier den Schlüssel, und der Abgleich räumt ihn
 * danach weg. So geht nichts verloren, wenn der Server dazwischen stirbt.
 */
export const imageGone = sqliteTable('image_gone', {
  /** Ablage-Schlüssel ohne Endung, wie `copy_from`. */
  key: text('key').primaryKey(),
  /** Die Endung des großen Bildes hängt am MIME-Typ. */
  mime: text('mime').notNull(),
  imageId: text('image_id').notNull(),
});

/**
 * Uploaded files that a text links to. The bytes are in the image store, see files.ts.
 * As with images there is no foreign key: a project in the trash keeps its files.
 */
export const files = sqliteTable(
  'file',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull(),
    name: text('name').notNull(),
    /** Decides how the file is served, so it is never taken from the address. */
    ext: text('ext').notNull(),
    size: integer('size').notNull(),
    /** As in `image`. */
    sealed: text('sealed'),
    createdAt: text('created_at').notNull().default(now),
  },
  (t) => [index('file_project_idx').on(t.projectId)],
);

/**
 * Burnup-Protokoll eines Milestones (im Prototyp `m.log`): ein Eintrag je
 * Änderung von Umfang oder Erledigtem. Der Zeitpunkt ist UTC – zu Kalendertagen
 * macht ihn erst der Client, in seiner eigenen Zeitzone.
 */
export const milestoneLog = sqliteTable(
  'milestone_log',
  {
    milestoneId: text('milestone_id')
      .notNull()
      .references(() => milestones.id, { onDelete: 'cascade' }),
    /** ISO-Zeitpunkt in UTC. */
    at: text('at').notNull(),
    /** Umfang ab diesem Zeitpunkt. */
    scope: integer('scope').notNull(),
    /** Davon erledigt. */
    done: integer('done').notNull(),
  },
  (t) => [primaryKey({ columns: [t.milestoneId, t.at] })],
);

/**
 * Die nächste freie Verweis-Nummer ($142) – eine einzige Zeile, die nur
 * hochzählt. Aufgaben und Milestones teilen sich die Folge, damit eine Nummer
 * eindeutig ist, ohne zu sagen, wovon. Vergeben wird sie von Triggern beim
 * Einfügen (Migration 0005), so bekommen auch Kopien und Zurückgeholtes aus
 * alten Papierkorb-Einträgen eine. Nummern werden nie wieder vergeben – ein
 * Verweis auf Gelöschtes zeigt nie plötzlich auf etwas anderes.
 */
export const refSeq = sqliteTable('ref_seq', {
  id: integer('id').primaryKey(),
  next: integer('next').notNull(),
});

/* ------------------------------------------------------- Papierkorb, Konto, Sitzung */

/**
 * Gelöschtes wandert mit allem, was daran hängt, als JSON hierher und läuft
 * nach einer Frist ab. Das Wiederherstellen schreibt es zurück in die Tabellen.
 */
export const trash = sqliteTable(
  'trash',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: ['task', 'milestone', 'group', 'project'] }).notNull(),
    title: text('title').notNull(),
    projectId: text('project_id'),
    /** Vollständige Kopie der gelöschten Objekte. */
    payload: text('payload', { mode: 'json' }).notNull(),
    deletedAt: text('deleted_at').notNull().default(now),
  },
  (t) => [index('trash_deleted_idx').on(t.deletedAt)],
);

/**
 * Dauerhafte Einstellungen. Was einem Nutzer gehört (Theme, Schrift, Tempo),
 * steht unter `user.<id>.…`, der Rest gilt für den ganzen Server.
 */
export const settings = sqliteTable('setting', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull().default(now),
});

/** The people who can sign in. The first one is the administrator. */
export const users = sqliteTable(
  'user',
  {
    id: text('id').primaryKey(),
    /** Always lower case, so that the unique index catches other spellings. */
    email: text('email').notNull().unique(),
    name: text('name').notNull(),
    avatar: text('avatar').notNull(),
    passwordHash: text('password_hash').notNull(),
    admin: integer('admin', { mode: 'boolean' }).notNull().default(false),
    /** Whose server it is: one account, always an administrator too. */
    owner: integer('owner', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull().default(now),
  },
  (t) => [uniqueIndex('user_owner_idx').on(t.owner).where(sql`${t.owner} = 1`)],
);

/** The picture somebody has instead of an emoji; `user.avatar` is its address. */
export const userAvatars = sqliteTable('user_avatar', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  id: text('id').notNull().unique(),
  mime: text('mime').notNull(),
  bytes: blob('bytes', { mode: 'buffer' }).notNull(),
});

/**
 * Who owns a project, or a gallery folder that belongs to no project. No foreign key to
 * the project: the row stays when the project is deleted, so that its trash and images
 * keep their owner.
 */
export const resourceOwners = sqliteTable(
  'resource_owner',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [index('resource_owner_user_idx').on(t.userId)],
);

/**
 * General access of a project or a note: who may open it with the link. No row means only
 * the owner and the people in `share_member`. Like the owner, both outlive the trash.
 */
export const shareLinks = sqliteTable('share_link', {
  id: text('id').primaryKey(),
  /** `account`: anyone signed in here. `everyone`: also without signing in. */
  level: text('level', { enum: ['account', 'everyone'] }).notNull(),
  role: text('role', { enum: ['view', 'edit'] }).notNull(),
});

/**
 * Sub-projects that the link on the project `id` and the people listed there get. One made later is not in it until it is
 * ticked. A row with `project_id` = `id` says that the pick was made.
 */
export const shareSubs = sqliteTable(
  'share_sub',
  {
    id: text('id').notNull(),
    projectId: text('project_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.id, t.projectId] })],
);

/** People a project or a note is shared with by name. */
export const shareMembers = sqliteTable(
  'share_member',
  {
    id: text('id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['view', 'edit'] }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.id, t.userId] }), index('share_member_user_idx').on(t.userId)],
);

/** One-time links to set a new password. Only the hash of the token is stored. */
export const passwordResets = sqliteTable('password_reset', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: text('expires_at').notNull(),
});

/** Accounts elsewhere that somebody signs in with. The provider's own id counts, never the email. */
export const oauthIdentities = sqliteTable(
  'oauth_identity',
  {
    provider: text('provider').notNull(),
    subject: text('subject').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** As it was when they were connected, only to show it. */
    email: text('email').notNull(),
    /** Where their picture was when they last signed in there; only Google has to tell. */
    picture: text('picture'),
  },
  (t) => [primaryKey({ columns: [t.provider, t.subject] }), index('oauth_identity_user_idx').on(t.userId)],
);

/** The key of each encrypted project, sealed with the key of the server (`secrets.ts`). Like the owner, it outlives the trash. */
export const sealedKeys = sqliteTable('sealed_key', {
  projectId: text('project_id').primaryKey(),
  value: text('value').notNull(),
});

/**
 * Not used any more: from when only people's devices could open the keys. Kept, because on a server
 * that has encrypted something at that time these are the only ones there are. This one: `proof` of
 * somebody's account key.
 */
export const accountKeys = sqliteTable('account_key', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  proof: text('proof').notNull(),
});

/** Not used any more, see above: the keys of encrypted projects, each wrapped with somebody's account key. */
export const projectKeys = sqliteTable(
  'project_key',
  {
    projectId: text('project_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    wrapped: text('wrapped').notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] }), index('project_key_user_idx').on(t.userId)],
);

/** Angemeldete Sitzungen, damit „Abmelden“ tatsächlich abmeldet. */
export const sessions = sqliteTable(
  'session',
  {
    id: text('id').primaryKey(),
    createdAt: text('created_at').notNull().default(now),
    expiresAt: text('expires_at').notNull(),
    lastSeenAt: text('last_seen_at').notNull().default(now),
    userAgent: text('user_agent'),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [index('session_expires_idx').on(t.expiresAt)],
);

/**
 * Zugangs-Tokens für den MCP-Endpunkt. Wie bei den Sitzungen steht nur der
 * Hash in der Tabelle; das Token selbst sieht der Nutzer genau einmal.
 */
export const apiTokens = sqliteTable('api_token', {
  id: text('id').primaryKey(),
  /** SHA-256 des Tokens. */
  hash: text('hash').notNull().unique(),
  name: text('name').notNull(),
  /** Die ersten Zeichen, damit man Tokens in der Liste auseinanderhalten kann. */
  hint: text('hint').notNull(),
  createdAt: text('created_at').notNull().default(now),
  lastUsedAt: text('last_used_at'),
  userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
  /** What it may do in projects without a grant, as in `agentGrants`; `null` follows the person's default. */
  access: text('access'),
  createProjects: integer('create_projects', { mode: 'boolean' }).notNull().default(false),
});

/** What a token may do in a project and those below it. No reference to the project: one in the trash comes back with its grants. */
export const agentGrants = sqliteTable(
  'agent_grant',
  {
    tokenId: text('token_id')
      .notNull()
      .references(() => apiTokens.id, { onDelete: 'cascade' }),
    projectId: text('project_id').notNull(),
    /** `read,create,edit,delete` or part of it; empty = nothing. */
    caps: text('caps').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tokenId, t.projectId] })],
);

/** An agent asks its person for more. */
export const agentRequests = sqliteTable(
  'agent_request',
  {
    id: text('id').primaryKey(),
    tokenId: text('token_id')
      .notNull()
      .references(() => apiTokens.id, { onDelete: 'cascade' }),
    project: text('project').notNull(),
    caps: text('caps').notNull(),
    createProjects: integer('create_projects', { mode: 'boolean' }).notNull().default(false),
    reason: text('reason').notNull(),
    state: text('state').notNull().default('pending'),
    createdAt: text('created_at').notNull(),
    decidedAt: text('decided_at'),
  },
  (t) => [index('agent_request_token_idx').on(t.tokenId)],
);

/* ----------------------------------------------------------------- Relationen */

export const projectRelations = relations(projects, ({ many }) => ({
  categories: many(categories),
  milestones: many(milestones),
  groups: many(groups),
  tasks: many(tasks),
}));

export const taskRelations = relations(tasks, ({ one, many }) => ({
  project: one(projects, { fields: [tasks.projectId], references: [projects.id] }),
  parent: one(tasks, { fields: [tasks.parentId], references: [tasks.id], relationName: 'subtasks' }),
  children: many(tasks, { relationName: 'subtasks' }),
  milestone: one(milestones, { fields: [tasks.milestoneId], references: [milestones.id] }),
  group: one(groups, { fields: [tasks.groupId], references: [groups.id] }),
  category: one(categories, { fields: [tasks.categoryId], references: [categories.id] }),
  mark: one(marks, { fields: [tasks.markId], references: [marks.id] }),
  tags: many(taskTags),
  drawings: many(drawings),
}));

export const milestoneRelations = relations(milestones, ({ one, many }) => ({
  project: one(projects, { fields: [milestones.projectId], references: [projects.id] }),
  tasks: many(tasks),
  log: many(milestoneLog),
  drawings: many(drawings),
}));

/* ---------------------------------------------------------------------- Typen */

export type Project = typeof projects.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Mark = typeof marks.$inferSelect;
export type Milestone = typeof milestones.$inferSelect;
export type Release = typeof releases.$inferSelect;
export type ReleaseStage = typeof releaseStages.$inferSelect;
export type ReleaseHeading = typeof releaseHeadings.$inferSelect;
export type Group = typeof groups.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type TaskTag = typeof taskTags.$inferSelect;
export type Dependency = typeof dependencies.$inferSelect;
export type Drawing = typeof drawings.$inferSelect;
export type MilestoneLogEntry = typeof milestoneLog.$inferSelect;
export type TrashEntry = typeof trash.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type ApiToken = typeof apiTokens.$inferSelect;

export type TaskStatus = (typeof TASK_STATUS)[number];
export type MilestoneStatus = (typeof MILESTONE_STATUS)[number];

/** Where answers of the AI come from, asked in the order of `sort`. */
export const aiProviders = sqliteTable('ai_provider', {
  id: text('id').primaryKey(),
  /** See `AI_KINDS` in `src/shared/ai.ts`. */
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  baseUrl: text('base_url').notNull().default(''),
  model: text('model').notNull(),
  /** Sealed with the key of the server (`secrets.ts`). */
  key: text('key'),
  on: integer('on', { mode: 'boolean' }).notNull().default(true),
  sort: integer('sort').notNull(),
  /** The last one, until an answer arrives. */
  error: text('error'),
  errorAt: text('error_at'),
});

/** How many prompts a day; `null` is unlimited. Whoever is in no other group is in the default one. */
export const aiGroups = sqliteTable(
  'ai_group',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    perDay: integer('per_day'),
    isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [uniqueIndex('ai_group_default_idx').on(t.isDefault).where(sql`${t.isDefault} = 1`)],
);

/** What is different for one person: their group, a number of their own, or no limit. */
export const aiPeople = sqliteTable('ai_person', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  groupId: text('group_id').references(() => aiGroups.id, { onDelete: 'set null' }),
  perDay: integer('per_day'),
  unlimited: integer('unlimited', { mode: 'boolean' }).notNull().default(false),
});

export const aiUsage = sqliteTable(
  'ai_usage',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** In UTC. */
    day: text('day').notNull(),
    count: integer('count').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

/** What the answers have used, as the provider reports it. Of the texts nothing is kept. */
export const aiTokens = sqliteTable(
  'ai_tokens',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** In UTC. */
    day: text('day').notNull(),
    /** By name, so that it stays readable when the provider is gone. */
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    answers: integer('answers').notNull(),
    input: integer('input').notNull(),
    output: integer('output').notNull(),
    /** Answers without a report: stopped halfway, or the provider gives none. */
    unknown: integer('unknown').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day, t.provider, t.model] })],
);

/* ------------------------------------------------------------------- GitHub */

/** What somebody lets the server do at GitHub: keep projects in repositories of theirs. Has nothing to do with how they sign in. */
export const githubAccounts = sqliteTable('github_account', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  login: text('login').notNull(),
  /** The token, sealed with the key of the server. */
  sealed: text('sealed').notNull(),
  /** GitHub has asked for a break: until then nothing at all is asked of it for this person. */
  notBefore: text('not_before'),
});

/** A project that is kept in a repository. */
export const githubSyncs = sqliteTable(
  'github_sync',
  {
    projectId: text('project_id')
      .primaryKey()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** Whose repository and whose token. */
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    repo: text('repo').notNull(),
    private: integer('private', { mode: 'boolean' }).notNull(),
    /** The key the files are encrypted with, sealed with that of the server. `null`: anybody who may see the repository can read them. */
    sealedKey: text('sealed_key'),
    /** Of what was sent last. */
    hash: text('hash'),
    at: text('at'),
    error: text('error'),
    /** When it is sent: `manual`, `time` (every `every` hours) or `changes` (after `every` of them, and what is left once a day). */
    mode: text('mode', { enum: ['manual', 'time', 'changes'] }).notNull().default('time'),
    every: integer('every').notNull().default(1),
    /** How many things have changed since. */
    changes: integer('changes').notNull().default(0),
    /** When it was tried last, and how often in a row it went wrong. */
    triedAt: text('tried_at'),
    failures: integer('failures').notNull().default(0),
    /** A readable copy is to become an encrypted one: `key` waits until the person has saved the key, `go` replaces it. */
    turning: text('turning', { enum: ['key', 'go'] }),
    /** The commit Tasker made last and, while it is being put there, the one after it. Anything else is by somebody else. */
    tip: text('tip'),
    createdAt: text('created_at').notNull().default(now),
  },
  (t) => [index('github_sync_user_idx').on(t.userId), uniqueIndex('github_sync_repo_idx').on(t.repo)],
);

/**
 * What the server answered to a change that came with an `Idempotency-Key`. A client whose connection broke does not
 * know whether its change arrived; when it asks again, it gets this answer and nothing happens twice.
 */
export const answers = sqliteTable(
  'answer',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    /** Method and path: the same key for something else is a mistake. */
    route: text('route').notNull(),
    status: integer('status').notNull(),
    body: text('body').notNull(),
    at: text('at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] }), index('answer_at_idx').on(t.at)],
);
