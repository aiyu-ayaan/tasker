import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CHIP_PREP, CHIP_SIDE, chipRows, outline, withFolds, type OutlineRow } from './outline.js';
import { FAM_COLORS, familyColors } from './family.js';
import { releaseStats, releaseStatus } from './release.js';
import { Builder } from './testing.js';

/** Die Stapelliste (mockups/tabelle/VERHALTEN.md): Filter-Chips, Falten, Familienfarben. */

const build = () =>
  new Builder()
    .project('p')
    .group('side', 'p', 'Nebenquests', 'sidequest')
    .group('g1', 'p', 'Ideen')
    .milestone('m1', 'p', { planned: true, status: 'progress' })
    .milestone('m2', 'p', { planned: true })
    .milestone('d1', 'p', { planned: false })
    .task('a', 'p', { milestoneId: 'm1' })
    .task('a1', 'p', { parentId: 'a', status: 'done' })
    .task('a2', 'p', { parentId: 'a', status: 'done' })
    .task('b', 'p', { milestoneId: 'm1' })
    .task('b1', 'p', { parentId: 'b' })
    .task('c', 'p', { milestoneId: 'm2' })
    .task('c1', 'p', { parentId: 'c' })
    .task('d', 'p', { milestoneId: 'd1' })
    .task('s', 'p', { groupId: 'side', status: 'ready' })
    .task('s1', 'p', { parentId: 's' })
    .task('i', 'p', { groupId: 'g1' })
    .task('u', 'p')
    .build();

const ids = (rows: OutlineRow[]): string[] => rows.map((r) => r.id);

describe('Stapelliste', () => {
  it('Chips zeigen nur die gewählten Fächer, leere Überschriften fallen weg (F4, F5)', () => {
    const ws = build();
    const rows = outline(ws, { view: 'plan', projectIds: ['p'], collapsed: {} });
    assert.deepEqual(chipRows(rows, new Set()), rows);
    assert.deepEqual(ids(chipRows(rows, new Set(['g1']))), ['sec:ideas:p', 'g1', 'i']);
    assert.deepEqual(ids(chipRows(rows, new Set([CHIP_SIDE]))), ['sec:sidequests:p', 's', 's1']);
    assert.deepEqual(ids(chipRows(rows, new Set([CHIP_PREP]))), ['sec:drafts:p', 'd1', 'd']);
    // Der Chip eines Releases nimmt seinen Kopf und alles darunter.
    assert.deepEqual(ids(chipRows(rows, new Set(['plan:p']))), [
      'sec:releases:p', 'plan:p', 'm1', 'a', 'a1', 'a2', 'b', 'b1', 'm2', 'c', 'c1',
    ]);
  });

  it('erledigte Stapel stehen gefaltet, vorbereitete Milestones zu – bis man klappt (S6, S7, M7)', () => {
    const ws = build();
    const folds = withFolds(ws, {});
    assert.equal(folds['a'], true);
    assert.equal(folds['b'], undefined);
    assert.equal(folds['d1'], true);
    assert.equal(folds['m1'], undefined);
    // Wer aufgeklappt hat, findet es offen.
    assert.equal(withFolds(ws, { a: false, d1: false })['a'], false);
    assert.equal(withFolds(ws, { a: false, d1: false })['d1'], false);
    const plan = ids(outline(ws, { view: 'plan', projectIds: ['p'], collapsed: folds }));
    assert.deepEqual(plan.slice(0, plan.indexOf('sec:drafts:p')), [
      'sec:releases:p', 'plan:p', 'm1', 'a', 'b', 'b1', 'm2', 'c', 'c1',
    ]);
    // Der vorbereitete Milestone steht zu – ohne seine Aufgabe.
    assert.ok(plan.includes('d1') && !plan.includes('d'));
  });

  it('Familienfarben: erst aktive Milestones und Nebenquests, danach Plan, Entwürfe, Unsortiert, Gruppen (W5)', () => {
    const ws = build();
    const fam = familyColors(ws, 'p');
    assert.equal(fam.get('a'), FAM_COLORS[0]);
    assert.equal(fam.get('s'), FAM_COLORS[2]);
    assert.equal(fam.get('c'), FAM_COLORS[3]);
    assert.equal(fam.get('d'), FAM_COLORS[4]);
    assert.equal(fam.get('u'), FAM_COLORS[5]);
    assert.equal(fam.get('i'), FAM_COLORS[6]);
  });
});

describe('Releases im Plan', () => {
  const build = (archived = false) =>
    new Builder()
      .project('p')
      .group('side', 'p', 'Nebenquests', 'sidequest')
      .release('alt', 'p', '0.3', archived ? { archivedAt: '2026-12-01T00:00:00.000Z' } : {})
      .release('neu', 'p', '0.4')
      .milestone('m', 'p', { releaseId: 'neu' })
      .task('mt', 'p', { milestoneId: 'm' })
      // Hineingezogen: zählt mit. Gestempelt: Bonus.
      .task('rein', 'p', { groupId: 'side', releaseId: 'neu' })
      .task('kind', 'p', { parentId: 'rein', status: 'done' })
      .task('stempel', 'p', { groupId: 'side', releasedIn: 'alt', status: 'done' })
      .task('frei', 'p', { groupId: 'side' })
      .build();

  it('das jüngste Release zuoberst, darunter seine Milestones und Aufgaben – nicht mehr in der Gruppe', () => {
    const rows = ids(outline(build(), { view: 'plan', projectIds: ['p'], collapsed: {} }));
    assert.deepEqual(rows.slice(0, rows.indexOf('sec:drafts:p')), [
      'sec:releases:p', 'neu', 'm', 'mt', 'rt:neu', 'rein', 'kind', 'alt', 'rt:alt', 'stempel',
    ]);
    const side = rows.slice(rows.indexOf('sec:sidequests:p'));
    assert.ok(side.includes('frei') && !side.includes('rein') && !side.includes('stempel'));
  });

  it('archiviert fällt das Release weg, das Gestempelte steht wieder in seiner Gruppe', () => {
    const rows = ids(outline(build(true), { view: 'plan', projectIds: ['p'], collapsed: {} }));
    assert.ok(!rows.includes('alt'));
    assert.ok(rows.indexOf('stempel') > rows.indexOf('sec:sidequests:p'));
    // Auf Wunsch steht es da – ohne das Gestempelte.
    const all = ids(outline(build(true), { view: 'plan', projectIds: ['p'], collapsed: {}, archivedReleases: true }));
    assert.ok(all.includes('alt') && !all.includes('rt:alt'));
  });

  it('der Chip eines Releases zeigt auch seine Aufgaben', () => {
    const rows = outline(build(), { view: 'plan', projectIds: ['p'], collapsed: {} });
    assert.deepEqual(ids(chipRows(rows, new Set(['alt']))), ['sec:releases:p', 'alt', 'rt:alt', 'stempel']);
  });

  it('hineingezogene Aufgaben zählen für Fortschritt und „bereit“, gestempelte nicht', () => {
    const ws = build();
    const neu = ws.release('neu')!;
    // mt offen, rein mit einer erledigten Unteraufgabe: 1 von 2.
    assert.deepEqual(releaseStats(ws, neu), { done: 1, total: 2 });
    assert.equal(releaseStatus(ws, neu), 'progress');
    const fertig = new Builder()
      .project('p')
      .release('r', 'p')
      .task('rein', 'p', { releaseId: 'r', status: 'done' })
      .task('bonus', 'p', { releasedIn: 'r' })
      .build();
    assert.equal(releaseStatus(fertig, fertig.release('r')!), 'ready');
    const offen = new Builder().project('p').release('r', 'p').task('rein', 'p', { releaseId: 'r' }).build();
    assert.equal(releaseStatus(offen, offen.release('r')!), 'planned');
  });
});
