import { deepLinkPath } from '@shared/deeplink.js';
import { SHOWN_STATUS, type Status } from '@shared/model.js';
import type { OutlineFilter } from '@shared/outline.js';
import { pushEntry, replaceEntry } from './back.js';
import { keepDetached } from './detached.js';
import { FILE } from './file.js';
import { ambiguousView, archiveWorkspace, homeView, shownNote, useStore, VIEWS, type View } from './store.js';

/**
 * Wo man gerade ist, steht in der Adresse:
 * `/<projekt|all>/<ansicht>[?label=…&markierung=…]`, mit Auswahl
 * `/<projekt|all>/<id>`. Die Ansicht ergibt sich dann aus dem Task oder
 * Milestone; nur wo er in mehreren steht (Milestone: Plan und Zeitplan) oder
 * im Archiv, kommt sie dazu:
 * `/<projekt|all>/<ansicht>/<id>`. Auch dann ist sie nur ein Hinweis – was
 * sich inzwischen bewegt hat, wird beim Laden dort gesucht, wo es jetzt ist.
 *
 * So landet man nach F5 wieder beim selben Projekt, Reiter, Filter und
 * Inspektor. The open page of the notes stands in the path of the overview
 * (`/<projekt|all>/notes/<id>`), with a task beside it as `?task=`; next to any
 * other view it is `?page=`. Jeder Ortswechsel ist ein Eintrag im Verlauf – „Zurück“ im
 * Browser geht ihn wieder zurück. Der Server liefert für jeden Pfad die App
 * aus (SPA-Fallback).
 */
type Place = { scope: string; view?: View; selected: string | null; note: string | null; filter: OutlineFilter };
type S = ReturnType<typeof useStore.getState>;

const PARAMS = { tag: 'label', markId: 'markierung', status: 'status' } as const;
const TASK = 'task';
const PAGE = 'page';
/** The sub-project one is in, beside a project's link. */
const SUB = 'project';
const FOLDER = 'folder';
const FILTER_KEYS = ['tag', 'markId', 'status'] as const;

/** Ein unbekannter Status in der Adresse zählt wie keiner. */
const asStatus = (v: string | null): Status | null =>
  (SHOWN_STATUS as readonly string[]).includes(v ?? '') ? (v as Status) : null;

const parse = (): Place | null => {
  const parts = location.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  // `/s/<file>/<view>/<id>`: one project or page alone. The page itself is what is open at first.
  const q = new URLSearchParams(location.search);
  const [scope, second, third] = FILE ? [q.get(SUB) ?? 'all', ...(parts.length > 2 ? parts.slice(2) : ['notes', FILE])] : parts;
  if (!scope) return null;
  const filter = {
    tag: q.get(PARAMS.tag),
    markId: q.get(PARAMS.markId),
    status: asStatus(q.get(PARAMS.status)),
  };
  if (second === 'notes') return { scope, view: 'notes', note: third ?? null, selected: q.get(TASK), filter };
  const note = q.get(PAGE);
  if (VIEWS.includes(second as View)) {
    return { scope, view: second as View, selected: third ?? null, note, filter };
  }
  // Tisch, Spur und Board gibt es nicht mehr – alte Adressen landen im Skill Tree.
  if (second === 'tisch' || second === 'spur' || second === 'board')
    return { scope, view: 'skilltree', selected: third ?? null, note, filter };
  // Die Reiter „Ready“, „Backlog“ und „Releases“ gibt es nicht mehr – alte Adressen landen im Plan.
  if (second === 'ready' || second === 'backlog' || second === 'releases') {
    return { scope, view: 'plan', selected: third ?? null, note, filter };
  }
  return { scope, selected: second ?? null, note, filter };
};

/**
 * Ansichten, die ein eigener Ort sind und keine Sicht auf die Liste: Archiv,
 * Papierkorb, Galerie und Skill Tree. Eine Auswahl sagt dort nichts darüber,
 * wo man ist – die Ansicht muss also in der Adresse stehen und darf beim Laden nicht durch
 * den Ort der Auswahl ersetzt werden.
 */
const PLACES: View[] = ['archive', 'trash', 'diagrams', 'drawings', 'bilder', 'skilltree', 'notes'];

/** Braucht die Adresse die Ansicht, oder ergibt sie sich aus der Auswahl? */
const needsView = (s: S): boolean => {
  const { ws, selected: id, view } = s;
  if (!id || !ws || PLACES.includes(view)) return true;
  if (!ws.task(id) && !ws.milestone(id)) return true;
  return ambiguousView(ws, id) || homeView(ws, id, null) !== view;
};

const format = (s: S): string => {
  const { scope, view, selected, filter } = s;
  const inNotes = view === 'notes';
  const note = shownNote(s)?.id ?? null;
  // The page a link leads to needs no more than the link.
  if (FILE && inNotes && note === FILE && !selected) return `/s/${FILE}`;
  // Below the project of the link; a page alone has no projects to choose from.
  const subProject = FILE && scope !== FILE && !!s.boot?.projects.some((p) => p.id === FILE) && s.boot.projects.some((p) => p.id === scope) ? scope : null;
  const open = inNotes ? note : selected;
  const path = [...(FILE ? ['s', FILE] : [scope]), ...(needsView(s) ? [view] : []), ...(open ? [open] : [])]
    .map(encodeURIComponent)
    .join('/');
  const q = new URLSearchParams();
  if (subProject) q.set(SUB, subProject);
  for (const key of FILTER_KEYS) {
    const value = filter[key];
    if (value) q.set(PARAMS[key], value);
  }
  const beside = inNotes ? selected : note;
  if (beside) q.set(inNotes ? TASK : PAGE, beside);
  if (view === 'diagrams' && s.folder) q.set(FOLDER, s.folder);
  // Ein abgelöster Inspektor bleibt einer, auch nach F5 und beim Folgen eines Links.
  keepDetached(q);
  const search = q.toString();
  return `/${path}${search ? `?${search}` : ''}`;
};

/** Was man angesteuert hat – ohne die Frage, wie die Adresse es schreibt. */
const intent = (s: S): string =>
  [s.scope, s.view, s.selected, s.note, s.view === 'diagrams' && s.folder, ...FILTER_KEYS.map((k) => s.filter[k] ?? '')].join('|');

const here = (): string => location.pathname + location.search;

/**
 * Die installierte App wurde über `web+tasker://…` geöffnet: der Browser ruft
 * dann `/?open=<Verweis>` auf (Manifest, `protocol_handlers`). Gibt den Ort
 * zurück, an den das führt – `/`, wenn der Verweis keiner ist – oder `null`,
 * wenn die Adresse gar keinen trägt.
 */
function linkedPlace(url: string): string | null {
  const link = new URL(url, location.origin).searchParams.get('open');
  return link === null ? null : (deepLinkPath(link) ?? '/');
}

type LaunchQueue = { setConsumer(consumer: (launch: { targetURL?: string }) => void): void };

export function syncUrl(): void {
  let checked = true;
  /** Solange gesetzt, schreibt eine Änderung die Adresse nur um, statt einen Schritt anzulegen. */
  let quiet = false;
  const quietly = (fn: () => void): void => {
    quiet = true;
    try {
      fn();
    } finally {
      quiet = false;
    }
  };

  /**
   * Auswahl und Filter aus der Adresse erst auflösen, wenn der Bestand da ist –
   * im Archiv auch dessen Seite. Was es nicht (mehr) gibt, fällt weg; eine
   * Auswahl wird dort gezeigt, wo sie jetzt steht.
   */
  const check = (): void => {
    const s = useStore.getState();
    if (checked || !s.ws || s.loading) return;
    const archived = s.view === 'archive' ? archiveWorkspace(s) : null;
    if (s.view === 'archive' && !archived) return;
    checked = true;

    const ws = s.ws;
    const { markId } = s.filter;
    let filter = s.filter;
    if (markId && !ws.marks.some((m) => m.id === markId)) filter = { ...filter, markId: null };
    if (filter !== s.filter) quietly(() => useStore.setState({ filter }));

    const isNote = (x: string | null): boolean => !!s.boot?.notes.some((n) => n.id === x);
    if (s.note && !isNote(s.note)) quietly(() => useStore.setState({ note: null }));
    const id = s.selected;
    if (!id) return;
    // A page without its view in the address: it opens in the overview.
    if (isNote(id)) {
      quietly(() => useStore.setState({ view: 'notes', note: id, selected: null }));
      return;
    }
    const known = archived ?? ws;
    // Ein Release steht im Plan; sein Kopf öffnet es im Inspektor.
    if (!archived && ws.release(id)) {
      if (s.view !== 'plan' && s.view !== 'notes') quietly(() => useStore.setState({ view: 'plan' }));
      return;
    }
    if (!known.task(id) && !known.milestone(id)) {
      quietly(() => useStore.setState({ selected: null }));
      return;
    }
    // An einem eigenen Ort bleibt man stehen: die Auswahl steht dort im
    // Inspektor, ohne dass sie den Reiter bestimmt.
    if (archived || PLACES.includes(s.view)) return;
    // Die Ansicht aus der Adresse steht schon im Store und dient `reveal` als
    // Hinweis. Passt sie nicht (mehr), zählt sie wie keine.
    if (homeView(ws, id, s.view) !== s.view) {
      quietly(() => useStore.setState({ view: homeView(ws, id, null) }));
    }
    quietly(() => useStore.getState().reveal(id));
  };

  let last = here();
  /** Den Ort aus der Adresse übernehmen – beim Start und bei Zurück/Vor. */
  const apply = (): void => {
    const place = parse();
    last = here();
    if (!place) return;
    checked = false;
    const s = useStore.getState();
    if (FILE && place.scope === 'all' && s.boot?.projects.some((p) => p.id === FILE)) place.scope = FILE;
    // Ohne Ansicht: mit Auswahl zählt, wo sie steht – `check` rückt den Reiter zurecht.
    const view = place.view ?? (place.selected ? 'plan' : 'notes');
    quietly(() =>
      useStore.setState({
        ...place,
        view,
        folder: new URLSearchParams(location.search).get(FOLDER),
        // Ein unbekanntes Projekt fängt `load` ab und fällt auf „Alle Projekte“ zurück.
        ...(place.scope !== 'all' ? { lastProject: place.scope } : {}),
        // Das Archiv gilt je Projekt; nach einem Wechsel neu holen.
        ...(place.scope !== s.scope ? { archive: null } : {}),
        editing: null,
        sideOpen: false,
      }),
    );
    check();
  };

  /**
   * `replace`: kein eigener Schritt im Verlauf – für den Start und für das,
   * was die App selbst zurechtrückt (unbekanntes Projekt, verschwundene Auswahl).
   */
  const write = (replace: boolean): void => {
    const s = useStore.getState();
    // Vor dem Laden lässt sich nicht sagen, wo eine Auswahl steht – die Adresse bleibt.
    if (!s.ws) return;
    const url = format(s);
    if (url === last) return;
    last = url;
    if (replace) replaceEntry(url + location.hash);
    else pushEntry(url + location.hash);
  };

  /**
   * Schnelles Durchblättern (Pfeiltasten, rasche Klicks) ist ein Schritt:
   * folgt ein Auswahlwechsel binnen `BROWSE_MS` auf den vorigen, ersetzt er ihn.
   * Pages are not browsed through: each one is a step, however fast one follows the links.
   */
  const BROWSE_MS = 1000;
  let lastSelectAt = 0;

  // Über einen Verweis von außen gestartet: die Adresse wird zum Ort, bevor sie gelesen wird.
  const linked = linkedPlace(location.href);
  if (linked) replaceEntry(linked);

  apply();

  // Läuft die App schon, lädt sie für einen Verweis nicht neu (Manifest,
  // `launch_handler`) – der Browser reicht ihn hier herein.
  (window as { launchQueue?: LaunchQueue }).launchQueue?.setConsumer((launch) => {
    const place = launch.targetURL ? linkedPlace(launch.targetURL) : null;
    if (!place || place === here()) return;
    pushEntry(place);
    apply();
  });

  window.addEventListener('popstate', () => {
    lastSelectAt = 0;
    // Nur eine Überlagerung geschlossen (`back.ts`) – der Ort ist derselbe.
    if (here() === last) return;
    apply();
  });
  useStore.subscribe((s, prev) => {
    check();
    // Nur was man ansteuert, zählt – sonstige Änderungen am Store nicht. Hat
    // sich bloß die Schreibweise geändert (etwa weil der Task umgezogen ist),
    // wird die Adresse nur ersetzt.
    const moved = intent(s) !== intent(prev);
    let merge = false;
    if (moved) {
      // Von einer Auswahl zur nächsten – Öffnen und Schließen bleiben eigene Schritte.
      const browsing = !!s.selected && !!prev.selected && intent({ ...s, selected: null }) === intent({ ...prev, selected: null });
      const now = Date.now();
      merge = browsing && now - lastSelectAt < BROWSE_MS;
      lastSelectAt = browsing || (s.selected && !prev.selected) ? now : 0;
    }
    write(!moved || merge || quiet || prev.loading || !prev.ws);
  });
}
