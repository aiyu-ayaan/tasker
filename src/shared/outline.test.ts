import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  container,
  doneCandidates,
  doneInContainer,
  outline,
  siblings,
  unsortedTasks,
  type OutlineRow,
} from './outline.js';
import { Builder } from './testing.js';

/**
 * Der Plan zeigt Releases, vorbereitete Milestones und „Ideen & Tasks“ – smarte
 * Gruppen gibt es nicht. Hier wird geprüft, dass die Zeilenfolge genau das ergibt – sie ist auch die
 * Grundlage der Tastatur.
 */

const kinds = (rows: OutlineRow[]): string[] =>
  rows.map((r) => (r.type === 'task' ? `task:${r.id}` : `${r.type}:${r.id}`));

const titles = (rows: OutlineRow[]): string[] =>
  rows.filter((r) => r.type === 'group').map((r) => r.title);

const build = () =>
  new Builder()
    .project('p')
    .mark('k1', '🐛', 'Bug')
    .mark('k2', '💡', 'Idee')
    .group('g1', 'p', 'Nice to have')
    .milestone('m-plan', 'p', { planned: true })
    .milestone('m-draft', 'p', { planned: false })
    .task('t-plan', 'p', { milestoneId: 'm-plan' })
    .task('t-draft', 'p', { milestoneId: 'm-draft' })
    .task('t-grp', 'p', { groupId: 'g1', markId: 'k1' })
    .task('t-lose', 'p')
    // Markiert: bleibt trotzdem unter „Unsortiert“.
    .task('t-bug', 'p', { markId: 'k1' })
    // Bereit ändert am Ort nichts.
    .task('r-bug', 'p', { status: 'ready', markId: 'k1' })
    .build();

const backlog = (ws: ReturnType<typeof build>, collapsed: Record<string, boolean> = {}) =>
  outline(ws, { view: 'plan', projectIds: ['p'], collapsed });

describe('Plan-Aufbau', () => {
  it('teilt in Abschnitte und zeigt jede Gruppe genau einmal', () => {
    const rows = backlog(build());
    assert.deepEqual(
      rows.filter((r) => r.type === 'section').map((r) => r.title),
      ['Releases', 'Vorbereitete Milestones', 'Ideen & Tasks'],
    );
    assert.deepEqual(titles(rows), ['Unsortiert', 'Nice to have']);
  });

  it('zeigt eingeplante Milestones unter ihrem Release, vorbereitete darunter', () => {
    const rows = backlog(build());
    assert.deepEqual(kinds(rows).slice(0, 4), [
      'section:sec:releases:p',
      'release:plan:p',
      'milestone:m-plan',
      'task:t-plan',
    ]);
    const drafts = kinds(rows).indexOf('section:sec:drafts:p');
    assert.ok(kinds(rows).indexOf('milestone:m-draft') > drafts);
    assert.ok(kinds(rows).indexOf('milestone:m-plan') < drafts);
  });

  it('zeigt lose Aufgaben unter Unsortiert – markierte und bereite ebenso', () => {
    const rows = backlog(build());
    const at = (title: string): number => rows.findIndex((r) => r.type === 'group' && r.title === title);
    const taskAt = (id: string): number => rows.findIndex((r) => r.id === id);

    for (const id of ['t-lose', 't-bug', 'r-bug']) {
      assert.ok(taskAt(id) > at('Unsortiert') && taskAt(id) < at('Nice to have'), id);
    }
    // Eine markierte Aufgabe in einer eigenen Gruppe bleibt dort.
    assert.ok(taskAt('t-grp') > at('Nice to have'));
  });

  it('lässt den Inhalt einer zugeklappten Gruppe samt Platzhalter weg', () => {
    const rows = backlog(build(), { 'unsorted:p': true });
    assert.ok(!kinds(rows).includes('task:t-lose'));
    assert.equal(rows.filter((r) => r.type === 'empty').length, 0);
  });

  it('blendet beim Filtern leere Gruppen und Platzhalter aus', () => {
    const rows = outline(build(), { view: 'plan', projectIds: ['p'], collapsed: {}, filter: { markId: 'k1' } });
    assert.deepEqual(titles(rows), ['Unsortiert', 'Nice to have']);
    assert.equal(rows.filter((r) => r.type === 'empty').length, 0);
  });

  it('filtert nach dem eigenen Status – die Eltern-Aufgabe bleibt als Pfad stehen', () => {
    const ws = new Builder()
      .project('p')
      .task('roh', 'p')
      .task('fertig', 'p', { status: 'ready' })
      .task('eltern', 'p')
      .task('kind', 'p', { parentId: 'eltern', status: 'ready' })
      .build();
    const rows = outline(ws, { view: 'plan', projectIds: ['p'], collapsed: {}, filter: { status: 'ready' } });
    assert.deepEqual(
      rows.filter((r) => r.type === 'task').map((r) => r.id),
      ['fertig', 'eltern', 'kind'],
    );
  });
});

describe('Behälter loser Aufgaben', () => {
  it('fasst alle losen Wurzeln unter Unsortiert zusammen', () => {
    const ws = build();
    assert.deepEqual(unsortedTasks(ws, 'p').map((t) => t.id), ['t-lose', 't-bug', 'r-bug']);
    assert.deepEqual(siblings(ws, ws.task('r-bug')!).map((t) => t.id), ['t-lose', 't-bug', 'r-bug']);
  });

  it('beschreibt den Platz so, wie Anlegen und Verschieben ihn erwarten', () => {
    const ws = build();
    assert.deepEqual(container(ws.task('r-bug')!), { parentId: null, milestoneId: null, groupId: null });
    assert.deepEqual(container(ws.task('t-grp')!), { parentId: null, milestoneId: null, groupId: 'g1' });
  });
});

describe('Erledigte archivieren', () => {
  const ws = () =>
    new Builder()
      .project('p')
      .milestone('fertig', 'p', { planned: true, status: 'done' })
      .milestone('laeuft', 'p', { planned: true })
      .milestone('entwurf', 'p', { planned: false, status: 'done' })
      .task('imFertigen', 'p', { milestoneId: 'fertig', status: 'done' })
      .task('imLaufenden', 'p', { milestoneId: 'laeuft', status: 'done' })
      .task('offen', 'p', { milestoneId: 'laeuft' })
      .task('lose', 'p', { status: 'done' })
      .task('seite', 'p', { doc: true, status: 'done' })
      .build();

  it('nimmt alle erledigten Milestones und das übrige Erledigte – Aufgaben fertiger Milestones gehen mit', () => {
    const found = doneCandidates(ws(), { projectIds: ['p'] });
    assert.deepEqual(found.milestones.map((m) => m.id), ['fertig', 'entwurf']);
    // „imFertigen“ geht mit seinem Milestone mit und zählt nicht doppelt.
    assert.deepEqual(found.tasks.map((t) => t.id), ['imLaufenden', 'lose']);
  });

  it('lässt Dokumentationsseiten in Ruhe', () => {
    const found = doneCandidates(ws(), { projectIds: ['p'] });
    assert.equal(found.tasks.some((t) => t.doc), false);
  });

  it('zählt eine Aufgabe mit, deren Unteraufgaben alle erledigt sind', () => {
    const w = new Builder()
      .project('p')
      .task('eltern', 'p')
      .task('kind', 'p', { parentId: 'eltern', status: 'done' })
      .build();
    const found = doneCandidates(w, { projectIds: ['p'] });
    assert.deepEqual(found.tasks.map((t) => t.id), ['eltern']);
  });

  it('nimmt für einen einzelnen Behälter nur dessen erledigte Wurzeln', () => {
    const w = ws();
    assert.deepEqual(
      doneInContainer(w, 'p', { milestoneId: 'laeuft' }).map((t) => t.id),
      ['imLaufenden'],
    );
    // „Unsortiert“ ist ein eigener Behälter – der Milestone zählt hier nicht mit.
    assert.deepEqual(
      doneInContainer(w, 'p', {}).map((t) => t.id),
      ['lose'],
    );
  });
});
