import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { closedRoots, FAM_COLORS, isFinished, isLate, SIDE, spurLayout, spurMove, spurStep, STACK_STAYS, vorratKind } from './spur.js';
import { Builder } from './testing.js';
import { sidequestRoots } from './play.js';

const ids = (list: { id: string }[]): string[] => list.map((x) => x.id);

function setup() {
  return new Builder()
    .project('p')
    .milestone('m', 'p', { status: 'progress' })
    .milestone('m2', 'p', { status: 'progress' })
    .group('sq', 'p', 'Nebenquests', 'sidequest')
    .task('stapel', 'p', { milestoneId: 'm', status: 'ready' })
    .task('k1', 'p', { milestoneId: 'm', parentId: 'stapel', status: 'done', doneAt: '2026-01-02T10:00:00Z' })
    .task('k2', 'p', { milestoneId: 'm', parentId: 'stapel', status: 'ready', playOrder: 2, upNext: true })
    .task('k3', 'p', { milestoneId: 'm', parentId: 'stapel', status: 'ready', playOrder: 1, upNext: true })
    .task('k4', 'p', { milestoneId: 'm', parentId: 'stapel', status: 'ready', upNext: true })
    .task('a', 'p', { milestoneId: 'm', status: 'open' })
    .task('r', 'p', { milestoneId: 'm', status: 'ready' })
    .task('b', 'p', { milestoneId: 'm', status: 'blocked' })
    .task('u', 'p', { milestoneId: 'm', status: 'open', desc: '- ? Wie?' })
    .task('c', 'p', { milestoneId: 'm', status: 'progress', playOrder: 3 })
    .task('d', 'p', { milestoneId: 'm', status: 'progress', playOrder: 1 })
    .task('fertig', 'p', { milestoneId: 'm2', status: 'ready' })
    .task('f1', 'p', { milestoneId: 'm2', parentId: 'fertig', status: 'done', doneAt: '2026-01-03T10:00:00Z' })
    .task('zu', 'p', { milestoneId: 'm2', status: 'done', doneAt: '2026-01-01T10:00:00Z' })
    .task('bug', 'p', { groupId: 'sq', status: 'ready', upNext: true })
    .task('fix', 'p', { groupId: 'sq', status: 'ready' })
    .task('idee', 'p', { groupId: 'sq', status: 'open' })
    .build();
}

const all = new Set<string>();

function layout(ws: ReturnType<typeof setup>, filter: ReadonlySet<string> = all) {
  return spurLayout(ws, [ws.milestone('m')!, ws.milestone('m2')!], sidequestRoots(ws, 'p'), filter);
}

describe('Spur', () => {
  it('verteilt die Aufgaben ohne Unteraufgaben auf die Spalten', () => {
    const l = layout(setup());
    // Als Nächstes: erst mit Platz in dessen Reihenfolge, dann ohne in Baumreihenfolge (D3, N1).
    assert.deepEqual(ids(l.queue), ['k3', 'k2', 'k4', 'bug']);
    assert.deepEqual(ids(l.now), ['d', 'c']);
    // Erledigt: zuletzt Erledigtes oben (E3).
    assert.deepEqual(ids(l.done), ['f1', 'k1', 'zu']);
    // Vorrat zählt alles nicht Eingereihte: Offen, Bereit, Blockiert (auch mit offener Frage) – die offene
    // Nebenquest bleibt im Backlog (V8, W4).
    assert.equal(l.openCount, 5);
  });

  it('Gruppen zählen nur Aufgaben ohne Unteraufgaben (F1, F5)', () => {
    const l = layout(setup());
    const m = l.groups.find((g) => g.id === 'm')!;
    assert.deepEqual([m.done, m.total], [1, 10]);
    const side = l.groups.find((g) => g.id === SIDE)!;
    assert.deepEqual([side.done, side.total], [0, 2]);
  });

  it('der Filter wirkt auf alle Spalten (F3)', () => {
    const l = layout(setup(), new Set([SIDE]));
    assert.deepEqual(ids(l.shown), [SIDE]);
    assert.deepEqual(ids(l.queue), ['bug']);
    assert.deepEqual(ids(l.now), []);
    assert.equal(l.openCount, 1);
    // Alle Gruppen bleiben für die Filterleiste.
    assert.equal(l.groups.length, 3);
  });

  it('ein Stapel, unter dem alles erledigt ist, wartet in Erledigt aufs Abschließen (E2, V6)', () => {
    const ws = setup();
    const l = layout(ws);
    assert.deepEqual(ids(l.finished), ['fertig']);
    assert.ok(isFinished(ws, ws.task('fertig')!));
    assert.equal(vorratKind(ws, ws.task('fertig')!, false), 'hidden');
  });

  it('der Vorrat zeigt Stapel, Leisten und Verweise (V3–V6)', () => {
    const ws = setup();
    const kind = (id: string, side = false) => vorratKind(ws, ws.task(id)!, side);
    assert.equal(kind('stapel'), 'stack');
    assert.equal(kind('a'), 'strip');
    assert.equal(kind('r'), 'strip');
    assert.equal(kind('b'), 'strip');
    assert.equal(kind('u'), 'strip');
    assert.equal(kind('k2'), 'ref');
    assert.equal(kind('c'), 'ref');
    assert.equal(kind('k1'), 'hidden');
    assert.equal(kind('bug', true), 'ref');
    assert.equal(kind('fix', true), 'strip');
    assert.equal(kind('idee', true), 'hidden');
  });

  it('erledigte oberste Aufgaben stehen gesammelt unter dem Baum (V7)', () => {
    const ws = setup();
    const m2 = layout(ws).groups.find((g) => g.id === 'm2')!;
    assert.deepEqual(ids(closedRoots(ws, m2)), ['zu']);
  });

  it('Familienfarben hängen an der Reihenfolge der obersten Aufgaben, nicht am Filter (L2)', () => {
    const ws = setup();
    const a = layout(ws).famColor;
    const b = layout(ws, new Set(['m2'])).famColor;
    assert.equal(a.get('stapel'), FAM_COLORS[0]);
    assert.equal(a.get('fertig'), b.get('fertig'));
  });

  it('ein Milestone ist überzogen, wenn sein Enddatum vorbei ist (D8)', () => {
    const ws = new Builder()
      .project('p')
      .milestone('m', 'p', { status: 'progress', endDate: '2026-12-01' })
      .build();
    const m = ws.milestone('m')!;
    assert.ok(isLate(m, '2026-12-06'));
    assert.ok(!isLate(m, '2026-12-01'));
  });

  describe('Ablegen', () => {
    const move = (ws: ReturnType<typeof setup>, id: string, to: Parameters<typeof spurMove>[3], before: string | null = null) =>
      spurMove(ws, layout(ws), ws.task(id)!, to, before);
    const refused = (r: ReturnType<typeof spurMove>): boolean => typeof r === 'object' && 'refusal' in r;
    const changes = (r: ReturnType<typeof spurMove>) => {
      assert.ok(typeof r === 'object' && 'steps' in r, JSON.stringify(r));
      return Object.fromEntries(r.steps.map((s) => { const p = s as { id: string; changes: unknown }; return [p.id, p.changes]; }));
    };

    it('in „Als Nächstes“ an die markierte Stelle, eingereiht – auch Offenes, der Status bleibt (N5)', () => {
      const ws = setup();
      // Reihe vorher: k3, k2, k4, bug – „a“ landet vor k2.
      assert.deepEqual(changes(move(ws, 'a', 'next', 'k2')), {
        a: { upNext: true, playOrder: 2 },
        k2: { playOrder: 3 },
        k4: { playOrder: 4 },
        bug: { playOrder: 5 },
      });
    });

    it('ohne Platz hinten an (N5)', () => {
      const ws = setup();
      assert.deepEqual(changes(move(ws, 'r', 'next')), {
        k4: { playOrder: 3 },
        bug: { playOrder: 4 },
        r: { upNext: true, playOrder: 5 },
      });
    });

    it('aus „Jetzt“ zurück nach „Als Nächstes“ wird wieder Bereit', () => {
      const ws = setup();
      assert.deepEqual(changes(move(ws, 'c', 'next', 'k3')).c, { upNext: true, status: 'ready', playOrder: 1 });
    });

    it('innerhalb einer Spalte nur umsortieren, der Status bleibt (Z7)', () => {
      const ws = setup();
      assert.deepEqual(changes(move(ws, 'c', 'progress', 'd')), { c: { playOrder: 1 }, d: { playOrder: 2 } });
      // Wer schon in der Reihe steht, bekommt keinen Status mit – auch wenn neu durchgezählt wird.
      assert.deepEqual(changes(move(ws, 'k2', 'next', 'k4')), { k4: { playOrder: 3 }, bug: { playOrder: 4 } });
    });

    it('nach „Jetzt“ nur Bereites ohne Kette (W3, J4)', () => {
      const ws = setup();
      assert.ok(refused(move(ws, 'a', 'progress')));
      assert.ok(refused(move(ws, 'b', 'progress')));
      // Eingereihtes Offenes darf erst in Arbeit, wenn es bereit ist.
      assert.ok(refused(move(ws, 'a', 'progress')));
      assert.deepEqual(changes(move(ws, 'k3', 'progress', 'd')), {
        k3: { status: 'progress', playOrder: 1 },
        d: { playOrder: 2 },
      });
    });

    it('zurück im Vorrat fliegt sie nur aus der Reihe; aus „Jetzt“ wird sie Bereit (V9)', () => {
      const ws = setup();
      assert.deepEqual(changes(move(ws, 'k2', 'open')), { k2: { upNext: false } });
      assert.deepEqual(changes(move(ws, 'c', 'open')), { c: { status: 'ready', upNext: false } });
      assert.equal(move(ws, 'r', 'open'), 'same');
      assert.equal(move(ws, 'b', 'open'), 'same');
      assert.equal(move(ws, 'u', 'open'), 'same');
    });

    it('Erledigt setzt nur Erledigt – nicht mit offener Checkliste (E4, W3)', () => {
      const ws = new Builder()
        .project('p')
        .milestone('m', 'p', { status: 'progress' })
        .task('x', 'p', { milestoneId: 'm', status: 'progress' })
        .task('y', 'p', { milestoneId: 'm', status: 'ready', desc: '- [ ] noch offen' })
        .build();
      const l = spurLayout(ws, [ws.milestone('m')!], [], all);
      assert.deepEqual(changes(spurMove(ws, l, ws.task('x')!, 'done', null)), { x: { status: 'done' } });
      assert.ok(refused(spurMove(ws, l, ws.task('y')!, 'done', null)));
    });

    it('Erledigtes lässt sich wieder herausziehen (E5)', () => {
      const ws = setup();
      assert.deepEqual(changes(move(ws, 'k1', 'open')), { k1: { status: 'open' } });
      assert.deepEqual(changes(move(ws, 'k1', 'progress')), { c: { playOrder: 2 }, k1: { status: 'progress', playOrder: 3 } });
      assert.equal(move(ws, 'k1', 'done'), 'same');
    });
  });

  describe('Leertaste', () => {
    const step = (ws: ReturnType<typeof setup>, id: string, dir: 1 | -1 = 1) => spurStep(ws, layout(ws), ws.task(id)!, dir);
    const changes = (r: ReturnType<typeof spurStep>) => {
      assert.ok(typeof r === 'object' && 'steps' in r, JSON.stringify(r));
      return Object.fromEntries(r.steps.map((s) => { const p = s as { id: string; changes: unknown }; return [p.id, p.changes]; }));
    };

    it('Offen → Bereit → Als Nächstes (hinten) → Jetzt → Erledigt (T3, T4)', () => {
      const ws = setup();
      assert.deepEqual(changes(step(ws, 'a')), { a: { status: 'ready' } });
      assert.deepEqual(changes(step(ws, 'r')), { k4: { playOrder: 3 }, bug: { playOrder: 4 }, r: { upNext: true, playOrder: 5 } });
      assert.deepEqual(changes(step(ws, 'k3')), { c: { playOrder: 2 }, k3: { status: 'progress', playOrder: 3 } });
      assert.deepEqual(changes(step(ws, 'c')), { c: { status: 'done' } });
    });

    it('Eingereihtes Offenes wird Bereit und bleibt in der Reihe', () => {
      const ws = new Builder()
        .project('p')
        .milestone('m', 'p', { status: 'progress' })
        .task('x', 'p', { milestoneId: 'm', status: 'open', upNext: true })
        .build();
      const l = spurLayout(ws, [ws.milestone('m')!], [], all);
      assert.deepEqual(ids(l.queue), ['x']);
      assert.deepEqual(changes(spurStep(ws, l, ws.task('x')!, 1)), { x: { status: 'ready' } });
      assert.deepEqual(changes(spurStep(ws, l, ws.task('x')!, -1)), { x: { upNext: false } });
    });

    it('zurück und an den Enden Schluss (T3)', () => {
      const ws = setup();
      assert.deepEqual(changes(step(ws, 'k2', -1)), { k2: { upNext: false } });
      assert.deepEqual(changes(step(ws, 'r', -1)), { r: { status: 'open' } });
      assert.deepEqual(changes(step(ws, 'c', -1)), { bug: { playOrder: 4 }, k4: { playOrder: 3 }, c: { upNext: true, status: 'ready', playOrder: 5 } });
      assert.equal(step(ws, 'a', -1), 'same');
      assert.equal(step(ws, 'k1'), 'same');
      assert.deepEqual(changes(step(ws, 'k1', -1)), { c: { playOrder: 2 }, k1: { status: 'progress', playOrder: 3 } });
    });

    it('aus Blockiert erst auf Offen (B1); offene Fragen halten nichts auf', () => {
      const ws = setup();
      assert.deepEqual(changes(step(ws, 'u')), { u: { status: 'ready' } });
      assert.deepEqual(changes(step(ws, 'b', -1)), { b: { status: 'open' } });
    });

    it('die Sperren gelten auch für die Leertaste (W3)', () => {
      const ws = new Builder()
        .project('p')
        .milestone('m', 'p', { status: 'progress' })
        .task('vor', 'p', { milestoneId: 'm', status: 'open' })
        .task('kette', 'p', { milestoneId: 'm', status: 'ready', upNext: true, deps: ['vor'] })
        .task('liste', 'p', { milestoneId: 'm', status: 'progress', desc: '- [ ] offen' })
        .build();
      const l = spurLayout(ws, [ws.milestone('m')!], [], all);
      for (const id of ['kette', 'liste']) {
        const r = spurStep(ws, l, ws.task(id)!, 1);
        assert.ok(typeof r === 'object' && 'refusal' in r, id);
      }
    });

    it('Stapel: nur abschließen, wenn alles darunter erledigt ist (T5, B5)', () => {
      const ws = setup();
      assert.deepEqual(step(ws, 'stapel'), { refusal: STACK_STAYS });
      assert.deepEqual(changes(step(ws, 'fertig')), { fertig: { status: 'done' } });
      assert.deepEqual(step(ws, 'fertig', -1), { refusal: STACK_STAYS });
      const offen = new Builder()
        .project('p')
        .milestone('m', 'p', { status: 'progress' })
        .task('s', 'p', { milestoneId: 'm', status: 'ready', desc: '- [ ] Kriterium' })
        .task('k', 'p', { milestoneId: 'm', parentId: 's', status: 'done' })
        .build();
      const r = spurStep(offen, spurLayout(offen, [offen.milestone('m')!], [], all), offen.task('s')!, 1);
      assert.ok(typeof r === 'object' && 'refusal' in r && r.refusal !== STACK_STAYS);
    });
  });
});
