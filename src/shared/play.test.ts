import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { activeMilestones, doneRefusal, notReady, playRefusal, workNow } from './play.js';
import { Builder } from './testing.js';

const ids = (list: { id: string }[]): string[] => list.map((x) => x.id);

describe('Was dran ist', () => {
  it('aktiv sind alle Milestones auf In Progress, in der Reihenfolge des Plans', () => {
    const ws = new Builder()
      .project('p')
      .project('q')
      .milestone('m1', 'p', { planned: true, qorder: 2, status: 'progress' })
      .milestone('m2', 'p', { planned: true, qorder: 1, status: 'progress' })
      .milestone('m3', 'p', { status: 'progress' })
      .milestone('m4', 'p', { planned: true, qorder: 0 })
      .milestone('m5', 'q', { status: 'progress' })
      .milestone('m6', 'p', { status: 'progress', archivedAt: '2026-01-01T00:00:00Z' })
      .build();
    assert.deepEqual(ids(activeMilestones(ws, 'p')), ['m2', 'm1', 'm3']);
  });

  it('gesperrte, nicht bereite und Stapel dürfen nicht ins Spiel', () => {
    const ws = new Builder()
      .project('p')
      .task('a', 'p', { status: 'ready' })
      .task('b', 'p', { status: 'ready', deps: ['a'] })
      .task('roh', 'p')
      .task('stapel', 'p', { status: 'ready' })
      .task('kind', 'p', { parentId: 'stapel', status: 'ready' })
      .build();
    assert.equal(playRefusal(ws, ws.task('a')!), null);
    assert.ok(playRefusal(ws, ws.task('b')!));
    assert.ok(playRefusal(ws, ws.task('roh')!));
    assert.ok(playRefusal(ws, ws.task('stapel')!));
  });

  it('ein bereiter Stapel mit einer offenen Unteraufgabe ist noch nicht bereit', () => {
    const ws = new Builder()
      .project('p')
      .task('halb', 'p', { status: 'ready' })
      .task('k1', 'p', { parentId: 'halb', status: 'ready' })
      .task('k2', 'p', { parentId: 'halb' })
      .task('ganz', 'p', { status: 'ready' })
      .task('k3', 'p', { parentId: 'ganz', status: 'ready' })
      .build();
    assert.ok(notReady(ws, ws.task('halb')!));
    assert.ok(!notReady(ws, ws.task('ganz')!));
  });

  it('ein Stapel darf erst auf den Erledigt-Stapel, wenn alles darunter erledigt ist', () => {
    const ws = new Builder()
      .project('p')
      .task('offen', 'p')
      .task('k1', 'p', { parentId: 'offen', status: 'done' })
      .task('k2', 'p', { parentId: 'offen' })
      .task('fertig', 'p')
      .task('k3', 'p', { parentId: 'fertig', status: 'done' })
      .task('liste', 'p', { desc: '- [x] eins\n- [ ] zwei' })
      .build();
    assert.ok(doneRefusal(ws, ws.task('offen')!));
    assert.equal(doneRefusal(ws, ws.task('fertig')!), null);
    assert.ok(doneRefusal(ws, ws.task('liste')!));
  });
});

describe('What the overview shows', () => {
  it('lists work in progress, then what can be started, in the order of the plan', () => {
    const ws = new Builder()
      .project('p')
      .project('q')
      .milestone('later', 'p', { planned: true, qorder: 0 })
      .milestone('active', 'p', { planned: true, qorder: 1, status: 'progress' })
      .task('loose', 'p')
      .task('l1', 'p', { milestoneId: 'later' })
      .task('a1', 'p', { milestoneId: 'active' })
      .task('a2', 'p', { milestoneId: 'active', prio: 1 })
      .task('ready', 'p', { milestoneId: 'later', status: 'ready' })
      .task('doing', 'p', { milestoneId: 'active', status: 'progress' })
      .task('waits', 'p', { milestoneId: 'active', status: 'ready', deps: ['doing'] })
      .task('done', 'p', { status: 'done' })
      .task('stack', 'p', { status: 'progress' })
      .task('kid', 'p', { parentId: 'stack' })
      .task('other', 'q', { status: 'ready' })
      .build();
    const { now, next } = workNow(ws, ['p'], 10);
    assert.deepEqual(ids(now), ['doing']);
    assert.deepEqual(ids(next), ['ready', 'a2', 'a1', 'l1', 'loose', 'kid']);
    assert.deepEqual(ids(workNow(ws, ['p'], 2).next), ['ready', 'a2']);
  });
});
