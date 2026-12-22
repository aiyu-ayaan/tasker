import { effectiveTags } from './inherit.js';
import { ownStatus } from './parentStatus.js';
import { allDone } from './progress.js';
import { isArchived, type Group, type Mark, type Milestone, type Project, type Release, type Status, type Task } from './model.js';
import type { Workspace } from './workspace.js';
import { tx } from './i18n/index.js';

/**
 * Die sichtbare Zeilenfolge einer Ansicht – einmal berechnet, von der Anzeige
 * und von der Tastatursteuerung gemeinsam benutzt. Würden beide die Reihenfolge
 * getrennt bestimmen, liefen Pfeiltasten und Bildschirm irgendwann auseinander.
 *
 * Der Bereich kann ein Projekt sein oder alle; bei mehreren bekommt jedes eine
 * Überschrift, wie im Prototyp.
 *
 * Der Plan ist seit dem 20.12.2026 Releases, Plan und Backlog in einem (Wunsch
 * des Nutzers): oben die Releases mit ihren Milestones und den Aufgaben, die mit
 * ihnen rausgehen, darunter die vorbereiteten Milestones, die Nebenquests (eine
 * besondere Gruppe je Projekt, für ein Release optional) und „Ideen & Tasks“
 * (Unsortiert plus die eigenen Gruppen). Abweichung vom Prototyp, auf Wunsch:
 * smarte Gruppen gibt es nicht – Label und Markierung schränkt die
 * Filterleiste ein, und ob eine Aufgabe fertig geplant ist, sagt ihr Status „Bereit“.
 */

/** Wo eine Aufgabe hängt – dieselben Felder, die Anlegen und Verschieben erwarten. */
export type Placement = {
  milestoneId?: string | null;
  groupId?: string | null;
};

/** Was die Überschrift eines Abschnitts rechts anbietet. */
export type SectionAction = 'add-release' | 'add-draft-milestone' | 'add-group' | 'add-task';

export type OutlineRow =
  | { type: 'project'; id: string; project: Project }
  | {
      type: 'section';
      id: string;
      title: string;
      action: SectionAction;
      projectId: string;
      /** Bei 'add-task': wohin die neue Aufgabe kommt. */
      place?: Placement;
    }
  /** Hinweistext ohne eigene Funktion, etwa wenn es noch keine Entwürfe gibt. */
  | { type: 'hint'; id: string; text: string }
  /** Kopf eines Releases; darunter seine Milestones und Aufgaben. */
  | { type: 'release'; id: string; release: Release }
  /** Kopf der Aufgaben, die mit einem Release rausgehen – hineingezogen oder gestempelt. */
  | { type: 'reltasks'; id: string; release: Release; tasks: Task[] }
  | { type: 'milestone'; id: string; milestone: Milestone }
  | {
      type: 'group';
      id: string;
      title: string;
      /** Null beim Sammelbereich „Unsortiert“. */
      group: Group | null;
      projectId: string;
      place: Placement;
      /** Die Wurzelaufgaben der Gruppe – für Zähler und „+“. */
      tasks: Task[];
    }
  /** Leerer Behälter: gestrichelter Platzhalter zum Hineinziehen. */
  | { type: 'empty'; id: string; projectId: string; place: Placement }
  | { type: 'task'; id: string; task: Task; depth: number };

export type OutlineView = 'plan' | 'docs';

/** Filter aus der Seitenleiste. Ein gesetzter Wert schränkt ein, `null` nicht. */
export type OutlineFilter = {
  tag?: string | null;
  markId?: string | null;
  /** Nur Aufgaben mit genau diesem eigenen Status (Wunsch des Nutzers). */
  status?: Status | null;
};

export function outline(
  ws: Workspace,
  o: {
    view: OutlineView;
    projectIds: string[];
    collapsed: Record<string, boolean>;
    filter?: OutlineFilter;
    /** Auch archivierte Releases zeigen (Link „Archivierte“ an der Überschrift). */
    archivedReleases?: boolean;
  },
): OutlineRow[] {
  const rows: OutlineRow[] = [];
  const filtering = isFiltering(o.filter);
  const show = visibility(ws, o.filter);
  // Wird gefiltert, sind zugeklappte Äste offen – sonst versteckt man das Gesuchte.
  // Gefiltert gilt ein eigener Klappzustand, der offen beginnt (siehe `collapsedOf` im Client).
  const open = (id: string, empty = false): boolean => !isCollapsed(o.collapsed, id, empty);
  const many = o.projectIds.length > 1;
  /** Ein Behälter ohne Treffer fällt beim Filtern weg. */
  const hidden = (tasks: Task[]): boolean => filtering && !tasks.some(show);

  const walk = (task: Task, depth: number): void => {
    if (!show(task)) return;
    rows.push({ type: 'task', id: task.id, task, depth });
    if (!open(task.id)) return;
    for (const k of ws.kids(task.id)) walk(k, depth + 1);
  };

  /**
   * Der Inhalt eines Behälters. Ist er leer, steht dort der Platzhalter zum
   * Hineinziehen – aber nur, solange nicht gefiltert wird: gefiltert wäre „leer“
   * bloß eine Folge des Filters.
   */
  const contents = (tasks: Task[], key: string, projectId: string, place: Placement, collapsed: boolean): void => {
    if (collapsed) return;
    const visible = tasks.filter(show);
    if (!visible.length) {
      if (!filtering) rows.push({ type: 'empty', id: `empty:${key}`, projectId, place });
      return;
    }
    // Wie im Prototyp stehen Aufgaben im Behälter eine Stufe tiefer als dessen Zeile.
    for (const t of visible) walk(t, 1);
  };

  const milestoneBlock = (m: Milestone): void => {
    const roots = ws.msRoots(m);
    if (hidden(roots)) return;
    rows.push({ type: 'milestone', id: m.id, milestone: m });
    contents(roots, m.id, m.projectId, { milestoneId: m.id }, !open(m.id));
  };

  for (const projectId of o.projectIds) {
    const project = ws.project(projectId);
    if (!project) continue;
    const before = rows.length;

    if (o.view === 'docs') {
      for (const t of docRoots(ws, projectId)) walk(t, 0);
    } else {
      releases(projectId);
      drafts(projectId);
      sidequests(projectId);
      backlog(projectId);
    }

    // Die Projektüberschrift kommt nur, wenn darunter auch etwas steht.
    if (many && rows.length > before) {
      rows.splice(before, 0, { type: 'project', id: projectId, project });
    }
  }

  return rows;

  /**
   * Die Releases, das jüngste zuoberst: je Release seine Milestones in der
   * Reihenfolge der Planung und die Aufgaben, die mit ihm rausgehen.
   */
  function releases(projectId: string): void {
    rows.push({
      type: 'section',
      id: `sec:releases:${projectId}`,
      title: tx('outline.releases'),
      action: 'add-release',
      projectId,
    });
    const list = shownReleases(ws, projectId, !!o.archivedReleases);
    if (!list.length && !filtering) {
      rows.push({
        type: 'hint',
        id: `hint:releases:${projectId}`,
        text: tx('outline.noReleaseYetARelease'),
      });
    }
    for (const r of list) {
      const milestones = ws.releaseMilestones(r.id);
      const tasks = releaseRoots(ws, r);
      if (filtering && milestones.every((m) => hidden(ws.msRoots(m))) && hidden(tasks)) continue;
      rows.push({ type: 'release', id: r.id, release: r });
      if (!open(r.id)) continue;
      for (const m of milestones) milestoneBlock(m);
      if (!tasks.length || hidden(tasks)) continue;
      const id = relTasksId(r.id);
      rows.push({ type: 'reltasks', id, release: r, tasks });
      contents(tasks, id, projectId, {}, !open(id));
    }
  }

  /** Vorbereitete Milestones, unter den Releases. */
  function drafts(projectId: string): void {
    rows.push({
      type: 'section',
      id: `sec:drafts:${projectId}`,
      title: tx('outline.preparedMilestones'),
      action: 'add-draft-milestone',
      projectId,
    });
    const list = draftMilestones(ws, projectId);
    if (!list.length && !filtering) {
      rows.push({
        type: 'hint',
        id: `hint:drafts:${projectId}`,
        text: tx('outline.noneYetHereYouPrepare'),
      });
    }
    for (const m of list) milestoneBlock(m);
  }

  /**
   * Die Nebenquests: ein eigener Bereich, aber nur eine Gruppe – deshalb ohne
   * Gruppenzeile, die Aufgaben stehen gleich unter der Überschrift.
   */
  function sidequests(projectId: string): void {
    const g = sidequestsOf(ws, projectId);
    if (!g) return;
    const tasks = groupTasks(ws, g.id).filter((t) => !inRelease(ws, t));
    if (hidden(tasks)) return;
    const place = { groupId: g.id };
    rows.push({
      type: 'section',
      id: `sec:sidequests:${projectId}`,
      title: g.title || tx('outline.sideQuests'),
      action: 'add-task',
      projectId,
      place,
    });
    contents(tasks, g.id, projectId, place, false);
  }

  function backlog(projectId: string): void {
    rows.push({
      type: 'section',
      id: `sec:ideas:${projectId}`,
      title: tx('outline.ideasTasks'),
      action: 'add-group',
      projectId,
    });
    const here = (tasks: Task[]): Task[] => tasks.filter((t) => !inRelease(ws, t));
    box(unsortedId(projectId), tx('outline.unsorted'), null, projectId, {}, here(unsortedTasks(ws, projectId)));
    for (const g of groupsOf(ws, projectId)) {
      box(g.id, g.title || tx('outline.newGroup'), g, projectId, { groupId: g.id }, here(groupTasks(ws, g.id)));
    }
  }

  /** Eine Gruppe im Backlog – eine eigene oder der Sammelbereich „Unsortiert“. */
  function box(id: string, title: string, group: Group | null, projectId: string, place: Placement, tasks: Task[]): void {
    if (hidden(tasks)) return;
    rows.push({ type: 'group', id, title, group, projectId, place, tasks });
    contents(tasks, id, projectId, place, !open(id, !tasks.length));
  }
}

export const isFiltering = (f: OutlineFilter | undefined): boolean =>
  !!(f && (f.tag || f.markId || f.status));

/**
 * Ein Task ist sichtbar, wenn er selbst passt oder eine seiner Unteraufgaben –
 * sonst verschwände der Ast, in dem der Treffer hängt.
 */
export function visibility(ws: Workspace, f: OutlineFilter | undefined): (t: Task) => boolean {
  if (!isFiltering(f)) return () => true;

  const matches = (t: Task): boolean => {
    if (f?.tag && !effectiveTags(ws, t).tags.includes(f.tag)) return false;
    if (f?.markId && t.markId !== f.markId) return false;
    // „Unklar“ heißt hier: eigene offene Fragen.
    if (f?.status && ownStatus(t) !== f.status) return false;
    return true;
  };

  const show = (t: Task): boolean => matches(t) || ws.kids(t.id).some(show);
  return show;
}

/**
 * Ob ein Behälter zugeklappt ist. Wer ihn angefasst hat, bestimmt es selbst;
 * ohne gespeicherten Zustand gilt die Vorgabe. Für Gruppen – auch
 * „Unsortiert“ – ist das `leer`: eine Gruppe ohne Aufgaben steht zu, damit
 * die Ansicht nicht aus lauter leeren Behältern besteht (Wunsch des Nutzers).
 * Sobald eine Aufgabe darin liegt, ist sie wieder offen.
 */
export const isCollapsed = (collapsed: Record<string, boolean>, id: string, leer = false): boolean =>
  collapsed[id] ?? leer;

/** Die Kennungen der Filter-Chips (F3); die Chips der Releases sind deren IDs. */
export const CHIP_PREP = 'prep';
export const CHIP_SIDE = 'side';

/**
 * Die Filter-Chips der Stapelliste (F4, F5): nur die Fächer der gewählten Chips.
 * Eine Abschnittsüberschrift bleibt nur, wenn darunter etwas übrig ist. Leer heißt „Alle“.
 */
export function chipRows(rows: OutlineRow[], chips: ReadonlySet<string>): OutlineRow[] {
  if (!chips.size) return rows;
  const out: OutlineRow[] = [];
  let key: string | null = null;
  let header: OutlineRow | null = null;
  /** Das Release, unter dem die Zeilen gerade stehen. */
  let rel: string | null = null;
  for (const r of rows) {
    if (r.type === 'project') {
      out.push(r);
      key = null;
      header = null;
      rel = null;
      continue;
    }
    if (r.type === 'section') {
      rel = null;
      // Die Nebenquests sind Überschrift und Fach zugleich.
      if (r.id.startsWith('sec:sidequests:')) {
        key = CHIP_SIDE;
        header = null;
        if (chips.has(key)) out.push(r);
        continue;
      }
      header = r;
      key = r.id.startsWith('sec:drafts:') ? CHIP_PREP : null;
      continue;
    }
    if (r.type === 'release') key = rel = r.id;
    else if (r.type === 'milestone' || r.type === 'reltasks') key = rel ?? CHIP_PREP;
    else if (r.type === 'group') key = r.id;
    if (!key || !chips.has(key)) continue;
    if (header) out.push(header);
    header = null;
    out.push(r);
  }
  return out;
}

/**
 * Der Klappzustand der Stapelliste (Plan, Backlog): wer nichts angefasst hat, findet
 * eine Aufgabe, unter der alles erledigt ist, gefaltet (S6) und vorbereitete
 * Milestones zugeklappt (M7). Was der Nutzer selbst auf- oder zugeklappt hat, gilt weiter.
 */
export function withFolds(ws: Workspace, collapsed: Record<string, boolean>): Record<string, boolean> {
  const out = { ...collapsed };
  for (const t of ws.tasks) {
    if (out[t.id] === undefined && !t.doc && ws.kids(t.id).length && allDone(ws, t)) out[t.id] = true;
  }
  for (const m of ws.milestones) {
    if (out[m.id] === undefined && !m.planned && !isArchived(m)) out[m.id] = true;
  }
  return out;
}

/** Der Sammelbereich im Backlog ist keine echte Gruppe, hat aber eine ID für den Klappzustand. */
export const unsortedId = (projectId: string): string => `unsorted:${projectId}`;

/** Die Markierungen eines Projekts – jedes Projekt hat seine eigenen. */
export const marksOf = (ws: Workspace, projectId: string): Mark[] =>
  ws.marks.filter((k) => k.projectId === projectId).sort((a, b) => a.order - b.order);

export const plannedMilestones = (ws: Workspace, projectId: string): Milestone[] =>
  ws.milestones
    .filter((m) => m.projectId === projectId && m.planned && !isArchived(m))
    .sort((a, b) => a.qorder - b.qorder);

/** Vorbereitete Milestones: angelegt, aber noch nicht im Plan. */
export const draftMilestones = (ws: Workspace, projectId: string): Milestone[] =>
  ws.milestones
    .filter((m) => m.projectId === projectId && !m.planned && !isArchived(m))
    .sort((a, b) => a.order - b.order);

/** Die nicht archivierten Releases eines Projekts, das jüngste (höchste `order`) zuerst. */
export const activeReleases = (ws: Workspace, projectId: string): Release[] =>
  ws.releases.filter((r) => r.projectId === projectId && !isArchived(r)).sort((a, b) => b.order - a.order);

/**
 * Die losen Wurzeln, die unter einem Release stehen: erst die hineingezogenen
 * (zählen mit), dann die gestempelten (Bonus).
 */
export const releaseRoots = (ws: Workspace, r: Release): Task[] => [
  ...ws.releaseTasks(r.id),
  // Archiviert ist das Release abgeschlossen – das Gestempelte steht wieder in seiner Gruppe.
  ...(isArchived(r) ? [] : ws.releaseStamped(r.id)),
];

/**
 * Die Releases, die im Plan stehen: die nicht archivierten – und archivierte, wenn
 * sie gewünscht sind oder noch Aktives tragen (dann verschwände es sonst).
 */
export const shownReleases = (ws: Workspace, projectId: string, archived: boolean): Release[] =>
  ws.releases
    .filter(
      (r) =>
        r.projectId === projectId &&
        (!isArchived(r) || archived || ws.releaseMilestones(r.id).length > 0 || ws.releaseTasks(r.id).length > 0),
    )
    .sort((a, b) => b.order - a.order);

/** Kennung des Fachs „Aufgaben“ unter einem Release – für Klappzustand und Ziehen. */
export const relTasksId = (releaseId: string): string => `rt:${releaseId}`;

/**
 * Steht diese lose Wurzel unter einem Release statt in ihrer Gruppe? Ja, wenn sie
 * hineingezogen ist – oder gestempelt und das Release nicht archiviert; mit dem
 * Release archiviert taucht eine gestempelte wieder in ihrer Gruppe auf.
 */
export function inRelease(ws: Workspace, t: Task): boolean {
  if (t.parentId || t.milestoneId || t.doc) return false;
  if (t.releaseId) return !!ws.release(t.releaseId);
  const r = ws.release(t.releasedIn);
  return !!r && !isArchived(r);
}

/** Die eigenen Gruppen eines Projekts – die Nebenquests zählen nicht dazu. */
export const groupsOf = (ws: Workspace, projectId: string): Group[] =>
  ws.groups.filter((g) => g.projectId === projectId && !g.kind).sort((a, b) => a.order - b.order);

/** Die Nebenquests eines Projekts – der Server legt sie für jedes Projekt an. */
export const sidequestsOf = (ws: Workspace, projectId: string): Group | null =>
  ws.groups.find((g) => g.projectId === projectId && g.kind === 'sidequest') ?? null;

export const groupTasks = (ws: Workspace, groupId: string): Task[] =>
  ws.tasks.filter((t) => t.groupId === groupId && !t.parentId).sort((a, b) => a.order - b.order);

export const docRoots = (ws: Workspace, projectId: string): Task[] =>
  ws.tasks
    .filter((t) => t.projectId === projectId && t.doc && !t.parentId)
    .sort((a, b) => a.order - b.order);

/** Die Aufgaben auf derselben Ebene, in Reihenfolge – Grundlage von Einrücken und Umsortieren. */
export function siblings(ws: Workspace, t: Task): Task[] {
  if (t.parentId) return ws.kids(t.parentId);
  const ms = ws.milestone(t.milestoneId);
  if (ms) return ws.msRoots(ms);
  if (t.groupId) return groupTasks(ws, t.groupId);
  if (ws.isDoc(t)) return docRoots(ws, t.projectId);
  return containerTasks(ws, t.projectId, container(t));
}

/** Wo eine Aufgabe hängt. */
export const container = (t: Task): Placement & { parentId: string | null } => ({
  parentId: t.parentId,
  milestoneId: t.milestoneId,
  groupId: t.groupId,
});

/** Lose Wurzel: hängt an nichts und ist kein Dokument – also im Backlog. */
export const isLooseRoot = (t: Task): boolean =>
  !t.parentId && !t.milestoneId && !t.groupId && !t.doc;

export const looseTasks = (ws: Workspace, projectId: string): Task[] =>
  ws.tasks.filter((t) => t.projectId === projectId && isLooseRoot(t)).sort((a, b) => a.order - b.order);

/** „Unsortiert“: alle losen Wurzeln des Projekts. */
export const unsortedTasks = looseTasks;

/** Die Wurzelaufgaben eines Behälters, in Reihenfolge. */
export function containerTasks(ws: Workspace, projectId: string, place: Placement): Task[] {
  if (place.milestoneId) {
    const m = ws.milestone(place.milestoneId);
    return m ? ws.msRoots(m) : [];
  }
  if (place.groupId) return groupTasks(ws, place.groupId);
  return unsortedTasks(ws, projectId);
}

/** Wie viele Wurzelaufgaben ein Behälter schon hat – der Platz ganz unten. */
export const countIn = (ws: Workspace, projectId: string, place: Placement, exceptId?: string): number =>
  containerTasks(ws, projectId, place).filter((t) => t.id !== exceptId).length;

/** Wie der Behälter einer Wurzelaufgabe heißt – für Krümelpfad und Menüs. */
export function placeLabel(ws: Workspace, t: Task): string {
  const root = ws.root(t);
  if (root.doc) return tx('outline.documentation');
  const ms = ws.milestone(root.milestoneId);
  if (ms) return ms.title || tx('outline.untitled');
  const group = ws.group(root.groupId);
  if (group) return group.title || tx('outline.newGroup');
  return tx('outline.unsorted');
}

/**
 * Dasselbe für einen einzelnen Behälter: was „Erledigte archivieren“ im
 * Kontextmenü eines Milestones oder einer Gruppe mitnehmen würde.
 */
export const doneInContainer = (ws: Workspace, projectId: string, place: Placement): Task[] =>
  containerTasks(ws, projectId, place).filter((t) => !isArchived(t) && allDone(ws, t));

/**
 * Was der Knopf „Erledigte archivieren (n)“ mitnehmen würde – wie `doneCands`
 * im Prototyp, über den ganzen Plan (seit Plan und Backlog eine Ansicht sind).
 *
 * Ein Milestone zählt, wenn sein Status auf „Done“ steht; eine Aufgabe, wenn
 * sie selbst erledigt ist oder nur noch aus Erledigtem besteht. Aufgaben eines
 * mitgenommenen Milestones bleiben draußen – sie gehen ohnehin mit ihm.
 * Dokumentationsseiten werden nie archiviert.
 */
export function doneCandidates(
  ws: Workspace,
  o: { projectIds: string[] },
): { milestones: Milestone[]; tasks: Task[] } {
  const inScope = new Set(o.projectIds);

  const milestones = ws.milestones.filter(
    (m) => inScope.has(m.projectId) && !isArchived(m) && m.status === 'done',
  );
  const taken = new Set(milestones.map((m) => m.id));

  const tasks = ws.tasks.filter((t) => {
    if (t.parentId || t.doc || isArchived(t) || !inScope.has(t.projectId)) return false;
    if (!allDone(ws, t)) return false;
    const ms = ws.milestone(t.milestoneId);
    return !(ms && taken.has(ms.id));
  });

  return { milestones, tasks };
}
