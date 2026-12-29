/**
 * Das Abhängigkeits-Board: ein Graph mit React Flow, geöffnet aus dem
 * Inspektor heraus wie der Zeichen-Editor. Links stehen alle aktiven Tasks und
 * Milestones des Projekts als Baum, von dort kommen sie per Drag & Drop aufs
 * Board; rechts werden sie verbunden.
 *
 * Das Board zeigt einen Ausschnitt: von einem Task aus alles, was er und seine
 * Unteraufgaben in jeder Tiefe benötigen und was auf sie wartet; von einem
 * Milestone aus dasselbe für ihn und seine Tasks. Die Unteraufgaben bzw. die
 * Tasks des Milestones stehen immer da, auch ohne Pfeile. Was nur daneben
 * hängt, fehlt.
 *
 * Auch Releases sind Knoten: ein Pfeil von einem Milestone zu einem Release
 * heißt „das Release benötigt den Milestone“ und ist zugleich die Zuordnung
 * (`releaseId` am Milestone). Seine Kanäle hakt man im Knoten ab.
 *
 * Die Pfeile sind die `deps` selbst – ein Pfeil von A nach B heißt „B benötigt
 * A“. Gespeichert wird zusätzlich, wo die Knoten liegen und wie die Pfeile aus
 * „Neu anordnen“ verlaufen (`graphElk.ts`) – je Ausgangspunkt. Wird ein Knoten
 * verschoben, fallen seine Pfeile auf die einfache Stufenform zurück.
 *
 * Das Modul wird nachgeladen, damit React Flow nicht im Startpaket steckt.
 */
import '@xyflow/react/dist/style.css';
import {
  Background,
  BaseEdge,
  ConnectionLineType,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  applyEdgeChanges,
  applyNodeChanges,
  getSmoothStepPath,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type EdgeProps,
  type Node,
  type NodeChange,
  type NodeProps,
  type OnBeforeDelete,
} from '@xyflow/react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { dependsOn } from '@shared/blocking.js';
import { dependencyScope, impliedEdges, type Pos } from '@shared/graphLayout.js';
import { isArchived, isDone, type Milestone, type Release, type Task } from '@shared/model.js';
import { draftMilestones, plannedMilestones } from '@shared/outline.js';
import { ownStatus } from '@shared/parentStatus.js';
import { milestoneDone, milestoneProgressPct } from '@shared/progress.js';
import { RELEASE_STATUS_LABEL, releaseLabel, releaseStatus } from '@shared/release.js';
import type { Workspace } from '@shared/workspace.js';
import { api } from '../api.js';
import { useBackClose } from '../back.js';
import { useStore } from '../store.js';
import { CardFace } from './Cards.js';
import { edgeKey, elkLayout, fitRoute, roundedPath, startsVertical, type Layout } from './graphElk.js';
import { DEFAULT_MARK, MS_STATUS, STATUS_LABEL } from './icons.js';
import { Inspector } from './Inspector.js';
import { useMenu, type MenuItem } from './Menu.js';
import { milestoneMenu, taskMenu } from './rowMenu.js';
import { LOCALE, tx } from '../../shared/i18n/index.js';

type Item = Task | Milestone | Release;
type ItemNode = Node<{ item: Item; sub: string; done: boolean; focus: boolean }, 'item'>;
type RoutedEdge = Edge<{ route?: Pos[]; implied?: true }, 'routed'>;
/**
 * `member`: kein `deps`-Eintrag, sondern die Zuordnung eines Milestones zu seinem Release.
 * `implied`: kein `deps`-Eintrag, sondern ein Task und seine Unteraufgabe (siehe `impliedLinks`).
 */
type Link = { source: string; target: string; member?: true; implied?: true };

const isMs = (x: Item): x is Milestone => 'planned' in x;
/** Nur Tasks und Milestones tragen eine Verweis-Nummer. */
const isRel = (x: Item): x is Release => !('ref' in x);
const kindOf = (x: Task | Milestone): 'task' | 'milestone' => (isMs(x) ? 'milestone' : 'task');
const titleOf = (x: Item): string => (isRel(x) ? releaseLabel(x) : x.title || tx('depGraph.untitled'));
const doneOf = (ws: Workspace, x: Item): boolean =>
  isRel(x) ? releaseStatus(ws, x) === 'released' : isMs(x) ? milestoneDone(ws, x) : isDone(x);
/** Das Zeichen eines Releases – wie ◆ beim Milestone. */
const REL_GLYPH = '✦';

/** Welcher Release-Knoten gerade bearbeitet wird – die Knoten lesen es selbst. */
const EditCtx = createContext<{ editing: string | null; setEditing: (id: string | null) => void }>({
  editing: null,
  setEditing: () => {},
});
/** Der Datentyp beim Ziehen aus der Liste aufs Board. */
const DRAG_TYPE = 'application/x-tasker-graph';
/** Größe eines Knotens – so breit wie die Karten der Kartenansicht. */
const CARD_W = 142;
const CARD_H = 176;
/** Wie lange nach dem letzten Verschieben die Positionen gespeichert werden. */
const SAVE_AFTER_MS = 600;

const dark = (): boolean =>
  document.documentElement.dataset['theme'] === 'dark' ||
  (document.documentElement.dataset['theme'] !== 'light' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches);

export default function DepGraph() {
  const graphOpen = useStore((s) => s.graphOpen);
  const ws = useStore((s) => s.ws);
  if (!graphOpen || !ws) return null;
  return (
    <ReactFlowProvider>
      <Board
        key={graphOpen.focusId}
        ws={ws}
        projectId={graphOpen.projectId}
        focusId={graphOpen.focusId}
      />
    </ReactFlowProvider>
  );
}

/**
 * Wann darf `target` auf `source` warten? Ein Milestone wartet nur auf
 * Milestones, Kreise und Doppelte gibt es nicht. In ein Release führen nur
 * Milestones, heraus führt nichts. Gibt den Grund zurück, wenn nicht.
 */
function refusal(ws: Workspace, source: Item, target: Item): string | null {
  if (source.id === target.id) return tx('depGraph.anItemCannotWaitFor');
  if (isRel(source)) return tx('depGraph.nothingCanWaitForA');
  if (isRel(target)) {
    if (!isMs(source)) return tx('depGraph.onlyMilestonesBelongInA');
    return source.releaseId === target.id ? tx('depGraph.theMilestoneAlreadyBelongsTo') : null;
  }
  if (isMs(target) && !isMs(source)) return tx('depGraph.aMilestoneCanOnlyWait');
  if (target.deps.includes(source.id)) return tx('depGraph.thisDependencyAlreadyExists');
  if (dependsOn(ws, source, target.id)) return tx('depGraph.thatWouldCreateACycle');
  return null;
}

function Board({ ws, projectId, focusId }: { ws: Workspace; projectId: string; focusId: string }) {
  const { openGraph, patch, say, undo, select, selected, addRelease, remove } = useStore();
  const menu = useMenu();
  const flow = useReactFlow();
  const focus: Item | null = ws.task(focusId) ?? ws.milestone(focusId) ?? ws.release(focusId);
  const [editing, setEditing] = useState<string | null>(null);
  const editCtx = useMemo(() => ({ editing, setEditing }), [editing]);

  // Vom Release aus geht es nur um Milestones und Releases: Tasks lassen sich
  // dort nicht einhängen, also stehen sie weder in der Liste noch auf dem Board.
  const coarse = !!ws.release(focusId);

  // Alles Aktive des Projekts; Doku-Seiten sind keine Aufgaben.
  const items = useMemo(() => {
    const tasks = coarse
      ? []
      : ws.tasks.filter((t) => t.projectId === projectId && ws.isActive(t) && !ws.isDoc(t));
    const milestones = ws.milestones.filter((m) => m.projectId === projectId && !isArchived(m));
    const releases = ws.releases.filter((r) => r.projectId === projectId && !isArchived(r));
    return new Map<string, Item>([...releases, ...milestones, ...tasks].map((x) => [x.id, x]));
  }, [ws, projectId, coarse]);

  const links = useMemo(() => {
    const out: Link[] = [];
    for (const x of items.values()) {
      if (isRel(x)) continue;
      for (const d of x.deps) if (items.has(d)) out.push({ source: d, target: x.id });
      if (isMs(x) && x.releaseId && items.has(x.releaseId)) {
        out.push({ source: x.id, target: x.releaseId, member: true });
      }
    }
    return out;
  }, [items]);

  // Unteraufgaben warten stillschweigend auf alles, worauf ihr Task wartet,
  // die Tasks eines Milestones auf alles, worauf der Milestone wartet – das
  // zeigt ein gepunkteter Pfeil. Er fehlt, wo die Aufgabe ohnehin über einen
  // anderen Weg daran hängt (etwa über eine Geschwister-Aufgabe, auf die sie
  // wartet): dort wäre er nur Rauschen.
  const implied = useMemo(() => impliedLinks(items, links), [items, links]);
  /** Was ELK beim Anordnen berücksichtigt: echte und stillschweigende Pfeile. */
  const layoutLinks = useMemo(() => [...links, ...implied], [links, implied]);

  /* ------------------------------------------------ Positionen & Speichern */

  const [layout, setLayout] = useState<Layout | null>(null);
  const pos = layout?.nodes ?? null;
  useEffect(() => {
    let alive = true;
    void api
      .graph(focusId)
      .then((g) => alive && setLayout({ nodes: g.nodes, edges: g.edges ?? {} }))
      .catch((e: unknown) => {
        if (!alive) return;
        say(e instanceof Error ? e.message : tx('depGraph.couldNotLoadBoard'));
        setLayout({ nodes: {}, edges: {} });
      });
    return () => {
      alive = false;
    };
  }, [focusId, say]);

  const saveTimer = useRef<number | undefined>(undefined);
  const save = useCallback(
    (next: Layout) => {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        void api.putGraph(focusId, next).catch((e: unknown) => {
          say(e instanceof Error ? e.message : tx('depGraph.couldNotSaveBoard'));
        });
      }, SAVE_AFTER_MS);
    },
    [focusId, say],
  );
  /**
   * Knoten setzen. Ein Pfeil, dessen Enden sich dabei bewegen, verliert seinen
   * berechneten Verlauf – der passte nicht mehr.
   */
  const place = useCallback(
    (update: (prev: Record<string, Pos>) => Record<string, Pos>) => {
      setLayout((prev) => {
        const before = prev?.nodes ?? {};
        const nodes = update(before);
        const same = (id: string): boolean =>
          !!nodes[id] && nodes[id]!.x === before[id]?.x && nodes[id]!.y === before[id]?.y;
        const edges = Object.fromEntries(
          Object.entries(prev?.edges ?? {}).filter(([k]) => {
            const [s, t] = k.split('>');
            return same(s!) && same(t!);
          }),
        );
        const next = { nodes, edges };
        save(next);
        return next;
      });
    },
    [save],
  );

  /** Die Größe eines Knotens, wie er gezeichnet ist – vor dem Zeichnen die der Karten. */
  const sized = useCallback(
    (id: string) => {
      const m = flow.getNode(id)?.measured;
      return { id, width: m?.width ?? CARD_W, height: m?.height ?? CARD_H };
    },
    [flow],
  );

  // Der Ausschnitt: ein Task mit all seinen Unteraufgaben; ein Milestone mit
  // all seinen Tasks samt Unteraufgaben – auch ohne Pfeile; ein Release mit
  // seinen Milestones. Dazu alles, was sie benötigen und was auf sie wartet.
  const scope = useMemo(() => {
    const seeds = [focusId];
    const m = ws.milestone(focusId);
    const t = ws.task(focusId);
    if (ws.release(focusId)) seeds.push(...ws.releaseMilestones(focusId).map((x) => x.id));
    else if (t) seeds.push(...ws.desc(t).map((d) => d.id));
    else if (m) {
      for (const r of ws.msRoots(m)) seeds.push(r.id, ...ws.desc(r).map((d) => d.id));
    }
    return dependencyScope(seeds, links);
  }, [ws, focusId, links]);

  // Was in dieser Sitzung aus der Liste dazukam – oder durch einen gelöschten
  // Pfeil aus dem Ausschnitt fiele: es bleibt liegen, bis das Board zugeht.
  const [added, setAdded] = useState<Set<string>>(() => new Set());

  const boardIds = useMemo(() => {
    if (!pos) return [];
    return [...items.keys()].filter((id) => scope.has(id) || added.has(id));
  }, [pos, items, scope, added]);
  const onBoard = useMemo(() => new Set(boardIds), [boardIds]);

  // Was noch keinen Platz hat, bekommt einen: beim ersten Öffnen ordnet ELK
  // alles an, samt Pfeilen. Kommt später etwas dazu, landet es unter dem, was
  // schon liegt – das Bestehende springt nicht herum.
  const placing = useRef(false);
  useEffect(() => {
    if (!pos || placing.current) return;
    const missing = boardIds.filter((id) => !pos[id]);
    if (!missing.length) return;
    const fresh = missing.length === boardIds.length;
    placing.current = true;
    void elkLayout(boardIds.map(sized), layoutLinks)
      .then((auto) => {
        if (fresh) {
          setLayout(auto);
          save(auto);
          window.setTimeout(() => void flow.fitView({ maxZoom: 1.2 }), 50);
          return;
        }
        const placed = boardIds.filter((id) => pos[id]).map((id) => pos[id]!.y + sized(id).height);
        const top = placed.length ? Math.max(...placed) + 80 : 0;
        const minY = Math.min(...missing.map((id) => auto.nodes[id]!.y));
        place((prev) => {
          const next = { ...prev };
          for (const id of missing) next[id] = { x: auto.nodes[id]!.x, y: auto.nodes[id]!.y - minY + top };
          return next;
        });
      })
      .catch((e: unknown) => say(e instanceof Error ? e.message : tx('depGraph.arrangingFailed')))
      .finally(() => {
        placing.current = false;
      });
  }, [pos, boardIds, layoutLinks, place, save, sized, flow, say]);

  /* ----------------------------------------------------- Knoten & Pfeile */

  const [nodes, setNodes] = useState<ItemNode[]>([]);
  useEffect(() => {
    if (!pos) return;
    setNodes((prev) => {
      const old = new Map(prev.map((n) => [n.id, n]));
      return boardIds
        .filter((id) => pos[id])
        .map((id): ItemNode => {
          const item = items.get(id)!;
          return {
            ...(old.get(id) ?? { id, type: 'item' as const }),
            position: pos[id]!,
            data: {
              item,
              sub: subtitle(ws, item),
              done: doneOf(ws, item),
              focus: id === focusId,
            },
          };
        });
    });
  }, [pos, boardIds, items, ws, focusId]);

  const routes = layout?.edges;
  const [edges, setEdges] = useState<RoutedEdge[]>([]);
  useEffect(() => {
    setEdges((prev) => {
      const selected = new Set(prev.filter((e) => e.selected).map((e) => e.id));
      return layoutLinks.filter((l) => onBoard.has(l.source) && onBoard.has(l.target)).map((l): RoutedEdge => {
        const id = edgeKey(l.source, l.target);
        const done = doneOf(ws, items.get(l.source)!);
        // Die stillschweigende Linie ist keine Abhängigkeit: nicht wählbar, nicht
        // löschbar. Sie geht unten aus der Karte, ohne Pfeilkopf – „gehört zu“
        // ist keine Reihenfolge.
        if (l.implied) {
          return {
            id,
            type: 'routed',
            data: { route: routes?.[id], implied: true },
            source: l.source,
            sourceHandle: 'sub',
            target: l.target,
            selectable: false,
            deletable: false,
            focusable: false,
            className: ['implied', done ? 'done' : ''].filter(Boolean).join(' '),
          };
        }
        return {
          id,
          type: 'routed',
          data: { route: routes?.[id] },
          source: l.source,
          target: l.target,
          selected: selected.has(id),
          className: [done ? 'done' : '', l.member ? 'member' : ''].filter(Boolean).join(' '),
          markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18 },
        };
      });
    });
  }, [layoutLinks, items, ws, onBoard, routes]);

  const onNodesChange = useCallback(
    (changes: NodeChange<ItemNode>[]) =>
      // Entfernt wird nur über `onBeforeDelete`, nicht hier.
      setNodes((n) => applyNodeChanges(changes.filter((c) => c.type !== 'remove'), n)),
    [],
  );
  const onEdgesChange = useCallback(
    (changes: EdgeChange<RoutedEdge>[]) =>
      setEdges((e) => applyEdgeChanges(changes.filter((c) => c.type !== 'remove'), e)),
    [],
  );

  const onNodeDragStop = useCallback(
    (_: unknown, __: Node, dragged: Node[]) =>
      place((prev) => {
        const next = { ...prev };
        for (const n of dragged) next[n.id] = { x: Math.round(n.position.x), y: Math.round(n.position.y) };
        return next;
      }),
    [place],
  );

  /* ------------------------------------------------ Verbinden & Entfernen */

  const isValidConnection = useCallback(
    (c: Connection | Edge) => {
      const s = items.get(c.source);
      const t = items.get(c.target);
      return !!s && !!t && !refusal(ws, s, t);
    },
    [items, ws],
  );

  const onConnect = useCallback(
    (c: Connection) => {
      const s = items.get(c.source);
      const t = items.get(c.target);
      if (!s || !t) return;
      const why = refusal(ws, s, t);
      if (why) {
        say(why);
        return;
      }
      // Der Pfeil in ein Release ist die Zuordnung; steckte der Milestone in einem anderen, zieht er um.
      if (isRel(t)) void patch('milestone', s.id, { releaseId: t.id });
      else if (!isRel(s)) void patch(kindOf(t), t.id, { deps: [...t.deps, s.id] });
    },
    [items, ws, patch, say],
  );

  /**
   * Entf löscht ausgewählte Pfeile (also Abhängigkeiten) und nimmt ausgewählte
   * Knoten vom Board. Was über Abhängigkeiten zum Ausschnitt gehört, bleibt
   * liegen – sonst wäre es beim nächsten Öffnen ohnehin wieder da. React Flow
   * selbst entfernt nichts: das Board zeigt immer die Daten.
   *
   * Ein ausgewählter Milestone mit Pfeilen geht stattdessen aus seiner Kette
   * heraus (Wunsch des Nutzers): was auf ihn gewartet hat, wartet danach auf
   * seine Vorgänger – A → B → C wird zu A → C. Gehörte er zu einem Release auf
   * dem Board, kommen seine Vorgänger hinein: A → B → Release wird zu
   * A → Release. Er selbst bleibt ohne Pfeile liegen.
   */
  const onBeforeDelete: OnBeforeDelete<ItemNode, RoutedEdge> = useCallback(
    async ({ nodes: gone, edges: goneEdges }) => {
      // Erst alles sammeln, dann je Eintrag ein Schritt – auch wenn ihn mehreres trifft
      // (zwei Glieder derselben Kette, ein Pfeil und ein Knoten zugleich).
      const deps = new Map<string, string[]>();
      const release = new Map<string, string | null>();
      const depsOf = (x: Task | Milestone): string[] => deps.get(x.id) ?? x.deps;
      const releaseOf = (m: Milestone): string | null => (release.has(m.id) ? (release.get(m.id) ?? null) : m.releaseId);
      const keep = new Set<string>();

      const cut = goneEdges.filter((e) => e.selected);
      for (const e of cut) {
        const s = items.get(e.source);
        const t = items.get(e.target);
        if (!s || !t) continue;
        if (isRel(t)) {
          if (isMs(s)) release.set(s.id, null);
        } else deps.set(t.id, depsOf(t).filter((d) => d !== s.id));
        // Ein gelöschter Pfeil soll nichts unter der Hand verschwinden lassen.
        keep.add(s.id).add(t.id);
      }

      const unchained = new Set<string>();
      let stays = 0;
      for (const n of gone) {
        const x = items.get(n.id);
        if (!x || !isMs(x)) continue;
        const before = depsOf(x).filter((d) => items.has(d));
        const after = [...items.values()].filter(
          (t): t is Task | Milestone => !isRel(t) && t.id !== x.id && depsOf(t).includes(x.id),
        );
        const own = releaseOf(x);
        const inRelease = own && onBoard.has(own) ? own : null;
        if (!before.length && !after.length && !inRelease) continue;

        unchained.add(x.id);
        keep.add(x.id);
        for (const t of after) {
          // Was einen Kreis ergäbe oder nicht passt (ein Milestone wartet nur auf Milestones), fällt weg.
          const bridged = before.filter((p) => {
            const pi = items.get(p);
            return !!pi && (depsOf(t).includes(p) || !refusal(ws, pi, t));
          });
          deps.set(t.id, [...new Set([...depsOf(t).filter((d) => d !== x.id), ...bridged])]);
          keep.add(t.id);
        }
        if (inRelease) {
          for (const p of before) {
            const pm = items.get(p);
            if (!pm || !isMs(pm)) continue;
            // Wer schon in einem anderen Release steckt, zieht nicht stillschweigend um.
            if (!releaseOf(pm)) release.set(pm.id, inRelease);
            else if (releaseOf(pm) !== inRelease) stays++;
            keep.add(pm.id);
          }
          release.set(x.id, null);
          keep.add(inRelease);
        }
        deps.set(x.id, []);
      }

      for (const id of new Set([...deps.keys(), ...release.keys()])) {
        const x = items.get(id);
        if (!x || isRel(x)) continue;
        const changes: Record<string, unknown> = {};
        const d = deps.get(id);
        if (d && (d.length !== x.deps.length || d.some((v) => !x.deps.includes(v)))) changes['deps'] = d;
        if (isMs(x) && release.has(id) && release.get(id) !== x.releaseId) changes['releaseId'] = release.get(id);
        if (Object.keys(changes).length) await patch(kindOf(x), id, changes);
      }
      if (stays) say(tx('depGraph.aPredecessorAlreadyBelongsTo'));

      setAdded((prev) => new Set([...prev, ...keep]));
      takeOff(gone.map((n) => n.id).filter((id) => !unchained.has(id)));
      return false;
    },
    [items, ws, patch, say, scope, onBoard],
  );

  /** Vom Board nehmen – nur, was nicht über Abhängigkeiten zum Ausschnitt gehört. */
  function takeOff(ids: string[]): void {
    const free = ids.filter((id) => !scope.has(id));
    if (free.length) {
      setAdded((prev) => {
        const next = new Set(prev);
        for (const id of free) next.delete(id);
        return next;
      });
    }
    if (free.length < ids.length) {
      say(tx('depGraph.connectedToThisSectionThrough'));
    }
  }

  const removeLink = (source: string, target: string): void => {
    const t = items.get(target);
    if (!t) return;
    setAdded((prev) => new Set(prev).add(source).add(target));
    if (isRel(t)) void patch('milestone', source, { releaseId: null });
    else void patch(kindOf(t), t.id, { deps: t.deps.filter((d) => d !== source) });
  };

  /* ----------------------------------------------------------- Inspektor */

  // Doppelklick blendet rechts den Inspektor ein. Er zeigt, was ausgewählt ist –
  // so folgt er auch den Links darin – und geht mit seinem ✕ wieder zu.
  const [detail, setDetail] = useState(false);
  const showDetail = useCallback(
    (id: string) => {
      select(id);
      setDetail(true);
    },
    [select],
  );
  useEffect(() => {
    if (!selected) setDetail(false);
  }, [selected]);

  /* ------------------------------------------------------ Aus der Liste */

  const showNode = useCallback(
    (id: string) => {
      const p = pos?.[id];
      if (!p) return;
      void flow.setCenter(p.x + CARD_W / 2, p.y + CARD_H / 2, { zoom: Math.max(flow.getZoom(), 1), duration: 300 });
      setNodes((ns) => ns.map((n) => ({ ...n, selected: n.id === id })));
    },
    [pos, flow],
  );

  const onDrop = (e: React.DragEvent): void => {
    const id = e.dataTransfer.getData(DRAG_TYPE);
    if (!id || !items.has(id)) return;
    e.preventDefault();
    if (onBoard.has(id)) {
      showNode(id);
      return;
    }
    const p = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    setAdded((prev) => new Set(prev).add(id));
    // Der Mauszeiger soll etwa in der Mitte des Knotens landen.
    place((prev) => ({ ...prev, [id]: { x: Math.round(p.x - CARD_W / 2), y: Math.round(p.y - 30) } }));
  };

  /**
   * Legt ein Release an und öffnet es gleich zum Benennen: an der Stelle auf dem
   * Bildschirm, sonst rechts neben allem, was schon liegt – dort, wo ein Release
   * im Graphen hingehört, und ohne etwas zu verdecken.
   */
  const newRelease = async (at?: { x: number; y: number }): Promise<void> => {
    const id = await addRelease(projectId);
    if (!id) return;
    const placed = boardIds.filter((x) => pos?.[x]);
    const click = at ? flow.screenToFlowPosition(at) : null;
    const p = click
      ? { x: Math.round(click.x - CARD_W / 2), y: Math.round(click.y - 30) }
      : {
          x: placed.length ? Math.max(...placed.map((x) => pos![x]!.x + sized(x).width)) + 80 : 0,
          y: placed.length ? Math.min(...placed.map((x) => pos![x]!.y)) : 0,
        };
    setAdded((prev) => new Set(prev).add(id));
    place((prev) => ({ ...prev, [id]: p }));
    setEditing(id);
    if (!click) void flow.setCenter(p.x + CARD_W / 2, p.y + CARD_H / 2, { zoom: flow.getZoom(), duration: 300 });
  };

  /** „Neu anordnen“: alles auf dem Board mit ELK, samt Pfeilverläufen. */
  const relayout = (): void => {
    void elkLayout(boardIds.map(sized), layoutLinks)
      .then((auto) => {
        setLayout((prev) => {
          const next = { nodes: { ...prev?.nodes, ...auto.nodes }, edges: auto.edges };
          save(next);
          return next;
        });
        window.setTimeout(() => void flow.fitView({ duration: 300 }), 50);
      })
      .catch((e: unknown) => say(e instanceof Error ? e.message : tx('depGraph.arrangingFailed')));
  };

  /* ------------------------------------------------------ Kontextmenüs */

  /** Auf dem Board öffnet der Doppelklick die Details, in der Liste den Graph. */
  const nodeMenu = (id: string, inList = false): MenuItem[] => {
    const item = items.get(id);
    if (!item) return [];
    if (isRel(item)) {
      return [
        {
          label: tx('depGraph.edit'),
          kbd: inList ? undefined : tx('depGraph.doubleClick'),
          disabled: !onBoard.has(id),
          onSelect: () => setEditing(id),
        },
        { label: tx('depGraph.showGraph'), disabled: id === focusId, onSelect: () => openGraph({ projectId, focusId: id }) },
        {
          label: tx('depGraph.removeFromBoard'),
          disabled: scope.has(id) || !onBoard.has(id),
          onSelect: () => takeOff([id]),
        },
        { sep: true },
        {
          label: tx('depGraph.deleteRelease'),
          danger: true,
          onSelect: () => {
            // Ohne das Release, von dem aus es offen ist, zeigt das Board nichts mehr.
            if (id === focusId) openGraph(null);
            void remove('release', id);
          },
        },
      ];
    }
    return [
      { label: tx('depGraph.showDetails'), kbd: inList ? undefined : tx('depGraph.doubleClick'), onSelect: () => showDetail(id) },
      {
        label: tx('depGraph.removeFromBoard'),
        disabled: scope.has(id) || !onBoard.has(id),
        onSelect: () => takeOff([id]),
      },
      { sep: true },
      ...boardItems(isMs(item) ? milestoneMenu(ws, item) : taskMenu(ws, item)),
    ];
  };

  const edgeMenu = (source: string, target: string): MenuItem[] => {
    const s = items.get(source);
    const t = items.get(target);
    if (!s || !t) return [];
    if (isRel(t)) {
      return [
        { head: tx('depGraph.belongsToRelease', titleOf(s), titleOf(t)) },
        { label: tx('depGraph.takeOutOfTheRelease'), danger: true, onSelect: () => removeLink(source, target) },
      ];
    }
    return [
      { head: tx('depGraph.requires', titleOf(t), titleOf(s)) },
      { label: tx('depGraph.removeDependency'), danger: true, onSelect: () => removeLink(source, target) },
    ];
  };

  const paneMenu = (at: { x: number; y: number }): MenuItem[] => [
    { label: tx('depGraph.newRelease'), onSelect: () => void newRelease(at) },
    { sep: true },
    { label: tx('depGraph.rearrange'), disabled: !boardIds.length, onSelect: relayout },
    { label: tx('depGraph.fitAll'), onSelect: () => void flow.fitView({ duration: 300 }) },
  ];

  /* ---------------------------------------------------------- Tastatur */

  const root = useRef<HTMLDivElement>(null);
  useEffect(() => root.current?.focus(), []);
  const close = (): void => openGraph(null);
  useBackClose(close);

  // Am Fenster statt am Board: nach dem Löschen eines Pfeils liegt der Fokus
  // auf der Seite, Esc und Strg+Z sollen trotzdem hier ankommen.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      const typing = !!target?.closest?.('input, textarea');
      if (e.key === 'Escape') {
        if (typing) target!.blur();
        else if (!document.querySelector('.ctx')) openGraph(null);
        return;
      }
      // Die Abhängigkeiten sind gewöhnliche Änderungen – Strg+Z nimmt sie zurück.
      if (!typing && (e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        void undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openGraph, undo]);

  const nodeTypes = useMemo(() => ({ item: ItemNodeView }), []);
  const edgeTypes = useMemo(() => ({ routed: RoutedEdgeView }), []);

  return (
    // `draw-modal`: die Tasten der Liste und die globalen Tasten halten sich raus.
    <div className="draw-modal graph-modal" ref={root} tabIndex={-1}>
      <div className="draw-head">
        <strong className="graph-title">
          {tx('depGraph.dependencies')}{' '}
          <span className="muted">
            · {focus && isMs(focus) ? '◆ ' : focus && isRel(focus) ? `${REL_GLYPH} ` : ''}
            {focus ? titleOf(focus) : tx('depGraph.untitled')}
          </span>
        </strong>
        <span className="graph-help muted">
          {tx('depGraph.dragFromTheListOnto')}
        </span>
        <button className="btn" onClick={() => void newRelease()} title={tx('depGraph.putANewReleaseOn')}>
          {tx('depGraph.release')}
        </button>
        <button className="btn" onClick={relayout} disabled={!boardIds.length}>
          {tx('depGraph.rearrange')}
        </button>
        <button className="btn" onClick={close} title={tx('depGraph.closeEsc')}>
          {tx('depGraph.close')}
        </button>
      </div>
      <div className={`graph-body ${detail && selected ? 'with-detail' : ''}`}>
        <ItemList
          ws={ws}
          projectId={projectId}
          focusId={focusId}
          items={items}
          onBoard={onBoard}
          onShow={showNode}
          onOpen={(id) => openGraph({ projectId, focusId: id })}
          onMenu={(e, id) => {
            e.preventDefault();
            menu.openAtPoint(e.clientX, e.clientY, nodeMenu(id, true));
          }}
        />
        <div
          className="graph-board"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(DRAG_TYPE)) {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'copy';
            }
          }}
          onDrop={onDrop}
        >
          {pos && (
            <EditCtx.Provider value={editCtx}>
            <ReactFlow<ItemNode, RoutedEdge>
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onNodeDragStop={onNodeDragStop}
              onConnect={onConnect}
              isValidConnection={isValidConnection}
              onBeforeDelete={onBeforeDelete}
              onNodeDoubleClick={(_, n) => (ws.release(n.id) ? setEditing(n.id) : showDetail(n.id))}
              onNodeContextMenu={(e, n) => {
                e.preventDefault();
                menu.openAtPoint(e.clientX, e.clientY, nodeMenu(n.id));
              }}
              onEdgeContextMenu={(e, edge) => {
                e.preventDefault();
                menu.openAtPoint(e.clientX, e.clientY, edgeMenu(edge.source, edge.target));
              }}
              onPaneContextMenu={(e) => {
                e.preventDefault();
                menu.openAtPoint(e.clientX, e.clientY, paneMenu({ x: e.clientX, y: e.clientY }));
              }}
              zoomOnDoubleClick={false}
              // Linke Taste zieht ein Auswahlrechteck auf, die mittlere verschiebt.
              selectionOnDrag
              panOnDrag={[1]}
              deleteKeyCode={['Delete', 'Backspace']}
              colorMode={dark() ? 'dark' : 'light'}
              connectionRadius={40}
              connectionLineType={ConnectionLineType.SmoothStep}
              fitView
              fitViewOptions={{ maxZoom: 1.2 }}
              minZoom={0.2}
              proOptions={{ hideAttribution: true }}
            >
              <Background gap={24} />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable />
            </ReactFlow>
            </EditCtx.Provider>
          )}
          {pos && !boardIds.length && (
            <p className="graph-empty muted">
              {tx('depGraph.stillEmpty')}{' '}{coarse ? tx('depGraph.milestones') : tx('depGraph.dragTasksMilestones')}{' '}{tx('depGraph.andReleasesHereFromThe')}
            </p>
          )}
        </div>
        {detail && selected && <Inspector ws={ws} id={selected} />}
      </div>
      {menu.node}
    </div>
  );
}

/**
 * Das Zeilenmenü aus der Liste, soweit es auf dem Board etwas bedeutet: was eine
 * Zeile in der Liste anlegt, umbenennt, verschiebt oder aufklappt, fehlt – das
 * geschähe unsichtbar hinter dem Board. Tastenkürzel fehlen auch, denn hier
 * gelten andere (Entf nimmt vom Board).
 */
const LIST_ONLY = new Set([
  tx('depGraph.openDetails'),
  tx('depGraph.rename'),
  tx('depGraph.newTaskBelow'),
  tx('depGraph.newSubtask'),
  tx('depGraph.newTaskInside'),
  tx('depGraph.moveUp'),
  tx('depGraph.moveDown'),
  tx('depGraph.expand'),
  tx('depGraph.collapse'),
]);

function boardItems(list: MenuItem[]): MenuItem[] {
  const out: MenuItem[] = [];
  for (const x of list) {
    if ('sep' in x) {
      if (out.length && !('sep' in out[out.length - 1]!)) out.push(x);
      continue;
    }
    if ('label' in x && LIST_ONLY.has(x.label)) continue;
    out.push('kbd' in x ? { ...x, kbd: undefined } : x);
  }
  while (out.length && 'sep' in out[out.length - 1]!) out.pop();
  return out;
}

/**
 * Ein Pfeil: mit Verlauf aus „Neu anordnen“ genau diesen, sonst – nach dem
 * Verschieben oder frisch verbunden – die einfache Stufenform.
 */
function RoutedEdgeView(p: EdgeProps<RoutedEdge>) {
  const source = { x: p.sourceX, y: p.sourceY };
  const target = { x: p.targetX, y: p.targetY };
  // Ein gespeicherter Verlauf passt nur, wenn er dort losgeht, wo der Anschluss
  // sitzt – ein alter, der rechts startet, taugt nicht für den Anschluss unten.
  const fromBelow = p.sourcePosition === Position.Bottom;
  const route = p.data?.route && startsVertical(p.data.route) === fromBelow ? p.data.route : undefined;
  const path =
    route && route.length > 2
      ? roundedPath(fitRoute(route, source, target))
      : getSmoothStepPath({
          sourceX: p.sourceX,
          sourceY: p.sourceY,
          sourcePosition: p.sourcePosition,
          targetX: p.targetX,
          targetY: p.targetY,
          targetPosition: p.targetPosition,
        })[0];
  if (!p.data?.implied) {
    return <BaseEdge id={p.id} path={path} markerEnd={p.markerEnd} style={p.style} interactionWidth={16} />;
  }
  return (
    <>
      <BaseEdge id={p.id} path={path} style={p.style} interactionWidth={0} />
      <circle className="gn-implied-end" cx={source.x} cy={source.y} r={3} />
      <circle className="gn-implied-end" cx={target.x} cy={target.y} r={3} />
    </>
  );
}

/** Wo ein Eintrag hängt – als zweite Zeile im Knoten. */
function subtitle(ws: Workspace, x: Item): string {
  if (isRel(x)) return RELEASE_STATUS_LABEL[releaseStatus(ws, x)];
  if (isMs(x)) return x.planned ? tx('depGraph.milestone') : tx('depGraph.milestonePrepared');
  const parent = ws.task(x.parentId);
  if (parent) return tx('depGraph.under', parent.title || tx('depGraph.untitled'));
  const ms = ws.milestone(x.milestoneId);
  return ms ? `◆ ${ms.title || tx('depGraph.untitled')}` : tx('depGraph.backlog');
}

function Glyph({ ws, item }: { ws: Workspace; item: Item }) {
  if (isRel(item)) return <span className="ico rel">{REL_GLYPH}</span>;
  if (isMs(item)) return <span className="ico ms">◆</span>;
  const mark = ws.mark(item.markId);
  return <span className="mk-emoji">{mark ? mark.emoji : DEFAULT_MARK.emoji}</span>;
}

/**
 * Ein Knoten sieht aus wie eine Karte der Kartenansicht (`CardFace`), nur dass
 * sich darin nichts anklicken lässt – Klicks gehören dem Board. Ein Milestone
 * bekommt dieselbe Form, mit ◆-Leiste statt Markierung und seinem Fortschritt.
 */
function ItemNodeView({ data }: NodeProps<ItemNode>) {
  const ws = useStore((s) => s.ws);
  const { item, sub, done, focus } = data;
  if (!ws) return null;
  if (isRel(item)) return <ReleaseNodeView ws={ws} release={item} sub={sub} done={done} focus={focus} />;
  return (
    <div
      className={[
        'tcard gn',
        isMs(item) ? 'gn-ms' : '',
        done ? 'done' : '',
        focus ? 'holds' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <Handle type="target" position={Position.Left} />
      {isMs(item) ? (
        <>
          <div className="tcard-markbar">
            <span className="ico ms">◆</span>
            <span className="tcard-markname">{sub}</span>
          </div>
          <div className="tcard-head">
            <span className="tcard-title">{item.title || <em>{tx('depGraph.untitled')}</em>}</span>
          </div>
          <div className="tcard-foot">
            <div className="tcard-meta">
              <span className="gn-ms-status">{MS_STATUS[ownStatus(item) as keyof typeof MS_STATUS] ?? STATUS_LABEL[ownStatus(item)]}</span>
              <span className="tcard-badges">
                <span className="tcard-count">{milestoneProgressPct(ws, item)} %</span>
              </span>
            </div>
          </div>
        </>
      ) : (
        // Unteraufgaben zeigen ihre Eltern-Tasks – sonst sind sie auf dem Board nicht zu erkennen.
        <CardFace ws={ws} task={item} crumb />
      )}
      <Handle type="source" position={Position.Right} />
      {/* Nur für die Linien zu den Unteraufgaben – unsichtbar, nicht zum Verbinden. */}
      <Handle type="source" position={Position.Bottom} id="sub" className="gn-sub" isConnectable={false} />
    </div>
  );
}

/**
 * Ein Release: Version und Titel, darunter die Kanäle zum Abhaken. Anders als
 * bei den Karten lässt sich hier etwas anklicken – die Kanäle sind nirgends
 * sonst auf dem Board. Ein Doppelklick macht den Knoten zum Formular.
 */
function ReleaseNodeView({
  ws,
  release,
  sub,
  done,
  focus,
}: {
  ws: Workspace;
  release: Release;
  sub: string;
  done: boolean;
  focus: boolean;
}) {
  const { patch, addStage, remove } = useStore();
  const { editing, setEditing } = useContext(EditCtx);
  const stages = ws.releaseStages(release.id);
  const milestones = ws.releaseMilestones(release.id).length;
  const edit = editing === release.id;
  const [fresh, setFresh] = useState('');

  const addFresh = (): void => {
    const name = fresh.trim();
    if (!name) return;
    setFresh('');
    inTurn(() => addStage(release.id, name));
  };

  return (
    <div className={['tcard gn gn-rel', done ? 'done' : '', focus ? 'holds' : '', edit ? 'edit' : ''].filter(Boolean).join(' ')}>
      <Handle type="target" position={Position.Left} />
      <div className="tcard-markbar">
        <span className="ico rel">{REL_GLYPH}</span>
        <span className="tcard-markname">{tx('depGraph.release2')}{' '}{sub}</span>
      </div>
      {edit ? (
        // `nodrag`/`nopan`: im Formular gehören Maus und Tasten den Feldern, nicht dem Board.
        <div
          className="gn-rel-form nodrag nopan nowheel"
          onDoubleClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            setEditing(null);
          }}
        >
          <ReleaseField
            value={release.name}
            placeholder={tx('depGraph.version')}
            label={tx('depGraph.version')}
            autoFocus
            onCommit={(name) => inTurn(() => patch('release', release.id, { name }))}
          />
          <ReleaseField
            value={release.title}
            placeholder={tx('depGraph.title')}
            label={tx('depGraph.title')}
            onCommit={(title) => inTurn(() => patch('release', release.id, { title }))}
          />
          {stages.map((s) => (
            <div className="gn-rel-row" key={s.id}>
              <ReleaseField
                value={s.name}
                placeholder={tx('depGraph.channel')}
                label={tx('depGraph.channel')}
                onCommit={(name) => inTurn(() => patch('stage', s.id, { name }))}
              />
              <button
                className="gn-rel-x"
                title={tx('depGraph.removeChannel')}
                aria-label={tx('depGraph.removeChannel2', s.name)}
                onClick={() => inTurn(() => remove('stage', s.id, tx('depGraph.channelRemoved')))}
              >
                ✕
              </button>
            </div>
          ))}
          <input
            className="gn-rel-in"
            value={fresh}
            placeholder={tx('depGraph.channelEGItchPage')}
            aria-label={tx('depGraph.newChannel')}
            onChange={(e) => setFresh(e.target.value)}
            onBlur={addFresh}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addFresh();
            }}
          />
          <button className="btn gn-rel-done" onClick={() => setEditing(null)}>
            {tx('depGraph.done')}
          </button>
        </div>
      ) : (
        <>
          <div className="tcard-head">
            <span className="tcard-title">{release.name || <em>{tx('depGraph.noVersion')}</em>}</span>
          </div>
          {release.title && <div className="gn-rel-sub">{release.title}</div>}
          <div className="gn-rel-stages nodrag">
            {stages.map((s) => (
              <label className={`gn-rel-stage ${s.doneAt ? 'done' : ''}`} key={s.id}>
                <input
                  type="checkbox"
                  checked={!!s.doneAt}
                  onChange={() => void patch('stage', s.id, { doneAt: s.doneAt ? null : new Date().toISOString() })}
                />
                <span>{s.name || tx('depGraph.unnamed')}</span>
              </label>
            ))}
            {!stages.length && <span className="gn-rel-none">{tx('depGraph.noChannelsYet')}</span>}
          </div>
          <div className="tcard-foot">
            <div className="tcard-meta">
              <span className="gn-ms-status">
                {milestones} {milestones === 1 ? tx('depGraph.milestone') : tx('depGraph.milestones')}
              </span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Änderungen aus dem Formular laufen nacheinander: jede beruht auf der Version,
 * die die vorige hinterlassen hat. Wer von „Version“ gleich nach „Titel“
 * springt, verlöre sonst die zweite an die noch laufende erste.
 */
let formQueue: Promise<unknown> = Promise.resolve();
const inTurn = (run: () => Promise<unknown>): void => {
  formQueue = formQueue.then(run, run);
};

/** Ein Feld im Release-Knoten: übernimmt beim Verlassen und mit Enter. */
function ReleaseField({
  value,
  placeholder,
  label,
  autoFocus,
  onCommit,
}: {
  value: string;
  placeholder: string;
  label: string;
  autoFocus?: boolean;
  onCommit: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = (): void => {
    if (text.trim() !== value) onCommit(text.trim());
  };
  return (
    <input
      className="gn-rel-in"
      value={text}
      placeholder={placeholder}
      aria-label={label}
      autoFocus={autoFocus}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}

/* ------------------------------------------------------------ Die Liste */

type ListRow = { item: Item; depth: number };

/**
 * Alle aktiven Einträge des Projekts als Baum: die Milestones mit ihren Tasks,
 * danach die Tasks ohne Milestone – je mit ihren Unteraufgaben eingerückt.
 */
/**
 * Ein Eintrag mit allem darunter: ein Milestone mit seinen Tasks, ein Task mit
 * seinen Unteraufgaben. Ein Release zeigt nur seine Milestones – deren Tasks
 * stehen weiter unten bei ihnen.
 */
function subtree(ws: Workspace, item: Item, coarse = false): ListRow[] {
  const out: ListRow[] = [{ item, depth: 0 }];
  // Ohne Tasks steht ein Milestone für sich.
  if (coarse && !isRel(item)) return out;
  if (isRel(item)) {
    for (const m of ws.releaseMilestones(item.id)) out.push({ item: m, depth: 1 });
    return out;
  }
  const walk = (list: Task[], depth: number): void => {
    for (const t of list) {
      out.push({ item: t, depth });
      walk(ws.kids(t.id), depth + 1);
    }
  };
  walk(isMs(item) ? ws.msRoots(item) : ws.kids(item.id), 1);
  return out;
}

/** `coarse`: nur Releases und Milestones – vom Release aus lässt sich sonst nichts aufs Board legen. */
function listRows(ws: Workspace, projectId: string, coarse: boolean): { head: string; rows: ListRow[] }[] {
  const tree = (roots: Task[]): ListRow[] =>
    roots.flatMap((t) => subtree(ws, t));
  const milestones = (list: Milestone[]): ListRow[] => list.flatMap((m) => subtree(ws, m, coarse));
  const loose = coarse
    ? []
    : ws.tasks
        .filter((t) => t.projectId === projectId && !t.parentId && !t.milestoneId && !t.doc && ws.isActive(t))
        .sort((a, b) => a.order - b.order);

  const releases = ws.releases
    .filter((r) => r.projectId === projectId && !isArchived(r))
    .sort((a, b) => a.order - b.order);

  return [
    { head: tx('depGraph.releases'), rows: releases.flatMap((r) => subtree(ws, r)) },
    { head: tx('depGraph.milestonesInThePlan'), rows: milestones(plannedMilestones(ws, projectId)) },
    { head: tx('depGraph.preparedMilestones'), rows: milestones(draftMilestones(ws, projectId)) },
    { head: tx('depGraph.backlog'), rows: tree(loose) },
  ].filter((s) => s.rows.length);
}

const norm = (s: string): string => s.toLocaleLowerCase(LOCALE);

function ItemList({
  ws,
  projectId,
  focusId,
  items,
  onBoard,
  onShow,
  onOpen,
  onMenu,
}: {
  ws: Workspace;
  projectId: string;
  /** Wovon aus das Board offen ist – steht samt allem darunter immer ganz oben, auch beim Suchen. */
  focusId: string;
  items: Map<string, Item>;
  onBoard: Set<string>;
  onShow: (id: string) => void;
  /** Doppelklick: den Graph dieses Eintrags zeigen – auf dem Board öffnet er den Inspektor. */
  onOpen: (id: string) => void;
  onMenu: (e: React.MouseEvent, id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const sections = useMemo(() => {
    const focus = items.get(focusId);
    const coarse = !!focus && isRel(focus);
    const pinned = focus ? [{ head: tx('depGraph.opened'), rows: subtree(ws, focus), pinned: true }] : [];
    return [...pinned, ...listRows(ws, projectId, coarse)];
  }, [ws, projectId, items, focusId]);
  const what = ws.release(focusId) ? tx('depGraph.milestoneOrRelease') : tx('depGraph.taskMilestoneOrRelease');

  // Beim Suchen bleiben die Treffer mit ihren Eltern stehen, damit der Baum lesbar bleibt.
  const keep = useMemo(() => {
    const q = norm(query.trim());
    if (!q) return null;
    const ids = new Set<string>();
    for (const x of items.values()) {
      if (!norm(titleOf(x)).includes(q)) continue;
      ids.add(x.id);
      if (isMs(x) || isRel(x)) continue;
      for (const a of ws.ancestors(x)) ids.add(a.id);
      const ms = ws.milestoneOf(x);
      if (ms) ids.add(ms.id);
    }
    return ids;
  }, [query, items, ws]);

  return (
    <aside className="graph-list">
      <input
        type="search"
        className="graph-q"
        placeholder={tx('depGraph.search', what)}
        aria-label={tx('depGraph.search', what)}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="graph-rows">
        {sections.map((s) => {
          const rows = keep && !('pinned' in s) ? s.rows.filter((r) => keep.has(r.item.id)) : s.rows;
          if (!rows.length) return null;
          return (
            <div key={s.head}>
              <div className="graph-sec">{s.head}</div>
              {rows.map(({ item, depth }, i) => {
                const done = doneOf(ws, item);
                const on = onBoard.has(item.id);
                return (
                  <div
                    // Ein Milestone steht zweimal in der Liste: unter seinem Release und für sich.
                    key={`${item.id}:${i}`}
                    className={`graph-row ${isMs(item) || isRel(item) ? 'ms' : ''} ${done ? 'done' : ''} ${on ? 'on' : ''}`}
                    style={{ paddingInlineStart: 10 + depth * 16 }}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DRAG_TYPE, item.id);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={() => on && onShow(item.id)}
                    onDoubleClick={() => onOpen(item.id)}
                    onContextMenu={(e) => onMenu(e, item.id)}
                    title={
                      on
                        ? tx('depGraph.onTheBoardClickTo')
                        : tx('depGraph.dragOntoTheBoardDouble')
                    }
                  >
                    <Glyph ws={ws} item={item} />
                    <span className="graph-row-t">{titleOf(item)}</span>
                    {on && <span className="graph-on" aria-label={tx('depGraph.onTheBoard')} />}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </aside>
  );
}

/**
 * Die stillschweigenden Pfeile vom Task zu seinen Unteraufgaben und vom
 * Milestone zu seinen Tasks der obersten Ebene (`impliedEdges`).
 */
function impliedLinks(items: Map<string, Item>, links: Link[]): Link[] {
  const pairs: { source: string; target: string }[] = [];
  for (const x of items.values()) {
    if (isRel(x) || isMs(x)) continue;
    const owner = x.parentId ?? x.milestoneId;
    if (!owner || !items.has(owner)) continue;
    pairs.push({ source: owner, target: x.id });
  }
  const deps = links.filter((l) => !l.member);
  return impliedEdges(pairs, deps).map((l) => ({ ...l, implied: true as const }));
}
