import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CHIP_PREP, CHIP_SIDE, chipRows, outline, withFolds, type OutlineRow } from './outline.js';
import { FAM_COLORS, familyColors, spurLayout } from './spur.js';
import { activeMilestones, sidequestRoots } from './play.js';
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
    const rows = outline(ws, { view: 'backlog', projectIds: ['p'], collapsed: {} });
    assert.deepEqual(chipRows(rows, new Set()), rows);
    assert.deepEqual(ids(chipRows(rows, new Set(['g1']))), ['sec:ideas:p', 'g1', 'i']);
    assert.deepEqual(ids(chipRows(rows, new Set([CHIP_SIDE]))), ['sec:sidequests:p', 's', 's1']);
    assert.deepEqual(ids(chipRows(rows, new Set([CHIP_PREP]))), ['sec:drafts:p', 'd1', 'd']);
    const plan = outline(ws, { view: 'plan', projectIds: ['p'], collapsed: {} });
    assert.deepEqual(ids(chipRows(plan, new Set(['m2']))), ['m2', 'c', 'c1']);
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
    const plan = outline(ws, { view: 'plan', projectIds: ['p'], collapsed: folds });
    assert.deepEqual(ids(plan), ['m1', 'a', 'b', 'b1', 'm2', 'c', 'c1']);
  });

  it('Familienfarben zählen wie die Spur, danach Plan, Entwürfe, Unsortiert, Gruppen (W5)', () => {
    const ws = build();
    const fam = familyColors(ws, 'p');
    const spur = spurLayout(ws, activeMilestones(ws, 'p'), sidequestRoots(ws, 'p'), new Set()).famColor;
    for (const [id, color] of spur) assert.equal(fam.get(id), color);
    assert.equal(fam.get('a'), FAM_COLORS[0]);
    assert.equal(fam.get('s'), FAM_COLORS[2]);
    assert.equal(fam.get('c'), FAM_COLORS[3]);
    assert.equal(fam.get('d'), FAM_COLORS[4]);
    assert.equal(fam.get('u'), FAM_COLORS[5]);
    assert.equal(fam.get('i'), FAM_COLORS[6]);
  });
});
