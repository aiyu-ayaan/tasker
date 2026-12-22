import { numbered, sectionRows } from '@shared/design.js';
import { isArchived, isDone } from '@shared/model.js';
import { REF_PATTERN, type RefStub } from '@shared/refs.js';
import type { Workspace } from '@shared/workspace.js';
import { useStore } from '../store.js';
import { replaceText, useCaretMenu } from './caretMenu.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * Verweise im Text ($142): in der Anzeige ein Link mit dem aktuellen Titel,
 * beim Schreiben eine Suche nach `$`. Über den Prototyp hinaus (Wunsch des
 * Nutzers).
 */
export type RefTarget = {
  id: string;
  ref: number;
  kind: 'task' | 'milestone';
  title: string;
  doc: boolean;
  done: boolean;
  archived: boolean;
  /** Bei Abschnitten des Designbuchs die aktuelle Nummer („3.2“) – angezeigt wird „§3.2 Titel“ (N1). */
  section?: string;
  /** Verworfener Abschnitt: bleibt blass stehen (N6). */
  dropped?: boolean;
};

export type RefResolver = (ref: number) => RefTarget | null;

const cache = new WeakMap<Workspace, Map<number, RefTarget>>();

/** Nummer → Ziel, aus dem aktiven Bestand und den archivierten Zielen im Startpaket. */
export function refResolver(ws: Workspace, stubs: RefStub[] = []): RefResolver {
  let map = cache.get(ws);
  if (!map) {
    map = new Map();
    // Die Nummern der Abschnitte ergeben sich aus der Gliederung je Projekt (O2).
    const nums = new Map<string, string>();
    for (const p of ws.projects) for (const r of numbered(sectionRows(ws, p.id))) nums.set(r.id, r.num);
    for (const m of ws.milestones) {
      map.set(m.ref, { id: m.id, ref: m.ref, kind: 'milestone', title: m.title, doc: false, done: isDone(m), archived: isArchived(m) });
    }
    for (const t of ws.tasks) {
      const section = nums.get(t.id);
      map.set(t.ref, {
        id: t.id,
        ref: t.ref,
        kind: 'task',
        title: t.title,
        doc: ws.isDoc(t),
        done: section ? false : isDone(t),
        archived: !ws.isActive(t),
        ...(section ? { section, dropped: t.maturity === 'verworfen' } : {}),
      });
    }
    cache.set(ws, map);
  }
  const found = map;
  const archived = (ref: number): RefTarget | null => {
    const s = stubs.find((x) => x.ref === ref);
    return s ? { ...s, doc: false, done: false, archived: true } : null;
  };
  return (ref) => found.get(ref) ?? archived(ref);
}

/** Der Auflöser zum aktuellen Stand – für Stellen, die Markdown zeigen. */
export function useRefResolver(): RefResolver | undefined {
  const ws = useStore((s) => s.ws);
  const stubs = useStore((s) => s.boot?.refStubs);
  return ws ? refResolver(ws, stubs) : undefined;
}

const icon = (t: RefTarget): string => (t.kind === 'milestone' ? '◆ ' : t.section ? `§${t.section} ` : t.doc ? '📄 ' : '');

/** So steht ein Verweis im Text: „§3.2 Rüstung & Gear“, „◆ Release-Milestone“ oder nur der Titel. */
export const refLabel = (t: RefTarget): string => `${icon(t)}${t.title || tx('refs.untitled')}`;

/** `$142` in einer Textzeile als lesbarer Name – für Listen, in denen ein Link stören würde. */
export function refsAsText(text: string, resolve: RefResolver | undefined): string {
  if (!resolve) return text;
  return text.replace(REF_PATTERN, (all, pre: string, n: string) => {
    const t = resolve(Number(n));
    return t ? pre + refLabel(t) : all;
  });
}

/**
 * Ersetzt `$142` im fertigen, bereinigten DOM durch Links – nur im Fließtext,
 * nicht in Code und nicht in vorhandenen Links. Gebaut wird mit DOM-Knoten,
 * damit ein Titel nie als HTML gelesen wird.
 */
export function linkRefs(root: Node, resolve: RefResolver): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.parentElement?.closest('code, pre, a')) continue;
    if ((n.textContent ?? '').includes('$')) nodes.push(n as Text);
  }

  for (const node of nodes) {
    const text = node.textContent ?? '';
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of text.matchAll(REF_PATTERN)) {
      const start = (m.index ?? 0) + (m[1]?.length ?? 0);
      frag.append(text.slice(last, start));
      const ref = Number(m[2]);
      const target = resolve(ref);
      if (target) {
        const a = document.createElement('a');
        a.className = `ref-link${target.done ? ' done' : ''}${target.archived || target.dropped ? ' archived' : ''}${target.section ? ' sec-ref' : ''}`;
        a.href = `#${ref}`;
        a.dataset['refId'] = target.id;
        a.title = `$${ref} · ${target.kind === 'milestone' ? tx('refs.milestone') : target.doc ? tx('refs.sectionInTheDesignBook') : tx('refs.task')}${target.archived ? tx('common.suffixArchived') : ''}${target.dropped ? tx('common.suffixDiscarded') : ''}${target.done ? tx('common.suffixDone') : ''}`;
        a.textContent = refLabel(target);
        frag.append(a);
      } else {
        const span = document.createElement('span');
        span.className = 'ref-link missing';
        span.title = tx('refs.doesNotExistAnymoreDeleted', ref);
        span.textContent = `$${ref}`;
        frag.append(span);
      }
      last = start + 1 + (m[2]?.length ?? 0);
    }
    frag.append(text.slice(last));
    node.replaceWith(frag);
  }
}

/** Klick auf einen Verweis im gerenderten Markdown: hinspringen statt bearbeiten. */
export function refClick(e: React.MouseEvent): boolean {
  const a = (e.target as HTMLElement).closest<HTMLElement>('a.ref-link');
  if (!a) return false;
  e.preventDefault();
  e.stopPropagation();
  const id = a.dataset['refId'];
  if (id) useStore.getState().reveal(id);
  return true;
}

/* ------------------------------------------------------ Suche beim Schreiben */

const MAX_HITS = 8;

/** Aufgaben, Dokumente und Milestones zum Suchtext – das eigene Projekt zuerst. */
export function searchRefs(
  ws: Workspace,
  q: string,
  projectId: string | null,
  self: string | null,
  sectionsOnly = false,
): RefTarget[] {
  const resolve = refResolver(ws);
  const needle = q.toLowerCase();
  // Bei `§` zählt die Nummer im Designbuch („3.2“), sonst die feste Nummer.
  const all = [...ws.milestones, ...ws.tasks]
    .filter((x) => x.id !== self)
    .map((x) => ({ x, target: resolve(x.ref) as RefTarget }))
    .filter(({ target }) => !sectionsOnly || (target.section && target.title !== undefined))
    .filter(({ x, target }) =>
      !needle
        ? true
        : sectionsOnly && /^[\d.]+$/.test(needle)
          ? (target.section ?? '').startsWith(needle)
          : /^\d+$/.test(needle)
            ? String(x.ref).startsWith(needle)
            : target.title.toLowerCase().includes(needle),
    );
  const score = ({ x, target }: (typeof all)[number]): number =>
    (x.projectId === projectId ? 0 : 2) +
    (needle && target.title.toLowerCase().startsWith(needle) ? 0 : 1) +
    (target.done ? 4 : 0);
  return all
    .sort((a, b) => score(a) - score(b) || a.target.title.localeCompare(b.target.title))
    .slice(0, MAX_HITS)
    .map((h) => h.target);
}

/**
 * Tippt man `$`, erscheint unter der Schreibmarke eine Liste. ↑/↓ wählen,
 * Enter oder Tab fügen `$142` ein, Escape schließt nur die Liste.
 */
export function useRefPicker(
  ws: Workspace,
  area: React.RefObject<HTMLTextAreaElement | null>,
  o: { projectId: string | null; self: string | null },
) {
  return useCaretMenu<RefTarget>(area, {
    trigger: /(^|[^\w$])\$([^\s$]{0,40})$/,
    items: (q) => searchRefs(ws, q, o.projectId, o.self),
    key: (t) => t.id,
    itemClass: (t) => (t.done ? 'done' : ''),
    render: (t) => (
      <>
        <span className="lab">
          {icon(t)}
          {t.title || tx('refs.untitled')}
        </span>
        <span className="no">${t.ref}</span>
      </>
    ),
    apply: (el, start, end, t) => replaceText(el, start, end, `$${t.ref} `),
  });
}
