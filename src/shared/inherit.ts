import type { Mark, Project, Task } from './model.js';
import type { Workspace } from './workspace.js';
import { tx } from './i18n/index.js';

/**
 * Die Markierung eines Tasks, ohne eigene die des nächsten Vorfahren.
 * Abgeleitet, nie gespeichert – wird eine Unteraufgabe verschoben, ändert sich
 * ihre geerbte Markierung dadurch automatisch.
 */
export function effectiveMark(ws: Workspace, t: Task): Mark | null {
  const seen = new Set<string>();
  for (let x: Task | null = t; x && !seen.has(x.id); x = ws.task(x.parentId)) {
    seen.add(x.id);
    const mark = ws.mark(x.markId);
    if (mark) return mark;
  }
  return null;
}

/** Wem das Titelbild einer Karte gehört – der Task selbst oder eine Vorgabe darüber. */
export type CoverFrom =
  | { kind: 'task'; task: Task }
  | { kind: 'section'; section: Task }
  | { kind: 'mark'; mark: Mark }
  /** Das Bild des Labels, das am Abschnitt hängt – `section` trägt das Label. */
  | { kind: 'label'; tag: string; section: Task }
  | { kind: 'project'; project: Project };

/**
 * Der Abschnitt im Designbuch, zu dem ein Task gehört – sein eigener oder der
 * des nächsten Vorfahren, wie bei der Markierung.
 */
export function effectiveSection(ws: Workspace, t: Task): Task | null {
  const seen = new Set<string>();
  for (let x: Task | null = t; x && !seen.has(x.id); x = ws.task(x.parentId)) {
    seen.add(x.id);
    const section = ws.task(x.sectionId);
    if (section) return section;
  }
  return null;
}

/**
 * Das Hintergrundbild eines Abschnitts im Designbuch: sein eigenes, sonst das
 * des nächsten übergeordneten Abschnitts.
 */
export function sectionCover(ws: Workspace, section: Task): { imageId: string; section: Task } | null {
  const seen = new Set<string>();
  for (let x: Task | null = section; x && !seen.has(x.id); x = ws.task(x.parentId)) {
    seen.add(x.id);
    if (x.coverImageId) return { imageId: x.coverImageId, section: x };
  }
  return null;
}

/**
 * Das Titelbild einer Karte über die Kette Projekt → Label → Abschnitt →
 * Markierung → Task → Unteraufgabe → …: es gilt das spezifischste gesetzte
 * Bild, das Projekt ist die letzte Vorgabe. Zuerst der Task und seine Vorfahren
 * (der nächste gewinnt), dann seine Markierung, dann sein Abschnitt im
 * Designbuch (ohne eigenes Bild das des übergeordneten Abschnitts) – Markierung
 * und Abschnitt auch geerbt –, dann das Label des Abschnitts, zuletzt das Projekt.
 *
 * Abgeleitet, nie gespeichert.
 */
export function effectiveCover(ws: Workspace, t: Task): { imageId: string; from: CoverFrom } | null {
  const chain: Task[] = [];
  const seen = new Set<string>();
  for (let x: Task | null = t; x && !seen.has(x.id); x = ws.task(x.parentId)) {
    seen.add(x.id);
    chain.push(x);
  }

  const task = chain.find((x) => x.coverImageId);
  if (task?.coverImageId) return { imageId: task.coverImageId, from: { kind: 'task', task } };

  const mark = effectiveMark(ws, t);
  if (mark?.coverImageId) return { imageId: mark.coverImageId, from: { kind: 'mark', mark } };

  const section = effectiveSection(ws, t);
  const sec = section && sectionCover(ws, section);
  if (sec) return { imageId: sec.imageId, from: { kind: 'section', section: sec.section } };

  const project = ws.project(t.projectId);
  const label = section && sectionLabel(ws, section);
  const labelImage = label && project?.labelCovers[label.tag];
  if (label && labelImage) return { imageId: labelImage, from: { kind: 'label', tag: label.tag, section: label.section } };

  if (project?.coverImageId) return { imageId: project.coverImageId, from: { kind: 'project', project } };

  return null;
}

/** Für Tooltips: woher ein geerbtes Titelbild kommt. */
export function coverFromLabel(from: CoverFrom): string {
  switch (from.kind) {
    case 'task':
      return tx('inherit.text', from.task.title || tx('inherit.untitled'));
    case 'section':
      return tx('inherit.theSection', from.section.title || tx('inherit.untitled'));
    case 'mark':
      return tx('inherit.theMark', from.mark.emoji, from.mark.name);
    case 'label':
      return tx('inherit.theLabelSection', from.tag, from.section.title || tx('inherit.untitled'));
    case 'project':
      return tx('inherit.theProject', from.project.name);
  }
}

/**
 * Das Label eines Abschnitts im Designbuch: sein eigenes (ein Abschnitt hat
 * höchstens eins), sonst das des nächsten übergeordneten Abschnitts.
 * `section` ist der Abschnitt, an dem es hängt.
 */
export function sectionLabel(ws: Workspace, section: Task): { tag: string; section: Task } | null {
  const seen = new Set<string>();
  for (let x: Task | null = section; x && !seen.has(x.id); x = ws.task(x.parentId)) {
    seen.add(x.id);
    const tag = x.tags[0];
    if (tag) return { tag, section: x };
  }
  return null;
}

/** Ein geerbtes Label: aus einer Unteraufgabe (`sub`) oder vom Abschnitt im Designbuch (`section`). */
export type InheritedTag = { tag: string; from: Task; via: 'sub' | 'section' };

export type EffectiveTags = {
  /** Eigene zuerst, danach die geerbten. */
  tags: string[];
  own: string[];
  /** Vom Abschnitt und aus Unteraufgaben übernommen, mit Herkunft für den Tooltip. */
  extra: InheritedTag[];
};

/** Für Tooltips: woher ein geerbtes Label kommt. */
export const inheritedTagLabel = (x: InheritedTag): string =>
  x.via === 'section'
    ? tx('inherit.fromSectionInTheDesign', x.from.title || tx('inherit.untitled'))
    : tx('inherit.fromSubtask', x.from.title || tx('inherit.untitled'));

/** Das Label, das ein Task über seinen Abschnitt im Designbuch bekommt. */
function labelViaSection(ws: Workspace, t: Task): { tag: string; section: Task } | null {
  const section = effectiveSection(ws, t);
  return section && ws.isActive(section) ? sectionLabel(ws, section) : null;
}

/**
 * Die Labels, die in diesen Projekten schon vorkommen, sortiert – die
 * Vorschläge beim Vergeben. Labels anderer Projekte bleiben dort.
 */
export function projectTags(ws: Workspace, projectIds: Iterable<string>): string[] {
  const ids = new Set(projectIds);
  return [...new Set(ws.tasks.filter((t) => ids.has(t.projectId)).flatMap((t) => t.tags))].sort();
}

/**
 * Labels kommen von zwei Seiten: vom Abschnitt im Designbuch nach unten (der
 * Abschnitt des Tasks oder seines nächsten Vorfahren, ohne eigenes Label das
 * des übergeordneten Abschnitts), und aus den Unteraufgaben nach oben – deren
 * eigene wie die über ihren Abschnitt. Gespeichert bleibt bei jedem Task nur,
 * was direkt an ihm hängt.
 *
 * Ein Abschnitt selbst erbt nur von übergeordneten Abschnitten, nicht von
 * seinen Unterabschnitten.
 */
export function effectiveTags(ws: Workspace, t: Task): EffectiveTags {
  const own = t.tags;
  const seen = new Set(own);
  const extra: InheritedTag[] = [];
  const push = (tag: string, from: Task, via: InheritedTag['via']): void => {
    if (seen.has(tag)) return;
    seen.add(tag);
    extra.push({ tag, from, via });
  };

  if (t.doc) {
    const parent = ws.task(t.parentId);
    const up = !own.length && parent ? sectionLabel(ws, parent) : null;
    if (up) push(up.tag, up.section, 'section');
    return { tags: [...own, ...extra.map((x) => x.tag)], own, extra };
  }

  const mine = labelViaSection(ws, t);
  if (mine) push(mine.tag, mine.section, 'section');

  for (const d of ws.desc(t)) {
    for (const tag of d.tags) push(tag, d, 'sub');
    // Eine Unteraufgabe mit eigenem Abschnitt bringt dessen Label mit.
    if (d.sectionId) {
      const via = labelViaSection(ws, d);
      if (via) push(via.tag, d, 'sub');
    }
  }

  return { tags: [...own, ...extra.map((x) => x.tag)], own, extra };
}
