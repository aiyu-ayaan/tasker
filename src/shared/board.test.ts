import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { boardLayout, boardMove, closable, columnOf, doneColumn, finishing, snapSlot } from './board.js';
import { Builder } from './testing.js';
import { sidequestRoots } from './tisch.js';

const ids = (list: { id: string }[]): string[] => list.map((x) => x.id);

function setup() {
  return new Builder()
    .project('p')
    .milestone('m', 'p', { status: 'progress' })
    .group('sq', 'p', 'Nebenquests', 'sidequest')
    .task('stapel', 'p', { milestoneId: 'm', status: 'ready' })
    .task('k1', 'p', { milestoneId: 'm', parentId: 'stapel', status: 'done', doneAt: '2026-01-02T10:00:00Z' })
    .task('k2', 'p', { milestoneId: 'm', parentId: 'stapel', status: 'ready', playOrder: 2 })
    .task('k3', 'p', { milestoneId: 'm', parentId: 'stapel', status: 'ready', playOrder: 1 })
    .task('k4', 'p', { milestoneId: 'm', parentId: 'stapel', status: 'ready' })
    .task('a', 'p', { milestoneId: 'm', status: 'open' })
    .task('b', 'p', { milestoneId: 'm', status: 'blocked' })
    .task('c', 'p', { milestoneId: 'm', status: 'progress', playOrder: 3 })
    .task('d', 'p', { milestoneId: 'm', status: 'progress', playOrder: 1 })
    .task('bug', 'p', { groupId: 'sq', status: 'ready' })
    .task('idee', 'p', { groupId: 'sq', status: 'open' })
    .build();
}

describe('Board', () => {
  it('zeigt Aufgaben ohne Unteraufgaben, nach Status in Spalten', () => {
    const ws = setup();
    const l = boardLayout(ws, [ws.milestone('m')!], sidequestRoots(ws, 'p'));
    assert.deepEqual(ids(l.open), ['a', 'b']);
    // Bereit: erst mit Platz in dessen Reihenfolge, dann die ohne – Nebenquests hinten.
    assert.deepEqual(ids(l.ready), ['k3', 'k2', 'k4', 'bug']);
    assert.deepEqual(ids(l.prog), ['d', 'c']);
    assert.deepEqual(ids(l.done), ['k1']);
    // Der Stapel selbst ist keine Karte, eine offene Nebenquest bleibt im Backlog.
    assert.ok(![...l.open, ...l.ready].some((t) => t.id === 'stapel' || t.id === 'idee'));
  });

  it('Karten eines Elternteils rücken zusammen, die Gruppe steht bei ihrer ersten Karte', () => {
    const ws = new Builder()
      .project('p')
      .milestone('m', 'p', { status: 'progress' })
      .task('s1', 'p', { milestoneId: 'm', status: 'ready' })
      .task('s2', 'p', { milestoneId: 'm', status: 'ready' })
      .task('a1', 'p', { milestoneId: 'm', parentId: 's1', status: 'ready', playOrder: 1 })
      .task('b1', 'p', { milestoneId: 'm', parentId: 's2', status: 'ready', playOrder: 2 })
      .task('a2', 'p', { milestoneId: 'm', parentId: 's1', status: 'ready', playOrder: 3 })
      .task('x', 'p', { milestoneId: 'm', status: 'ready', playOrder: 4 })
      .build();
    const l = boardLayout(ws, [ws.milestone('m')!], []);
    assert.deepEqual(ids(l.ready), ['a1', 'a2', 'b1', 'x']);
  });

  it('sortieren ja, neu zuordnen nie: mitten in einer fremden Gruppe gibt es keinen Platz', () => {
    const ws = new Builder()
      .project('p')
      .milestone('m', 'p', { status: 'progress' })
      .task('s1', 'p', { milestoneId: 'm', status: 'ready' })
      .task('s2', 'p', { milestoneId: 'm', status: 'ready' })
      .task('a1', 'p', { milestoneId: 'm', parentId: 's1', status: 'ready', playOrder: 1 })
      .task('a2', 'p', { milestoneId: 'm', parentId: 's1', status: 'ready', playOrder: 2 })
      .task('b1', 'p', { milestoneId: 'm', parentId: 's2', status: 'ready', playOrder: 3 })
      .task('b2', 'p', { milestoneId: 'm', parentId: 's2', status: 'ready', playOrder: 4 })
      .task('x', 'p', { milestoneId: 'm', status: 'ready', playOrder: 5 })
      .build();
    const list = boardLayout(ws, [ws.milestone('m')!], []).ready;
    assert.deepEqual(ids(list), ['a1', 'a2', 'b1', 'b2', 'x']);
    // Eine lose Karte: zwischen a1 und a2 (Platz 1) wäre mitten in s1 – sie rückt davor (Gleichstand).
    assert.equal(snapSlot(ws, list, [ws.task('x')!], 1), 0);
    // Mitten in s2 (Platz 3) – ebenfalls an den Rand, bei Gleichstand davor.
    assert.equal(snapSlot(ws, list, [ws.task('x')!], 3), 2);
    // Die Ränder selbst bleiben.
    assert.equal(snapSlot(ws, list, [ws.task('x')!], 2), 2);
    // Im eigenen Elternteil darf überall sortiert werden: a2 zwischen a1 und … (ohne a2 ist s1 nur a1).
    assert.equal(snapSlot(ws, list, [ws.task('a2')!], 1), 1);
    // Eine ganze Gruppe wird nie in eine andere hineingelegt.
    assert.equal(snapSlot(ws, list, [ws.task('b1')!, ws.task('b2')!], 1), 0);
  });

  it('In Progress legt obenauf und zählt die Reihe durch, mit dem Status gleich dabei', () => {
    const ws = setup();
    const l = boardLayout(ws, [ws.milestone('m')!], []);
    const r = boardMove(ws, l, [ws.task('k4')!], 'prog', null);
    assert.ok(typeof r === 'object' && 'steps' in r);
    const steps = (r as { steps: { id: string; changes: Record<string, unknown> }[] }).steps;
    assert.deepEqual(steps[0], { op: 'patch', kind: 'task', id: 'k4', version: ws.task('k4')!.version, changes: { status: 'progress', playOrder: 1 } });
    assert.deepEqual(steps.map((s) => [s.id, s.changes.playOrder]), [['k4', 1], ['d', 2]]); // „c“ liegt mit Platz 3 schon richtig
  });

  it('Bereit sortiert um, ohne den Status zu ändern', () => {
    const ws = setup();
    const l = boardLayout(ws, [ws.milestone('m')!], []);
    const r = boardMove(ws, l, [ws.task('k4')!], 'ready', 0);
    const steps = (r as { steps: { id: string; changes: Record<string, unknown> }[] }).steps;
    assert.deepEqual(steps.map((s) => s.id), ['k4', 'k3', 'k2']);
    assert.ok(steps.every((s) => !('status' in s.changes)));
    assert.equal(boardMove(ws, l, [ws.task('k3')!], 'ready', 0), 'same');
  });

  it('eine angekettete Karte darf nicht ins Spiel, und Erledigt wartet auf die Unteraufgaben', () => {
    const ws = new Builder()
      .project('p')
      .milestone('m', 'p', { status: 'progress' })
      .task('x', 'p', { milestoneId: 'm', status: 'ready' })
      .task('y', 'p', { milestoneId: 'm', status: 'ready', deps: ['x'] })
      .task('z', 'p', { milestoneId: 'm', status: 'ready' })
      .task('z1', 'p', { milestoneId: 'm', parentId: 'z', status: 'open' })
      .build();
    const l = boardLayout(ws, [ws.milestone('m')!], []);
    assert.deepEqual(boardMove(ws, l, [ws.task('y')!], 'prog', null), { refusal: 'Die Karte ist noch angekettet' });
    const r = boardMove(ws, l, [ws.task('z')!], 'done', null);
    assert.ok(typeof r === 'object' && 'refusal' in r);
    assert.equal(columnOf(ws.task('x')!), 'ready');
  });

  it('eine Gruppe wandert, soweit sie darf – die angekettete Karte bleibt liegen', () => {
    const ws = new Builder()
      .project('p')
      .milestone('m', 'p', { status: 'progress' })
      .task('s', 'p', { milestoneId: 'm', status: 'ready' })
      .task('a', 'p', { milestoneId: 'm', parentId: 's', status: 'ready' })
      .task('b', 'p', { milestoneId: 'm', parentId: 's', status: 'ready', deps: ['a'] })
      .task('c', 'p', { milestoneId: 'm', parentId: 's', status: 'ready' })
      .build();
    const l = boardLayout(ws, [ws.milestone('m')!], []);
    const group = ['a', 'b', 'c'].map((id) => ws.task(id)!);
    const r = boardMove(ws, l, group, 'prog', null);
    assert.ok(typeof r === 'object' && 'steps' in r);
    const moved = (r as { steps: { id: string }[] }).steps.map((x) => x.id);
    assert.deepEqual(moved.sort(), ['a', 'c']);
    assert.equal((r as { left?: { n: number } }).left?.n, 1);
    // Eine einzelne angekettete Karte wird dagegen abgelehnt.
    assert.deepEqual(boardMove(ws, l, [ws.task('b')!], 'prog', null), { refusal: 'Die Karte ist noch angekettet' });
    // Darf keine, gibt es die Ablehnung.
    const none = boardMove(ws, l, [ws.task('b')!, ws.task('b')!], 'prog', null);
    assert.ok(typeof none === 'object' && 'refusal' in none);
  });

  it('ein Stapel, unter dem alles erledigt ist, lässt sich abschließen – und seine Karten bleiben in Erledigt', () => {
    const b = new Builder().project('p').milestone('m', 'p', { status: 'progress' });
    // Zehn jüngere Karten füllen die Spalte, der fertige Stapel liegt weiter zurück.
    for (let i = 0; i < 10; i++) {
      b.task(`x${i}`, 'p', { milestoneId: 'm', status: 'done', doneAt: `2026-02-${String(10 + i).padStart(2, '0')}T10:00:00Z` });
    }
    const ws = b
      .task('s', 'p', { milestoneId: 'm', status: 'progress' })
      .task('a', 'p', { milestoneId: 'm', parentId: 's', status: 'done', doneAt: '2026-01-01T10:00:00Z' })
      .task('c', 'p', { milestoneId: 'm', parentId: 's', status: 'done', doneAt: '2026-01-02T10:00:00Z' })
      .task('t', 'p', { milestoneId: 'm', status: 'progress' })
      .task('u', 'p', { milestoneId: 'm', parentId: 't', status: 'done', doneAt: '2026-01-03T10:00:00Z' })
      .task('v', 'p', { milestoneId: 'm', parentId: 't', status: 'ready' })
      .build();
    const l = boardLayout(ws, [ws.milestone('m')!], []);
    const shown = ids(doneColumn(ws, l.done));
    // Der fertige Stapel s bleibt sichtbar, auch wenn er nicht unter den letzten acht ist; t ist noch nicht fertig.
    assert.ok(shown.includes('a') && shown.includes('c'));
    assert.ok(!shown.includes('u'));
    assert.equal(closable(ws, [ws.task('s')!])?.id, 's');
    assert.equal(closable(ws, [ws.task('t')!]), null);
    // Ist er erledigt, gibt es nichts mehr zum Abschließen.
    const closed = new Builder()
      .project('p')
      .milestone('m', 'p', { status: 'progress' })
      .task('s', 'p', { milestoneId: 'm', status: 'done' })
      .task('a', 'p', { milestoneId: 'm', parentId: 's', status: 'done' })
      .build();
    assert.equal(closable(closed, [closed.task('s')!]), null);
  });

  it('offene Acceptance Criteria: der Stapel ist fertig geplant, aber noch nicht abschließbar – und bleibt sichtbar', () => {
    const b = new Builder().project('p').milestone('m', 'p', { status: 'progress' });
    for (let i = 0; i < 10; i++) {
      b.task(`x${i}`, 'p', { milestoneId: 'm', status: 'done', doneAt: `2026-02-${String(10 + i).padStart(2, '0')}T10:00:00Z` });
    }
    const ws = b
      .task('s', 'p', { milestoneId: 'm', status: 'progress', desc: '- [x] eins\n- [ ] zwei' })
      .task('a', 'p', { milestoneId: 'm', parentId: 's', status: 'done', doneAt: '2026-01-01T10:00:00Z' })
      .build();
    const s = ws.task('s')!;
    assert.equal(finishing(ws, [s])?.id, 's');
    // Ein Kriterium fehlt: nicht abschließbar, aber die Karte bleibt in Erledigt stehen.
    assert.equal(closable(ws, [s]), null);
    assert.ok(ids(doneColumn(ws, boardLayout(ws, [ws.milestone('m')!], []).done)).includes('a'));
  });

  it('Offen und Erledigt setzen nur den Status', () => {
    const ws = setup();
    const l = boardLayout(ws, [ws.milestone('m')!], []);
    const r = boardMove(ws, l, [ws.task('d')!], 'open', null);
    assert.deepEqual((r as { steps: unknown[] }).steps, [
      { op: 'patch', kind: 'task', id: 'd', version: ws.task('d')!.version, changes: { status: 'open' } },
    ]);
    // Blockiert liegt schon in „Offen“ – nichts zu tun.
    assert.equal(boardMove(ws, l, [ws.task('b')!], 'open', null), 'same');
  });
});
