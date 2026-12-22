import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { indent, numbered, sectionRows } from '../shared/design.js';
import type { Catalog, Pillar, Task } from '../shared/model.js';
import { Workspace } from '../shared/workspace.js';
import { createDbCtx, type DbCtx } from './db.js';
import { flattenSections, sectionLog, setOutline } from './design.js';
import { applySteps, create, loadBootstrap, move, patch, remove, restoreTrash } from './repo.js';

const dir = mkdtempSync(join(tmpdir(), 'tasker-design-'));
const opened: DbCtx[] = [];
after(() => {
  for (const c of opened) c.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

let ctx: DbCtx;
let n = 0;
beforeEach(() => {
  ctx = createDbCtx(join(dir, `d${n++}.db`));
  opened.push(ctx);
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
});

const mkProject = () => create(ctx, 'project', { name: 'Spiel' }) as { id: string };
const mkTask = (o: Record<string, unknown>) => create(ctx, 'task', o) as Task;
const ws = () => new Workspace(loadBootstrap(ctx, 'all'));
const outline = (projectId: string) =>
  numbered(sectionRows(ws(), projectId)).map((r) => `${r.num} ${r.task.title}`);

describe('Designbuch im Server', () => {
  it('ein neuer Abschnitt ist eine Idee; darunter ist alles Abschnitt', () => {
    const p = mkProject();
    const a = mkTask({ projectId: p.id, title: 'Kampf', doc: true });
    const b = mkTask({ projectId: p.id, title: 'Steuerung', parentId: a.id });
    assert.equal(a.maturity, 'idee');
    assert.equal(b.doc, true);
    assert.equal(b.maturity, 'idee');
  });

  it('tiefer als drei Ebenen rückt beim Anlegen hoch, hinter den Rest', () => {
    const p = mkProject();
    const a = mkTask({ projectId: p.id, title: 'A', doc: true });
    const b = mkTask({ projectId: p.id, title: 'B', parentId: a.id });
    const c = mkTask({ projectId: p.id, title: 'C', parentId: b.id });
    mkTask({ projectId: p.id, title: 'D', parentId: c.id });
    assert.deepEqual(outline(p.id), ['1 A', '1.1 B', '1.1.1 C', '1.1.2 D']);
  });

  it('flacht alte, tiefere Doku beim Start ab, in Lesereihenfolge', () => {
    const p = mkProject();
    const a = mkTask({ projectId: p.id, title: 'A', doc: true });
    const b = mkTask({ projectId: p.id, title: 'B', parentId: a.id });
    const c = mkTask({ projectId: p.id, title: 'C', parentId: b.id });
    const e = mkTask({ projectId: p.id, title: 'E', parentId: b.id });
    // So stand es vor dem Designbuch: D unter C, also Ebene 4.
    const d = mkTask({ projectId: p.id, title: 'D' });
    ctx.sqlite.prepare('UPDATE task SET parent_id = ? WHERE id = ?').run(c.id, d.id);
    void e;
    assert.equal(flattenSections(ctx), 1);
    assert.deepEqual(outline(p.id), ['1 A', '1.1 B', '1.1.1 C', '1.1.2 D', '1.1.3 E']);
  });

  it('baut die Gliederung um und nimmt es zurück', () => {
    const p = mkProject();
    const a = mkTask({ projectId: p.id, title: 'A', doc: true });
    const b = mkTask({ projectId: p.id, title: 'B', doc: true });
    const rows = sectionRows(ws(), p.id).map(({ id, level }) => ({ id, level }));
    const moved = indent(rows, b.id)!;
    const { undo } = setOutline(ctx, p.id, moved.rows);
    assert.deepEqual(outline(p.id), ['1 A', '1.1 B']);
    applySteps(ctx, undo);
    assert.deepEqual(outline(p.id), ['1 A', '2 B']);
    void a;
  });

  it('lehnt eine Gliederung ab, die nicht passt', () => {
    const p = mkProject();
    const a = mkTask({ projectId: p.id, title: 'A', doc: true });
    assert.throws(() => setOutline(ctx, p.id, [{ id: a.id, level: 2 }]));
    assert.throws(() => setOutline(ctx, p.id, []));
  });

  it('eine Aufgabe setzt höchstens einen Abschnitt um, nur im eigenen Projekt', () => {
    const p = mkProject();
    const q = mkProject();
    const s = mkTask({ projectId: p.id, title: 'Kampf', doc: true });
    const t = mkTask({ projectId: p.id, title: 'Trefferstopp', sectionId: s.id });
    assert.equal(t.sectionId, s.id);
    assert.throws(() => mkTask({ projectId: q.id, title: 'X', sectionId: s.id }));
    assert.throws(() => patch(ctx, 'task', s.id, s.version, { sectionId: s.id }));
    // Wandert die Aufgabe in ein anderes Projekt, löst sich die Verknüpfung.
    const movedTask = move(ctx, t.id, t.version, { projectId: q.id }) as Task;
    assert.equal(movedTask.sectionId, null);
  });

  it('ein gelöschter Abschnitt nimmt seine Aufgaben mit zurück, wenn er wiederkommt', () => {
    const p = mkProject();
    const s = mkTask({ projectId: p.id, title: 'Kampf', doc: true });
    const t = mkTask({ projectId: p.id, title: 'Trefferstopp', sectionId: s.id });
    const { trashId } = remove(ctx, 'task', s.id);
    assert.equal(ws().task(t.id)?.sectionId, null);
    restoreTrash(ctx, trashId);
    assert.equal(ws().task(t.id)?.sectionId, s.id);
  });

  it('Säulen: nur aus dem eigenen Projekt, gelöscht und wiederhergestellt samt Zuordnung', () => {
    const p = mkProject();
    const q = mkProject();
    const pa = create(ctx, 'pillar', { projectId: p.id, name: 'Die Menge ist das Spiel' }) as Pillar;
    const pb = create(ctx, 'pillar', { projectId: q.id, name: 'Fremd' }) as Pillar;
    const s = mkTask({ projectId: p.id, title: 'Kampf', doc: true, pillars: [pa.id, pb.id] });
    assert.deepEqual(s.pillars, [pa.id]);
    const { trashId } = remove(ctx, 'pillar', pa.id);
    assert.deepEqual(ws().task(s.id)?.pillars, []);
    restoreTrash(ctx, trashId);
    assert.deepEqual(ws().task(s.id)?.pillars, [pa.id]);
  });

  it('Glossar und Kataloge kommen im Startpaket mit', () => {
    const p = mkProject();
    create(ctx, 'term', { projectId: p.id, term: 'Jubel', desc: 'Leiste' });
    const cat = create(ctx, 'catalog', {
      projectId: p.id,
      name: 'Gegner',
      columns: [{ id: 'name', name: 'Name', type: 'text' }],
      rows: [{ id: 'r1', cells: { name: 'Clown' } }],
    }) as Catalog;
    assert.deepEqual(cat.rows, [{ id: 'r1', cells: { name: 'Clown' } }]);
    const boot = loadBootstrap(ctx, 'all');
    assert.equal(boot.terms[0]?.term, 'Jubel');
    assert.equal(boot.catalogs[0]?.name, 'Gegner');
  });

  it('merkt sich Änderungen am Abschnitt, kurz hintereinander als ein Eintrag', () => {
    const p = mkProject();
    let s = mkTask({ projectId: p.id, title: 'Kampf', doc: true, desc: 'alt' });
    s = patch(ctx, 'task', s.id, s.version, { desc: 'neu' }) as Task;
    s = patch(ctx, 'task', s.id, s.version, { desc: 'neuer' }) as Task;
    s = patch(ctx, 'task', s.id, s.version, { maturity: 'fest' }) as Task;
    const log = sectionLog(ctx, s.id, null);
    assert.deepEqual(
      log.map((l) => [l.kind, l.before, l.after]),
      [
        ['maturity', 'idee', 'fest'],
        ['desc', 'alt', 'neuer'],
      ],
    );
    // Normale Aufgaben bekommen keinen Verlauf.
    const t = mkTask({ projectId: p.id, title: 'T' });
    patch(ctx, 'task', t.id, t.version, { desc: 'x' });
    assert.deepEqual(sectionLog(ctx, t.id, null), []);
  });
});
