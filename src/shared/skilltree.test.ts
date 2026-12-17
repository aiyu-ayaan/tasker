import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { linkState, sideHubId, skillStep, skillTree } from './skilltree.js';
import type { Data } from './model.js';
import { Builder } from './testing.js';
import { Workspace } from './workspace.js';

const ids = (list: { id: string }[]): string[] => list.map((x) => x.id);

const ARCH = '2026-01-01T00:00:00Z';

/**
 * Wie der Server lädt: Archiviertes – und was darunter verdeckt ist – steht nicht
 * im aktiven Bestand, sondern kommt getrennt mit (`archivedTasks`).
 */
function loaded(b: Builder, hidden: string[] = []): Workspace {
  const d: Data = b.raw();
  const away = (t: Data['tasks'][number]): boolean => !!t.archivedAt || hidden.includes(t.id);
  return new Workspace({ ...d, tasks: d.tasks.filter((t) => !away(t)), archivedTasks: d.tasks.filter(away) });
}

describe('Skill Tree', () => {
  it('zeigt die aktiven Milestones mit ihren Aufgaben und was von woanders gebraucht wird', () => {
    const ws = new Builder()
      .project('p')
      .milestone('m', 'p', { status: 'progress' })
      .milestone('ruhig', 'p')
      .task('a', 'p', { milestoneId: 'm' })
      .task('a1', 'p', { parentId: 'a' })
      .task('b', 'p', { milestoneId: 'm', deps: ['fremd'] })
      .task('fremd', 'p', { milestoneId: 'ruhig' })
      .task('daneben', 'p', { milestoneId: 'ruhig' })
      .task('doku', 'p', { milestoneId: 'm', doc: true })
      .task('weg', 'p', { milestoneId: 'm', archivedAt: '2026-01-01T00:00:00Z' })
      .build();
    const tree = skillTree(ws, 'p');
    assert.deepEqual(ids(tree.items), ['m', 'a', 'a1', 'b', 'fremd']);
    assert.deepEqual([...tree.outside], ['fremd']);
  });

  it('gesperrt ist, was auf Unerledigtes wartet – auch über den Eltern-Task oder den Milestone', () => {
    const ws = new Builder()
      .project('p')
      .milestone('vorher', 'p')
      .milestone('m', 'p', { status: 'progress' })
      .milestone('n', 'p', { status: 'progress', deps: ['vorher'] })
      .task('a', 'p', { milestoneId: 'm', status: 'done' })
      .task('b', 'p', { milestoneId: 'm', deps: ['a'] })
      .task('c', 'p', { milestoneId: 'm', deps: ['b'] })
      .task('c1', 'p', { parentId: 'c' })
      .task('d', 'p', { milestoneId: 'm', status: 'progress' })
      .task('e', 'p', { milestoneId: 'n' })
      .build();
    const { state } = skillTree(ws, 'p');
    assert.equal(state.get('a'), 'done');
    assert.equal(state.get('b'), 'open');
    assert.equal(state.get('c'), 'locked');
    assert.equal(state.get('c1'), 'locked');
    assert.equal(state.get('d'), 'progress');
    assert.equal(state.get('n'), 'locked');
    assert.equal(state.get('e'), 'locked');
  });

  it('eine Eltern-Aufgabe wartet auf ihre Unteraufgaben – nicht, weil eine davon läuft', () => {
    const ws = new Builder()
      .project('p')
      .milestone('m', 'p', { status: 'progress' })
      .task('eltern', 'p', { milestoneId: 'm', status: 'ready' })
      .task('k1', 'p', { parentId: 'eltern', status: 'progress' })
      .task('k2', 'p', { parentId: 'eltern', status: 'done' })
      .task('fertig', 'p', { milestoneId: 'm' })
      .task('k3', 'p', { parentId: 'fertig', status: 'done' })
      .task('selbst', 'p', { milestoneId: 'm', status: 'progress' })
      .task('k4', 'p', { parentId: 'selbst' })
      .build();
    const { state } = skillTree(ws, 'p');
    assert.equal(state.get('eltern'), 'waiting');
    assert.equal(state.get('k1'), 'progress');
    assert.equal(state.get('fertig'), 'open');
    assert.equal(state.get('selbst'), 'progress');
  });

  it('Linien: vom Milestone und vom Task nur dort, wo kein anderer Weg hinführt', () => {
    const ws = new Builder()
      .project('p')
      .milestone('m', 'p', { status: 'progress' })
      .task('a', 'p', { milestoneId: 'm' })
      .task('b', 'p', { milestoneId: 'm', deps: ['a'] })
      .task('b1', 'p', { parentId: 'b' })
      .build();
    const { links } = skillTree(ws, 'p');
    assert.deepEqual(
      links.map((l) => `${l.source}>${l.target}${l.implied ? '·' : ''}`),
      ['a>b', 'm>a·', 'b>b1·'],
    );
  });

  it('die Energie fließt erst, wenn der Vorgänger erledigt ist', () => {
    const state = new Map([
      ['a', 'done'],
      ['b', 'open'],
      ['c', 'locked'],
      ['d', 'done'],
      ['x', 'open'],
      ['w', 'waiting'],
    ] as const);
    assert.equal(linkState({ source: 'a', target: 'b' }, state), 'flow');
    assert.equal(linkState({ source: 'a', target: 'c' }, state), 'lit');
    assert.equal(linkState({ source: 'a', target: 'w' }, state), 'lit');
    assert.equal(linkState({ source: 'w', target: 'b', implied: true }, state), 'flow');
    assert.equal(linkState({ source: 'a', target: 'd' }, state), 'charged');
    assert.equal(linkState({ source: 'x', target: 'b' }, state), 'idle');
    assert.equal(linkState({ source: 'x', target: 'b', implied: true }, state), 'flow');
    assert.equal(linkState({ source: 'c', target: 'b', implied: true }, state), 'idle');
  });

  it('Leertaste: Gesperrtes kommt nicht voran, eine Eltern-Aufgabe erst nach ihren Unteraufgaben in Arbeit', () => {
    const ws = new Builder()
      .project('p')
      .task('a', 'p')
      .task('b', 'p', { deps: ['a'] })
      .task('hand', 'p', { status: 'blocked' })
      .task('stapel', 'p', { status: 'ready' })
      .task('k1', 'p', { parentId: 'stapel', status: 'done' })
      .task('k2', 'p', { parentId: 'stapel' })
      .task('fertig', 'p', { status: 'progress' })
      .task('k3', 'p', { parentId: 'fertig', status: 'done' })
      .task('liste', 'p', { status: 'progress', desc: '- [ ] noch was' })
      .task('wartet', 'p', { deps: ['a'] })
      .task('k4', 'p', { parentId: 'wartet' })
      .build();
    assert.deepEqual(skillStep(ws, ws.task('wartet')!, 1), { refusal: 'Noch gesperrt – erst „a“ erledigen' });
    assert.deepEqual(skillStep(ws, ws.task('a')!, 1), { status: 'ready' });
    assert.deepEqual(skillStep(ws, ws.task('a')!, -1), 'same');
    assert.deepEqual(skillStep(ws, ws.task('b')!, 1), { refusal: 'Noch gesperrt – erst „a“ erledigen' });
    assert.deepEqual(skillStep(ws, ws.task('hand')!, 1), { status: 'open' });
    assert.deepEqual(skillStep(ws, ws.task('stapel')!, 1), { refusal: 'Erst die Unteraufgaben – noch 1 offen' });
    assert.deepEqual(skillStep(ws, ws.task('stapel')!, -1), { status: 'open' });
    assert.deepEqual(skillStep(ws, ws.task('fertig')!, 1), { status: 'done' });
    assert.ok('refusal' in (skillStep(ws, ws.task('liste')!, 1) as object));
  });

  it('Nebenquests: ein eigener Ast mit Sternkarte – nur was bereit ist, läuft oder dran war', () => {
    const ws = new Builder()
      .project('p')
      .group('sq', 'p', 'Nebenquests', 'sidequest')
      .milestone('m', 'p', { status: 'progress' })
      .task('a', 'p', { milestoneId: 'm' })
      .task('bereit', 'p', { groupId: 'sq', status: 'ready' })
      .task('stapel', 'p', { groupId: 'sq' })
      .task('s1', 'p', { parentId: 'stapel', status: 'progress' })
      .task('s2', 'p', { parentId: 'stapel' })
      .task('idee', 'p', { groupId: 'sq' })
      .build();
    const hub = sideHubId('sq');
    assert.deepEqual(ids(skillTree(ws, 'p').items), ['m', 'a']);
    const tree = skillTree(ws, 'p', { side: true });
    assert.deepEqual(ids(tree.items), ['m', 'a', hub, 'bereit', 'stapel', 's1', 's2']);
    assert.deepEqual([...tree.side], ['bereit', 'stapel', 's1', 's2']);
    assert.deepEqual(
      tree.links.filter((l) => l.source === hub).map((l) => l.target),
      ['bereit', 'stapel'],
    );
    assert.equal(tree.state.get(hub), 'progress');
    assert.equal(tree.state.get('stapel'), 'waiting');
  });

  it('Archivierte: erledigt Archiviertes bleibt auf Wunsch stehen, samt Abhängigkeiten', () => {
    const ws = loaded(
      new Builder()
        .project('p')
        .milestone('m', 'p', { status: 'progress' })
        .task('a', 'p', { milestoneId: 'm', status: 'done', archivedAt: ARCH })
        .task('b', 'p', { milestoneId: 'm', deps: ['a'] })
        .task('b1', 'p', { parentId: 'b', status: 'done', archivedAt: ARCH })
        .task('b2', 'p', { parentId: 'b' })
        .task('stapel', 'p', { milestoneId: 'm', status: 'done', archivedAt: ARCH })
        .task('k', 'p', { parentId: 'stapel', status: 'done' })
        .task('verworfen', 'p', { milestoneId: 'm', archivedAt: ARCH }),
      ['k'],
    );
    assert.deepEqual(ids(skillTree(ws, 'p').items), ['m', 'b', 'b2']);
    const tree = skillTree(ws, 'p', { archived: true });
    assert.deepEqual(ids(tree.items), ['m', 'a', 'b', 'b1', 'b2', 'stapel', 'k']);
    assert.deepEqual([...tree.archived], ['a', 'b1', 'stapel', 'k']);
    assert.equal(tree.state.get('a'), 'done');
    assert.equal(tree.state.get('k'), 'done');
    assert.ok(tree.links.some((l) => l.source === 'a' && l.target === 'b' && !l.implied));
    assert.ok(tree.links.some((l) => l.source === 'stapel' && l.target === 'k' && l.implied));
  });

  it('Archivierte Nebenquests nur, wenn sie im laufenden Release erledigt wurden', () => {
    const ws = loaded(
      new Builder()
        .project('p')
        .group('sq', 'p', 'Nebenquests', 'sidequest')
        .release('jetzt', 'p')
        .release('alt', 'p')
        .stage('s-alt', 'alt', ARCH)
        .milestone('m', 'p', { status: 'progress' })
        .task('a', 'p', { milestoneId: 'm' })
        .task('neu', 'p', { groupId: 'sq', status: 'done', releasedIn: 'jetzt', archivedAt: ARCH })
        .task('frueher', 'p', { groupId: 'sq', status: 'done', releasedIn: 'alt', archivedAt: ARCH }),
    );
    assert.deepEqual(ids(skillTree(ws, 'p', { side: true }).items), ['m', 'a']);
    const tree = skillTree(ws, 'p', { side: true, archived: true });
    assert.deepEqual(ids(tree.items), ['m', 'a', sideHubId('sq'), 'neu']);
    assert.equal(tree.state.get(sideHubId('sq')), 'done');
  });
});
