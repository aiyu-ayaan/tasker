/**
 * Vergleicht die übernommene Logik mit dem Prototyp.
 *
 * Die Datei `prototype-parity.json` wurde im laufenden Prototyp erzeugt: sie
 * enthält dessen Beispieldaten und die Werte, die er selbst dafür errechnet.
 * Dieser Test füttert die neuen Funktionen mit denselben Daten und erwartet
 * dieselben Ergebnisse. Weicht etwas ab, ist beim Übernehmen etwas verrutscht.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { prependBlockNote } from './blockNotes.js';
import { isBlocked } from './blocking.js';
import { effectiveTags } from './inherit.js';
import type { Data, Prio, SetStatus, Task } from './model.js';
import {
  allDone,
  doneCount,
  milestoneProgressPct,
  milestoneStats,
  progressPct,
  statusSegments,
  total,
} from './progress.js';
import { schedule } from './schedule.js';
import { Workspace } from './workspace.js';

type Dump = {
  data: {
    projects: { id: string; name: string; color: string; order: number; categories: { id: string; name: string }[] }[];
    milestones: Record<string, unknown>[];
    groups: { id: string; project: string; title: string; order: number }[];
    marks: { id: string; emoji: string; name: string }[];
    tasks: Record<string, unknown>[];
    velocity: number;
    today: string;
  };
  expect: {
    tasks: Record<string, {
      total: number; done: number; pct: number; allDone: boolean;
      blocked: boolean; active: boolean; cat: string | null; tags: string[]; segs: string[];
    }>;
    milestones: Record<string, {
      stats: { tot: number; dn: number; open: number; count: number; done: boolean; tasksDone: boolean };
      pct: number; segs: string[];
    }>;
    schedule: {
      id: string; pos: number; deps: string[]; start: number; end: number;
      forecastEnd: number; late: boolean; early: boolean; fixed: boolean; fixedEnd: boolean; open: number;
    }[];
  };
};

const dump = JSON.parse(
  readFileSync(new URL('./prototype-parity.json', import.meta.url), 'utf8'),
) as Dump;

/** Die ID einer Markierung im Projekt – siehe `toData`. */
const markIdIn = (d: Dump['data'], markId: string, projectId: string): string =>
  projectId === d.projects[0]?.id ? markId : `${markId}:${projectId}`;

/**
 * „Blockiert“ ist kein gesetzter Status mehr, sondern ein `!>`-Block in der
 * Beschreibung – wie es die Migration 0032 mit den alten Daten macht.
 */
const statusOf = (x: Record<string, unknown>): { status: SetStatus; desc: string } =>
  x['status'] === 'blocked'
    ? { status: 'open', desc: prependBlockNote(x['desc'] as string, '(warum blockiert?)') }
    : { status: x['status'] as SetStatus, desc: x['desc'] as string };

/** Übersetzt den Prototyp-State ins neue Datenmodell. */
function toData(d: Dump['data']): Data {
  return {
    projects: d.projects.map((p, i) => ({ id: p.id, version: 1, name: p.name, color: p.color, icon: '', iconImageId: null, order: i, coverImageId: null, labelCovers: {}, mode: 'both' as const, noteTypes: 'both' as const, parentId: null, sealed: false })),
    // Der Prototyp kennt Markierungen nur global; hier hat jedes Projekt seine
    // eigenen – das erste behält die IDs, die anderen bekommen Kopien.
    marks: d.projects.flatMap((p) =>
      d.marks.map((k, i) => ({ ...k, id: markIdIn(d, k.id, p.id), projectId: p.id, version: 1, order: i, coverImageId: null })),
    ),
    groups: d.groups.map((g) => ({ id: g.id, version: 1, projectId: g.project, title: g.title, order: g.order, kind: null })),
    milestones: d.milestones.map((m, i) => ({
      id: m['id'] as string,
      ref: i + 1,
      version: 1,
      projectId: m['project'] as string,
      // Im Prototyp ist „eingeplant“ ein Schalter; hier heißt es: gehört zu einem Release.
      releaseId: m['planned'] ? `plan:${m['project'] as string}` : null,
      title: m['title'] as string,
      planned: m['planned'] as boolean,
      ...statusOf(m),
      order: m['order'] as number,
      qorder: m['qorder'] as number,
      startDate: (m['startDate'] as string | null) ?? null,
      endDate: (m['endDate'] as string | null) ?? null,
      endAuto: Boolean(m['endAuto']),
      doneAt: null,
      endChanges: [],
      archivedAt: (m['archived'] as string | null) ?? null,
      deps: m['deps'] as string[],
    })),
    // Releases kennt der Prototyp nicht – je Projekt eines für das Eingeplante.
    releases: d.projects.map((p, i) => ({
      id: `plan:${p.id}`, version: 1, projectId: p.id, name: '', title: '', desc: '', order: i, readyPlanned: null, archivedAt: null,
      archivedMilestones: [],
      archivedBonus: 0,
    })),
    stages: [],
    headings: [],
    tasks: d.tasks.map((t, i) => ({
      id: t['id'] as string,
      ref: d.milestones.length + i + 1,
      version: 1,
      projectId: t['project'] as string,
      parentId: (t['parent'] as string | null) ?? null,
      milestoneId: (t['ms'] as string | null) ?? null,
      // Der Prototyp kennt die Pseudo-Gruppen 'doc' und 'k:<markId>';
      // im neuen Modell sind das ein Flag beziehungsweise die Markierung selbst.
      groupId: realGroupId(t['group'] as string | null),
      doc: t['group'] === 'doc',
      title: t['title'] as string,
      prio: t['prio'] as Prio,
      ...statusOf(t),
      doneAt: (t['doneAt'] as string | null) ?? null,
      order: t['order'] as number,
      markId: t['mark'] ? markIdIn(d, t['mark'] as string, t['project'] as string) : null,
      coverImageId: null,
      playOrder: 0,
      upNext: false,
      changelog: '',
      changelogSkip: false,
      changelogOrder: 0,
      releasedIn: null,
      releaseId: null,
      archivedAt: (t['archived'] as string | null) ?? null,
      tags: t['tags'] as string[],
      deps: t['deps'] as string[],
      maturity: t['group'] === 'doc' ? ('idee' as const) : null,
      sectionId: null,
      pillars: [],
    })),
    pillars: [],
    terms: [],
    catalogs: [],
    notes: [],
  };
}

const realGroupId = (g: string | null): string | null =>
  !g || g === 'doc' || g.startsWith('k:') ? null : g;

const ws = new Workspace(toData(dump.data));
const segKey = (s: ReturnType<typeof statusSegments>[number]): string =>
  s.kind === 'checklist' ? `cl:${s.done ? 1 : 0}` : `t:${s.status}`;

describe('Gleichstand mit dem Prototyp', () => {
  const tasks = Object.entries(dump.expect.tasks);

  it(`kennt alle ${tasks.length} Aufgaben aus den Beispieldaten`, () => {
    assert.equal(ws.tasks.length, tasks.length);
  });

  for (const [id, want] of tasks) {
    it(`Aufgabe ${id} (${ws.task(id)?.title ?? '?'})`, () => {
      const t = ws.task(id) as Task;
      assert.equal(total(ws, t), want.total, 'Anzahl');
      assert.equal(doneCount(ws, t), want.done, 'erledigt');
      assert.equal(progressPct(ws, t), want.pct, 'Prozent');
      assert.equal(allDone(ws, t), want.allDone, 'allDone');
      assert.equal(isBlocked(ws, t), want.blocked, 'blockiert');
      assert.equal(ws.isActive(t), want.active, 'aktiv');
      assert.deepEqual(effectiveTags(ws, t).tags, want.tags, 'Labels');
      assert.deepEqual(statusSegments(ws, t).map(segKey), want.segs, 'Segmente');
    });
  }

  for (const [id, want] of Object.entries(dump.expect.milestones)) {
    it(`Milestone ${id} (${ws.milestone(id)?.title ?? '?'})`, () => {
      const m = ws.milestone(id)!;
      const s = milestoneStats(ws, m);
      // `unest` ist ein Rest der abgeschafften Punkte-Schätzung und im Prototyp
      // konstant 0; beim Übernehmen ist es entfallen.
      const { unest: _unest, ...want2 } = want.stats as typeof want.stats & { unest?: number };
      assert.deepEqual(
        { tot: s.total, dn: s.done, open: s.open, count: s.count, done: s.isDone, tasksDone: s.tasksDone },
        want2,
      );
      assert.equal(milestoneProgressPct(ws, m), want.pct, 'Prozent');
      assert.deepEqual(statusSegments(ws, m).map(segKey), want.segs, 'Segmente');
    });
  }

  it('Zeitplan stimmt überein', () => {
    const got = schedule(ws, {
      velocity: dump.data.velocity,
      today: new Date(dump.data.today),
    });
    assert.deepEqual(
      got.list.map((x) => ({
        id: x.milestone.id,
        pos: x.pos,
        deps: [...x.deps].sort(),
        start: x.start,
        end: x.end,
        forecastEnd: x.forecastEnd,
        late: x.late,
        early: x.early,
        fixed: x.fixed,
        fixedEnd: x.fixedEnd,
        open: x.open,
      })),
      dump.expect.schedule,
    );
  });
});
