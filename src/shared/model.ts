/**
 * Die Datentypen, mit denen Server und Client rechnen.
 *
 * Bewusst unabhängig vom Drizzle-Schema: der Server setzt die Zeilen aus den
 * Tabellen zu diesen Objekten zusammen (Labels und Abhängigkeiten werden dabei
 * zu Arrays), der Client bekommt genau diese Form.
 */

/**
 * Fortschrittskette Offen → Bereit → In Progress → Erledigt – das, was
 * gespeichert und gesetzt wird. „Bereit“ heißt: fertig geplant, kann
 * losgehen – nur bei Aufgaben.
 */
export const TASK_STATUS = ['open', 'ready', 'progress', 'done'] as const;
export type SetStatus = (typeof TASK_STATUS)[number];

/**
 * Was angezeigt wird: dazu „Unklar“ und „Blockiert“. Beide werden nicht
 * gesetzt, sondern hängen an der Beschreibung – an offenen Fragen (`- ?`,
 * siehe `questions.ts`) und an Blockiert-Blöcken (`!>`, siehe `blockNotes.ts`).
 */
export const SHOWN_STATUS = ['open', 'ready', 'progress', 'done', 'unclear', 'blocked'] as const;
export type Status = (typeof SHOWN_STATUS)[number];

/** Milestones kennen kein „Bereit“ – gestartet ist für sie dasselbe. */
export const MILESTONE_STATUS = ['open', 'progress', 'done'] as const satisfies readonly SetStatus[];

/** 0 = keine, 1 = hoch, 2 = mittel, 3 = niedrig. */
export type Prio = 0 | 1 | 2 | 3;

/** Reifegrad eines Abschnitts im Designbuch. „Umgesetzt“ ist keiner – das ergibt sich aus den Aufgaben. */
export const MATURITY = ['idee', 'entwurf', 'fest', 'verworfen'] as const;
export type Maturity = (typeof MATURITY)[number];

export const PROJECT_MODES = ['both', 'tasks', 'notes'] as const;
export type ProjectMode = (typeof PROJECT_MODES)[number];
export const NOTE_TYPES = ['both', 'page', 'canvas'] as const;
/** What a page does for its reader; the rules are in `pageJobs.ts`. */
export const PAGE_JOBS = ['links', 'todo', 'meeting', 'journal'] as const;
export type PageJob = (typeof PAGE_JOBS)[number];
export const NOTE_JOBS = ['', 'plain', ...PAGE_JOBS] as const;
export type NoteJob = (typeof NOTE_JOBS)[number];

export type Project = {
  id: string;
  /** Zählt bei jeder Änderung hoch – Grundlage der Konflikterkennung. */
  version: number;
  name: string;
  color: string;
  /** One emoji, or empty: then the dot in its colour stands for it. */
  icon: string;
  /** A picture of its gallery shown as the icon; the emoji or dot stands in while it cannot be seen. */
  iconImageId: string | null;
  order: number;
  /** Vorgabe für das Titelbild der Karten – siehe `coverOf` in der Kartenansicht. */
  coverImageId: string | null;
  /**
   * Bilder der Labels an Abschnitten des Designbuchs, `{ Label: Bild-ID }` –
   * siehe `effectiveCover`.
   */
  labelCovers: Record<string, string>;
  /** What the project was created for – see `shownParts`. */
  mode: ProjectMode;
  /** What its pages may be – see `takesNote`. */
  noteTypes: (typeof NOTE_TYPES)[number];
  /** The project it sits under. It may be one the reader does not see; then it stands at the top. */
  parentId: string | null;
  /** Encrypted: the server only has sealed texts. */
  sealed: boolean;
};

export type Mark = {
  id: string;
  /** Zählt bei jeder Änderung hoch – Grundlage der Konflikterkennung. */
  version: number;
  /** Markierungen gehören zu einem Projekt. */
  projectId: string;
  emoji: string;
  name: string;
  order: number;
  /** Vorgabe für das Titelbild der Karten – siehe `coverOf` in der Kartenansicht. */
  coverImageId: string | null;
};

export type Group = {
  id: string;
  /** Zählt bei jeder Änderung hoch – Grundlage der Konflikterkennung. */
  version: number;
  projectId: string;
  title: string;
  order: number;
  /** `sidequest`: die Nebenquests des Projekts – je Projekt genau eine, nicht löschbar. */
  kind: 'sidequest' | null;
};

/** Fasst Milestones zu einer Version zusammen – siehe PHASE-2.md, „Releases“. */
export type Release = {
  id: string;
  /** Zählt bei jeder Änderung hoch – Grundlage der Konflikterkennung. */
  version: number;
  projectId: string;
  /** Die Versionsbezeichnung, freier Text wie „0.4.0“ – `version` ist schon vergeben. */
  name: string;
  title: string;
  /** Die Einleitung fürs Changelog. */
  desc: string;
  order: number;
  /**
   * Wann alle Milestones fertig sein sollten, nach der Prognose in dem Moment,
   * in dem das Release begonnen wurde (YYYY-MM-DD) – setzt nur der Server.
   * `null`: noch nie begonnen.
   */
  readyPlanned: string | null;
  archivedAt: string | null;
  /**
   * Abgeleitet, nur zum Lesen: die archivierten Milestones, die zum Release
   * zählen (siehe `archivedMembers` im Server). Ändern lässt es sich nicht.
   */
  archivedMilestones: ArchivedMember[];
  /**
   * Abgeleitet, nur zum Lesen: erledigte Bonus-Aufgaben des Releases (gestempelt,
   * außerhalb von Release-Milestones), die nicht mehr im aktiven Bestand sind.
   */
  archivedBonus: number;
};

/** Ein archivierter Milestone eines Releases, so weit, wie ihn ein Client ohne Archiv braucht. */
export type ArchivedMember = {
  id: string;
  ref: number;
  title: string;
  /** Erledigte und alle Aufgaben, gezählt wie der Fortschritt in der App. */
  done: number;
  total: number;
  /** Milestones, auf die er wartet – aktiv oder archiviert. */
  deps: string[];
  /** Milestones, die auf ihn warten – aktiv oder archiviert. */
  dependents: string[];
  /** Nicht zugeordnet, sondern über eine Abhängigkeit mitgezählt. */
  inherited: boolean;
  /** Der geplante Zeitraum, wie am Milestone gesetzt – für den Zeitplan. */
  startDate: string | null;
  endDate: string | null;
};

/** Eine Veröffentlichung je Kanal (itch-Seite, Steam-Demo, …). */
export type ReleaseStage = {
  id: string;
  /** Zählt bei jeder Änderung hoch – Grundlage der Konflikterkennung. */
  version: number;
  releaseId: string;
  name: string;
  order: number;
  /** Gesetzt, sobald auf diesem Kanal veröffentlicht ist. */
  doneAt: string | null;
};

/** Eine Überschrift im Changelog eines Releases – steht zwischen den Einträgen der Tasks. */
export type ReleaseHeading = {
  id: string;
  /** Zählt bei jeder Änderung hoch – Grundlage der Konflikterkennung. */
  version: number;
  releaseId: string;
  title: string;
  /** Platz in der Liste, gemeinsam mit `Task.changelogOrder`. */
  order: number;
};

export type Milestone = {
  id: string;
  /** Kurze, feste Nummer für Verweise im Text ($142) – gemeinsame Folge mit den Tasks. */
  ref: number;
  /** Zählt bei jeder Änderung hoch – Grundlage der Konflikterkennung. */
  version: number;
  projectId: string;
  /** Das Release, zu dem dieser Milestone gehört – höchstens eines. */
  releaseId: string | null;
  title: string;
  desc: string;
  /**
   * Im Plan – nicht gespeichert, sondern abgeleitet (Wunsch des Nutzers): im
   * Plan steht, was zu einem Release zählt (`Workspace.releaseOf`). Der Server
   * liefert die ausdrückliche Zuordnung, der `Workspace` rechnet nach.
   */
  planned: boolean;
  status: SetStatus;
  order: number;
  /** Reihenfolge in der Planung. */
  qorder: number;
  startDate: string | null;
  endDate: string | null;
  endAuto: boolean;
  /** Gesetzt beim Wechsel auf „Erledigt“; das Enddatum bleibt dabei die letzte Zusage. */
  doneAt: string | null;
  /** Wie das Enddatum verschoben wurde, solange der Milestone lief – setzt nur der Server. */
  endChanges: EndChange[];
  archivedAt: string | null;
  /** IDs anderer Milestones, von denen dieser abhängt. */
  deps: string[];
};

/** Eine Verschiebung des Enddatums: `at` als Zeitpunkt, `from`/`to` als YYYY-MM-DD oder `null`. */
export type EndChange = { at: string; from: string | null; to: string | null };

export type Task = {
  id: string;
  /** Kurze, feste Nummer für Verweise im Text ($142) – gemeinsame Folge mit den Milestones. */
  ref: number;
  /** Zählt bei jeder Änderung hoch – Grundlage der Konflikterkennung. */
  version: number;
  projectId: string;
  parentId: string | null;
  milestoneId: string | null;
  groupId: string | null;
  doc: boolean;
  title: string;
  desc: string;
  prio: Prio;
  status: SetStatus;
  doneAt: string | null;
  order: number;
  markId: string | null;
  /** Titelbild der Karte (Kartenansicht, Versuch) – ID eines Galeriebildes. */
  coverImageId: string | null;
  /** Platz in deiner Reihenfolge („Als Nächstes“, „Jetzt“); bei Gleichstand gilt die Baumreihenfolge. */
  playOrder: number;
  /** Stand in „Als Nächstes“ des früheren Boards – wird nirgends mehr gesetzt oder gezeigt. */
  upNext: boolean;
  /** Die Zeile fürs Changelog des Releases; leer heißt: noch nicht entschieden. */
  changelog: string;
  /** Bewusst kein Eintrag im Changelog. */
  changelogSkip: boolean;
  /** Platz in der Liste des Releases, gemeinsam mit den Überschriften. */
  changelogOrder: number;
  /**
   * Mit welchem Release die Aufgabe rausgeht – setzt nur der Server, sobald sie
   * in Arbeit geht oder erledigt wird. Leer in Release-Milestones: dort gilt
   * deren Release (siehe `taskRelease`).
   */
  releasedIn: string | null;
  /**
   * Ins Release gezogen (Wunsch des Nutzers, 20.12.2026): gehört fest dazu und zählt
   * wie ein Milestone für „bereit“. Nur an losen Wurzeln, siehe `taskRelease`.
   */
  releaseId: string | null;
  archivedAt: string | null;
  tags: string[];
  /** IDs anderer Tasks, von denen dieser abhängt. */
  deps: string[];
  /** Nur bei Abschnitten des Designbuchs: der Reifegrad. */
  maturity: Maturity | null;
  /** Der Abschnitt des Designbuchs, den diese Aufgabe umsetzt – höchstens einer. */
  sectionId: string | null;
  /** Nur bei Abschnitten: die Säulen, denen er dient. */
  pillars: string[];
};

/** Eine Säule des Designbuchs: ein Satz, an dem sich jede Idee messen muss. */
export type Pillar = { id: string; version: number; projectId: string; name: string; desc: string; order: number };

/** Ein Begriff im Glossar des Designbuchs. */
export type Term = { id: string; version: number; projectId: string; term: string; desc: string };

export const CATALOG_COLUMN_TYPES = ['text', 'number', 'image', 'task'] as const;
export type CatalogColumnType = (typeof CATALOG_COLUMN_TYPES)[number];
export type CatalogColumn = { id: string; name: string; type: CatalogColumnType };
/** Ein Eintrag: je Spalte ein Wert – Text, Zahl, Emoji oder Bild-Adresse, Verweisnummer einer Aufgabe. */
export type CatalogRow = { id: string; cells: Record<string, string | number | null> };

/** Ein Katalog im Designbuch (Gegner, Level, Gegenstände), eingebettet mit `![[katalog:Name]]`. */
export type Catalog = {
  id: string;
  version: number;
  projectId: string;
  name: string;
  columns: CatalogColumn[];
  rows: CatalogRow[];
  view: 'table' | 'cards';
};

/** A page of notes in Markdown. Pages nest to any depth. */
export type Note = {
  id: string;
  version: number;
  projectId: string;
  parentId: string | null;
  /** Missing in what a device kept from before there were canvases: a page. */
  type?: 'page' | 'canvas';
  /** What it does, see `pageJobs.ts`. Missing in what a device kept from before: nothing. */
  job?: NoteJob;
  icon: string;
  title: string;
  desc: string;
  order: number;
  updatedAt: string;
};

export type Data = {
  projects: Project[];
  marks: Mark[];
  groups: Group[];
  milestones: Milestone[];
  releases: Release[];
  stages: ReleaseStage[];
  headings: ReleaseHeading[];
  tasks: Task[];
  pillars: Pillar[];
  terms: Term[];
  catalogs: Catalog[];
  notes: Note[];
  /**
   * Archivierte Aufgaben, deren Ort noch aktiv ist, samt ihren Unteraufgaben.
   * Sie gehören nicht zu `tasks`: die Arbeitsansichten zeigen sie nicht, nur
   * Zähler und die Listen im Inspektor (siehe `Workspace.countedKids`).
   */
  archivedTasks?: Task[];
};

/** The typefaces to choose from; the first is the default. What each one sets is in `styles.css`. */
export const FONTS = ['jetbrains', 'plex', 'grotesk', 'literata', 'system'] as const;
export type Font = (typeof FONTS)[number];

/** Dauerhafte Einstellungen – im Gegensatz zum reinen Anzeigezustand im Client. */
export type Settings = {
  /** Aufgaben pro Woche, Grundlage von Zeitplan und Prognose. */
  velocity: number;
  theme: 'system' | 'light' | 'dark';
  font: Font;
  /**
   * Obergrenze je Bild in Kilobyte. Erreicht wird sie im Browser über die
   * Qualität und, wenn die nicht reicht, über die Kantenlänge – gerechnet wird
   * sie nicht, sondern gemessen.
   */
  imageMaxKb: number;
  /** Längere Kante eines Bildes in Pixeln; größeres wird verkleinert. */
  imageMaxEdge: number;
  /** Ordner der Galerie (oben im Projekt), in dem Bilder aus dem Designbuch landen. */
  designImageFolder: string;
  /** Ordner der Galerie (oben im Projekt), in dem hochgeladene Titelbilder landen. */
  coverImageFolder: string;
  /** A page without a name of its own goes by its first heading. */
  headingTitles: boolean;
};

/** Erledigt ist kein eigenes Feld – es ist genau dieser Status. */
export const isDone = (x: { status: Status }): boolean => x.status === 'done';

export const isArchived = (x: { archivedAt: string | null }): boolean => x.archivedAt !== null;
