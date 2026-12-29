/**
 * Der Skill Tree (Wunsch des Nutzers): die Arbeit der aktiven Milestones als Baum zum
 * Freischalten. Er beginnt links mit den Aufgaben ohne Abhängigkeiten; wer eine erledigt,
 * schaltet frei, was darauf gewartet hat. Gesperrtes ist ausgegraut und halb durchsichtig,
 * durch die Verbindungen zu freien Aufgaben fließt Energie. Was dazugehört und in welchem
 * Zustand es ist, steht in `@shared/skilltree.ts`.
 *
 * Angeordnet wird wie „Neu anordnen“ im Abhängigkeits-Graph (ELK), nur immer von selbst:
 * verschieben lässt sich hier nichts. Bedient wird wie auf dem Board – ein Klick markiert,
 * der Doppelklick öffnet den Inspektor, die Leertaste schaltet den Status weiter.
 *
 * Das Modul wird nachgeladen, damit React Flow nicht im Startpaket steckt.
 */
import { ProjectMark } from './ProjectMark.js';
import '@xyflow/react/dist/style.css';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  applyNodeChanges,
  getSmoothStepPath,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeChange,
  type NodeProps,
} from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Pos } from '@shared/graphLayout.js';
import type { Milestone, Project } from '@shared/model.js';
import { ownStatus } from '@shared/parentStatus.js';
import { milestoneProgressPct } from '@shared/progress.js';
import {
  isSkillMilestone,
  isSkillTask,
  linkState,
  openKids,
  skillStep,
  skillTree,
  waitingWhy,
  type LinkState,
  type SkillItem,
  type SkillState,
  type SkillTree as Tree,
} from '@shared/skilltree.js';
import type { Workspace } from '@shared/workspace.js';
import { scopeProjectIds, useStore } from '../store.js';
import { CardFace } from './Cards.js';
import { edgeKey, elkLayout, fitRoute, roundedPath, startsVertical, type Layout, type Sized } from './graphElk.js';
import { LOCK_ICON, MS_STATUS, STATUS_LABEL } from './icons.js';
import { useMenu } from './Menu.js';
import { milestoneMenu, taskMenu } from './rowMenu.js';
import './skilltree.css';
import { tx } from '../../shared/i18n/index.js';

/** Eine laufende Animation: erledigt (Abzeichen, Ring) oder freigeschaltet (Schloss springt auf). */
/** `grown`: frei, weil die letzte Unteraufgabe fertig ist – nicht, weil ein Schloss aufging. */
type Fx = { kind: 'done' | 'unlock' | 'start'; at: number; grown?: true; delay?: number };
type SkillNode = Node<
  {
    item: SkillItem;
    state: SkillState;
    outside: boolean;
    sub: Project | null;
    archived: boolean;
    marked: boolean;
    fx: Fx | null;
  },
  'skill'
>;
type SkillEdge = Edge<
  { route?: Pos[]; implied?: true; flow: LinkState; still: boolean; charging: number; chargeRev: boolean; chargeDelay: number },
  'skill'
>;

/** So lange laufen die Animationen nach einem Wechsel – danach fallen die Markierungen weg. */
const FX_MS = 2200;

/** Die Übersichtskarte unten rechts färbt wie der Baum. */
const MINI_COLOR: Record<SkillState, string> = {
  locked: 'var(--line-strong)',
  waiting: 'color-mix(in srgb, var(--accent) 25%, var(--line-strong))',
  open:'color-mix(in srgb, var(--accent) 55%, transparent)',
  progress: 'var(--accent)',
  done: 'var(--accent)',
};

const dark = (): boolean =>
  document.documentElement.dataset['theme'] === 'dark' ||
  (document.documentElement.dataset['theme'] !== 'light' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches);

export default function SkillTree({ ws }: { ws: Workspace }) {
  const scope = useStore((s) => s.scope);
  const ids = useStore((s) => scopeProjectIds(s).join(' '));
  if (scope === 'all') {
    return (
      <div className="skt-view skt-center">
        <p className="skt-center-title">{tx('skillTree.theSkillTreeBelongsTo')}</p>
        <p className="muted">{tx('skillTree.pickAProjectOnThe')}</p>
      </div>
    );
  }
  return <Parts key={scope} ws={ws} projectId={scope} ids={ids} />;
}

/** More cards than this at once is slow to look at and slow to draw. */
const LARGE = 250;

/** A large project with sub-projects asks which of them to show: all at once are thousands of cards. */
function Parts({ ws, projectId, ids }: { ws: Workspace; projectId: string; ids: string }) {
  const [part, setPart] = useState<string | null>(null);
  const [archived] = useShowArchived(projectId);
  const parts = useMemo(() => {
    const found = ids.split(' ').flatMap((id) => {
      const tree = skillTree(ws, id, { archived });
      const project = ws.project(id);
      if (!project || !tree.items.length) return [];
      const tasks = tree.items.filter((x) => isSkillTask(x) && !tree.outside.has(x.id));
      return [{ project, cards: tree.items.length, tasks: tasks.length, done: tasks.filter((x) => tree.state.get(x.id) === 'done').length }];
    });
    return { found, cards: found.reduce((n, p) => n + p.cards, 0) };
  }, [ws, ids, archived]);
  const choose = parts.cards > LARGE && parts.found.length > 1;
  if (choose && (!part || (part !== 'all' && !parts.found.some((p) => p.project.id === part))))
    return (
      <div className="skt-view skt-pick">
        <h2>{tx('skillTree.pickPart')}</h2>
        <p className="muted">{tx('skillTree.pickPartWhy', parts.cards)}</p>
        <ul>
          {parts.found.map((p) => (
            <li key={p.project.id}>
              <button onClick={() => setPart(p.project.id)}>
                <b>
                  <ProjectMark of={p.project} /> {p.project.name}
                </b>
                <span className="muted">{tx('skillTree.partDone', p.done, p.tasks)}</span>
                <span className="mbar">
                  <i style={{ width: `${p.tasks ? (p.done / p.tasks) * 100 : 0}%` }} />
                </span>
              </button>
            </li>
          ))}
        </ul>
        <button className="btn" onClick={() => setPart('all')}>
          {tx('skillTree.showAllParts', parts.cards)}
        </button>
      </div>
    );
  return (
    <ReactFlowProvider key={choose ? part : ''}>
      <TreeView ws={ws} projectId={projectId} ids={choose && part !== 'all' ? part! : ids} back={choose ? () => setPart(null) : undefined} />
    </ReactFlowProvider>
  );
}

function TreeView({ ws, projectId, ids, back }: { ws: Workspace; projectId: string; ids: string; back: (() => void) | undefined }) {
  const flow = useReactFlow();
  const menu = useMenu();
  const marked = useStore((s) => s.marked);
  const [archived, setArchived] = useShowArchived(projectId);
  const tree = useMemo(() => skillTree(ws, ids.split(' '), { archived }), [ws, ids, archived]);
  const large = tree.items.length > LARGE;
  /** Ändert sich nur, wenn Knoten oder Verbindungen dazukommen oder wegfallen – dann wird neu angeordnet. */
  const structKey = useMemo(
    () => [...tree.items.map((x) => x.id), '|', ...tree.links.map((l) => edgeKey(l.source, l.target))].join(','),
    [tree],
  );

  const fx = useTransitions(tree);

  /* ------------------------------------------------- Knoten & Anordnung */

  const [layout, setLayout] = useState<(Layout & { key: string }) | null>(null);
  const [nodes, setNodes] = useState<SkillNode[]>([]);
  /** Was schon einen Platz hatte – das gleitet beim Neu-Anordnen hin, Neues taucht auf. */
  const placed = useRef(new Set<string>());
  useEffect(() => {
    // Noch ohne Platz: unsichtbar, aber gemessen – ELK braucht die echte Größe.
    const cls = new Map(
      tree.items.map((x) => [x.id, !layout?.nodes[x.id] ? 'skt-pending' : placed.current.has(x.id) ? '' : 'skt-enter']),
    );
    for (const x of tree.items) if (layout?.nodes[x.id]) placed.current.add(x.id);
    setNodes((prev) => {
      const old = new Map(prev.map((n) => [n.id, n]));
      return tree.items.map((item): SkillNode => {
        const was = old.get(item.id);
        const at = layout?.nodes[item.id];
        return {
          ...(was ?? { id: item.id, type: 'skill' as const }),
          position: at ?? was?.position ?? { x: 0, y: 0 },
          className: cls.get(item.id) ?? '',
          draggable: false,
          connectable: false,
          selectable: false,
          data: {
            item,
            state: tree.state.get(item.id) ?? 'open',
            outside: tree.outside.has(item.id),
            // What a sub-project brings is marked with its project.
            sub: item.projectId === projectId ? null : (ws.project(item.projectId) ?? null),
            archived: tree.archived.has(item.id),
            marked: marked === item.id,
            fx: fx.nodes.get(item.id) ?? null,
          },
        };
      });
    });
  }, [tree, layout, marked, fx, ws, projectId]);

  // Nur die Größe übernimmt das Board selbst – alles andere kommt aus den Daten.
  const onNodesChange = useCallback(
    (changes: NodeChange<SkillNode>[]) =>
      setNodes((n) => applyNodeChanges(changes.filter((c) => c.type === 'dimensions'), n)),
    [],
  );

  // Sobald alle Knoten gemessen sind, ordnet ELK sie an – beim Öffnen und immer dann,
  // wenn Aufgaben oder Abhängigkeiten dazukommen oder wegfallen.
  const running = useRef<string | null>(null);
  const say = useStore((s) => s.say);
  useEffect(() => {
    if (!tree.items.length || layout?.key === structKey || running.current === structKey) return;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const sized: Sized[] = [];
    for (const x of tree.items) {
      const m = byId.get(x.id)?.measured;
      if (!m?.width || !m.height) return;
      sized.push({ id: x.id, width: m.width, height: m.height });
    }
    const key = structKey;
    running.current = key;
    void elkLayout(sized, tree.links)
      .then((auto) => {
        if (running.current !== key) return;
        running.current = null;
        setLayout({ key, ...auto });
      })
      .catch((e: unknown) => {
        running.current = null;
        say(e instanceof Error ? e.message : tx('skillTree.arrangingFailed'));
      });
  }, [nodes, tree, structKey, layout, say]);

  // Beim Öffnen erst zeigen, wenn alles liegt und eingepasst ist – sonst sähe man es springen.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (shown || !nodes.length || nodes.some((n) => n.className === 'skt-pending')) return;
    const frame = requestAnimationFrame(() => {
      // All of a large tree would be too small to read and all of it drawn: it begins where the work is.
      const from = Math.max(0, tree.items.findIndex((x) => tree.state.get(x.id) !== 'done'));
      const first = { nodes: tree.items.slice(from, from + 12).map(({ id }) => ({ id })), minZoom: 0.5 };
      const fit = (part: object): Promise<boolean> => flow.fitView({ maxZoom: 1, padding: 0.12, ...part });
      void (large ? fit(first) : fit({}).then((ok) => (flow.getZoom() < 0.35 ? fit(first) : ok))).then(() => setShown(true));
    });
    return () => cancelAnimationFrame(frame);
  }, [nodes, shown, flow, large, tree]);

  const edges = useMemo(
    () =>
      tree.links.map((l): SkillEdge => {
        const id = edgeKey(l.source, l.target);
        const state = linkState(l, tree.state);
        return {
          id,
          type: 'skill',
          source: l.source,
          sourceHandle: l.implied ? 'sub' : 'out',
          target: l.target,
          targetHandle: 'in',
          selectable: false,
          focusable: false,
          deletable: false,
          // Solange ein Ende noch keinen Platz hat, führte die Linie ins Leere.
          hidden: !layout?.nodes[l.source] || !layout.nodes[l.target],
          // Was fließt, liegt über dem Rest – sonst verschluckt eine graue Linie den Funken.
          zIndex: state === 'idle' ? 0 : 1,
          data: {
            route: layout?.edges[id],
            ...(l.implied ? { implied: true as const } : {}),
            flow: state,
            still: large,
            charging: fx.edges.get(id)?.at ?? 0,
            chargeRev: !!fx.edges.get(id)?.rev,
            chargeDelay: fx.edges.get(id)?.delay ?? 0,
          },
        };
      }),
    [tree, layout, fx, large],
  );

  /* ---------------------------------------------------- Bedienung */

  const root = useRef<HTMLDivElement>(null);
  const hover = useRef<string | null>(null);
  useStepKey(root, hover, ws);
  useCenterSelected(root, tree);

  const openMenu = (e: React.MouseEvent, id: string): void => {
    e.preventDefault();
    const store = useStore.getState();
    store.clearMulti();
    const t = ws.task(id);
    const m = t ? null : ws.milestone(id);
    const items = t ? taskMenu(ws, t) : m ? milestoneMenu(ws, m) : [];
    if (items.length) menu.openAtPoint(e.clientX, e.clientY, items);
  };

  const nodeTypes = useMemo(() => ({ skill: SkillNodeView }), []);
  const edgeTypes = useMemo(() => ({ skill: SkillEdgeView }), []);

  const empty = !tree.items.length;

  return (
    <div className={`skt-view${large ? ' skt-large' : ''}`} ref={root}>
      <Bar
        tree={tree}
        archived={archived}
        setArchived={setArchived}
        back={back}
      />
      <div className={`graph-board skt-board ${shown ? 'shown' : ''}`}>
        {empty ? (
          <div className="skt-center skt-empty">
            <p className="skt-center-title">{tx('skillTree.noTreeYet')}</p>
            <p className="muted">
              {tx('skillTree.setAMilestoneToIn')}
            </p>
          </div>
        ) : (
          <ReactFlow<SkillNode, SkillEdge>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            // Measured once, all of them; then only what is in view is in the page.
            onlyRenderVisibleElements={large && shown}
            onNodesChange={onNodesChange}
            onNodeClick={(_, n) => useStore.getState().mark(n.id)}
            onNodeDoubleClick={(_, n) => {
              // Archiviertes öffnet das Archiv – wie im Inspektor.
              if (n.data.archived) useStore.getState().reveal(n.id);
              else useStore.getState().select(n.id);
            }}
            onNodeContextMenu={(e, n) => openMenu(e, n.id)}
            onNodeMouseEnter={(_, n) => {
              hover.current = n.id;
            }}
            onNodeMouseLeave={() => {
              hover.current = null;
            }}
            onPaneClick={() => useStore.getState().mark(null)}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            deleteKeyCode={null}
            zoomOnDoubleClick={false}
            colorMode={dark() ? 'dark' : 'light'}
            // Far enough out for all of a large tree.
            minZoom={0.04}
            maxZoom={1.6}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={28} size={1.2} />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable nodeColor={(n) => MINI_COLOR[(n as SkillNode).data.state]} />
          </ReactFlow>
        )}
      </div>
      {menu.node}
    </div>
  );
}

/* ------------------------------------------------------------ Leiste */

const LEGEND: { state: SkillState; label: string }[] = [
  { state: 'locked', label: tx('skillTree.locked') },
  { state: 'waiting', label: tx('skillTree.subtasksFirst') },
  { state: 'open', label: tx('skillTree.available') },
  { state: 'progress', label: tx('skillTree.inProgress') },
  { state: 'done', label: tx('skillTree.done') },
];

/**
 * Was wie weit ist – zugleich die Legende der Farben. Gezählt werden die Aufgaben der
 * aktiven Milestones und des laufenden Releases.
 */
function Bar({
  tree,
  archived,
  setArchived,
  back,
}: {
  tree: Tree;
  archived: boolean;
  setArchived: (next: boolean) => void;
  back: (() => void) | undefined;
}) {
  const count = new Map<SkillState, number>();
  let tasks = 0;
  for (const x of tree.items) {
    if (!isSkillTask(x) || tree.outside.has(x.id)) continue;
    tasks++;
    const s = tree.state.get(x.id) ?? 'open';
    count.set(s, (count.get(s) ?? 0) + 1);
  }
  const done = count.get('done') ?? 0;
  return (
    <div className="skt-bar">
      {back && (
        <button className="fchip" onClick={back}>
          {tx('skillTree.otherPart')}
        </button>
      )}
      <span className="skt-total">
        <span className="skt-total-n">
          {done}/{tasks}
        </span>{' '}
        {tx('skillTree.done2')}
        <span className="mbar">
          <i style={{ width: `${tasks ? (done / tasks) * 100 : 0}%` }} />
        </span>
      </span>
      <span className="bar-sep" />
      {LEGEND.map((l) => (
        <span key={l.state} className={`skt-legend ${l.state}`}>
          <i />
          {l.label} <span className="n">{count.get(l.state) ?? 0}</span>
        </span>
      ))}
      <span className="bar-sep" />
      <button
        className={`fchip ${archived ? 'on' : ''}`}
        title={
          archived
            ? tx('skillTree.hideArchived')
            : tx('skillTree.showFinishedAlreadyArchivedTasks')
        }
        aria-pressed={archived}
        onClick={() => setArchived(!archived)}
      >
        {tx('skillTree.archived')}
      </button>
    </div>
  );
}

/**
 * Wird eine Karte des Baums im Inspektor geöffnet, rückt der Baum sie in die Mitte
 * dessen, was neben dem Inspektor noch zu sehen ist (Wunsch des Nutzers) – der
 * Maßstab bleibt.
 */
function useCenterSelected(root: React.RefObject<HTMLDivElement | null>, tree: Tree): void {
  const flow = useReactFlow();
  const selected = useStore((s) => s.selected);
  const inTree = !!selected && tree.items.some((x) => x.id === selected);
  useEffect(() => {
    if (!selected || !inTree) return;
    // Erst wenn der Inspektor seinen Platz hat und der Baum schmaler geworden ist.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const board = root.current?.querySelector('.skt-board')?.getBoundingClientRect();
        const node = flow.getNode(selected);
        if (!board || !node?.measured?.width || !node.measured.height) return;
        let left = board.left;
        let right = board.right;
        const detail = document.querySelector<HTMLElement>('.app > .detail');
        if (detail) {
          // Ohne das Hereingleiten gemessen – dort steht er gleich.
          const shift = new DOMMatrixReadOnly(getComputedStyle(detail).transform.replace('none', '')).m41;
          const box = detail.getBoundingClientRect();
          if (document.documentElement.dir === 'rtl') left = Math.max(left, box.right - shift);
          else right = Math.min(right, box.left - shift);
        }
        const width = right - left;
        if (width < 120) return;
        const zoom = flow.getZoom();
        const cx = node.position.x + node.measured.width / 2;
        const cy = node.position.y + node.measured.height / 2;
        void flow.setViewport(
          { x: (left + right) / 2 - board.left - cx * zoom, y: board.height / 2 - cy * zoom, zoom },
          { duration: 300 },
        );
      });
    });
    return () => cancelAnimationFrame(frame);
    // Nur beim Öffnen – nicht jedes Mal, wenn sich im Baum etwas ändert.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, inTree]);
}

/** Ob erledigt Archiviertes im Baum steht, merkt sich das Gerät je Projekt – anfangs nein. */
const useShowArchived = (projectId: string): [boolean, (next: boolean) => void] =>
  useDeviceFlag(`tasker.skillTreeArchived.${projectId}`, false);

/** Ein Schalter pro Gerät: gespeichert wird nur, was vom Anfangswert abweicht. */
function useDeviceFlag(key: string, initial: boolean): [boolean, (next: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(key) === '1' ? !initial : initial;
    } catch {
      return initial;
    }
  });
  const set = (next: boolean): void => {
    setOn(next);
    try {
      if (next === initial) localStorage.removeItem(key);
      else localStorage.setItem(key, '1');
    } catch {
      // Privates Fenster – dann eben nur für diese Sitzung.
    }
  };
  return [on, set];
}

/* ------------------------------------------------------------ Animationen */

/** Eine Ladung, die einmal die Verbindung entlangläuft – `rev` von der Unteraufgabe hinauf. */
type Charge = { at: number; rev: boolean; delay: number };
type Effects = { nodes: Map<string, Fx>; edges: Map<string, Charge> };

/**
 * Vergleicht die Zustände mit denen vor der letzten Änderung: Was gerade erledigt wurde,
 * lädt seine Verbindungen auf; was dadurch frei wird, springt auf – auch eine
 * Eltern-Aufgabe, deren letzte Unteraufgabe fertig ist. Was in Arbeit geht, zündet.
 * Beim Öffnen läuft nichts.
 */
function useTransitions(tree: Tree): Effects {
  const before = useRef<Map<string, SkillState> | null>(null);
  const [fx, setFx] = useState<Effects>(() => ({ nodes: new Map(), edges: new Map() }));
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  useEffect(() => {
    const prev = before.current;
    before.current = tree.state;
    if (!prev) return;
    const done = new Set<string>();
    const unlocked = new Set<string>();
    /** Frei, weil die letzte Unteraufgabe fertig ist. */
    const grown = new Set<string>();
    const started = new Set<string>();
    for (const [id, s] of tree.state) {
      const p = prev.get(id);
      if (!p || p === s) continue;
      if (s === 'done') done.add(id);
      else if (p === 'locked') unlocked.add(id);
      else if (p === 'waiting' && s === 'open') {
        unlocked.add(id);
        grown.add(id);
      } else if (s === 'progress' && p !== 'done') started.add(id);
    }
    if (!done.size && !unlocked.size && !started.size) return;
    const at = Date.now();
    const wave = waves(unlocked, tree.links);
    const delayOf = (id: string) => (wave.get(id) ?? 0) * WAVE_MS;
    const charges: [string, Charge][] = [];
    for (const l of tree.links) {
      const key = edgeKey(l.source, l.target);
      const d = delayOf(l.target);
      if (!l.implied && done.has(l.source)) charges.push([key, { at, rev: false, delay: d }]);
      else if (unlocked.has(l.target) && (l.implied || unlocked.has(l.source)))
        charges.push([key, { at, rev: false, delay: d }]);
      else if (l.implied && grown.has(l.source) && done.has(l.target)) charges.push([key, { at, rev: true, delay: 0 }]);
    }
    const last = Math.max(0, ...wave.values()) * WAVE_MS;
    setFx((f) => {
      const nodes = new Map(f.nodes);
      const edges = new Map(f.edges);
      for (const id of done) nodes.set(id, { kind: 'done', at });
      for (const id of unlocked)
        nodes.set(id, { kind: 'unlock', at, delay: delayOf(id), ...(grown.has(id) ? { grown: true as const } : {}) });
      for (const id of started) nodes.set(id, { kind: 'start', at });
      for (const [id, c] of charges) edges.set(id, c);
      return { nodes, edges };
    });
    timers.current.push(
      window.setTimeout(() => {
        setFx((f) => ({
          nodes: new Map([...f.nodes].filter(([, v]) => v.at !== at)),
          edges: new Map([...f.edges].filter(([, v]) => v.at !== at)),
        }));
      }, FX_MS + last),
    );
  }, [tree]);

  return fx;
}

/** Abstand zwischen zwei Wellen beim Freischalten. */
const WAVE_MS = 325;

/**
 * Was gemeinsam frei wird, springt nicht auf einmal auf, sondern der Hierarchie nach
 * (Wunsch des Nutzers): erst, was direkt am Erledigten hängt, dann dessen Unteraufgaben,
 * dann deren Unteraufgaben. Die Welle einer Karte ist eins mehr als die späteste unter
 * den mit freigeschalteten Karten, von denen eine Linie zu ihr führt.
 */
function waves(unlocked: Set<string>, links: Tree['links']): Map<string, number> {
  const from = new Map<string, string[]>();
  for (const l of links) {
    if (unlocked.has(l.source) && unlocked.has(l.target)) from.set(l.target, [...(from.get(l.target) ?? []), l.source]);
  }
  const wave = new Map<string, number>();
  const visit = (id: string, seen: Set<string>): number => {
    const known = wave.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return 0;
    seen.add(id);
    const w = Math.max(-1, ...(from.get(id) ?? []).map((s) => visit(s, seen))) + 1;
    wave.set(id, w);
    return w;
  };
  for (const id of unlocked) visit(id, new Set());
  return wave;
}

/* ------------------------------------------------------------ Tastatur */

/**
 * Leertaste: der nächste Status der Karte unter der Maus, sonst der markierten (⇧ zurück).
 * Esc hebt die Markierung auf – wie auf dem Board.
 */
function useStepKey(
  root: React.RefObject<HTMLDivElement | null>,
  hover: React.RefObject<string | null>,
  ws: Workspace,
): void {
  const live = useRef(ws);
  live.current = ws;
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      const store = useStore.getState();
      const target = e.target as HTMLElement | null;
      if (store.graphOpen || store.dialog !== 'none' || target?.closest?.('.draw-modal')) return;
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
      if (e.key === 'Escape') {
        if (!store.selected && !store.multi.size && store.marked) store.mark(null);
        return;
      }
      if (e.key !== ' ' || e.ctrlKey || e.metaKey || e.altKey) return;
      // Ein Knopf außerhalb des Baums (Inspektor, Seitenleiste) behält seine Leertaste.
      if (target?.closest?.('button, a, [role="button"]') && !root.current?.contains(target)) return;
      const ws = live.current;
      const id = hover.current ?? store.marked ?? store.selected;
      const t = id ? ws.task(id) : null;
      if (!t || ws.isDoc(t)) return;
      e.preventDefault();
      if (e.repeat) return;
      const r = skillStep(ws, t, e.shiftKey ? -1 : 1);
      if (r === 'same') return;
      if ('refusal' in r) return store.say(r.refusal);
      void store.patch('task', t.id, { status: r.status });
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [root, hover]);
}

/* ------------------------------------------------------------ Knoten */

/** Ein offenes Schloss – das, was beim Freischalten davonfliegt. */
const LOCK_OPEN = (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <rect x="2" y="5.5" width="8" height="5.5" rx="1.2" fill="currentColor" />
    <path d="M3.8 5.5V4a2.2 2.2 0 0 1 4.3-.6" stroke="currentColor" strokeWidth="1.4" fill="none" />
  </svg>
);

/** Unteraufgaben zuerst – ein Ast, der nach unten abzweigt. */
const SUB_ICON = (
  <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
    <path d="M3 1.5v6.5a1.5 1.5 0 0 0 1.5 1.5H10" stroke="currentColor" strokeWidth="1.5" fill="none" />
    <path d="M7.8 7.2 10.2 9.5 7.8 11.8" stroke="currentColor" strokeWidth="1.5" fill="none" />
  </svg>
);

/**
 * Eine Aufgabe ist eine Karte wie überall (`CardFace`), ein Milestone die Karte aus dem
 * Abhängigkeits-Graph. Darüber liegen Schloss, Abzeichen und die Animationen.
 */
function SkillNodeView({ data }: NodeProps<SkillNode>) {
  const ws = useStore((s) => s.ws);
  const { item, state, outside, archived, sub, marked, fx } = data;
  if (!ws) return null;
  const ms = isSkillMilestone(item);
  const from = outside && !ms ? fromLabel(ws.milestone(ws.root(item).milestoneId)) : null;
  return (
    <div
      data-item={item.id}
      className={[
        'tcard gn skt-node',
        `skt-${state}`,
        ms ? 'gn-ms' : '',
        outside ? 'skt-outside' : '',
        marked ? 'focus' : '',
        fx ? `skt-fx-${fx.kind}` : '',
        fx?.grown ? 'skt-fx-grown' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={fx?.delay ? ({ '--skt-d': `${fx.delay}ms` } as CSSProperties) : undefined}
      title={
        outside
          ? tx('skillTree.doesNotBelongToThe')
          : archived
            ? tx('skillTree.archivedDoubleClickOpensThe')
            : undefined
      }
    >
      <Handle type="target" position={Position.Left} id="in" isConnectable={false} />
      {sub && (
        <div className="skt-from">
          <ProjectMark of={sub} /> {sub.name}
        </div>
      )}
      {ms ? (
        <MilestoneFace ws={ws} m={item} />
      ) : (
        <>
          {from && <div className="skt-from">{from}</div>}
          <CardFace ws={ws} task={item} crumb />
        </>
      )}
      {state === 'locked' && <span className="skt-lock">{LOCK_ICON}</span>}
      {state === 'waiting' && !ms && (
        <span className="skt-lock skt-wait" title={waitingWhy(ws, item)}>
          {SUB_ICON}
          {openKids(ws, item)}
        </span>
      )}
      {fx?.kind === 'unlock' &&
        (fx.grown ? (
          <span key={`u${fx.at}`} className="skt-lock skt-wait skt-lock-off">
            {SUB_ICON}✓
          </span>
        ) : (
          <span key={`u${fx.at}`} className="skt-lock skt-lock-off">
            {LOCK_OPEN}
          </span>
        ))}
      {state === 'progress' && <span className="skt-orbit" />}
      {state === 'done' && (
        <span key={fx?.kind === 'done' ? `d${fx.at}` : 'd'} className={`skt-seal ${fx?.kind === 'done' ? 'pop' : ''}`}>
          ✓
        </span>
      )}
      {fx && <span key={`r${fx.at}`} className={`skt-ring ${fx.kind}`} />}
      {fx && fx.kind !== 'done' && (
        <span key={`t${fx.at}`} className={`skt-toast ${fx.kind}`}>
          {fx.kind === 'start' ? tx('skillTree.inProgress') : tx('skillTree.unlocked')}
        </span>
      )}
      <Handle type="source" position={Position.Right} id="out" isConnectable={false} />
      <Handle type="source" position={Position.Bottom} id="sub" isConnectable={false} />
    </div>
  );
}

const fromLabel = (m: Milestone | null): string => (m ? tx('common.fromMilestone', m.title || tx('skillTree.untitled')) : tx('skillTree.fromTheBacklog'));

function MilestoneFace({ ws, m }: { ws: Workspace; m: Milestone }) {
  const status = ownStatus(m);
  return (
    <>
      <div className="tcard-markbar">
        <span className="ico ms">◆</span>
        <span className="tcard-markname">{tx('skillTree.milestone')}</span>
      </div>
      <div className="tcard-head">
        <span className="tcard-title">{m.title || <em>{tx('skillTree.untitled')}</em>}</span>
      </div>
      <div className="tcard-foot">
        <div className="tcard-meta">
          <span className="gn-ms-status">{MS_STATUS[status as keyof typeof MS_STATUS] ?? STATUS_LABEL[status]}</span>
          <span className="tcard-badges">
            <span className="tcard-count">{milestoneProgressPct(ws, m)} %</span>
          </span>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------ Verbindungen */

/**
 * Eine Verbindung: der Verlauf aus ELK, sonst die einfache Stufenform. Darüber, je nach
 * Zustand, die fließende Energie, ein Funke und – gleich nach dem Erledigen – die Ladung,
 * die einmal vom Vorgänger zum Nachfolger läuft.
 */
function SkillEdgeView(p: EdgeProps<SkillEdge>) {
  const source = { x: p.sourceX, y: p.sourceY };
  const target = { x: p.targetX, y: p.targetY };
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
  const state = p.data?.flow ?? 'idle';
  const implied = !!p.data?.implied;
  const charging = p.data?.charging ?? 0;
  return (
    <g className={`skt-edge ${state} ${implied ? 'implied' : 'dep'}`}>
      <path className="skt-edge-base" d={path} fill="none" />
      {state === 'flow' && <path className="skt-edge-flow" d={path} fill="none" />}
      {state === 'flow' && !implied && !p.data?.still && (
        <circle className="skt-spark" r={3}>
          <animateMotion dur="2.6s" repeatCount="indefinite" path={path} />
        </circle>
      )}
      {charging > 0 && (
        <path
          key={charging}
          className={`skt-edge-charge ${p.data?.chargeRev ? 'rev' : ''}`}
          d={path}
          fill="none"
          pathLength={1}
          style={p.data?.chargeDelay ? ({ '--skt-d': `${p.data.chargeDelay}ms` } as CSSProperties) : undefined}
        />
      )}
      <circle className="skt-edge-end" cx={target.x} cy={target.y} r={implied ? 2.5 : 3.5} />
      {implied && <circle className="skt-edge-end" cx={source.x} cy={source.y} r={2.5} />}
    </g>
  );
}
