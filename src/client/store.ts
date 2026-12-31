import { track } from './dwell.js';
import { changesOf, picked } from '../shared/dwell.js';
import type { AgentSettings } from '@shared/agents.js';
import type { Github } from '@shared/github.js';
import { decrypt, encrypt } from './encryption.js';
import { startOpening } from './sealedFiles.js';
import { checklistToSubtasks, deleteDrawing } from './sealedWork.js';
import { canvasesAgain, canvasHeard } from './canvas/doc.js';
import { sealer } from './sealer.js';
import { applyFont, applyTheme } from './theme.js';
import { VIEWS, type View } from './where.js';
import { create } from 'zustand';
import type { BulkAction, Kind, Role, Step } from '@shared/api.js';
import { FILE } from './file.js';
import { dayKey } from '@shared/burnup.js';
import type { AddonPresence, ChangeEvent, RefineState } from '@shared/events.js';
import { mergeText } from '@shared/mergeText.js';
import { FONTS, isArchived, type Font, type Milestone, type Note, type NoteJob, type Task } from '@shared/model.js';
import { notePath } from '@shared/notes.js';
import { shownParts, withSubProjects, type ProjectKind } from '@shared/projectMode.js';
import {
  container,
  doneCandidates,
  isFiltering,
  siblings,
  placeLabel,
  unsortedId,
  visibility,
  withFolds,
  type OutlineFilter,
} from '@shared/outline.js';
import { Workspace } from '@shared/workspace.js';
import {
  goesFirst,
  onAiLeft,
  ApiError,
  api,
  unanswered,
  type ArchivePage,
  type Bootstrap,
  type DrawingOwner,
  type ImageEntry,
  type ImageFolder,
  type Settings,
  type TrashList,
} from './api.js';
import { inTurn } from './inTurn.js';
import { added, nameOf, settling, sortOut, textClash, type Unsettled } from './clash.js';
import { copy } from './copy.js';
import { localCopy, mayKeep, namedIn, soon, type Kept } from './localCopy.js';
import { lostIn, Outbox, putBack, type Change } from './outbox.js';
import { draw, drop, editOf, find, fromTrash, newKey, ownId, perform, placeOf, stepsOf, upsert, type Entity, type Fields, type Performed, type Work } from './work.js';
import { MS_STATUS } from './ui/icons.js';
import { fillPreviews } from './ui/previews.js';
import { LOCALE, tx } from '../shared/i18n/index.js';

export { VIEWS, type View };

/** Darstellung als Liste oder Karten – seit dem Designbuch hat keine Ansicht mehr die Wahl. */
export type Layout = 'list' | 'cards';

/** Die Ansichten, die als Liste oder als Karten erscheinen können. Die Doku-Karten sind mit dem Designbuch weggefallen. */
export const LAYOUT_VIEWS = [] as const satisfies readonly View[];
export type LayoutView = (typeof LAYOUT_VIEWS)[number];

/** Vorgabe je Ansicht (Wunsch des Nutzers). */
const LAYOUT_DEFAULT: Record<LayoutView, Layout> = {};

export const isLayoutView = (v: View): v is LayoutView => (LAYOUT_VIEWS as readonly View[]).includes(v);

export const VIEW_LABEL: Record<View, string> = {
  skilltree: tx('store.skillTree'),
  plan: tx('store.plan'),
  design: tx('store.design'),
  timeline: tx('store.timeline'),
  notes: tx('store.overview'),
  diagrams: tx('diagrams.tab'),
  drawings: tx('drawings.tab'),
  bilder: tx('store.images'),
  archive: tx('store.archive'),
  trash: tx('store.trash'),
};

/**
 * Die Reiter im Kopf. Der Papierkorb hängt wie im Prototyp unten in der Seitenleiste.
 * „Bilder“ gibt es im Prototyp nicht – auf Wunsch dazugekommen: die Galerie ist ein Bestand wie das Archiv, kein Teil der Liste.
 * The overview (`notes`) comes first: work and pages of the project, and the page that is open.
 * Der „Skill Tree“: die Arbeit der aktiven Milestones zum Freischalten. Er hat
 * das Board (vier Spalten) abgelöst (Wunsch des Nutzers).
 * Releases, Plan und Backlog sind seit dem 20.12.2026 ein Reiter, der Plan; das Designbuch
 * („Design“, früher „Doku“) steht hinter dem Zeitplan (Wunsch des Nutzers).
 */
export const TABS: View[] = ['notes', 'skilltree', 'plan', 'timeline', 'design', 'diagrams', 'drawings', 'bilder', 'archive'];

/** Views that leave room for a page beside them. */
export const PANE_VIEWS: View[] = ['plan', 'timeline', 'skilltree'];

export type Dialog = 'none' | 'marks' | 'profile' | 'help' | 'search' | 'quick';

/**
 * Der gesamte aktive Datenbestand liegt im Speicher – wie `S` im Prototyp.
 * Nach jeder Änderung wird der Index neu gebaut; das ist billiger als ihn
 * fortzuschreiben und kann nicht auseinanderlaufen.
 *
 * Geschrieben wird vorerst ohne Vorgriff: erst die Antwort des Servers, dann
 * der neue Zustand. Optimistische Änderungen kommen zusammen mit dem
 * Änderungs-Push in Schritt 9.
 */
type State = {
  boot: Bootstrap | null;
  ws: Workspace | null;
  loading: boolean;
  error: string | null;
  /** Kurze Rückmeldung am unteren Rand. */
  toast: string | null;

  /** Welcher Dialog offen ist – immer höchstens einer. Menüs öffnen ihn von überall. */
  dialog: Dialog;
  setDialog: (dialog: Dialog) => void;

  /** `'all'` für „Alle Projekte“, sonst eine Projekt-ID. */
  scope: string;
  /** Zuletzt gewähltes echtes Projekt – dorthin wird angelegt, wenn „alle“ gilt. */
  lastProject: string | null;
  /** Filter aus der Seitenleiste: Label, Markierung, Status. */
  filter: OutlineFilter;
  /** Seitenleiste eingeklappt – pro Gerät. */
  sideCollapsed: boolean;
  /** Liste oder Karten, je Ansicht gewählt und pro Gerät gemerkt. */
  layouts: Record<LayoutView, Layout>;
  setLayout: (view: LayoutView, layout: Layout) => void;
  /** Erledigte Aufgaben im Plan ausgeblendet – pro Gerät gemerkt. */
  hideDone: boolean;
  setHideDone: (hide: boolean) => void;
  /** Auf schmalen Bildschirmen liegt die Seitenleiste als Overlay über allem. */
  sideOpen: boolean;
  view: View;
  selected: string | null;
  /**
   * The open page of the notes, apart from the selected task: both are seen together. In the overview the page
   * fills the view, in `PANE_VIEWS` it stands beside it, below the inspector of a selected task.
   */
  note: string | null;
  /**
   * Kartenansicht (Versuch, Wunsch des Nutzers): die markierte Karte. Ein Klick
   * markiert nur, erst der Doppelklick öffnet den Inspektor
   * (`selected`). Die Tasten gelten dort der markierten Karte.
   */
  marked: string | null;
  mark: (id: string | null) => void;
  /** Zeile, deren Titel gerade im Baum bearbeitet wird. */
  editing: string | null;
  /** Zugeklappte Zeilen – bleibt pro Gerät, nicht auf dem Server. */
  collapsed: Record<string, boolean>;
  /**
   * Zugeklappt, solange ein Filter gilt (Wunsch des Nutzers): beginnt offen,
   * damit kein Treffer verdeckt ist, lässt sich aber klappen. Nur für diese
   * Sitzung; ein neuer Filter fängt wieder offen an.
   */
  filterCollapsed: Record<string, boolean>;
  settings: Settings;

  /** Archiv und Papierkorb werden erst beim Öffnen geholt. */
  archive: ArchivePage | null;
  archiveQuery: string;
  trash: TrashList['entries'] | null;
  trashDays: number;

  /** How many changes wait for the connection. */
  waiting: number;
  /** In how many texts there is something the server does not have. */
  waitingTexts: number;
  /** Canvases with something on them the server does not have. */
  waitingInk: number;
  /** False if it did not work. */
  load: () => Promise<boolean>;
  setScope: (scope: string) => void;
  setFilter: (patch: OutlineFilter) => void;
  toggleSide: () => void;
  cycleTheme: () => Promise<void>;
  setTheme: (theme: Settings['theme']) => Promise<void>;
  setFont: (font: Font) => Promise<void>;
  setHeadingTitles: (headingTitles: boolean) => Promise<void>;
  setView: (view: View) => void;
  select: (id: string | null) => void;
  /**
   * Titel in der Zeile bearbeiten. `isNew` heißt: gerade angelegt – bleibt der
   * Titel leer oder wird abgebrochen, verschwindet die Zeile wieder (Prototyp).
   */
  edit: (id: string | null, isNew?: boolean) => void;
  editingNew: boolean;
  /** Eine eben angelegte, leer gebliebene Zeile spurlos entfernen. */
  discard: (kind: Kind, id: string) => Promise<void>;

  /**
   * Mehrfachauswahl. Nur Aufgaben, wie im Prototyp – Milestones und Gruppen
   * bleiben draußen, weil die Stapel-Aktionen für sie nichts bedeuten.
   */
  multi: Set<string>;
  /** Die sichtbare Zeilenfolge; die Liste meldet sie, Auswahl und Tastatur lesen sie. */
  visible: string[];
  /** Ankerzeile für die Bereichsauswahl mit der Umschalttaste. */
  anchor: string | null;
  setVisible: (ids: string[]) => void;
  toggleMulti: (id: string) => void;
  rangeMulti: (id: string) => void;
  extendMulti: (delta: 1 | -1) => void;
  selectAllVisible: () => void;
  clearMulti: () => void;
  /** Eine Handlung auf der ganzen Auswahl – ein Aufruf, eine Transaktion. */
  bulk: (action: BulkAction, message: (count: number) => string) => Promise<void>;
  /** Die ganze Auswahl endgültig löschen – über den Papierkorb, siehe `purgeAfterTrash`. */
  destroyMulti: () => Promise<void>;
  /**
   * Strg+G: legt an der Stelle der obersten Ausgewählten eine neue Aufgabe an
   * und hängt die Auswahl (ohne Aufgabe: die eine ausgewählte) darunter. Ein
   * Schritt im Rücknahme-Stapel; danach steht der Name der neuen zur Bearbeitung.
   */
  groupUnderNew: () => Promise<void>;

  /**
   * Der Rücknahme-Stapel. Er lebt im Tab, nicht auf dem Server: jede
   * schreibende Handlung legt hier die Gegen-Schritte ab, die sie zurücknehmen
   * würden. Beim Zurücknehmen prüft der Server die `version` mit – eine
   * Rücknahme auf einem überholten Stand wird abgelehnt statt blind ausgeführt.
   */
  undoStack: { label: string; steps: Step[]; /** Went through the queue; `back` takes it back. */ change?: Change; back?: () => void }[];
  /** Zeigt die Kurzmeldung gerade ein „Rückgängig“ an? */
  toastUndo: boolean;
  /**
   * „Anzeigen“ bzw. „Öffnen“ an einer Meldung, wie `toast(msg, {label, fn})` im
   * Prototyp. Gilt nur für die Meldung, zu der es gehört (`toast`) – eine
   * neuere Meldung trägt es so nicht versehentlich weiter.
   */
  toastLink: { toast: string; label: string; run: () => void } | null;
  /**
   * Holt etwas in den Blick und wählt es aus (`goto` im Prototyp): richtiges
   * Projekt und richtige Ansicht, Behälter aufgeklappt, Filter weg, wenn er es
   * verstecken würde.
   */
  reveal: (id: string) => void;
  /** Follows a link in a text: a task opens beside the page that names it instead of taking its place. */
  follow: (id: string) => void;
  /**
   * Die Zeichnung, die das Abzeichen an einer Zeile geöffnet hat (`openDraw` im
   * Prototyp) – unabhängig davon, was im Inspektor steht.
   */
  drawingOpen: { owner: DrawingOwner; id: string } | null;
  openDrawing: (open: { owner: DrawingOwner; id: string } | null) => void;
  /** Versions that do not fit together, the oldest first. `clashLater`: one does not want to decide now. */
  clashes: Unsettled[];
  clashLater: boolean;
  /** Das Abhängigkeits-Board um einen Task oder Milestone, geöffnet aus dem Inspektor. */
  graphOpen: { projectId: string; focusId: string } | null;
  openGraph: (open: { projectId: string; focusId: string } | null) => void;
  /** Klappt die Behälter einer Aufgabe auf (`expandTo` im Prototyp) – nur die Ansicht bleibt. */
  expandTo: (id: string) => void;
  /** Meldung mit eigenem Knopf, etwa „Anzeigen“. */
  sayLink: (message: string, label: string, run: () => void) => void;
  /** Meldung mit „Rückgängig“, das die übergebenen Gegen-Schritte ausführt. */
  sayUndo: (message: string, steps: Step[]) => void;
  undo: () => Promise<void>;
  /**
   * Mehrere Schritte in einer Transaktion, mit Meldung und Rücknahme. Ohne
   * Meldung (`null`) landet nur die Rücknahme auf dem Stapel – etwa beim
   * Umsortieren per Ziehen, das man ohnehin sieht.
   */
  runSteps: (steps: Step[], message: ((count: number) => string) | null) => Promise<void>;
  /** Archiviert alles Erledigte der aktuellen Ansicht – Milestones und Aufgaben. */
  archiveDone: () => Promise<void>;
  toggle: (id: string) => void;
  setCollapsed: (id: string, value: boolean) => void;
  say: (message: string | null) => void;
  setVelocity: (velocity: number) => Promise<void>;
  /** Obergrenze und Kantenlänge für hochgeladene Bilder, Ordner für Designbuch und Titelbilder. */

  /** Der Bestand für die Galerie – samt Verwendungen, aber ohne die Bytes. */
  images: ImageEntry[];
  imagesLoaded: boolean;
  loadImages: () => Promise<void>;
  trashImage: (id: string) => Promise<void>;
  trashImages: (ids: string[]) => Promise<void>;
  /** Endgültig, ohne „Rückgängig“: die Bytes eines Bildes kommen nicht zurück. */
  destroyImages: (ids: string[]) => Promise<void>;
  restoreImage: (id: string) => Promise<void>;

  /**
   * Die Auswahl in der Galerie. Bewusst nicht `selected` und nicht `multi`: der
   * Inspektor soll weiter die offene Aufgabe zeigen, während man daneben Bilder
   * zusammenstellt, die man ihr geben will.
   */
  imageSel: Set<string>;
  setImageSel: (ids: string[]) => void;
  toggleImageSel: (id: string) => void;
  clearImageSel: () => void;

  /** Die Ordner der Galerie und der, in dem sie gerade steht. */
  folders: ImageFolder[];
  folderAt: string | null;
  openFolder: (id: string | null) => void;
  addFolder: (name: string, projectId: string | null, parentId: string | null) => Promise<void>;
  renameFolder: (id: string, name: string) => Promise<void>;
  /** `null` als Ziel heißt: ganz nach oben. */
  moveFolder: (id: string, parentId: string | null) => Promise<void>;
  /** `withContents` legt die Bilder des ganzen Astes in den Papierkorb. */
  deleteFolder: (id: string, withContents?: boolean) => Promise<void>;
  sortIntoFolder: (ids: string[], folderId: string | null) => Promise<void>;

  /**
   * Saves a title and description written on the basis of `base`. What others changed meanwhile stays; where both
   * changed the same spot ours counts, and a message says so.
   */
  saveText: (kind: Kind, id: string, base: { title: string; desc: string }, now: { title: string; desc: string }) => Promise<void>;
  /** `false` if the server did not take it (conflict or error). */
  patch: (kind: Kind, id: string, changes: Record<string, unknown>) => Promise<boolean>;
  /** Creates a note page and opens it. Without a project it goes to the current one. */
  addNote: (input?: { projectId?: string; parentId?: string | null; type?: 'page' | 'canvas'; job?: NoteJob; title?: string; desc?: string; icon?: string }, open?: boolean) => Promise<string | null>;
  /** Legt eine Aufgabe an und gibt ihre ID zurück – für „danach gleich umbenennen“. */
  addTask: (input: Record<string, unknown>) => Promise<string | null>;
  /** A new task has its number (`$142`) only from the server: resolves when that has it. */
  numbered: (id: string | null) => Promise<Task | null>;
  addProject: (name: string, kind?: ProjectKind, parentId?: string | null) => Promise<string | null>;
  /** Projekt, dessen Name gerade in der Seitenleiste bearbeitet wird. */
  editProject: string | null;
  setEditProject: (id: string | null) => void;
  renameProject: (id: string, name: string) => Promise<void>;
  /** Wie im Prototyp: das letzte Projekt bleibt. */
  trashProject: (id: string, forGood?: boolean) => Promise<void>;
  /** Für welches Projekt der Markierungen-Dialog gilt; ohne Angabe das aktuelle. */
  catProject: string | null;
  /** Die Markierungen gehören zu einem Projekt. */
  openMarks: (projectId?: string) => void;
  /**
   * Ohne Angabe ein vorbereiteter Milestone im aktuellen Projekt; mit Release
   * steht er im Plan. Gibt die ID zurück.
   */
  addMilestone: (
    title: string,
    o?: { releaseId?: string | null; projectId?: string },
  ) => Promise<string | null>;
  /** Gibt die ID zurück – „Neue Gruppe“ im Menü benennt sie gleich um. */
  addGroup: (title: string, projectId?: string) => Promise<string | null>;
  /** Ein neues Release samt den Kanälen des vorherigen. Gibt die ID zurück. */
  addRelease: (projectId: string) => Promise<string | null>;
  /** Ein weiterer Kanal an einem Release. */
  addStage: (releaseId: string, name: string) => Promise<void>;
  /** Legt aus einem Milestone ein Release an, das seinen Titel trägt, und ordnet ihn zu. */
  releaseFromMilestone: (milestoneId: string) => Promise<void>;
  /** Kopiert eine Aufgabe samt Unterbaum und wählt die Kopie aus. */
  duplicateTask: (id: string) => Promise<void>;
  /**
   * Macht aus einem Task mit Unteraufgaben einen vorbereiteten Milestone –
   * die Unteraufgaben werden seine Wurzelaufgaben.
   */
  convertToMilestone: (id: string) => Promise<void>;
  convertToTask: (id: string) => Promise<void>;
  /**
   * Checkboxen der Beschreibung zu Unteraufgaben – ohne `items` alle offenen;
   * mit `headings` die Abschnitte unter diesen Überschriften.
   */
  checklistToSubtasks: (id: string, items?: number[], headings?: number[]) => Promise<void>;
  /**
   * Ohne `message` still (nur Rückgängig auf dem Stapel). Mit `message` gibt es
   * eine Meldung mit „Rückgängig“; sie bekommt die Aufgabe am neuen Ort.
   */
  moveTask: (
    id: string,
    target: Record<string, unknown>,
    message?: (moved: Task | null, ws: Workspace | null) => string,
  ) => Promise<void>;
  archiveItem: (kind: 'task' | 'milestone', id: string) => Promise<void>;
  /**
   * Status eines Milestones, `setMsStatus` im Prototyp: „In Progress“ setzt ein
   * fehlendes Startdatum, „Done“ ein fehlendes Enddatum; das automatische
   * Enddatum geht wieder, wenn er doch nicht fertig ist.
   */
  setMilestoneStatus: (id: string, status: 'open' | 'progress' | 'done') => Promise<void>;
  /** `message` ersetzt die übliche Meldung – etwa „In den Papierkorb verschoben“ im Archiv. */
  remove: (kind: Kind, id: string, message?: string) => Promise<void>;
  /** Endgültig löschen – über den Papierkorb, siehe `purgeAfterTrash`. `message` wie bei `remove`. */
  destroy: (kind: Kind, id: string, message?: string) => Promise<void>;
  /** Nimmt auch die Einbettung aus der Beschreibung, mit „Rückgängig“. */
  removeDrawing: (id: string, name: string) => Promise<void>;

  /** Eine Änderung aus einem anderen Tab oder Gerät einspielen. */
  applyEvent: (event: ChangeEvent) => void;

  /** Welche Editor-Addons (Godot) gerade verbunden sind. */
  addons: AddonPresence[];
  /** Not signed in; only possible with something opened by its link. */
  guest: boolean;
  /** The project or page whose share dialog is open. */
  sharing: string | null;
  /** The project whose encryption is shown. */
  encryption: string | null;
  /** Encrypted projects this device has no key for. */
  locked: string[];
  /** How many pictures and files still have to get the key of their project. */
  filesLeft: number;
  /** The id of the signed-in person. */
  me: string | null;
  /** Takes oneself off the list of a project or page somebody else shared. */
  leave: (id: string) => Promise<void>;
  setSharing: (id: string | null) => void;
  /** The folder open in the tab Diagrams, a page; `null`: the top. */
  folder: string | null;
  /** The desktop app runs the server for one person: nobody to share with. */
  local: boolean;
  showEncryption: (id: string | null) => void;
  /** `null` until asked, and without a session of one's own. */
  github: Github | null;
  loadGithub: () => Promise<void>;
  /** Connections of AI agents and what they ask for. `null` until asked, and without a session of one's own. */
  agents: AgentSettings | null;
  /** `quiet`: without a message about new requests. */
  loadAgents: (quiet?: boolean) => Promise<void>;
  /** The project whose copy on GitHub is shown, or `'restore'`. */
  githubDialog: string | null;
  /** The task or milestone the AI is asked about, and where on the screen that shows. */
  asksAi: { kind: 'task' | 'milestone'; id: string; about: 'title' | 'desc'; place: { left: number; top: number; bottom: number } } | null;
  showGithub: (id: string | null) => void;
  /** Turns encryption of a project on or off. Throws if that did not work; then nothing has changed. */
  setEncryption: (id: string, on: boolean) => Promise<void>;
  /** Je Aufgabe der letzte Auftrag „In Godot verfeinern“ und wie es darum steht. */
  refines: Record<string, { requestId: string; state: RefineState; message: string | null }>;
  refineInGodot: (taskId: string, prompt?: string) => Promise<void>;
  /** Steht die Verbindung zum Änderungs-Strom? */
  live: boolean;
  setLive: (live: boolean) => void;
  /** The session ended while something was open; what is written now is not saved. */
  signedOut: boolean;

  /** `more`: die nächste Seite anhängen statt neu zu laden. */
  loadArchive: (more?: boolean) => Promise<void>;
  /** Für welche Auswahl und Suche die geladene Archivseite gilt. */
  archiveFor: string;
  setArchiveQuery: (q: string) => void;
  /** Aufgeklappte Einträge im Archiv – pro Gerät, wie `archOpen` im Prototyp. */
  archOpen: Record<string, boolean>;
  setArchOpen: (id: string, open: boolean) => void;
  unarchive: (kind: 'task' | 'milestone', id: string) => Promise<void>;
  loadTrash: () => Promise<void>;
  restoreTrash: (id: string) => Promise<void>;
  purgeTrash: (id: string) => Promise<void>;
  /** „Papierkorb leeren“ fragt erst nach – in der Kopfzeile, wie im Prototyp. */
  trashConfirm: boolean;
  setTrashConfirm: (value: boolean) => void;
  emptyTrash: (ids: string[]) => Promise<void>;
};

const COLLAPSED_KEY = 'tasker.collapsed';
const SCOPE_KEY = 'tasker.scope';
const SIDE_KEY = 'tasker.side';
const LAYOUT_KEY = 'tasker.layouts';
const ARCH_OPEN_KEY = 'tasker.archOpen';
const HIDE_DONE_KEY = 'tasker.hideDone';

const readLocal = <T>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

const writeLocal = (key: string, value: unknown): void => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Privates Fenster oder gesperrter Speicher – nicht weiter schlimm.
  }
};

/** Die gemerkten Darstellungen – was fehlt oder nicht passt, nimmt die Vorgabe. */
function readLayouts(): Record<LayoutView, Layout> {
  const saved = readLocal<Partial<Record<string, unknown>>>(LAYOUT_KEY, {});
  const out = { ...LAYOUT_DEFAULT };
  for (const v of LAYOUT_VIEWS) {
    const l = saved?.[v];
    if (l === 'list' || l === 'cards') (out as Record<string, Layout>)[v] = l;
  }
  return out;
}

export const useStore = create<State>((set, get) => ({
  boot: null,
  ws: null,
  loading: true,
  error: null,
  toast: null,
  dialog: 'none',
  setDialog: (dialog) => set({ dialog }),
  scope: readLocal<string>(SCOPE_KEY, 'all'),
  lastProject: null,
  filter: { tag: null, markId: null, status: null },
  sideCollapsed: readLocal<boolean>(SIDE_KEY, false),
  layouts: readLayouts(),
  setLayout: (view, layout) => {
    const layouts = { ...get().layouts, [view]: layout };
    writeLocal(LAYOUT_KEY, layouts);
    set({ layouts });
  },
  hideDone: readLocal<boolean>(HIDE_DONE_KEY, false),
  setHideDone: (hideDone) => {
    writeLocal(HIDE_DONE_KEY, hideDone);
    set({ hideDone });
  },
  sideOpen: false,
  view: 'notes',
  selected: null,
  note: null,
  marked: null,
  mark: (marked) => set({ marked }),
  editing: null,
  collapsed: readLocal<Record<string, boolean>>(COLLAPSED_KEY, {}),
  filterCollapsed: {},
  settings: { velocity: 8, theme: 'system', font: FONTS[0], imageMaxKb: 500, imageMaxEdge: 2560, designImageFolder: 'GDD', coverImageFolder: tx('store.cardImages'), headingTitles: true },
  guest: false,
  sharing: null,
  encryption: null,
  locked: [],
  filesLeft: 0,
  me: null,
  leave: async (id) => {
    try {
      await api.unsharePerson(id, get().me ?? '');
      await get().load();
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.changeFailed') });
    }
  },
  setSharing: (sharing) => set({ sharing }),
  folder: null,
  local: false,
  showEncryption: (encryption) => set({ encryption }),
  github: null,
  // Without an answer the feature just stays away.
  loadGithub: () => api.github().then((github) => set({ github }), () => undefined),
  agents: null,
  loadAgents: async (quiet = false) => {
    const before = get().agents;
    // Without an answer (an older server, no connection) it just stays as it is.
    const agents = await api.agents().catch(() => null);
    if (!agents) return;
    set({ agents });
    const fresh = agents.requests.find((r) => r.state === 'pending' && !before?.requests.some((b) => b.id === r.id));
    if (fresh && !quiet) get().say(tx('agents.toast', agents.connections.find((t) => t.id === fresh.tokenId)?.name ?? ''));
  },
  githubDialog: null,
  asksAi: null,
  showGithub: (githubDialog) => set({ githubDialog }),
  setEncryption: async (id, on) => {
    const projects = get().boot?.projects ?? [];
    // Its sub-projects show up in it, so they go along. It comes last: if one fails, trying again does the rest.
    const all = withSubProjects(projects, id).filter((p) => projects.find((x) => x.id === p)?.sealed !== on);
    try {
      for (const p of all.reverse()) await (on ? encrypt : decrypt)(p);
    } finally {
      // The steps still hold the texts as they were before.
      set({ undoStack: [] });
      await get().load();
    }
    get().say(tx(on ? 'routes.encrypted' : 'routes.decrypted'));
  },
  archive: null,
  archiveQuery: '',
  trash: null,
  trashDays: 30,

  waiting: 0,
  waitingTexts: 0,
  waitingInk: 0,
  load: async () => {
    set({ loading: true, error: null });
    try {
      const { boot: came, settings } = await fromServer();
      const strays = came.strays ?? [];
      if (sealer.any || strays.length) await startOpening();
      base = came;
      await restore();
      keepCopy(settings);
      if (sealer.any) void localCopy.dropReadable((id) => !!sealer.projectOf(id));
      // Something may have been sent while the queue was read.
      const boot = overlaid(base);
      const known = (id: string): boolean => boot.projects.some((p) => p.id === id);
      // By a link: the sub-project one is in, else the one the link leads to; for a page its project.
      const scope = FILE
        ? known(get().scope) ? get().scope : known(FILE) ? FILE : (boot.projects[0]?.id ?? 'all')
        : get().scope === 'all' || known(get().scope) ? get().scope : 'all';
      const lastProject =
        scope !== 'all' ? scope : (get().lastProject ?? boot.projects[0]?.id ?? null);

      applyTheme(settings.theme);
      applyFont(settings.font);
      const ws = new Workspace(boot);
      // Was inzwischen weg ist – archiviert, gelöscht, woanders hin – fällt aus der Auswahl.
      const multi = new Set([...get().multi].filter((id) => ws.task(id)));
      // The open note can also go with its parent page or on another device.
      const isOpen = (n: Note): boolean => n.id === get().note;
      const noteGone = !!get().boot?.notes.some(isOpen) && !boot.notes.some(isOpen);
      set({
        boot, ws, settings, scope, lastProject, loading: false, multi, locked: sealer.locked, addons: boot.addons ?? [],
        ...(noteGone ? { note: null } : {}),
      });
      canvasesAgain();
      void api
        .fixFiles(strays.filter((f) => mayEdit(get(), f.projectId)), (filesLeft) => set({ filesLeft }))
        .then(() => (strays.length && get().imagesLoaded ? get().loadImages() : null));
      /**
       * Archiv und Papierkorb ziehen mit: offen neu geholt, sonst verworfen und
       * beim nächsten Öffnen geladen. So zeigt keine Ansicht einen alten Stand.
       */
      await Promise.all([
        get().view === 'archive' ? get().loadArchive() : set({ archive: null }),
        get().view === 'trash' || get().trash ? get().loadTrash() : null,
        // Die Galerie zieht mit, sobald sie einmal geladen war: die Verwendungen
        // stehen sonst auf dem Stand von vorher.
        get().view === 'bilder' || get().imagesLoaded ? get().loadImages() : null,
      ]);
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : tx('store.loadingFailed');
      const status = (e as Partial<ApiError>).status;
      // A link that was taken back: nothing of it stays on the screen. The reload says why.
      if (FILE && get().boot && (status === 401 || status === 404)) location.reload();
      else if (status === 401) void sessionOver();
      // What is there already stays on the screen.
      if (!get().boot) set({ error: message, loading: false });
      else set({ loading: false });
      return false;
    }
  },

  setScope: (scope) => {
    // Looking around in somebody's link leaves one's own place alone.
    if (!FILE) writeLocal(SCOPE_KEY, scope);
    const { view, note } = get();
    // A project opens with its overview; beside another view a page of its own may stay.
    const stays =
      view !== 'notes' &&
      (scope === 'all' || inScope({ ...get(), scope }, get().boot?.notes.find((n) => n.id === note)?.projectId ?? ''));
    set({
      scope,
      ...(stays ? {} : { note: null }),
      folder: null,
      ...(scope === 'all' ? {} : { lastProject: scope }),
      selected: null,
      editing: null,
      archive: null,
      sideOpen: false,
    });
  },

  setFilter: (patch) => set({ filter: { ...get().filter, ...patch }, filterCollapsed: {}, sideOpen: false }),

  // Wie im Prototyp: mobil öffnet und schließt das Overlay, am Desktop wird
  // dauerhaft ein- oder ausgeklappt.
  toggleSide: () => {
    if (window.matchMedia('(max-width: 900px)').matches) {
      set({ sideOpen: !get().sideOpen });
      return;
    }
    const sideCollapsed = !get().sideCollapsed;
    writeLocal(SIDE_KEY, sideCollapsed);
    set({ sideCollapsed });
  },

  cycleTheme: async () => {
    const order: Settings['theme'][] = ['system', 'light', 'dark'];
    const theme = order[
      (order.indexOf(get().settings.theme) + 1) % order.length
    ] as Settings['theme'];
    await get().setTheme(theme);
  },

  setTheme: async (theme) => {
    // Erst umschalten, dann sichern: die Darstellung soll nicht auf das Netz warten.
    applyTheme(theme);
    set({ settings: { ...get().settings, theme } });
    try {
      set({ settings: await api.putSettings({ theme }) });
    } catch {
      // Beim nächsten Laden zählt wieder, was auf dem Server steht.
    }
  },

  setFont: async (font) => {
    applyFont(font);
    set({ settings: { ...get().settings, font } });
    try {
      set({ settings: await api.putSettings({ font }) });
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.couldNotSetFont') });
    }
  },

  setHeadingTitles: async (headingTitles) => {
    set({ settings: { ...get().settings, headingTitles } });
    try {
      set({ settings: await api.putSettings({ headingTitles }) });
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.couldNotSaveSetting') });
    }
  },

  // Die Auswahl bleibt beim Reiterwechsel stehen (Wunsch des Nutzers): so kann
  // man Tasks aus einer anderen Ansicht auf die Abhängigkeiten im Inspektor ziehen.
  setView: (view) =>
    set({
      view,
      editing: null,
      sideOpen: false,
      marked: null,
      // The tab leads to the overview itself. From a page to any other view, the page comes along.
      ...(view === 'notes' ? { note: null } : {}),
    }),

  setVelocity: async (velocity) => {
    try {
      set({ settings: await api.putSettings({ velocity }) });
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.couldNotSetVelocity') });
    }
  },

  // Den Inspektor zu schließen hebt auch die Auswahl auf (so wie im Prototyp).
  // Was im Inspektor aufgeht, ist damit auch markiert.
  select: (id) => set({ selected: id, editing: null, ...(id ? { marked: id } : {}) }),

  editingNew: false,
  // Eine Gruppe hat keinen Inspektor – sie umzubenennen wählt nichts aus.
  edit: (editing, isNew = false) =>
    set({
      editing,
      editingNew: !!editing && isNew,
      ...(editing && !get().boot?.groups.some((g) => g.id === editing) ? { selected: editing } : {}),
    }),

  discard: async (kind, id) => {
    const { boot, selected } = get();
    if (!boot) return;
    const parent = boot.tasks.find((t) => t.id === id)?.parentId ?? null;
    if (selected === id) set({ selected: parent });
    // Papierkorb und gleich wieder hinaus: so bleibt keine Spur und kein Rückgängig.
    queue(worked('', [stepsOf(boot, [{ op: 'trash', kind, id }]), { do: 'purge' }]), null, false);
  },

  /* ------------------------------------------------------ Mehrfachauswahl */

  multi: new Set<string>(),
  visible: [],
  anchor: null,

  setVisible: (ids) => {
    const cur = get().visible;
    if (cur.length === ids.length && cur.every((id, i) => id === ids[i])) return;
    set({ visible: ids });
  },

  /**
   * Strg-Klick. Ist noch nichts ausgewählt, kommt die gerade markierte Zeile
   * mit dazu – sonst verlöre man sie beim ersten Strg-Klick aus dem Blick.
   */
  toggleMulti: (id) => {
    const { multi, selected, ws } = get();
    if (!ws?.task(id)) return;
    const next = new Set(multi);
    if (!next.size && selected && selected !== id && ws.task(selected)) next.add(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    set({ multi: next, anchor: id });
  },

  /** Umschalt-Klick: alles zwischen Anker und angeklickter Zeile. */
  rangeMulti: (id) => {
    const { multi, visible, anchor, selected, ws } = get();
    if (!ws) return;
    const from = visible.indexOf(anchor ?? selected ?? '');
    const to = visible.indexOf(id);
    if (from < 0 || to < 0) {
      get().toggleMulti(id);
      return;
    }
    const next = new Set(multi);
    if (!next.size && selected && ws.task(selected)) next.add(selected);
    for (const rid of visible.slice(Math.min(from, to), Math.max(from, to) + 1)) {
      if (ws.task(rid)) next.add(rid);
    }
    set({ multi: next });
  },

  /** Umschalt plus Pfeiltaste: die Auswahl wächst um die nächste Zeile. */
  extendMulti: (delta) => {
    const { multi, visible, anchor, selected, ws } = get();
    if (!ws) return;
    const at = visible.indexOf(anchor && multi.size ? anchor : (selected ?? ''));
    const next = visible[Math.max(0, Math.min(visible.length - 1, at + delta))];
    if (!next || !ws.task(next)) return;
    const set_ = new Set(multi);
    if (!set_.size && selected && ws.task(selected)) set_.add(selected);
    set_.add(next);
    set({ multi: set_, anchor: next });
    document.querySelector(`[data-row="${next}"]`)?.scrollIntoView({ block: 'nearest' });
  },

  selectAllVisible: () => {
    const { visible, ws } = get();
    if (!ws) return;
    const multi = new Set(visible.filter((id) => ws.task(id)));
    set({ multi, toast: tx('store.tasksSelected', multi.size) });
  },

  clearMulti: () => {
    if (!get().multi.size) return;
    set({ multi: new Set(), anchor: null });
  },

  bulk: async (action, message) => bulkRun(action, message),

  destroyMulti: async () =>
    bulkRun({ type: 'trash' }, (c) => tx('store.permanentlyDeleted', c, c === 1 ? tx('store.task') : tx('store.tasks')), true),

  groupUnderNew: async () => {
    const { ws, multi, selected, visible } = get();
    if (!ws) return;
    const chosen = (multi.size ? [...multi] : selected ? [selected] : [])
      .map((id) => ws.task(id))
      .filter((t): t is Task => !!t);
    // Unteraufgaben ausgewählter Aufgaben wandern ohnehin mit.
    const picked = new Set(chosen.map((t) => t.id));
    const top = chosen.filter((t) => !ws.ancestors(t).some((a) => picked.has(a.id)));
    if (!top.length) return;
    if (new Set(top.map((t) => t.projectId)).size > 1) {
      set({ toast: tx('store.onlyTasksFromOneProject'), toastUndo: false });
      return;
    }
    const order = (id: string): number => {
      const i = visible.indexOf(id);
      return i < 0 ? Number.MAX_SAFE_INTEGER : i;
    };
    top.sort((a, b) => order(a.id) - order(b.id));
    const first = top[0] as Task;
    // Die neue steht dort, wo bisher die oberste Ausgewählte stand.
    const place = { ...container(first), ...(first.doc && !first.parentId ? { doc: true } : {}) };
    const index = siblings(ws, first).indexOf(first);

    const boot = get().boot as Bootstrap;
    const id = ownId('task');
    const title = tx('store.newTask');
    const made: Work = { do: 'create', kind: 'task', input: { id, title, projectId: first.projectId, ...place } };
    const there = draw(boot, made);
    const put = stepsOf(there, [{ op: 'move', id, version: 1, target: { ...place, index: Math.max(0, index) } }]);
    const works = [made, put, placeOf(draw(there, put), top.map((t) => t.id), { parentId: id })];
    const n = top.length;
    queue(worked(title, works), tx('store.combinedUnderANewTask', n, n === 1 ? tx('store.task') : tx('store.tasks')), true);
    get().setCollapsed(id, false);
    set({ multi: new Set(), anchor: null });
    get().edit(id);
  },

  /* ------------------------------------------------------------ Rücknahme */

  undoStack: [],
  toastUndo: false,
  toastLink: null,
  sayLink: (message, label, run) => linked(message, label, run),
  sayUndo: (message, steps) => remember(message, steps),
  drawingOpen: null,
  openDrawing: (drawingOpen) => set({ drawingOpen }),
  clashes: [],
  clashLater: false,
  graphOpen: null,
  openGraph: (graphOpen) => set({ graphOpen }),

  expandTo: (id) => {
    const ws = get().ws;
    const m = ws?.milestone(id);
    const t = m ? null : ws?.task(id);
    if (!ws || (!m && !t)) return;
    const ids: string[] = [];
    if (m) ids.push(m.id);
    if (t) {
      for (const a of ws.ancestors(t)) ids.push(a.id);
      const root = ws.root(t);
      if (root.milestoneId) ids.push(root.milestoneId);
      else if (root.groupId) ids.push(root.groupId);
      else if (!ws.isDoc(root)) ids.push(unsortedId(root.projectId));
    }
    // Beide Klappzustände – der gefilterte gilt, solange ein Filter gesetzt ist.
    const collapsed = { ...get().collapsed };
    const filterCollapsed = { ...get().filterCollapsed };
    for (const x of ids) collapsed[x] = filterCollapsed[x] = false;
    writeLocal(COLLAPSED_KEY, collapsed);
    set({ collapsed, filterCollapsed });
  },

  reveal: (id) => {
    const s = get();
    const ws = s.ws;
    const path = notePath(s.boot?.notes ?? [], id);
    const note = path.at(-1);
    if (note) {
      if (!inScope(s, note.projectId)) get().setScope(note.projectId);
      const collapsed = { ...s.collapsed };
      for (const up of [...path.slice(0, -1), ...notePath(s.boot?.projects ?? [], note.projectId)]) collapsed[up.id] = false;
      writeLocal(COLLAPSED_KEY, collapsed);
      set({
        // Beside the plan it takes the place of the inspector; in the overview an open task stays next to it.
        ...(s.view === 'notes' ? {} : { selected: null }),
        ...(PANE_VIEWS.includes(s.view) ? {} : { view: 'notes' }),
        note: id,
        collapsed,
        multi: new Set(),
        editing: null,
        sideOpen: false,
      });
      return;
    }
    const m = ws?.milestone(id) ?? null;
    const t = m ? null : (ws?.task(id) ?? null);
    const x = m ?? t;
    if (!ws) return;
    const scope = x && !inScope(s, x.projectId) ? x.projectId : s.scope;
    const scoped =
      scope !== s.scope
        ? { scope, lastProject: scope, archive: null }
        : {};
    if (scope !== s.scope && !FILE) writeLocal(SCOPE_KEY, scope);

    // Archiviertes zeigt das Archiv – ungefiltert und mit aufgeklappten Behältern.
    // Was nicht im aktiven Bestand liegt, ist archiviert.
    if (!x || (m && isArchived(m)) || (t && !ws.isActive(t))) {
      const archOpen = { ...s.archOpen };
      if (t) {
        for (const a of ws.ancestors(t)) archOpen[a.id] = true;
        const root = ws.root(t);
        if (root.milestoneId) archOpen[root.milestoneId] = true;
      }
      writeLocal(ARCH_OPEN_KEY, archOpen);
      set({ ...scoped, view: 'archive', archiveQuery: '', archOpen, selected: id, editing: null, sideOpen: false });
      return;
    }

    get().expandTo(id);
    const collapsed = get().collapsed;
    const view = homeView(ws, id, s.view);
    const filter = s.filter;
    const hidden = t && !visibility(ws, filter)(t);
    set({
      ...scoped,
      ...(hidden ? { filter: { tag: null, markId: null, status: null } } : {}),
      view,
      collapsed,
      selected: id,
      editing: null,
      sideOpen: false,
    });
    requestAnimationFrame(() =>
      document.querySelector(`[data-row="${id}"]`)?.scrollIntoView({ block: 'nearest' }),
    );
  },

  follow: (id) => {
    const { ws, view, select, reveal } = get();
    const t = ws?.task(id);
    const m = ws?.milestone(id);
    const active = t ? ws?.isActive(t) && !ws.isDoc(t) : m && !isArchived(m);
    if (view === 'notes' && active) select(id);
    else reveal(id);
  },

  undo: async () => {
    const stack = get().undoStack;
    const entry = stack[stack.length - 1];
    if (!entry) {
      set({ toast: tx('store.nothingToUndo'), toastUndo: false });
      return;
    }
    set({ undoStack: stack.slice(0, -1) });
    if (entry.back) return entry.back();

    try {
      await api.steps(entry.steps);
      await get().load();
      set({ toast: tx('store.undone'), toastUndo: false });
    } catch (e) {
      await get().load();
      const stale = e instanceof ApiError && e.status === 409;
      set({
        toast: stale
          ? tx('store.changedElsewhereInTheMeantime')
          : e instanceof Error
            ? e.message
            : tx('store.undoFailed'),
        toastUndo: false,
      });
    }
  },

  runSteps: async (steps, message) => {
    const { boot } = get();
    if (!boot || !steps.length) return;
    const first = steps[0] as Step;
    const kind = 'kind' in first ? first.kind : 'task';
    const title = 'id' in first ? nameOf(find(boot, kind, first.id)) : '';
    queue(worked(title, [stepsOf(boot, steps)]), message ? message(steps.length) : null, true);
  },

  archiveDone: async () => {
    const state = get();
    const { ws, view } = state;
    if (!ws || view !== 'plan') return;

    const found = doneCandidates(ws, { projectIds: scopeProjectIds(state) });
    const steps: Step[] = [
      ...found.milestones.map((m) => ({ op: 'archive' as const, kind: 'milestone' as const, id: m.id })),
      ...found.tasks.map((t) => ({ op: 'archive' as const, kind: 'task' as const, id: t.id })),
    ];
    if (!steps.length) {
      set({ toast: tx('store.nothingFinishedToArchive'), toastUndo: false });
      return;
    }
    await get().runSteps(steps, (n) =>
      tx('store.archivedCount', n, n === 1 ? tx('store.entry') : tx('store.entries')),
    );
  },

  toggle: (id) => get().setCollapsed(id, !collapsedOf(get())[id]),

  setCollapsed: (id, value) => {
    if (isFiltering(get().filter)) {
      set({ filterCollapsed: { ...get().filterCollapsed, [id]: value } });
      return;
    }
    const collapsed = { ...get().collapsed, [id]: value };
    writeLocal(COLLAPSED_KEY, collapsed);
    set({ collapsed });
  },

  say: (toast) => set({ toast, toastUndo: false, toastLink: null }),

  saveText: async (kind, id, base, { title, desc }) => {
    const now = (): Entity | undefined => (get().boot ? find(get().boot as Bootstrap, kind, id) : undefined);
    // The editor drops empty lines at the start and knows only one kind of line end.
    const plain = (s: string): string => s.replace(/\r\n?/g, '\n').replace(/^\n+/, '');
    for (let i = 0; i < 3; i++) {
      const current = now() as Task | undefined;
      // Without one it lies in the archive.
      const { text, lost } = mergeText(plain(base.desc), desc, current ? plain(current.desc) : plain(base.desc));
      const changes = {
        ...(title !== base.title ? { title } : {}),
        ...(text !== plain(current?.desc ?? base.desc) ? { desc: text } : {}),
      };
      if (!Object.keys(changes).length) return;
      if (await get().patch(kind, id, changes)) {
        const { boot } = get();
        const kept = !!boot && mayCopy() && (localCopy.guarded || mayKeep([editOf(boot, kind, id, changes)], [boot]));
        if (lost && current) ask([textClash({ kind, id, base: plain(base.desc), ours: desc, theirs: plain(current.desc) }, nameOf(current))], kept);
        // A first try that came too late has said so.
        else if (i) get().say(null);
        return;
      }
      if (now()?.version === current?.version) return;
    }
  },

  /**
   * Die Zeile ändert sich sofort; zum Server geht es durch die Warteschlange. Lehnt er
   * es ab, gilt wieder der alte Stand, und die Meldung sagt es.
   */
  patch: async (kind, id, changes) => {
    const boot = get().boot;
    if (!boot) return false;
    const current = find(boot, kind, id);
    if (!current) {
      // Nicht im aktiven Bestand: vielleicht im Archiv, das der Inspektor gerade zeigt.
      return patchArchived(kind, id, changes);
    }

    queue(worked(nameOf(current), [editOf(boot, kind, id, changes)]), null, true);
    return true;
  },

  addNote: async (input = {}, open = true) => {
    const projectId = input.projectId ?? projectFor(get(), 'notes');
    if (!projectId) return null;
    const id = make('note', { ...input, projectId, parentId: input.parentId ?? null });
    if (open) get().reveal(id);
    return id;
  },

  addTask: async (input) => make('task', input),

  numbered: async (id) => {
    await outbox.flushed(true);
    const t = id ? get().ws?.task(id) : null;
    return t?.ref ? t : null;
  },

  addProject: async (name, kind = { mode: 'both', noteTypes: 'both' }, parentId = null) => {
    const id = make('project', { name, ...kind, parentId });
    if (parentId) get().setCollapsed(parentId, false);
    get().setScope(id);
    set({ view: kind.mode === 'notes' ? 'notes' : 'plan', toast: tx('store.projectCreated', name) });
    return id;
  },

  editProject: null,
  setEditProject: (editProject) => set({ editProject }),

  renameProject: async (id, name) => {
    set({ editProject: null });
    const before = get().ws?.project(id)?.name;
    const next = name.trim();
    if (!next || next === before) return;
    await get().patch('project', id, { name: next });
    // Nur melden, wenn es geklappt hat – sonst steht dort schon der Fehler.
    if (get().ws?.project(id)?.name === next) {
      set({ toast: tx('store.projectIsNowCalled', next), toastUndo: true });
    }
  },

  trashProject: async (id, forGood = false) => {
    const { ws } = get();
    const p = ws?.project(id);
    if (!ws || !p) return;
    if (ws.projects.length <= 1) {
      set({ toast: tx('store.theLastProjectCannotBe'), toastUndo: false });
      return;
    }
    const fallback = ws.projects.find((x) => x.id !== id)?.id ?? 'all';
    const n = get().boot?.tasks.filter((x) => x.projectId === id).length ?? 0;
    const tasks = `${n} ${n === 1 ? tx('store.task') : tx('store.tasks')}`;
    if (get().scope === id) get().setScope(fallback);
    if (get().lastProject === id) set({ lastProject: fallback === 'all' ? null : fallback });
    removeNow('project', id, forGood, tx(forGood ? 'store.projectWithPermanentlyDeleted' : 'store.projectWithMovedToTrash', p.name, tasks));
  },

  catProject: null,
  openMarks: (projectId) => set({ catProject: projectId ?? null, dialog: 'marks' }),

  addMilestone: async (title, o) => {
    const projectId = o?.projectId ?? currentProjectId(get());
    return projectId ? make('milestone', { projectId, title, ...(o?.releaseId ? { releaseId: o.releaseId } : {}) }) : null;
  },

  addGroup: async (title, projectIdArg) => {
    const projectId = projectIdArg ?? currentProjectId(get());
    return projectId ? make('group', { projectId, title }) : null;
  },

  addRelease: async (projectId) => make('release', { projectId }),

  addStage: async (releaseId, name) => void make('stage', { releaseId, name }),

  releaseFromMilestone: async (milestoneId) => {
    const { boot, ws } = get();
    const m = ws?.milestone(milestoneId);
    if (!boot || !m) return;
    const id = ownId('release');
    const works: Work[] = [
      { do: 'create', kind: 'release', input: { id, projectId: m.projectId, title: m.title } },
      editOf(boot, 'milestone', m.id, { releaseId: id }),
    ];
    queue(worked(m.title, works), null, false);
    linked(tx('store.releaseCreatedTheVersionIs'), tx('store.goToRelease'), () => {
      get().setView('plan');
      get().select(id);
    });
  },

  duplicateTask: async (id) => {
    await outbox.flushed();
    try {
      const task = get().ws?.task(id);
      const copy = await api.duplicate(id, task ? tx('repo.copy', task.title).slice(0, 500) : undefined);
      await get().load();
      // Anlegen lässt sich nicht zurücknehmen – deshalb nur die Meldung.
      set({ selected: copy.id, toast: tx('store.duplicated'), toastUndo: false });
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.duplicatingFailed') });
    }
  },

  convertToMilestone: async (id) => {
    await outbox.flushed();
    const task = get().ws?.task(id);
    if (!task) return;
    try {
      const { id: msId, count, undo } = await api.convert(id, task.version);
      await get().load();
      // Der neue Milestone steht im Backlog – gleich hinschauen.
      get().reveal(msId);
      remember(
        tx('store.isNowAMilestoneWith', task.title || tx('store.untitled'), count, count === 1 ? tx('store.task') : tx('store.tasks')),
        undo,
      );
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.convertingFailed') });
    }
  },

  convertToTask: async (id) => {
    await outbox.flushed();
    const ms = get().ws?.milestone(id);
    if (!ms) return;
    try {
      const { id: taskId, count, undo } = await api.convertMilestone(id, ms.version);
      await get().load();
      // Der neue Task steht im Backlog unter „Unsortiert“ – gleich hinschauen.
      get().reveal(taskId);
      remember(
        tx('store.isNowATask', ms.title || tx('store.untitled'), count ? tx('store.withSubtasks', count, count === 1 ? tx('store.subtask') : tx('store.subtasks')) : ''),
        undo,
      );
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.convertingFailed') });
    }
  },

  checklistToSubtasks: async (id, items, headings) => {
    await outbox.flushed();
    const task = get().ws?.task(id);
    if (!task) return;
    try {
      const { count, undo } = await (sealer.projectOf(id)
        ? checklistToSubtasks(task, items, headings)
        : api.checklist(id, task.version, items, headings));
      get().setCollapsed(id, false);
      await get().load();
      remember(count === 1 ? tx('store.oneSubtaskCreated') : tx('store.subtasksCreated', count), undo);
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.convertingFailed') });
    }
  },

  moveTask: async (id, target, message) => {
    const { boot } = get();
    const current = boot?.tasks.find((t) => t.id === id);
    if (!boot || !current) return;
    queue(worked(current.title, [stepsOf(boot, [{ op: 'move', id, version: current.version || 1, target }])]), null, true);
    const { ws } = get();
    if (message) set({ toast: message(ws?.task(id) ?? null, ws), toastUndo: true, toastLink: null });
  },

  archiveItem: async (kind, id) => {
    const { boot, ws } = get();
    if (!boot) return;
    const title = (kind === 'task' ? ws?.task(id)?.title : ws?.milestone(id)?.title) || tx('store.untitled');
    if (get().selected === id) set({ selected: null });
    queue(
      worked(title, [stepsOf(boot, [{ op: 'archive', kind, id }])]),
      tx('store.archived', title, kind === 'milestone' ? tx('store.includingTasks') : ''),
      true,
    );
  },

  setMilestoneStatus: async (id, status) => {
    const ws = get().ws;
    const m = ws?.milestone(id);
    if (!ws || !m || m.status === status) return;
    const today = dayKey(new Date());
    const changes: Partial<Milestone> = { status };
    const autoStart = status === 'progress' && !m.startDate;
    const autoEnd = status === 'done' && !m.endDate;
    if (autoStart) changes.startDate = today;
    if (autoEnd) Object.assign(changes, { endDate: today, endAuto: true });
    if (m.status === 'done' && status !== 'done' && m.endAuto) {
      Object.assign(changes, { endDate: null, endAuto: false });
    }
    await get().patch('milestone', id, changes);
    if (get().ws?.milestone(id)?.status !== status) return; // Fehler steht schon in der Meldung.
    const now = new Date().toLocaleDateString(LOCALE, { day: '2-digit', month: '2-digit' });
    set({
      toast: `◆ ${m.title}: ${MS_STATUS[status]}${autoStart ? tx('store.start', now) : ''}${autoEnd ? tx('store.end', now) : ''}`,
      toastUndo: true,
    });
  },

  remove: async (kind, id, message) => removeNow(kind, id, false, message ?? REMOVED[kind] ?? tx('store.movedToTrash')),

  destroy: async (kind, id, message) => removeNow(kind, id, true, message ?? DESTROYED[kind] ?? tx('store.permanentlyDeleted2')),

  removeDrawing: async (id, name) => {
    await outbox.flushed();
    try {
      const meta = sealer.projectOf(id) ? get().boot?.drawings.find((d) => d.id === id) : null;
      const owner = meta && (get().ws?.task(meta.taskId) ?? get().ws?.milestone(meta.milestoneId));
      const { undo } = await (owner ? deleteDrawing(id, name, meta.taskId ? 'task' : 'milestone', owner) : api.deleteDrawing(id));
      await get().load();
      remember(tx('store.drawingDeleted', name), undo);
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.deletingFailed') });
    }
  },

  /* ------------------------------------------------------ Änderungs-Strom */

  live: false,
  setLive: (live) => {
    set({ live });
    if (live) outbox.hurry();
  },
  signedOut: false,

  addons: [],
  refines: {},
  refineInGodot: async (taskId, prompt) => {
    try {
      const { requestId } = await api.refineInGodot(taskId, prompt);
      // Die Meldungen des Addons kommen über den Strom; bis dahin gilt „verschickt“.
      const now = get().refines[taskId];
      if (now?.requestId !== requestId) {
        set({ refines: { ...get().refines, [taskId]: { requestId, state: 'sent', message: null } } });
      }
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.godotIsNotReachable'), toastUndo: false });
    }
  },

  applyEvent: (event) => {
    const boot = get().boot;
    if (!boot) return;

    switch (event.type) {
      case 'upsert':
        know((b) => upsert(b, event.kind, event.object as Entity));
        // Somebody's text may have taken up a picture or let go of one while the gallery is in view.
        if (get().view === 'bilder' && (event.kind === 'task' || event.kind === 'milestone' || event.kind === 'note')) {
          scheduleUsage(() => void get().loadImages());
        }
        return;
      case 'addons':
        set({ addons: event.addons });
        return;
      case 'godot':
        set({
          refines: {
            ...get().refines,
            [event.taskId]: { requestId: event.requestId, state: event.state, message: event.message },
          },
        });
        return;
      case 'delete':
        know((b) => drop(b, event.kind, event.id));
        if (event.id === get().note) set({ note: null });
        return;
      case 'settings':
        set({ settings: event.settings });
        return;
      case 'agents':
        void get().loadAgents();
        return;
      case 'canvas':
        canvasHeard(event.noteId, event.items);
        return;
      case 'access':
      case 'dwell':
      case 'reload':
      case 'drawings':
        // Änderungen, die viele Zeilen betreffen: einmal sauber neu holen.
        scheduleReload(() => void get().load());
        return;
    }
  },

  /* -------------------------------------------------- Archiv & Papierkorb */

  loadArchive: async (more = false) => {
    const q = get().archiveQuery.trim();
    const scope = get().scope;
    const key = `${scope}|${q}`;
    const cur = get().archive;
    const offset = more && cur && get().archiveFor === key ? cur.entries.length : 0;
    try {
      const page = await api.archivePage({
        ...(scope === 'all' ? {} : { projectId: scope }),
        ...(q ? { q } : {}),
        offset,
      });
      // Kam inzwischen eine andere Suche dazwischen, gilt deren Antwort.
      if (`${get().scope}|${get().archiveQuery.trim()}` !== key) return;
      const prev = offset ? get().archive : null;
      set({
        archiveFor: key,
        archive: prev
          ? {
              total: page.total,
              entries: [...prev.entries, ...page.entries],
              tasks: [...prev.tasks, ...page.tasks],
              milestones: [...prev.milestones, ...page.milestones],
            }
          : page,
      });
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.couldNotLoadTheArchive') });
    }
  },

  archiveFor: '',
  setArchiveQuery: (archiveQuery) => set({ archiveQuery }),

  archOpen: readLocal<Record<string, boolean>>(ARCH_OPEN_KEY, {}),
  setArchOpen: (id, open) => {
    const archOpen = { ...get().archOpen, [id]: open };
    writeLocal(ARCH_OPEN_KEY, archOpen);
    set({ archOpen });
  },

  unarchive: async (kind, id) => {
    await outbox.flushed();
    try {
      const r = await api.restore<Task | Milestone>(kind, id);
      await get().load();
      // Im Archiv fielen die Bilder der Zeichnungen weg – jetzt im Hintergrund nachzeichnen.
      const back = get().ws;
      if (back) {
        void fillPreviews(
          (get().boot?.drawings ?? []).filter((d) => !d.preview && (back.task(d.taskId) ?? back.milestone(d.milestoneId))),
        );
      }
      // Die Meldung des Prototyps: wohin es zurückkam, und warum, wenn es woanders liegt.
      const ws = get().ws;
      const m = kind === 'milestone' ? ws?.milestone(id) : null;
      const t = kind === 'task' ? ws?.task(id) : null;
      const where = m ? (m.planned ? tx('store.inThePlan') : tx('store.inTheBacklog')) : ws && t ? whereLabel(ws, t) : '';
      linked(
        tx('store.restored', where, r.moved ? tx('store.theOriginalLocationIsArchived') : ''),
        tx('store.show'),
        () => get().reveal(id),
      );
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.restoringFailed') });
    }
  },

  loadTrash: async () => {
    try {
      const t = await api.trash();
      trashBase = t.entries;
      set({ trashDays: t.days });
      show();
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.couldNotLoadTheTrash') });
    }
  },

  restoreTrash: async (id) => {
    const title = get().trash?.find((e) => e.id === id)?.title || tx('store.untitled');
    const said = tx('store.restored2', title, '').trim();
    queue(
      worked(title, [{ do: 'restore', trashId: id }], undefined, undefined, (_self, { restored: r }) => {
          // Only now is it known where it is.
          if (r && get().toast === said) {
            if (r.kind === 'project') linked(tx('store.projectRestored', title, r.label), tx('store.open'), () => get().setScope(r.id));
            else if (r.kind === 'task' || r.kind === 'milestone' || r.kind === 'note') {
              linked(tx('store.restored2', title, r.label).trim(), tx('store.show'), () => get().reveal(r.id));
            }
          }
      }),
      said,
      false,
    );
  },

  purgeTrash: async (id) => get().emptyTrash([id]),

  trashConfirm: false,
  setTrashConfirm: (trashConfirm) => set({ trashConfirm }),

  emptyTrash: async (ids) => {
    if (!ids.length) return;
    const entries = (get().trash ?? []).filter((e) => ids.includes(e.id));
    const pictures = entries.filter((e) => e.imageId).length;
    const said = (images: number): string =>
      ids.length === 1
        ? tx('store.permanentlyDeleted3', bildHinweis(images))
        : tx('store.permanentlyDeleted4', ids.length, tx('store.entries'), bildHinweis(images));
    set({ trashConfirm: false });
    queue(
      worked(entries[0]?.title || tx('store.untitled'), [{ do: 'empty', trashIds: ids }], ids.length, undefined, (self, { undo, images }) => {
          // A project had pictures nobody could see from here.
          const shown = get().toast === said(pictures);
          if (images !== pictures && shown) set({ toast: said(images) });
          if (!undo.length) set({ undoStack: get().undoStack.filter((u) => u.change !== self), ...(shown ? { toastUndo: false } : {}) });
      }),
      said(pictures),
      pictures < entries.length,
    );
  },

  /* --------------------------------------------------------------- Bilder */

  images: [],
  imagesLoaded: false,

  loadImages: async () => {
    try {
      const { images, folders } = await api.images();
      // Stand der Ordner gerade nicht mehr da (anderer Tab), steht die Galerie
      // sonst in einem Ordner, den es nicht gibt, und wirkt leer.
      const at = get().folderAt;
      set({
        images,
        folders,
        imagesLoaded: true,
        folderAt: at && folders.some((f) => f.id === at) ? at : null,
      });
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.couldNotLoadImages') });
    }
  },

  trashImage: async (id) => {
    const name = get().images.find((b) => b.id === id)?.name ?? tx('store.image');
    try {
      await api.trashImage(id);
      if (get().imageSel.has(id)) {
        const rest = new Set(get().imageSel);
        rest.delete(id);
        set({ imageSel: rest });
      }
      await Promise.all([get().loadImages(), get().trash ? get().loadTrash() : null]);
      // Kein `remember`: das Zurückholen läuft über den Papierkorb, nicht über Schritte.
      linked(tx('store.movedToTrash2', name), tx('store.undo'), () => void get().restoreImage(id));
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.deletingFailed'), toastUndo: false });
    }
  },

  /**
   * Mehrere Bilder in einem Zug. Der Bestand wird einmal am Ende neu geholt –
   * sonst zuckt die Galerie bei jedem einzelnen Bild.
   */
  trashImages: async (ids) => {
    if (ids.length === 1) return get().trashImage(ids[0] as string);
    if (!ids.length) return;
    try {
      for (const id of ids) await api.trashImage(id);
      set({ imageSel: new Set() });
      await Promise.all([get().loadImages(), get().trash ? get().loadTrash() : null]);
      linked(tx('store.imagesMovedToTrash', ids.length), tx('store.undo'), () => {
        void (async () => {
          for (const id of ids) await api.restoreImage(id);
          await Promise.all([get().loadImages(), get().trash ? get().loadTrash() : null]);
          set({ toast: tx('store.imagesRestored'), toastUndo: false, toastLink: null });
        })();
      });
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.deletingFailed'), toastUndo: false });
    }
  },

  destroyImages: async (ids) => {
    if (!ids.length) return;
    const trashIds: string[] = [];
    try {
      for (const id of ids) trashIds.push((await api.trashImage(id)).trashId);
      const rest = new Set(get().imageSel);
      for (const id of ids) rest.delete(id);
      set({ imageSel: rest });
      const name = ids.length === 1 ? tx('store.text', get().images.find((b) => b.id === ids[0])?.name ?? tx('store.image')) : tx('store.images2', ids.length);
      // Bilder kennen kein „Rückgängig“ – `purgeTrash` lässt sie ohnehin aus.
      await purgeAfterTrash(trashIds, [], tx('store.permanentlyDeleted5', name));
    } catch (e) {
      // Was schon im Papierkorb liegt, bleibt dort – verloren geht nichts.
      await Promise.all([get().loadImages(), get().trash ? get().loadTrash() : null]);
      set({ toast: e instanceof Error ? e.message : tx('store.deletingFailed'), toastUndo: false });
    }
  },

  imageSel: new Set(),
  setImageSel: (ids) => set({ imageSel: new Set(ids) }),

  toggleImageSel: (id) => {
    const next = new Set(get().imageSel);
    if (!next.delete(id)) next.add(id);
    set({ imageSel: next });
  },

  clearImageSel: () => {
    if (get().imageSel.size) set({ imageSel: new Set() });
  },

  /* ---------------------------------------------------- Ordner der Galerie */

  folders: [],
  folderAt: null,

  // Beim Wechsel fällt die Auswahl: sie zeigte auf Bilder, die man nicht mehr sieht.
  openFolder: (folderAt) => set({ folderAt, imageSel: new Set() }),

  addFolder: async (name, projectId, parentId) => {
    try {
      const folder = await api.addFolder({ projectId, parentId, name });
      await get().loadImages();
      set({ toast: tx('store.folderCreated', folder.name), toastUndo: false, toastLink: null });
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.couldNotCreateFolder'), toastUndo: false });
    }
  },

  renameFolder: async (id, name) => {
    try {
      await api.patchFolder(id, { name });
      await get().loadImages();
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.renamingFailed'), toastUndo: false });
    }
  },

  moveFolder: async (id, parentId) => {
    const before = get().folders.find((f) => f.id === id)?.parentId ?? null;
    try {
      const folder = await api.patchFolder(id, { parentId });
      await get().loadImages();
      linked(tx('store.moved', folder.name), tx('store.undo'), () => void get().moveFolder(id, before));
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.movingFailed'), toastUndo: false });
    }
  },

  /**
   * Zwei Wege, die der Nutzer im Dialog wählt: Der Ordner allein lässt seinen
   * Inhalt eine Ebene höher rücken – dabei geht nichts verloren. Mit Inhalt
   * wandern die Bilder in den Papierkorb, von dort sind sie einzeln zurückzuholen.
   */
  deleteFolder: async (id, withContents = false) => {
    const folder = get().folders.find((f) => f.id === id);
    const name = folder?.name ?? tx('store.folder');
    try {
      const { images } = await api.deleteFolder(id, withContents);
      if (get().folderAt === id) get().openFolder(folder?.parentId ?? null);
      await Promise.all([get().loadImages(), get().trash ? get().loadTrash() : null]);
      set({
        toast: withContents
          ? tx('store.folderDeleted', name, images ? tx('store.inTheTrash', images === 1 ? tx('store.oneImageIs') : tx('store.imagesAre', images)) : '')
          : tx('store.folderDissolvedItsContentIs', name),
        toastUndo: false,
        toastLink: null,
      });
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.deletingFailed'), toastUndo: false });
    }
  },

  sortIntoFolder: async (ids, folderId) => {
    if (!ids.length) return;
    // Wo sie herkamen – je Bild, denn eine Auswahl kann aus mehreren Ordnern stammen.
    const before = new Map(get().images.filter((b) => ids.includes(b.id)).map((b) => [b.id, b.folderId]));
    const ziel = folderId ? tx('store.text', get().folders.find((f) => f.id === folderId)?.name ?? tx('store.folder')) : tx('store.theVeryTop');
    try {
      const { copied } = await api.sortIntoFolder(ids, folderId);
      await get().loadImages();
      // Kopien in ein anderes Projekt: die Originale liegen noch, wo sie waren –
      // zurückzulegen gibt es nichts.
      if (copied) {
        set({
          toast: tx('store.copiedToTheOriginalStays', copied === 1 ? tx('store.image') : tx('store.images2', copied), ziel),
          toastUndo: false,
          toastLink: null,
        });
        return;
      }
      linked(
        `${ids.length === 1 ? tx('store.image') : tx('store.images2', ids.length)} ${folderId ? tx('store.putInto', ziel) : tx('store.movedUp')}`,
        tx('store.undo'),
        () => {
          void (async () => {
            // Je Herkunft ein Aufruf – so landet jedes Bild wieder dort, wo es lag.
            const groups = new Map<string | null, string[]>();
            for (const [id, folder] of before) groups.set(folder, [...(groups.get(folder) ?? []), id]);
            for (const [folder, list] of groups) await api.sortIntoFolder(list, folder);
            await get().loadImages();
            set({ toast: tx('store.putBack'), toastUndo: false, toastLink: null });
          })();
        },
      );
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.movingFailed'), toastUndo: false });
    }
  },

  restoreImage: async (id) => {
    try {
      await api.restoreImage(id);
      await Promise.all([get().loadImages(), get().trash ? get().loadTrash() : null]);
      set({ toast: tx('store.imageRestored'), toastUndo: false });
    } catch (e) {
      set({ toast: e instanceof Error ? e.message : tx('store.restoringFailed'), toastUndo: false });
    }
  },
}));

/**
 * Die Kette vom obersten Ordner bis zu diesem – für die Spur über dem Raster
 * und für die Frage, ob ein Ordner in sich selbst wandern soll.
 *
 * Die Schleife zählt mit: eine Kette, die sich schließt, wäre in der Datenbank
 * zwar nicht vorgesehen, hier aber eine Endlosschleife.
 */
export function folderPath(id: string | null, list?: ImageFolder[]): ImageFolder[] {
  const folders = list ?? useStore.getState().folders;
  const out: ImageFolder[] = [];
  let at = id;
  while (at && out.length < 100) {
    const folder = folders.find((f) => f.id === at);
    if (!folder) break;
    out.unshift(folder);
    at = folder.parentId;
  }
  return out;
}

/** Wo etwas liegt, in Worten – `whereLabel` aus dem Prototyp. */
export function whereLabel(ws: Workspace, t: Task): string {
  const project = ws.project(t.projectId)?.name ?? '';
  if (t.parentId) return tx('store.under', ws.task(t.parentId)?.title ?? '');
  const m = ws.milestone(t.milestoneId);
  if (m) return `in ◆ ${m.title}${m.planned ? '' : tx('store.backlog')}`;
  if (t.doc) return tx('store.inDocumentation', project);
  return tx('store.inBacklog', placeLabel(ws, t), project);
}

/**
 * Der Arbeitsstand samt der geladenen Archivseite – für Archivansicht und
 * Inspektor, die auch Archiviertes zeigen. Einmal gebaut je Paar aus Stand
 * und Seite, nicht bei jedem Zeichnen.
 */
let archiveWsCache: { boot: Bootstrap; page: ArchivePage; ws: Workspace } | null = null;
export function archiveWorkspace(s: State): Workspace | null {
  if (!s.boot || !s.archive) return null;
  if (archiveWsCache?.boot === s.boot && archiveWsCache.page === s.archive) return archiveWsCache.ws;
  const known = new Set(s.boot.tasks.map((t) => t.id));
  const ws = new Workspace({
    ...s.boot,
    tasks: [...s.boot.tasks, ...s.archive.tasks.filter((t) => !known.has(t.id))],
    milestones: [...s.boot.milestones, ...s.archive.milestones],
  });
  archiveWsCache = { boot: s.boot, page: s.archive, ws };
  return ws;
}

/**
 * Milestone und Gruppe sind nur eine Ablage: gelöscht bleiben ihre Aufgaben
 * bestehen. Das sagt die Meldung ausdrücklich, sonst sucht man sie.
 */
const REMOVED: Partial<Record<Kind, string>> = {
  release: tx('store.releaseInTheTrashIts'),
  milestone: tx('store.milestoneInTheTrashIts'),
  group: tx('store.groupDeletedItsTasksAre'),
};

const DESTROYED: Partial<Record<Kind, string>> = {
  milestone: tx('store.milestonePermanentlyDeletedItsTasks'),
};

/* ---------------------------------------------- Changes on their way */

/** What the server last said. What one sees is this with everything laid over it that is still on its way. */
let base: Bootstrap | null = null;
let trashBase: TrashList['entries'] | null = null;

const overlaid = (boot: Bootstrap): Bootstrap => outbox.changes.reduce((b, c) => c.over?.(b) ?? b, boot);

/** The index knows nothing of notes: typing in one must not draw the whole plan again. */
const samePlan = (a: Bootstrap, b: Bootstrap): boolean =>
  (Object.keys(a) as (keyof Bootstrap)[]).every((k) => k === 'notes' || a[k] === b[k]);

let restored: Promise<void> | null = null;
/** Lays what the last time left over the data and sends it, before anything new. All at once: what is not in the queue is forgotten. */
const restore = (): Promise<void> =>
  (restored ??= mayCopy()
    ? localCopy.changes().then((left) => {
        // The questions first, for the same reason.
        useStore.setState((s) => ({ clashes: [...left.flatMap((c) => c.ask ?? []), ...s.clashes] }));
        const made = new Map<string, Change>();
        for (const c of left) {
          if (c.ask) continue;
          const first = c.undoes && (made.get(c.undoes.key) ?? { ...worked(c.title, [], c.many), kept: true });
          const again = c.undoes && first ? undoing(first, c.undoes, c.key, [], c.works.length || !made.has(c.undoes.key) ? c.works : undefined) : (c.restores ? bringBack : worked)(c.title, c.works, c.many, c.key);
          made.set(c.key, { ...again, kept: true });
        }
        outbox.add(...made.values());
      })
    : Promise.resolve());

/** Something opened by its link alone is not all there is. */
export const mayCopy = (): boolean => !FILE && !useStore.getState().guest;

/** Nobody is signed in any more: what is here must not stay visible. What waits is kept for the same person. */
export async function sessionOver(): Promise<void> {
  const { me, boot } = useStore.getState();
  if (!me || !boot) return;
  // Or the fresh page would show it again if the connection goes just now.
  await localCopy.signedIn(null);
  location.reload();
}

/** What is there is the local copy; the server has not answered yet. */
let outdated = false;
const RETRY_MS = 5000;
let retry: ReturnType<typeof setTimeout> | null = null;

/** What the server has, or without a connection what it said last. */
async function fromServer(): Promise<Kept> {
  const { guest, settings, boot } = useStore.getState();
  try {
    const asked = Promise.all([api.bootstrap(), guest ? settings : api.settings()]);
    // Later on it may take as long as it needs: something is shown already.
    const [came, now] = await (!boot && mayCopy() && (await localCopy.kept()) ? soon(asked) : asked);
    outdated = false;
    return { boot: came, settings: now };
  } catch (e) {
    const kept = !boot && mayCopy() && unanswered(e) ? await localCopy.kept() : null;
    outdated ||= !!kept;
    // The change stream only loads again after it was there once.
    if (outdated) {
      if (retry) clearTimeout(retry);
      retry = setTimeout(() => void useStore.getState().load(), RETRY_MS);
    }
    if (kept) {
      // First, so that what is changed now leaves sealed.
      sealer.learn(kept.boot);
      await sealer.takeKeys(kept.keys ?? {});
      return kept;
    }
    throw e;
  }
}

let copyTimer: ReturnType<typeof setTimeout> | null = null;
let copied: Bootstrap | null = null;
/** Writes down what the server said, a moment later, because it often says several things in a row. */
function keepCopy(settings = useStore.getState().settings): void {
  if (outdated || !base || base === copied || !mayCopy()) return;
  copied = base;
  if (copyTimer) clearTimeout(copyTimer);
  copyTimer = setTimeout(() => base && void localCopy.keep(base, settings, sealer.given), 1000);
}

/** Refused, and it is not clear yet what to ask about them. */
const asking = new Set<string>();
/** Of an encrypted project, and nothing here could seal it. */
const secret = (id: unknown): boolean => !localCopy.guarded && !!sealer.projectOf(id);
/** Takes out of the local copy what has arrived or is settled, and what has been encrypted since. */
const tidyCopy = (): void =>
  localCopy.only(new Set([...asking, ...outbox.changes.map((c) => c.key), ...useStore.getState().clashes.filter((c) => !secret(c.id)).map((c) => c.key)]));
function keepChange({ key, title, many, works = [], restores, undoes, kept }: Change): void {
  if (!kept || (!works.length && !undoes) || works.flatMap(namedIn).some(secret)) return;
  // What lay in the trash may have been encrypted.
  void localCopy.add({ key, title: !localCopy.guarded && sealer.any && fromTrash(works).length ? '' : title, many, works, restores, undoes });
}

/** How many changes the server does not have yet. */
export const unsent = (): number => outbox.changes.filter((c) => !c.sent).length;

/** For signing out: takes the local copy and what still waits off this device. */
export async function forgetCopy(): Promise<void> {
  if (copyTimer) clearTimeout(copyTimer);
  outbox.changes = [];
  useStore.setState({ clashes: [] });
  await localCopy.forget();
}
/** Before that: gives what is on its way the time to arrive. */
export const flushed = (): Promise<void> => outbox.flushed();

function show(): void {
  const s = useStore.getState();
  keepCopy();
  const boot = base && overlaid(base);
  useStore.setState({
    ...(boot && boot !== s.boot ? { boot, ws: s.boot && s.ws && samePlan(s.boot, boot) ? s.ws : new Workspace(boot) } : {}),
    trash: trashBase && outbox.changes.reduce((list, c) => c.overTrash?.(list) ?? list, trashBase),
  });
}

function know(change: (boot: Bootstrap) => Bootstrap): void {
  if (!base) return;
  base = change(base);
  show();
}

/** What the server answered about usage data; it belongs to the data that everything else is laid over. */
export const knowDwell = (dwell: Bootstrap['dwell']): void => know((b) => ({ ...b, dwell }));

function takenBack(change: Change, message: string): void {
  useStore.setState({
    toast: (change.many ?? 1) > 1 ? tx('store.takenBackMany', change.many, message) : tx('store.takenBack', change.title || tx('store.untitled'), message),
    toastUndo: false,
    toastLink: null,
  });
}

/** `kept`: it may lie in the local copy. */
function ask(more: Unsettled[], kept: boolean): void {
  const before = useStore.getState().clashes;
  useStore.setState({ clashes: more.reduce(added, before), clashLater: false });
  if (!kept) return;
  for (const c of useStore.getState().clashes) if (!before.includes(c) && !secret(c.id)) void localCopy.add({ key: c.key, title: c.title, works: [], ask: c });
}

/** Asks about what does not fit with what the server has now; the rest of the change goes out again. */
async function clashed(change: Change, message: string, status: number): Promise<void> {
  // Until it is clear what to ask, closing the page must not lose it.
  asking.add(change.key);
  keepChange(change);
  try {
    await sortedOut(change, message, status);
  } finally {
    asking.delete(change.key);
    tidyCopy();
  }
}
async function sortedOut(change: Change, message: string, status: number): Promise<void> {
  const works = change.works ?? [];
  const [w] = works;
  // Kept here until it is loaded, or there would be nothing to ask about without a connection.
  if (status === 404 && works.length === 1 && w?.do === 'edit') know((b) => drop(b, w.kind, w.id));
  await useStore.getState().load();
  const { ask: open, again } = base ? sortOut(works, base, change.title, status === 404 && change.restores ? message : undefined) : { ask: [], again: [] };
  if (!open.length) return takenBack(change, message);
  ask(open, !!change.kept);
  if (again.length) queue(worked(change.title, again, change.many), null, true);
}

/** Takes the question off the list. What was not kept (`other`) can still be copied from the message. */
function settled(c: Unsettled, other: string | null): void {
  useStore.setState((s) => ({ clashes: s.clashes.filter((x) => x.key !== c.key) }));
  tidyCopy();
  if (other) {
    linked(tx('clash.settled'), tx('clash.copyOther'), () => {
      const { say } = useStore.getState();
      void copy(other).then(() => say(tx('dialogs.copied')), () => say(tx('code.copyFailed')));
    });
  }
}

/** `value` it shall be. If somebody has changed it again meanwhile, that is asked too. */
export function settle(c: Unsettled, value: unknown, other: string | null): void {
  const w = settling(c, value);
  if (w) queue(worked(c.title, [w]), null, true);
  settled(c, other);
}

/** Brings back what was deleted elsewhere, with one's own change. */
export function keepGone(c: Unsettled & { field: null }): void {
  const change = bringBack(c.title, [{ do: 'edit', kind: c.kind, id: c.id, changes: c.changes, was: c.was }]);
  queue({ ...change, kept: localCopy.has(c.key) }, null, false);
  settled(c, null);
}

/** Edits of things that lie in the trash: they come back first. */
function bringBack(title: string, works: Work[], many?: number, key?: string): Change {
  const change = worked(title, works, many, key);
  return {
    ...change,
    restores: true,
    send: async (self) => {
      let came = await api.bootstrap();
      for (const w of works) {
        if (w.do !== 'edit' || find(came, w.kind, w.id)) continue;
        const entry = (await api.trash()).entries.find((e) => e.holds.includes(w.id));
        if (!entry) throw new ApiError(tx('clash.notInTrash'), 404);
        await api.restoreTrash(entry.id, `${self.key}-r`);
        came = await api.bootstrap();
      }
      know(() => came);
      const sent = await change.send(self);
      self.known = false;
      return sent;
    },
  };
}

/** The ids in a change, to find out whether it is about an encrypted project. */
const aboutOf = (c: Change): unknown[] =>
  (c.works ?? []).flatMap((w) => (w.do === 'create' ? Object.values(w.input) : w.do === 'edit' ? [w.id] : w.do === 'place' ? w.ids : w.do === 'steps' ? w.steps.flatMap((s) => ('id' in s ? [s.id] : [])) : []));
/** Something in the queue had to wait since it was last empty. */
let heldBack = false;

const outbox = new Outbox({
  changed: () => {
    tidyCopy();
    show();
    if (useStore.getState().waiting) useStore.setState({ waiting: unsent() });
  },
  refused: (change, message, status) => {
    useStore.setState((s) => ({ undoStack: s.undoStack.filter((u) => u.change !== change) }));
    track('sync_failed', { status }, ...aboutOf(change));
    if ((status === 409 || status === 404) && change.works && !change.undoes) return void clashed(change, message, status);
    takenBack(change, message);
    // A part of it may have been done.
    void useStore.getState().load();
  },
  // "Undo" stays with the message.
  held: (status) => {
    heldBack = true;
    useStore.setState({ waiting: unsent(), toast: tx('store.waiting'), toastLink: null });
    if (status === 401) void sessionOver();
  },
  settle: async (done) => {
    if (heldBack) track('offline_replayed', { count: done.length }, ...done.flatMap(aboutOf));
    heldBack = false;
    useStore.setState({ waiting: 0 });
    if (done.every((c) => c.known)) return true;
    const s = useStore.getState();
    if (done.some((c) => c.over || c.reload)) return s.load();
    try {
      trashBase = (await api.trash()).entries;
      return true;
    } catch {
      return false;
    }
  },
});
goesFirst(() => outbox.flushed());
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => outbox.hurry());
  // The browser asks before it closes a tab with changes that nobody else has yet.
  window.addEventListener('beforeunload', (e) => {
    if (outbox.changes.some((c) => !c.sent && !localCopy.has(c.key)) || useStore.getState().clashes.some((c) => !localCopy.has(c.key))) e.preventDefault();
  });
}

/** A change made of works. */
function worked(title: string, works: Work[], many?: number, key = newKey(), then?: (self: Change, done: Performed) => void): Change {
  const out = fromTrash(works);
  return {
    title,
    many,
    key,
    works,
    mustExist: !works.every((w) => w.do === 'purge' || w.do === 'restore' || w.do === 'empty' || (w.do === 'steps' && w.steps.every((s) => s.op === 'trash'))),
    ...(out.length ? { overTrash: (list) => list.filter((e) => !out.includes(e.id)) } : { over: (b) => works.reduce(draw, b) }),
    send: async (self) => {
      const done = await perform(works, self.key, { api, base: () => base, know });
      const { undo, images, reload, lost } = done;
      // The trash is not part of what the answers tell.
      self.known = !reload && !out.length;
      self.reload = reload;
      then?.(self, done);
      if (lost.length) ask(lost.map((t) => textClash(t, title)), !!self.kept);
      return { undo, images };
    },
  };
}

/** Creates something and answers with its id at once. */
export function make(kind: Kind, input: Fields): string {
  const id = ownId(kind);
  track('item_created', { kind, view: useStore.getState().view, ...picked(input) }, ...Object.values(input));
  queue(worked(nameOf(input), [{ do: 'create', kind, input: { ...input, id } }]), null, false);
  return id;
}

/** Shows it at once and sends it when its turn comes. Without a message what one sees says enough. */
function queue(change: Change, message: string | null, undoable: boolean): void {
  const before = useStore.getState();
  for (const c of changesOf(change.works ?? [])) track('item_changed', { ...c, view: before.view }, ...aboutOf(change));
  outbox.add(change);
  const after = useStore.getState();
  change.kept ??= !!change.works && !!before.boot && !!after.boot && mayCopy() && (localCopy.guarded || mayKeep(change.works, [before.boot, after.boot]));
  keepChange(change);
  const lost = before.boot && after.boot ? lostIn(before.boot, after.boot) : {};
  const entries = (before.trash ?? []).filter((e) => !after.trash?.includes(e));
  const back = (): void => {
    track('item_changed', { action: 'undo', count: 1, view: useStore.getState().view }, ...aboutOf(change));
    if (!outbox.cancel(change)) {
      const is = before.boot && after.boot ? lostIn(after.boot, before.boot) : {};
      const taking = undoing(change, { key: change.key, was: lost, is }, newKey(), entries);
      outbox.add(taking);
      keepChange(taking);
    }
    useStore.setState({ toast: tx('store.undone'), toastUndo: false, toastLink: null });
  };
  useStore.setState((s) => ({
    ...(message === null ? {} : { toast: message, toastUndo: undoable, toastLink: null }),
    ...(undoable ? { undoStack: [...s.undoStack, { label: message ?? tx('store.change'), steps: [], change, back }].slice(-UNDO_DEPTH) } : {}),
  }));
}

/** Takes back what is on its way or done. If it is done, its works say how; if not, that is known once `change` is sent. */
function undoing(change: Change, undoes: NonNullable<Change['undoes']>, key: string, entries: TrashList['entries'] = [], works?: Work[]): Change {
  const made = (change.works ?? []).flatMap((w) => (w.do === 'create' ? [w] : []));
  // Only what still is as this change left it may go back.
  const steps = (): Work[] => {
    const undo = change.sent?.undo ?? [];
    const { boot } = useStore.getState();
    return undo.length ? [boot ? stepsOf(putBack(boot, undoes.is), undo) : { do: 'steps', steps: undo, seen: [] }] : [];
  };
  const known = works ?? (change.sent ? steps() : undefined);
  return {
    title: change.title,
    many: change.many,
    key,
    undoes,
    kept: change.kept,
    works: known,
    mustExist: true,
    reload: !!change.over || change.reload,
    ...(change.over ? { over: (b: Bootstrap) => made.reduce((x, w) => drop(x, w.kind, w.input.id), putBack(b, undoes.was)) } : {}),
    overTrash: (list) => [...list, ...entries.filter((e) => !list.some((x) => x.id === e.id))],
    send: async (self) => {
      await perform(known ?? steps(), self.key, { api, base: () => base, know });
      return { undo: [] };
    },
  };
}

/** Moves it to the trash, or with `forGood` through the trash and out of it. */
function removeNow(kind: Kind, id: string, forGood: boolean, message: string): void {
  const s = useStore.getState();
  const { archive } = s;
  useStore.setState({
    ...(s.selected === id ? { selected: null } : {}),
    ...(s.note === id ? { note: null } : {}),
    ...(archive?.entries.some((e) => e.id === id)
      ? { archive: { ...archive, total: archive.total - 1, entries: archive.entries.filter((e) => e.id !== id) } }
      : {}),
  });
  if (!s.boot) return;
  const works: Work[] = [stepsOf(s.boot, [{ op: 'trash', kind, id }]), ...(forGood ? [{ do: 'purge' } as const] : [])];
  queue(worked(nameOf(find(s.boot, kind, id) ?? archive?.entries.find((e) => e.id === id)), works), message, true);
}

/**
 * „Endgültig löschen“ ist kein eigener Weg: der Eintrag geht erst in den
 * Papierkorb und wird von dort gleich wieder entfernt – genau wie beim Leeren.
 * Alles, was am endgültigen Löschen hängt (Bilder, Verweise in Texten), läuft
 * so an einer einzigen Stelle und kann nicht auseinanderlaufen.
 *
 * „Rückgängig“ geht beide Schritte in einem zurück: `back` sind die
 * Gegen-Schritte des Löschens, sie laufen nach denen des Leerens.
 */
async function purgeAfterTrash(trashIds: string[], back: Step[], message: string): Promise<void> {
  const s = useStore.getState();
  if (!trashIds.length) return void s.load();
  const { undo, images } = await api.emptyTrash(trashIds);
  await Promise.all([s.load(), images ? s.loadImages() : null]);
  remember(message, undo.length ? [...undo, ...back] : []);
}

/**
 * Eine Handlung auf der ganzen Auswahl. Mit `forGood` wird aus dem Papierkorb
 * gleich wieder geleert (`purgeAfterTrash`); die Einträge nennen die
 * Gegen-Schritte des Löschens.
 */
async function bulkRun(
  action: BulkAction,
  message: (count: number) => string,
  forGood = false,
): Promise<void> {
  const { boot, ws, multi, visible } = useStore.getState();
  if (!boot || !ws || !multi.size) return;
  const order = (id: string): number => {
    const i = visible.indexOf(id);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const all = [...multi]
    .sort((a, b) => order(a) - order(b))
    .map((id) => ws.task(id))
    .filter((t): t is Task => !!t);
  // Unteraufgaben wandern ohnehin mit.
  const top = all.filter((t) => !ws.ancestors(t).some((a) => multi.has(a.id)));
  const edits = action.type === 'patch' || action.type === 'tag';
  const tasks = edits ? all : top;
  if (!tasks.length) return;

  const step = (t: Task): Step => {
    const edit = (changes: Fields): Step => ({ op: 'patch', kind: 'task', id: t.id, version: t.version || 1, changes });
    switch (action.type) {
      case 'patch':
        return edit(action.changes);
      case 'tag':
        return edit({ tags: action.add ? [...new Set([...t.tags, action.tag])] : t.tags.filter((x) => x !== action.tag) });
      case 'move':
        return { op: 'move', id: t.id, version: t.version || 1, target: action.target };
      default:
        return { op: action.type, kind: 'task', id: t.id };
    }
  };
  const works: Work[] = [
    action.type === 'move' ? placeOf(boot, tasks.map((t) => t.id), action.target) : stepsOf(boot, tasks.map(step)),
    ...(forGood ? [{ do: 'purge' } as const] : []),
  ];
  // Archivieren und Löschen nehmen die Zeilen weg – danach ist nichts mehr ausgewählt.
  if (action.type === 'archive' || action.type === 'trash') {
    useStore.setState({ multi: new Set<string>(), anchor: null, ...(action.type === 'trash' ? { selected: null } : {}) });
  }
  queue(worked(tasks[0]?.title ?? '', works, tasks.length), message(tasks.length), true);
}

/** Wie tief der Rücknahme-Stapel reicht. Mehr braucht niemand, weniger nervt. */
const UNDO_DEPTH = 25;

/**
 * Meldung zeigen und die Gegen-Schritte auf den Stapel legen. Ohne Schritte
 * bleibt es bei der Meldung – dann gibt es nichts zurückzunehmen.
 */
/**
 * Beim Leeren des Papierkorbs fallen die Bytes eines Bildes wirklich. Das gehört
 * in die Meldung, denn „Rückgängig“ bringt genau die nicht zurück.
 */
const bildHinweis = (n: number): string =>
  n ? tx('store.goneForGoodWithIt', n === 1 ? tx('store.oneImageIs') : tx('store.imagesAre', n)) : '';

function remember(message: string, steps: Step[]): void {
  if (!steps.length) {
    useStore.setState({ toast: message, toastUndo: false, toastLink: null });
    return;
  }
  pushUndo(steps, message);
  useStore.setState({ toast: message, toastUndo: true, toastLink: null });
}

/** Meldung mit „Anzeigen“ oder „Öffnen“ statt „Rückgängig“. */
function linked(message: string, label: string, run: () => void): void {
  useStore.setState({ toast: message, toastUndo: false, toastLink: { toast: message, label, run } });
}

/** Nur den Stapel füllen, ohne Meldung – für Änderungen, die man ohnehin sieht. */
function pushUndo(steps: Step[], label = tx('store.change')): void {
  if (!steps.length) return;
  useStore.setState((s) => ({
    undoStack: [...s.undoStack, { label, steps }].slice(-UNDO_DEPTH),
  }));
}

/* ---------------------------------------------------------- Abgeleitetes */

/** Die Projekte, die die aktuelle Ansicht zeigt – alle, oder eines samt seinen Unterprojekten, in Reihenfolge. */
export const scopeProjectIds = (s: State): string[] =>
  s.scope === 'all' ? (s.boot?.projects.map((p) => p.id) ?? []) : withSubProjects(s.boot?.projects ?? [], s.scope);

/** Whether the view in front of one shows this project's content. */
export const inScope = (s: State, projectId: string): boolean => s.scope === 'all' || scopeProjectIds(s).includes(projectId);

/** Wohin Neues gehört: bei „Alle Projekte“ das zuletzt gewählte. */
/**
 * Die Ansicht, in der ein aktiver Task oder Milestone steht. `hint` ist die
 * Ansicht, in der man gerade ist, und entscheidet nur, wo es mehrere gibt:
 * ein Milestone im Plan steht auch im Zeitplan.
 */
export function homeView(ws: Workspace, id: string, hint: View | null): View {
  const m = ws.milestone(id);
  const t = m ? null : ws.task(id);
  if (hint === 'timeline' && m?.planned) return 'timeline';
  if (t && ws.isDoc(t)) return 'design';
  return 'plan';
}

/** Der Klappzustand, der gerade gilt: gefiltert ein eigener, sonst der gemerkte. */
export const collapsedOf = (s: Pick<State, 'filter' | 'collapsed' | 'filterCollapsed'>): Record<string, boolean> =>
  isFiltering(s.filter) ? s.filterCollapsed : s.collapsed;

/**
 * Was die Stapelliste (Plan) zugeklappt zeigt: dazu die gefalteten
 * erledigten Stapel und die vorbereiteten Milestones (S6, M7). Gefiltert ist alles
 * offen wie heute; Karten und Doku behalten ihren eigenen Zustand.
 */
export const shownCollapsed = (s: State): Record<string, boolean> =>
  isFiltering(s.filter) || !s.ws || s.view !== 'plan'
    ? collapsedOf(s)
    : withFolds(s.ws, s.collapsed);

/** Steht es in mehr als einer Ansicht? Dann gehört die Ansicht in die Adresse. */
export const ambiguousView = (ws: Workspace, id: string): boolean =>
  new Set(VIEWS.map((v) => homeView(ws, id, v))).size > 1;

/** What one may do in a project. A page shared alone counts for its project, which nobody else sees. */
export const roleIn = (s: State, projectId: string): Role => s.boot?.access[projectId]?.role ?? 'owner';

/** Whether one may change things in this project; without signing in only the text of its notes. */
export const mayEdit = (s: State, projectId: string, what: 'all' | 'notes' = 'all'): boolean =>
  roleIn(s, projectId) !== 'view' && (what === 'notes' || !s.guest);

/** Whether links in this project may show what is behind them: not to guests, and not where the server must not know the texts. */
export const showsPreviews = (s: State, projectId: string): boolean => !s.guest && !sealer.isSealed(projectId);

/** Whether to offer the AI for what is in this project. Not in encrypted ones: their texts are not given to a provider. */
export const mayAskAi = (s: State, projectId: string | null | undefined): boolean =>
  !!s.boot?.ai && !!projectId && mayEdit(s, projectId) && !sealer.isSealed(projectId);

/** Everything on the screen belongs to a project that may only be looked at. */
export const viewOnly = (s: State): boolean => {
  const id = s.scope === 'all' ? null : currentProjectId(s);
  return !!id && !mayEdit(s, id);
};

/** The open page, if the current view shows one. */
export const shownNote = (s: State): Note | null =>
  (s.view === 'notes' || PANE_VIEWS.includes(s.view)) ? (s.boot?.notes.find((n) => n.id === s.note) ?? null) : null;

/** Only a page is open, not its project: its place cannot be changed. */
export const pageAlone = (s: State): boolean => !!FILE && !s.boot?.projects.some((p) => p.id === FILE);

export const currentProjectId = (s: State): string | null =>
  s.scope === 'all' ? (s.lastProject ?? s.boot?.projects[0]?.id ?? null) : s.scope;

/** Like `currentProjectId`, but under “All projects” one that is meant for tasks or for notes. */
export const projectFor = (s: State, part: 'tasks' | 'notes'): string | null => {
  const current = currentProjectId(s);
  if (s.scope !== 'all') return current;
  const fits = (s.boot?.projects ?? []).filter((p) => p.mode === 'both' || p.mode === part);
  return (fits.find((p) => p.id === current) ?? fits[0])?.id ?? current;
};

/** Whether the current scope shows the task half and the notes half of the app. */
export const partsOf = (s: State): { tasks: boolean; notes: boolean } =>
  s.boot
    ? shownParts(s.boot, s.boot.projects.filter((p) => inScope(s, p.id)))
    : { tasks: true, notes: true };

/** Views of tasks alone: a project without them does not show these. */
export const onlyTasks = (v: View): boolean => v !== 'notes' && v !== 'diagrams' && v !== 'bilder' && v !== 'trash';

/* ------------------------------------------------------------------ Intern */

/**
 * Ändern im Archiv – wie im Prototyp bleibt der Inspektor dort bearbeitbar.
 * Geändert wird die geladene Archivseite, mit demselben Vorgriff wie `patch`.
 */
async function patchArchived(kind: Kind, id: string, changes: Record<string, unknown>): Promise<boolean> {
  if (kind !== 'task' && kind !== 'milestone') return false;
  const key = kind === 'task' ? 'tasks' : 'milestones';
  const put = (object: Task | Milestone): void => {
    const page = useStore.getState().archive;
    if (!page) return;
    useStore.setState({
      archive: {
        ...page,
        [key]: (page[key] as (Task | Milestone)[]).map((x) => (x.id === object.id ? object : x)),
      },
    });
  };
  const current = (useStore.getState().archive?.[key] as (Task | Milestone)[] | undefined)?.find(
    (x) => x.id === id,
  );
  if (!current) return false;

  put({ ...current, ...changes } as Task | Milestone);
  try {
    const updated = await inTurn(id, current.version, (v) => api.patch<Task | Milestone>(kind, id, v, changes));
    put(updated);
    pushUndo([
      {
        op: 'patch',
        kind,
        id,
        version: updated.version,
        changes: Object.fromEntries(
          Object.keys(changes).map((k) => [k, (current as Record<string, unknown>)[k]]),
        ),
      },
    ]);
    return true;
  } catch (e) {
    put(e instanceof ApiError && e.status === 409 && e.current ? (e.current as Task) : current);
    useStore.setState({
      toast:
        e instanceof ApiError && e.status === 409
          ? tx('store.changedElsewhereInTheMeantime3')
          : e instanceof Error
            ? e.message
            : tx('store.changeFailed'),
      toastUndo: false,
    });
    return false;
  }
}

/**
 * Mehrere Meldungen kurz hintereinander (etwa beim Zeichnen im anderen Tab)
 * ergeben ein einziges Nachladen statt eines Dauerfeuers.
 */
let reloadTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleReload(run: () => void): void {
  if (reloadTimer) clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    reloadTimer = null;
    run();
  }, 400);
}

let usageTimer: ReturnType<typeof setTimeout> | null = null;

/** Not a timer that starts over with every change: somebody typing on must not hold it off. */
function scheduleUsage(run: () => void): void {
  usageTimer ??= setTimeout(() => {
    usageTimer = null;
    run();
  }, 1000);
}

onAiLeft((left) => {
  const { boot } = useStore.getState();
  if (!boot?.ai) return;
  if (base) base = { ...base, ai: { left } };
  useStore.setState({ boot: { ...boot, ai: { left } } });
});
