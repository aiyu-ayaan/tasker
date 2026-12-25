import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Mark, Milestone, Project, Task } from '../shared/model.js';
import { createDbCtx, type DbCtx } from './db.js';
import {
  GONE_NOTE,
  addFolder,
  adoptAll,
  bigKey,
  deleteFolder,
  folderTree,
  getFolder,
  getImage,
  hashOf,
  moveFolder,
  moveImages,
  imageBytes,
  imageRefs,
  listImages,
  purgeImage,
  putImage,
  smallKey,
  storageKey,
  sweepStore,
  syncImages,
  trashImage,
  untrashImage,
  usage,
} from './images.js';
import { folderStore, useImageStore, type ImageStore } from './imageStore.js';
import { archive, create, expireTrash, loadTrash, move, patch, purgeTrash, remove, restoreTrash } from './repo.js';

const dir = mkdtempSync(join(tmpdir(), 'tasker-bilder-'));
const opened: DbCtx[] = [];

after(() => {
  for (const c of opened) c.sqlite.close();
  rmSync(dir, { recursive: true, force: true });
});

let ctx: DbCtx;
let store: ImageStore;
let root: string;
let n = 0;
/** Das Projekt, in dem `put` ablegt, wenn nichts anderes gesagt ist. */
let P: string;

beforeEach(() => {
  ctx = createDbCtx(join(dir, `b${n}.db`));
  root = join(dir, `ablage${n++}`);
  store = folderStore(root);
  useImageStore(ctx, store);
  opened.push(ctx);
  migrate(ctx.db, { migrationsFolder: 'db/migrations' });
  P = mkProject().id;
});

const mkProject = (name = 'Spiel') => create(ctx, 'project', { name }) as Project;
const mkTask = (o: Record<string, unknown>) => create(ctx, 'task', { projectId: P, ...o }) as Task;
const mkMilestone = (o: Record<string, unknown>) => create(ctx, 'milestone', { projectId: P, ...o }) as Milestone;

const readDesc = (kind: 'task' | 'milestone', id: string): string =>
  (ctx.sqlite.prepare(`SELECT desc FROM ${kind} WHERE id = ?`).get(id) as { desc: string }).desc;

const put = (bytes: string, o: { projectId?: string; name?: string; folderId?: string } = {}) =>
  putImage(ctx, {
    projectId: o.projectId ?? P,
    folderId: o.folderId ?? null,
    name: o.name ?? 'Screenshot',
    mime: 'image/webp',
    width: 100,
    height: 60,
    bytes: Buffer.from(bytes),
    thumb: Buffer.from('klein-' + bytes),
  });

const text = async (id: string, size: 'gross' | 'klein' = 'gross') =>
  (await imageBytes(ctx, id, size))?.bytes.toString() ?? null;

/** Liegt die Datei des Bildes in der Ablage? */
const stored = async (projectId: string, id: string): Promise<boolean> =>
  !!(await store.get(bigKey(storageKey(projectId, id), 'image/webp')));

/** Ein Bild von vor der Trennung der Projekte: ID = reiner Inhalts-Hash. */
const legacy = async (bytes: string, projectId: string | null): Promise<string> => {
  const id = hashOf(Buffer.from(bytes));
  ctx.sqlite
    .prepare(
      `INSERT INTO image (id, project_id, hash, name, mime, width, height, size)
       VALUES (?, ?, ?, 'Alt', 'image/webp', 1, 1, ?)`,
    )
    .run(id, projectId, id, bytes.length);
  if (projectId) {
    const key = storageKey(projectId, id);
    await store.put(bigKey(key, 'image/webp'), Buffer.from(bytes), 'image/webp');
    await store.put(smallKey(key), Buffer.from('klein-' + bytes), 'image/webp');
  }
  return id;
};

describe('Bilder ablegen', () => {
  it('legt ein Bild an, die Bytes liegen in der Ablage', async () => {
    const m = await put('inhalt');
    assert.match(m.id, /^b/);
    assert.equal(m.size, Buffer.from('inhalt').length);
    assert.equal(await text(m.id), 'inhalt');
    assert.equal(await text(m.id, 'klein'), 'klein-inhalt');
    // Im Ordner des Projekts.
    assert.ok(existsSync(join(root, 'projekte', P, 'bilder', `${m.id}.webp`)));
    assert.ok(existsSync(join(root, 'projekte', P, 'bilder', `${m.id}-klein.webp`)));
  });

  it('derselbe Inhalt landet je Projekt nur einmal', async () => {
    const erst = await put('gleich', { name: 'Erster Name' });
    const nochmal = await put('gleich', { name: 'Zweiter Name' });
    assert.equal(nochmal.id, erst.id);
    // Der erste Name bleibt – es ist dieselbe Zeile, nicht eine zweite.
    assert.equal(nochmal.name, 'Erster Name');
    assert.equal(listImages(ctx, 'all').length, 1);
  });

  it('dasselbe Bild in zwei Projekten sind zwei Bilder', async () => {
    const q = mkProject('Anderes');
    const a = await put('gleich');
    const b = await put('gleich', { projectId: q.id });
    assert.notEqual(a.id, b.id);
    assert.equal(b.projectId, q.id);
    assert.ok(await stored(P, a.id));
    assert.ok(await stored(q.id, b.id));
  });

  it('ohne Projekt gibt es kein Bild', async () => {
    await assert.rejects(put('los', { projectId: '' }), /project/);
  });

  it('ein gelöschtes Bild kommt beim erneuten Einfügen zurück', async () => {
    const m = await put('wieder');
    trashImage(ctx, m.id, 'x1');
    assert.ok(getImage(ctx, m.id)?.deletedAt);

    const nochmal = await put('wieder');
    assert.equal(nochmal.deletedAt, null);
    // Und der Eintrag im Papierkorb ist mitgegangen, sonst stünde dort ein Geist.
    const rest = ctx.sqlite
      .prepare("SELECT COUNT(*) AS n FROM trash WHERE kind = 'image'")
      .get() as { n: number };
    assert.equal(rest.n, 0);
  });
});

describe('Verweise im Text', () => {
  it('findet die Bilder in einer Beschreibung', () => {
    const t = 'Vorher ![Eins](/api/bilder/bAAA) und ![Zwei](/api/bilder/bBBB) danach.';
    assert.deepEqual(imageRefs(t), ['bAAA', 'bBBB']);
  });

  it('lässt fremde Adressen in Ruhe', () => {
    assert.deepEqual(imageRefs('![X](https://example.com/bild.png) ![Y](/api/drawings/d1)'), []);
  });
});

describe('Verwendungen nachsehen', () => {
  it('unterscheidet lebend, archiviert und Papierkorb', async () => {
    const bild = await put('geteilt');
    const verweis = `![B](/api/bilder/${bild.id})`;

    const lebt = mkTask({ title: 'Lebt', desc: verweis });
    const alt = mkTask({ title: 'Alt', desc: verweis });
    const weg = mkTask({ title: 'Weg', desc: verweis });
    archive(ctx, 'task', alt.id);
    remove(ctx, 'task', weg.id);

    const u = usage(ctx, 'all').get(bild.id);
    assert.deepEqual(u?.live.map((e) => e.id), [lebt.id]);
    assert.deepEqual(u?.archived.map((e) => e.id), [alt.id]);
    assert.deepEqual(u?.trashed.map((e) => e.id), [weg.id]);
  });

  it('findet auch Milestones', async () => {
    const bild = await put('ms');
    const m = mkMilestone({ title: 'M', desc: `![B](/api/bilder/${bild.id})` });
    const u = usage(ctx, 'all').get(bild.id);
    assert.deepEqual(u?.live, [{ kind: 'milestone', id: m.id, title: 'M' }]);
  });

  it('ein Bild ohne Verweis taucht gar nicht auf', async () => {
    const bild = await put('einsam');
    assert.equal(usage(ctx, 'all').get(bild.id), undefined);
    // Im Bestand steht es trotzdem – die Galerie zeigt es als ungenutzt.
    assert.equal(listImages(ctx, 'all').length, 1);
  });
});

describe('Bilder löschen', () => {
  it('geht über den Papierkorb und ist umkehrbar', async () => {
    const bild = await put('weg damit');
    const meta = trashImage(ctx, bild.id, 'x9');
    assert.ok(meta?.deletedAt);

    const eintrag = ctx.sqlite
      .prepare("SELECT title, kind FROM trash WHERE id = 'x9'")
      .get() as { title: string; kind: string };
    assert.equal(eintrag.kind, 'image');
    assert.equal(eintrag.title, 'Screenshot');
    // Die Bytes liegen noch da – frei wird der Platz erst beim Leeren.
    assert.equal(await text(bild.id), 'weg damit');

    assert.equal(untrashImage(ctx, bild.id), true);
    assert.equal(getImage(ctx, bild.id)?.deletedAt, null);
  });

  it('zweimal löschen legt keinen zweiten Eintrag an', async () => {
    const bild = await put('doppelt');
    assert.ok(trashImage(ctx, bild.id, 'x1'));
    assert.equal(trashImage(ctx, bild.id, 'x2'), null);
  });

  it('endgültig entfernt ist wirklich weg – auch aus der Ablage, nach dem Abgleich', async () => {
    const bild = await put('endgueltig');
    trashImage(ctx, bild.id, 'x1');
    purgeImage(ctx, bild.id);
    assert.equal(getImage(ctx, bild.id), null);
    assert.equal(await text(bild.id), null);
    // Die Datei fällt erst im Abgleich, nicht in der Transaktion.
    assert.ok(await stored(P, bild.id));
    const r = await syncImages(ctx);
    assert.equal(r.deleted, 1);
    assert.equal(await stored(P, bild.id), false);
    assert.equal(await store.get(smallKey(storageKey(P, bild.id))), null);
  });

  it('wird dasselbe Bild vor dem Abgleich neu eingefügt, bleibt die Datei', async () => {
    const bild = await put('zurueck');
    purgeImage(ctx, bild.id);
    const neu = await put('zurueck');
    assert.equal(neu.id, bild.id);
    await syncImages(ctx);
    assert.equal(await text(neu.id), 'zurueck');
  });

  it('steht im Papierkorb und kommt von dort zurück', async () => {
    const bild = await put('ueber den papierkorb');
    trashImage(ctx, bild.id, 'x1');

    const eintrag = loadTrash(ctx, 'all').find((e) => e.id === 'x1');
    assert.equal(eintrag?.kind, 'image');
    assert.equal(eintrag?.imageId, bild.id);
    assert.equal(eintrag?.taskCount, 0, 'ein Bild bringt keine Aufgaben mit');

    restoreTrash(ctx, 'x1');
    assert.equal(getImage(ctx, bild.id)?.deletedAt, null);
    assert.equal(loadTrash(ctx, 'all').length, 0);
  });

  it('beim Leeren fallen die Bytes – und zwar ohne Rückgängig', async () => {
    const bild = await put('faellt weg');
    const t = mkTask({ title: 'Auch weg' });
    trashImage(ctx, bild.id, 'x1');
    remove(ctx, 'task', t.id);

    const ids = loadTrash(ctx, 'all').map((e) => e.id);
    const res = purgeTrash(ctx, ids);
    assert.equal(res.count, 2);
    assert.equal(res.images, 1);
    assert.equal(getImage(ctx, bild.id), null);

    /**
     * Die Aufgabe lässt sich zurückholen, das Bild nicht – seine Bytes sind
     * fort. Deshalb steht sein Eintrag gar nicht erst in der Rückgängig-Liste.
     */
    const zurueck = res.undo[0] as { op: 'unpurge'; rows: { kind: string }[] };
    assert.equal(zurueck.op, 'unpurge');
    assert.deepEqual(zurueck.rows.map((r) => r.kind), ['task']);
  });

  it('hinterlässt in den Beschreibungen einen Hinweis', async () => {
    const bild = await put('verschwindet');
    const verweis = `![Screenshot](/api/bilder/${bild.id})`;
    const t = mkTask({ title: 'Mit Bild', desc: `Oben\n\n${verweis}\n\nUnten` });
    const m = mkMilestone({ title: 'M', desc: verweis });

    // Im Papierkorb ändert sich noch nichts – das Bild ist ja noch da.
    trashImage(ctx, bild.id, 'x1');
    assert.match(readDesc('task', t.id), /!\[Screenshot\]/);

    purgeImage(ctx, bild.id);
    assert.equal(readDesc('task', t.id), `Oben\n\n${GONE_NOTE}\n\nUnten`);
    assert.equal(readDesc('milestone', m.id), GONE_NOTE);
  });

  it('der Hinweis erreicht auch Aufgaben im Papierkorb', async () => {
    const bild = await put('auch dort');
    const t = mkTask({ title: 'Liegt im Papierkorb', desc: `![B](/api/bilder/${bild.id})` });
    remove(ctx, 'task', t.id);
    const eintrag = loadTrash(ctx, 'all')[0] as { id: string };

    purgeImage(ctx, bild.id);

    // Wiederhergestellt steht dort der Hinweis und kein kaputtes Bild.
    restoreTrash(ctx, eintrag.id);
    assert.equal(readDesc('task', t.id), GONE_NOTE);
  });

  it('ein Titelbild zählt als Verwendung und fällt beim Entfernen weg', async () => {
    const bild = await put('titel');
    const t = mkTask({ title: 'Karte' });
    const gesetzt = patch(ctx, 'task', t.id, t.version, { coverImageId: bild.id }) as Task;
    assert.equal(gesetzt.coverImageId, bild.id);
    assert.deepEqual(usage(ctx, 'all').get(bild.id)?.live.map((e) => e.id), [t.id]);

    purgeImage(ctx, bild.id);
    const row = ctx.sqlite
      .prepare('SELECT cover_image_id, version FROM task WHERE id = ?')
      .get(t.id) as { cover_image_id: string | null; version: number };
    assert.equal(row.cover_image_id, null);
    // Die Version zählt hoch, damit ein offener Tab nicht auf altem Stand speichert.
    assert.equal(row.version, gesetzt.version + 1);
  });

  it('Titelbild-Vorgaben an Projekt und Markierung zählen und fallen beim Entfernen weg', async () => {
    const p = ctx.sqlite.prepare('SELECT * FROM project WHERE id = ?').get(P) as { id: string; version: number };
    const k = create(ctx, 'mark', { projectId: P, emoji: '🐞', name: 'Bug' }) as Mark;
    const bild = await put('vorgabe');
    const gp = patch(ctx, 'project', p.id, p.version, { coverImageId: bild.id }) as Project;
    const gk = patch(ctx, 'mark', k.id, k.version, { coverImageId: bild.id }) as Mark;
    assert.deepEqual([gp.coverImageId, gk.coverImageId], [bild.id, bild.id]);
    assert.deepEqual(
      usage(ctx, 'all').get(bild.id)?.live.map((e) => [e.kind, e.title]),
      [
        ['project', 'Spiel'],
        ['mark', '🐞 Bug'],
      ],
    );

    purgeImage(ctx, bild.id);
    for (const [table, vorher] of [
      ['project', gp],
      ['mark', gk],
    ] as const) {
      const row = ctx.sqlite
        .prepare(`SELECT cover_image_id, version FROM ${table} WHERE id = ?`)
        .get(vorher.id) as { cover_image_id: string | null; version: number };
      assert.equal(row.cover_image_id, null, table);
      assert.equal(row.version, vorher.version + 1, table);
    }
  });

  it('a picture that is only an icon counts as used, is copied into its project, and falls away when it is gone', async () => {
    const image = await put('icon');
    const own = ctx.sqlite.prepare('SELECT id, version FROM project WHERE id = ?').get(P) as { id: string; version: number };
    const top = patch(ctx, 'project', own.id, own.version, { iconImageId: image.id, icon: '🌱' }) as Project;
    assert.equal(top.iconImageId, image.id);
    assert.deepEqual(usage(ctx, 'all').get(image.id)?.live.map((e) => [e.kind, e.id]), [['project', P]]);

    const other = mkProject();
    const sub = patch(ctx, 'project', other.id, other.version, { iconImageId: image.id }) as Project;
    assert.notEqual(sub.iconImageId, image.id);
    assert.equal(getImage(ctx, sub.iconImageId!)?.projectId, other.id);
    // A client that does not know the field leaves it alone.
    assert.equal((patch(ctx, 'project', sub.id, sub.version, { name: 'New' }) as Project).iconImageId, sub.iconImageId);

    await syncImages(ctx);
    await sweepStore(ctx, Date.now() + 1e9);
    assert.ok(await imageBytes(ctx, sub.iconImageId!, 'gross'));

    purgeImage(ctx, image.id);
    const row = ctx.sqlite.prepare('SELECT icon, icon_image_id, version FROM project WHERE id = ?').get(P);
    assert.deepEqual(row, { icon: '🌱', icon_image_id: null, version: top.version + 1 });
  });

  it('lässt andere Bilder im selben Text unberührt', async () => {
    const weg = await put('weg');
    const bleibt = await put('bleibt');
    const t = mkTask({
      title: 'Zwei Bilder',
      desc: `![A](/api/bilder/${weg.id}) und ![B](/api/bilder/${bleibt.id})`,
    });

    purgeImage(ctx, weg.id);
    assert.equal(readDesc('task', t.id), `${GONE_NOTE} und ![B](/api/bilder/${bleibt.id})`);
  });

  it('die Frist nimmt ein altes Bild mit', async () => {
    const bild = await put('zu alt');
    trashImage(ctx, bild.id, 'x1');
    ctx.sqlite
      .prepare('UPDATE trash SET deleted_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 90 * 864e5).toISOString(), 'x1');

    assert.equal(expireTrash(ctx), 1);
    assert.equal(getImage(ctx, bild.id), null);
  });
});

describe('Projekte bleiben getrennt', () => {
  it('ein Task, der das Projekt wechselt, nimmt Kopien seiner Bilder mit', async () => {
    const q = mkProject('Anderes');
    const bild = await put('wandert');
    const titel = await put('titelbild');
    const t = mkTask({ title: 'Umzug', desc: `Text ![B](/api/bilder/${bild.id}) Ende` });
    patch(ctx, 'task', t.id, t.version, { coverImageId: titel.id });
    const kind = mkTask({ title: 'Kind', parentId: t.id, desc: `![B](/api/bilder/${bild.id})` });
    const v = (ctx.sqlite.prepare('SELECT version FROM task WHERE id = ?').get(t.id) as { version: number }).version;

    const neu = move(ctx, t.id, v, { projectId: q.id }) as Task;
    const kopie = imageRefs(readDesc('task', t.id))[0] as string;
    assert.notEqual(kopie, bild.id);
    assert.equal(getImage(ctx, kopie)?.projectId, q.id);
    assert.equal(readDesc('task', t.id), `Text ![B](/api/bilder/${kopie}) Ende`);
    // Das Kind zieht mit und zeigt auf dieselbe Kopie.
    assert.equal(readDesc('task', kind.id), `![B](/api/bilder/${kopie})`);
    // Und das Titelbild ebenso.
    assert.equal(getImage(ctx, neu.coverImageId as string)?.projectId, q.id);

    // Das Original bleibt im alten Projekt.
    assert.equal(getImage(ctx, bild.id)?.projectId, P);
    // Die Kopie liefert schon aus, bevor ihre Datei existiert – vom Original.
    assert.equal(await stored(q.id, kopie), false);
    assert.equal(await text(kopie), 'wandert');
    const r = await syncImages(ctx);
    assert.equal(r.copied, 2);
    assert.ok(await stored(q.id, kopie));
    assert.equal(await text(kopie), 'wandert');
  });

  it('zurückgeschoben landet der Text wieder beim Original', async () => {
    const q = mkProject('Anderes');
    const bild = await put('hin und her');
    const t = mkTask({ title: 'Pendel', desc: `![B](/api/bilder/${bild.id})` });
    const hin = move(ctx, t.id, t.version, { projectId: q.id }) as Task;
    move(ctx, t.id, hin.version, { projectId: P });
    assert.equal(readDesc('task', t.id), `![B](/api/bilder/${bild.id})`);
  });

  it('ein eingefügter Verweis auf ein fremdes Bild wird zur Kopie', async () => {
    const q = mkProject('Anderes');
    const fremd = await put('fremd', { projectId: q.id });
    const t = mkTask({ title: 'Hier' });
    patch(ctx, 'task', t.id, t.version, { desc: `![X](/api/bilder/${fremd.id})` });
    const ref = imageRefs(readDesc('task', t.id))[0] as string;
    assert.notEqual(ref, fremd.id);
    assert.equal(getImage(ctx, ref)?.projectId, P);
  });

  it('in der Galerie in ein anderes Projekt gelegt entsteht eine Kopie', async () => {
    const q = mkProject('Anderes');
    const ziel = addFolder(ctx, { id: 'oZiel', projectId: q.id, parentId: null, name: 'Ziel' });
    const bild = await put('galerie');
    assert.deepEqual(moveImages(ctx, [bild.id], ziel.id), { moved: 0, copied: 1 });
    // Original unverändert …
    assert.equal(getImage(ctx, bild.id)?.projectId, P);
    assert.equal(getImage(ctx, bild.id)?.folderId, null);
    // … und die Kopie im Zielordner.
    const kopie = listImages(ctx, 'all').find((b) => b.projectId === q.id);
    assert.equal(kopie?.folderId, ziel.id);
  });

  it('ein Ordner wechselt das Projekt nicht', () => {
    const q = mkProject('Anderes');
    const ziel = addFolder(ctx, { id: 'oZiel', projectId: q.id, parentId: null, name: 'Ziel' });
    const oben = addFolder(ctx, { id: 'oOben', projectId: P, parentId: null, name: 'Oben' });
    assert.throws(() => moveFolder(ctx, oben.id, ziel.id), /project/);
    assert.equal(getFolder(ctx, oben.id)?.parentId, null);
  });

  it('ein gelöschtes Projekt nimmt seine Bilder mit und bringt sie zurück', async () => {
    const q = mkProject('Kurzlebig');
    const bild = await put('projektbild', { projectId: q.id });
    const { trashId } = remove(ctx, 'project', q.id);
    assert.ok(getImage(ctx, bild.id)?.deletedAt);

    restoreTrash(ctx, trashId);
    assert.equal(getImage(ctx, bild.id)?.deletedAt, null);
  });

  it('endgültig gelöscht ist der ganze Projektordner weg', async () => {
    const q = mkProject('Weg');
    const a = await put('eins', { projectId: q.id });
    const b = await put('zwei', { projectId: q.id });
    trashImage(ctx, b.id, 'xEinzeln');
    addFolder(ctx, { id: 'oWeg', projectId: q.id, parentId: null, name: 'Ordner' });
    const bleibt = await put('anderes projekt');
    const { trashId } = remove(ctx, 'project', q.id);

    const res = purgeTrash(ctx, [trashId]);
    assert.equal(res.images, 2);
    // Ohne Rückgängig: die Bilder sind fort.
    assert.deepEqual(res.undo, []);
    assert.equal(getImage(ctx, a.id), null);
    assert.equal(getImage(ctx, b.id), null);
    assert.equal(getFolder(ctx, 'oWeg'), null);
    // Auch der einzelne Eintrag des schon gelöschten Bildes ist weg.
    assert.equal(loadTrash(ctx, 'all').length, 0);

    await syncImages(ctx);
    assert.deepEqual(await store.list(`projekte/${q.id}/`), []);
    assert.ok(await stored(P, bleibt.id));
  });
});

describe('Bilder von vor der Trennung', () => {
  it('ein altes Bild wird beim erneuten Einfügen wiedererkannt', async () => {
    const id = await legacy('schon da', P);
    const m = await put('schon da');
    assert.equal(m.id, id);
  });

  it('Bilder ohne Projekt fallen weg', async () => {
    const id = await legacy('niemandes', null);
    const r = await syncImages(ctx);
    assert.equal(r.orphans, 1);
    assert.equal(getImage(ctx, id), null);
  });

  it('fremd verwendete alte Bilder bekommen beim Start ihre Kopie', async () => {
    const q = mkProject('Anderes');
    const id = await legacy('geteilt', P);
    const t = mkTask({ projectId: q.id, title: 'Fremd' });
    // Wie vor der Trennung: der Text zeigt ins andere Projekt.
    ctx.sqlite.prepare('UPDATE task SET desc = ? WHERE id = ?').run(`![A](/api/bilder/${id})`, t.id);

    assert.equal(adoptAll(ctx), 1);
    const kopie = imageRefs(readDesc('task', t.id))[0] as string;
    assert.equal(getImage(ctx, kopie)?.projectId, q.id);

    const r = await syncImages(ctx);
    assert.equal(r.copied, 1);
    assert.ok(await stored(q.id, kopie));
    assert.equal(await text(kopie, 'klein'), 'klein-geteilt');
  });
});

describe('Aufräumen der Ablage', () => {
  it('löscht alte Dateien ohne Bild, junge und benutzte bleiben', async () => {
    const bild = await put('benutzt');
    await store.put(bigKey(storageKey(P, 'bWaise'), 'image/webp'), Buffer.from('x'), 'image/webp');
    await store.put(bigKey(storageKey(P, 'bJung'), 'image/webp'), Buffer.from('x'), 'image/webp');
    const alt = new Date(Date.now() - 2 * 3600_000);
    for (const id of ['bWaise', bild.id]) {
      utimesSync(join(root, 'projekte', P, 'bilder', `${id}.webp`), alt, alt);
    }

    assert.equal(await sweepStore(ctx), 1);
    assert.equal(await stored(P, 'bWaise'), false);
    assert.ok(await stored(P, 'bJung'));
    assert.ok(await stored(P, bild.id));
  });
});

describe('Ordner der Galerie', () => {
  const folder = (name: string, o: { projectId?: string | null; parentId?: string | null } = {}) =>
    addFolder(ctx, {
      id: 'o' + name,
      projectId: o.projectId === undefined ? P : o.projectId,
      parentId: o.parentId ?? null,
      name,
    });

  it('legt Ordner ineinander und findet die Kette wieder', () => {
    const oben = folder('Screenshots');
    const drin = folder('2025', { parentId: oben.id });
    assert.equal(drin.parentId, oben.id);
    assert.deepEqual(folderTree(ctx, oben.id).sort(), [drin.id, oben.id].sort());
  });

  it('ein hochgeladenes Bild landet im mitgegebenen Ordner', async () => {
    const o = folder('Karten');
    const m = await put('karte', { folderId: o.id });
    assert.equal(m.folderId, o.id);
    assert.equal(getImage(ctx, m.id)?.folderId, o.id);
  });

  it('sortiert Bilder ein und wieder heraus', async () => {
    const o = folder('Karten');
    const a = await put('a');
    const b = await put('b');
    assert.deepEqual(moveImages(ctx, [a.id, b.id], o.id), { moved: 2, copied: 0 });
    assert.equal(getImage(ctx, a.id)?.folderId, o.id);
    assert.deepEqual(moveImages(ctx, [a.id], null), { moved: 1, copied: 0 });
    assert.equal(getImage(ctx, a.id)?.folderId, null);
  });

  it('auflösen wirft nichts weg: der Inhalt rückt eine Ebene höher', async () => {
    const oben = folder('Oben');
    const unten = folder('Unten', { parentId: oben.id });
    const bild = await put('inhalt');
    moveImages(ctx, [bild.id], unten.id);

    assert.deepEqual(deleteFolder(ctx, unten.id), { images: 0 });
    assert.equal(getFolder(ctx, unten.id), null);
    assert.equal(getImage(ctx, bild.id)?.folderId, oben.id);

    // Und eine Ebene weiter: ganz oben ist `null`, nicht verloren.
    assert.deepEqual(deleteFolder(ctx, oben.id), { images: 0 });
    assert.equal(getImage(ctx, bild.id)?.folderId, null);
  });

  it('mit Inhalt gelöscht landen die Bilder des ganzen Astes im Papierkorb', async () => {
    const oben = folder('Oben');
    const unten = folder('Unten', { parentId: oben.id });
    const a = await put('oben drin');
    const b = await put('unten drin');
    moveImages(ctx, [a.id], oben.id);
    moveImages(ctx, [b.id], unten.id);

    const res = deleteFolder(ctx, oben.id, { withContents: true, trashId: () => 'x' + n++ });
    assert.deepEqual(res, { images: 2 });
    assert.equal(getFolder(ctx, oben.id), null);
    assert.equal(getFolder(ctx, unten.id), null);

    // Nicht endgültig: die Bytes sind noch da, der Papierkorb hält sie.
    assert.ok(getImage(ctx, a.id)?.deletedAt);
    assert.ok(getImage(ctx, b.id)?.deletedAt);
    assert.equal(loadTrash(ctx, 'all').filter((e) => e.imageId).length, 2);

    // Und von dort einzeln zurück – ganz nach oben, denn den Ordner gibt es nicht mehr.
    untrashImage(ctx, a.id);
    assert.equal(getImage(ctx, a.id)?.deletedAt, null);
    assert.equal(getImage(ctx, a.id)?.folderId, null);
  });

  it('ein Ordner kann nicht in sich selbst wandern', () => {
    const oben = folder('Oben');
    const unten = folder('Unten', { parentId: oben.id });
    assert.equal(moveFolder(ctx, oben.id, unten.id), null);
    assert.equal(moveFolder(ctx, oben.id, oben.id), null);
    assert.equal(getFolder(ctx, oben.id)?.parentId, null);
  });

  it('ein Ordner ändert nichts an den Verwendungen', async () => {
    const o = folder('Egal');
    const bild = await put('benutzt');
    moveImages(ctx, [bild.id], o.id);
    const t = mkTask({ title: 'Mit Bild', desc: `![x](/api/bilder/${bild.id})` });
    assert.deepEqual(
      usage(ctx, 'all').get(bild.id)?.live.map((e) => e.id),
      [t.id],
    );
  });
});
