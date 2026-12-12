import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { implicitStatus, implicitWhy, ownStatus, parentStatusAfter } from './parentStatus.js';
import { Builder } from './testing.js';
import type { Task } from './model.js';

describe('Status der Eltern-Aufgabe folgt den Unteraufgaben', () => {
  it('eine Unteraufgabe in Arbeit macht die offene Eltern-Aufgabe „In Progress“', () => {
    assert.equal(parentStatusAfter('open', 'progress', ['progress', 'open']), 'progress');
  });

  it('eine erledigte Unteraufgabe ebenso', () => {
    assert.equal(parentStatusAfter('open', 'done', ['done', 'open']), 'progress');
  });

  it('alle wieder offen: die Eltern-Aufgabe auch', () => {
    assert.equal(parentStatusAfter('progress', 'open', ['open', 'open']), 'open');
    assert.equal(parentStatusAfter('done', 'open', ['open']), 'open');
  });

  it('alle erledigt: die Eltern-Aufgabe bleibt in Arbeit', () => {
    assert.equal(parentStatusAfter('progress', 'done', ['done', 'done']), null);
  });

  it('eine wieder aufgemachte Unteraufgabe zieht die Eltern-Aufgabe aus „Erledigt“', () => {
    assert.equal(parentStatusAfter('done', 'progress', ['progress', 'done']), 'progress');
    assert.equal(parentStatusAfter('done', 'open', ['open', 'done']), 'progress');
  });

  it('eine erledigte Eltern-Aufgabe bleibt es, wenn noch eine Unteraufgabe fertig wird', () => {
    assert.equal(parentStatusAfter('done', 'done', ['done', 'done']), null);
  });

  it('„Blockiert“ bleibt stehen', () => {
    assert.equal(parentStatusAfter('blocked', 'open', ['open']), null);
  });

  it('„Bereit“ zählt wie Offen als noch nicht angefangen', () => {
    assert.equal(parentStatusAfter('ready', 'progress', ['progress', 'open']), 'progress');
    // Ein offenes Kind ändert am bereiten Elternteil nichts – das zeigt die Anzeige.
    assert.equal(parentStatusAfter('ready', 'open', ['open', 'ready']), null);
    assert.equal(parentStatusAfter('open', 'ready', ['ready', 'ready']), null);
  });

  it('fällt alles zurück, ist die Eltern-Aufgabe bereit, wenn alle Kinder es sind', () => {
    assert.equal(parentStatusAfter('progress', 'ready', ['ready', 'ready']), 'ready');
    assert.equal(parentStatusAfter('progress', 'ready', ['ready', 'open']), 'open');
    assert.equal(parentStatusAfter('done', 'ready', ['ready']), 'ready');
  });
});

describe('Status, den ein Task von seinen Unteraufgaben erbt', () => {
  const build = (parent: Partial<Task>, ...kids: Partial<Task>[]) => {
    const b = new Builder().project('p1').task('t', 'p1', parent);
    kids.forEach((k, i) => b.task(`k${i}`, 'p1', { parentId: k.parentId ?? 't', ...k }));
    const ws = b.build();
    return implicitStatus(ws, ws.task('t')!);
  };

  it('eine offene Frage in einer Unteraufgabe macht den offenen Task unklar', () => {
    assert.equal(build({}, { desc: '- ? Wie?' }, {}), 'unclear');
  });

  it('eine eigene offene Frage macht den Task unklar, eine beantwortete nicht', () => {
    assert.equal(build({ desc: 'Text\n\n- ? Wie?' }), 'unclear');
    assert.equal(build({ desc: '- ? Wie?\n  → So.' }), null);
  });

  it('Fragen in erledigten Unteraufgaben zählen nicht', () => {
    assert.equal(build({}, { status: 'done', desc: '- ? Wie?' }), null);
  });

  it('auch tiefer verschachtelt', () => {
    assert.equal(build({}, {}, { parentId: 'k0', status: 'blocked' }), 'blocked');
  });

  it('blockiert gewinnt vor unklar', () => {
    assert.equal(build({}, { desc: '- ? Wie?' }, { status: 'blocked' }), 'blocked');
    assert.equal(build({ desc: '- ? Wie?' }, { status: 'blocked' }), 'blocked');
  });

  it('gilt auch für einen Task in Arbeit', () => {
    assert.equal(build({ status: 'progress' }, { desc: '- ? Wie?' }), 'unclear');
    assert.equal(build({ status: 'progress', desc: '- ? Wie?' }), 'unclear');
  });

  it('erledigte und blockierte Tasks behalten ihren eigenen Status', () => {
    assert.equal(build({ status: 'done' }, { status: 'blocked' }), null);
    assert.equal(build({ status: 'done', desc: '- ? Wie?' }), null);
    assert.equal(build({ status: 'blocked' }, { desc: '- ? Wie?' }), null);
  });

  it('archivierte Unteraufgaben zählen nicht', () => {
    assert.equal(build({}, { status: 'blocked', archivedAt: '2026-01-01T00:00:00Z' }), null);
  });

  it('ein offener Task, unter dem gearbeitet wird, erscheint in Arbeit', () => {
    assert.equal(build({}, { status: 'progress' }), 'progress');
    assert.equal(build({ status: 'progress' }, { status: 'progress' }), null);
  });

  it('ein bereiter Task mit einer offenen Unteraufgabe erscheint offen', () => {
    assert.equal(build({ status: 'ready' }, { status: 'ready' }, { parentId: 'k0' }), 'open');
    assert.equal(build({ status: 'ready' }, { status: 'ready' }), null);
    // Unklar gewinnt vor offen.
    assert.equal(build({ status: 'ready' }, {}, { desc: '- ? Wie?' }), 'unclear');
    // Ein offener Task mit offenen Kindern zeigt einfach seinen eigenen Status.
    assert.equal(build({}, {}), null);
  });
});

describe('Gefilterter Status und Begründung', () => {
  const t = (o: Partial<Task>) => {
    const ws = new Builder().project('p1').task('t', 'p1', o).build();
    return ws.task('t')!;
  };

  it('eigene offene Fragen machen den eigenen Status unklar', () => {
    assert.equal(ownStatus(t({ status: 'ready', desc: '- ? Wie?' })), 'unclear');
    assert.equal(ownStatus(t({ status: 'ready' })), 'ready');
    assert.equal(ownStatus(t({ status: 'done', desc: '- ? Wie?' })), 'done');
  });

  it('nennt die Zahl der eigenen offenen Fragen', () => {
    assert.equal(implicitWhy(t({ desc: '- ? A\n- ? B' }), 'unclear'), '2 Fragen sind offen');
    assert.equal(implicitWhy(t({ desc: '- ? A' }), 'unclear'), 'eine Frage ist offen');
    assert.equal(implicitWhy(t({}), 'unclear'), 'eine Unteraufgabe hat eine offene Frage');
  });
});
