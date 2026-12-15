import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { effectiveCover, effectiveSection, effectiveTags, projectTags } from './inherit.js';
import { Builder } from './testing.js';

describe('Der Abschnitt im Designbuch vererbt nach unten', () => {
  const ws = new Builder()
    .project('p1')
    .task('s1', 'p1', { doc: true })
    .task('s2', 'p1', { doc: true })
    .task('t1', 'p1', { sectionId: 's1' })
    .task('t2', 'p1', { parentId: 't1' })
    .task('t3', 'p1', { parentId: 't2', sectionId: 's2' })
    .task('t4', 'p1')
    .build();

  it('eigener Abschnitt, sonst der des nächsten Elternteils', () => {
    assert.equal(effectiveSection(ws, ws.task('t1')!)?.id, 's1');
    assert.equal(effectiveSection(ws, ws.task('t2')!)?.id, 's1');
    assert.equal(effectiveSection(ws, ws.task('t3')!)?.id, 's2');
    assert.equal(effectiveSection(ws, ws.task('t4')!), null);
  });
});

describe('Titelbilder: Projekt → Abschnitt → Markierung → Task → Unteraufgabe', () => {
  const build = (covers: { p?: string; k?: string; s?: string; t1?: string; t2?: string }) => {
    const b = new Builder()
      .project('p1')
      .mark('k1')
      .task('s1', 'p1', { doc: true, coverImageId: covers.s ?? null })
      .task('t1', 'p1', { markId: 'k1', sectionId: 's1', coverImageId: covers.t1 ?? null })
      .task('t2', 'p1', { parentId: 't1', coverImageId: covers.t2 ?? null })
      .task('t3', 'p1', { parentId: 't2' })
      .task('t4', 'p1');
    const raw = b.raw();
    raw.projects[0]!.coverImageId = covers.p ?? null;
    raw.marks[0]!.coverImageId = covers.k ?? null;
    return b.build();
  };
  const cover = (ws: ReturnType<typeof build>, id: string) => {
    const e = effectiveCover(ws, ws.task(id)!);
    return e && [e.imageId, e.from.kind];
  };

  it('ohne irgendein Bild gibt es keins', () => {
    assert.equal(cover(build({}), 't3'), null);
  });

  it('das Projekt ist die letzte Vorgabe – auch für Aufgaben ohne Markierung und Abschnitt', () => {
    const ws = build({ p: 'bp' });
    assert.deepEqual(cover(ws, 't3'), ['bp', 'project']);
    assert.deepEqual(cover(ws, 't4'), ['bp', 'project']);
  });

  it('der Abschnitt sticht das Projekt, auch geerbt', () => {
    assert.deepEqual(cover(build({ p: 'bp', s: 'bs' }), 't3'), ['bs', 'section']);
  });

  it('die Markierung sticht den Abschnitt', () => {
    assert.deepEqual(cover(build({ p: 'bp', k: 'bk', s: 'bs' }), 't3'), ['bk', 'mark']);
  });

  it('ein Task sticht jede Vorgabe, der nächste Vorfahr gewinnt', () => {
    assert.deepEqual(cover(build({ p: 'bp', k: 'bk', s: 'bs', t1: 'b1' }), 't3'), ['b1', 'task']);
    assert.deepEqual(cover(build({ s: 'bs', t1: 'b1', t2: 'b2' }), 't3'), ['b2', 'task']);
    assert.deepEqual(cover(build({ s: 'bs', t1: 'b1', t2: 'b2' }), 't1'), ['b1', 'task']);
  });
});

describe('Labels vererben nach oben', () => {
  const ws = new Builder()
    .project('p1')
    .task('t1', 'p1', { tags: ['code'] })
    .task('t2', 'p1', { parentId: 't1', tags: ['ui'] })
    .task('t3', 'p1', { parentId: 't2', tags: ['ui', 'audio'] })
    .build();

  it('der Elternteil zeigt eigene und geerbte Labels', () => {
    const e = effectiveTags(ws, ws.task('t1')!);
    assert.deepEqual(e.own, ['code']);
    assert.deepEqual(e.tags, ['code', 'ui', 'audio']);
  });

  it('jedes geerbte Label kennt seine Herkunft', () => {
    const e = effectiveTags(ws, ws.task('t1')!);
    assert.deepEqual(
      e.extra.map((x) => [x.tag, x.from.id]),
      [
        ['ui', 't2'],
        ['audio', 't3'],
      ],
    );
  });

  it('Labels wandern nicht nach unten', () => {
    assert.deepEqual(effectiveTags(ws, ws.task('t3')!).tags, ['ui', 'audio']);
  });

  it('doppelte Labels erscheinen nur einmal', () => {
    const e = effectiveTags(ws, ws.task('t2')!);
    assert.deepEqual(e.tags, ['ui', 'audio']);
  });

  it('archivierte Unteraufgaben vererben nichts', () => {
    const ws2 = new Builder()
      .project('p1')
      .task('t1', 'p1', { tags: ['code'] })
      .task('t2', 'p1', { parentId: 't1', tags: ['weg'], archivedAt: '2026-01-01T00:00:00Z' })
      .build();
    assert.deepEqual(effectiveTags(ws2, ws2.task('t1')!).tags, ['code']);
  });
});

describe('Label-Vorschläge', () => {
  const ws = new Builder()
    .project('p1')
    .project('p2')
    .task('t1', 'p1', { tags: ['ui', 'code'] })
    .task('t2', 'p1', { tags: ['code'] })
    .task('t3', 'p2', { tags: ['garten'] })
    .build();

  it('nur die Labels des eigenen Projekts, sortiert und einmal', () => {
    assert.deepEqual(projectTags(ws, ['p1']), ['code', 'ui']);
  });

  it('bei mehreren Projekten deren Labels zusammen', () => {
    assert.deepEqual(projectTags(ws, ['p1', 'p2']), ['code', 'garten', 'ui']);
  });
});

describe('Titelbilder: Unterabschnitte erben das Bild ihres Abschnitts', () => {
  // §5 und §5.3 haben ein Bild, §5.1 nicht.
  const b = new Builder()
    .project('p1')
    .task('s5', 'p1', { doc: true, coverImageId: 'b5' })
    .task('s51', 'p1', { doc: true, parentId: 's5' })
    .task('s53', 'p1', { doc: true, parentId: 's5', coverImageId: 'b53' })
    .task('s6', 'p1', { doc: true })
    .task('b', 'p1', { sectionId: 's5' })
    .task('c', 'p1', { sectionId: 's51' })
    .task('d', 'p1', { sectionId: 's53' })
    .task('e', 'p1', { sectionId: 's6' })
    .task('f', 'p1', { parentId: 'd' })
    .task('g', 'p1', { sectionId: 's53', coverImageId: 'bg' });
  b.raw().projects[0]!.coverImageId = 'bp';
  const ws = b.build();
  const cover = (id: string) => {
    const e = effectiveCover(ws, ws.task(id)!);
    return e && [e.imageId, e.from.kind];
  };

  it('§5 gibt sein Bild, auch an Aufgaben in §5.1', () => {
    assert.deepEqual(cover('b'), ['b5', 'section']);
    assert.deepEqual(cover('c'), ['b5', 'section']);
  });

  it('§5.3 hat ein eigenes und das gewinnt – auch für Unteraufgaben', () => {
    assert.deepEqual(cover('d'), ['b53', 'section']);
    assert.deepEqual(cover('f'), ['b53', 'section']);
  });

  it('ein Abschnitt ohne Bild fällt aufs Projekt zurück', () => {
    assert.deepEqual(cover('e'), ['bp', 'project']);
  });

  it('das eigene Bild des Tasks sticht den Abschnitt', () => {
    assert.deepEqual(cover('g'), ['bg', 'task']);
  });
});
