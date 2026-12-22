import { useRef } from 'react';
import type { Milestone, Task } from '@shared/model.js';
import {
  draftMilestones,
  groupsOf,
  groupTasks,
  sidequestsOf,
  plannedMilestones,
  unsortedId,
  unsortedTasks,
  type OutlineRow,
} from '@shared/outline.js';
import type { Workspace } from '@shared/workspace.js';
import { useStore } from '../store.js';
import { dropTarget, useZone, type Drag, type Target } from './dnd.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * Das Ablage-Panel (Wunsch des Nutzers): wird eine Aufgabe gezogen, gleitet
 * rechts ein Panel mit allen Zielen des Projekts herein – Unsortiert und die
 * eigenen Gruppen, die vorbereiteten Milestones und die im Plan, dazu Doku und
 * Archiv. Die Liste bleibt dabei, wie sie ist; auch ein Filter verdeckt hier
 * kein Ziel. Ist der Inspektor offen, kommt das Panel nur, solange Shift
 * gedrückt ist – dann tritt er zur Seite, seine Abhängigkeitsfelder stehen
 * hier. Ohne Shift bleiben seine eigenen Ablagefelder erreichbar; ein Hinweis
 * sagt, wie es weitergeht.
 *
 * Das Panel bleibt eingehängt und gleitet nur hinein und hinaus; beim Hinaus
 * zeigt es weiter den Stand des letzten Ziehens.
 */
export function DropPanel({ ws, drag, hint }: { ws: Workspace; drag: Drag | null; hint: boolean }) {
  const last = useRef<Drag | null>(null);
  if (drag) last.current = drag;
  const shown = drag ?? last.current;
  const selected = useStore((s) => (s.multi.size > 1 ? null : s.selected));

  const task = shown ? ws.task(shown.id) : null;
  const projectId = task?.projectId ?? null;
  // Das Gegenüber im Inspektor – eine Abhängigkeit auf sich selbst gibt es nicht.
  const other = selected && !shown?.ids.includes(selected) ? (ws.task(selected) ?? ws.milestone(selected)) : null;

  return (
    <>
      <aside className={`drop-panel ${drag ? 'in' : ''}`} aria-hidden={!drag}>
        <div className="dp-head">{tx('dropPanel.dropInto')}</div>
        {projectId && <Targets ws={ws} projectId={projectId} other={other} />}
      </aside>
      <div className={`dp-hint ${hint ? 'in' : ''}`} aria-hidden={!hint}>
        <kbd>{tx('dropPanel.holdShift')}</kbd>{' '}{tx('dropPanel.toShowAllDropTargets')}
      </div>
    </>
  );
}

function Targets({ ws, projectId, other }: { ws: Workspace; projectId: string; other: Task | Milestone | null }) {
  const group = (row: Extract<OutlineRow, { type: 'group' }>) => (
    <Tile key={row.id} target={{ type: 'group', row }}>
      {row.title}
    </Tile>
  );
  const milestone = (m: Milestone) => (
    <Tile key={m.id} target={{ type: 'milestone', milestone: m }}>
      <span className="dp-ms">◆</span> {m.title || tx('dropPanel.untitled')}
    </Tile>
  );
  const drafts = draftMilestones(ws, projectId);
  const planned = plannedMilestones(ws, projectId);
  const sq = sidequestsOf(ws, projectId);

  return (
    <div className="dp-body">
      {sq && (
        <Section title={tx('dropPanel.sideQuests')}>
          {group({
            type: 'group',
            id: sq.id,
            title: `★ ${sq.title || tx('dropPanel.sideQuests')}`,
            group: sq,
            projectId,
            place: { groupId: sq.id },
            tasks: groupTasks(ws, sq.id),
          })}
        </Section>
      )}
      <Section title={tx('dropPanel.backlog')}>
        {group({
          type: 'group',
          id: unsortedId(projectId),
          title: tx('dropPanel.unsorted'),
          group: null,
          projectId,
          place: {},
          tasks: unsortedTasks(ws, projectId),
        })}
        {groupsOf(ws, projectId).map((g) =>
          group({
            type: 'group',
            id: g.id,
            title: g.title || tx('dropPanel.newGroup'),
            group: g,
            projectId,
            place: { groupId: g.id },
            tasks: groupTasks(ws, g.id),
          }),
        )}
      </Section>
      {drafts.length > 0 && <Section title={tx('dropPanel.preparedMilestones')}>{drafts.map(milestone)}</Section>}
      {planned.length > 0 && <Section title={tx('dropPanel.inThePlan')}>{planned.map(milestone)}</Section>}
      {other && (
        <Section title={tx('dropPanel.dependencyOn', other.title || tx('dropPanel.untitled'))}>
          <Tile target={{ type: 'dep', dir: 'by', item: other }}>{tx('dropPanel.requires')}</Tile>
          <Tile target={{ type: 'dep', dir: 'blocks', item: other }}>{tx('dropPanel.blocked')}</Tile>
        </Section>
      )}
      <Section title={tx('dropPanel.otherwise')}>
        <Tile target={{ type: 'tab', view: 'design', panel: true }}>{tx('dropPanel.designBook')}</Tile>
        <Tile target={{ type: 'tab', view: 'archive', panel: true }}>{tx('dropPanel.archive')}</Tile>
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="dp-sec">
      <h3>{title}</h3>
      <div className="dp-grid">{children}</div>
    </section>
  );
}

function Tile({ target, children }: { target: Target; children: React.ReactNode }) {
  const zone = useZone(target);
  return (
    <div className={`dp-tile ${zone ? 'on' : ''}`} {...dropTarget(target)}>
      {children}
    </div>
  );
}
