import { createHash } from 'node:crypto';
import { inScope, ownerOf, scopeParams, TRASH_PROJECT, type Scope } from './access.js';
import type { DbCtx } from './db.js';
import { purgeProjectFiles } from './files.js';
import { bytesSealedFor } from '../shared/sealed.js';
import { imageStore } from './imageStore.js';
import { tx } from '../shared/i18n/index.js';

/**
 * Bilder: die Angaben stehen in der Datenbank, die Bytes in der Bild-Ablage
 * (Bucket, siehe imageStore.ts) – je Projekt ein Ordner,
 * `projekte/<projekt-id>/bilder/<bild-id>.webp`. Ein Projekt lässt sich so als
 * Ganzes löschen oder sichern.
 *
 * Projekte bleiben strikt getrennt: dasselbe Bild in zwei Projekten sind zwei
 * Bilder mit zwei IDs. Zeigt ein Text auf ein Bild eines anderen Projekts –
 * weil die Aufgabe umgezogen ist –, bekommt ihr Projekt eine Kopie, und der
 * Verweis wird umgeschrieben (`adoptImages`).
 *
 * Papierkorb und Rückgängig betreffen nur die Datenbank. Erst das endgültige
 * Löschen räumt die Ablage, und auch das nicht in der Transaktion, sondern
 * hinterher im Abgleich (`syncImages`).
 *
 * Wer ein Bild verwendet, wird nicht mitgeschrieben, sondern nachgesehen
 * (siehe `usage`). Eine mitgeführte Tabelle müsste bei Rückgängig, Papierkorb,
 * Umwandeln und Import korrekt mitlaufen – und eine Galerie, die „nicht mehr
 * verlinkt“ fälschlich behauptet, löscht Bilder, die noch gebraucht werden.
 */

export type ImageMeta = {
  id: string;
  projectId: string | null;
  folderId: string | null;
  name: string;
  mime: string;
  width: number;
  height: number;
  size: number;
  createdAt: string;
  deletedAt: string | null;
};

type Row = {
  id: string;
  project_id: string | null;
  folder_id: string | null;
  name: string;
  mime: string;
  width: number;
  height: number;
  size: number;
  created_at: string;
  deleted_at: string | null;
};

const META_COLUMNS =
  'id, project_id, folder_id, name, mime, width, height, size, created_at, deleted_at';

const toMeta = (r: Row): ImageMeta => ({
  id: r.id,
  projectId: r.project_id,
  folderId: r.folder_id,
  name: r.name,
  mime: r.mime,
  width: r.width,
  height: r.height,
  size: r.size,
  createdAt: r.created_at,
  deletedAt: r.deleted_at,
});

/** Der Inhalts-Hash: so viel davon, dass Zufallstreffer ausgeschlossen sind. */
export const hashOf = (bytes: Buffer): string =>
  'b' + createHash('sha256').update(bytes).digest('base64url').slice(0, 24);

/** Die ID eines Bildes in einem Projekt – derselbe Inhalt hat je Projekt eine andere. */
export const imageId = (projectId: string, hash: string): string =>
  'b' + createHash('sha256').update(`${projectId}:${hash}`).digest('base64url').slice(0, 24);

/* ---------------------------------------------------------------- Ablage */

/** Der Ablage-Schlüssel eines Bildes ohne Endung. */
export const storageKey = (projectId: string, id: string): string => `projekte/${projectId}/bilder/${id}`;

const EXT: Record<string, string> = { 'image/webp': '.webp', 'image/png': '.png' };
/** Das große Bild trägt die Endung seines Typs, die Vorschau ist immer WebP. */
export const bigKey = (key: string, mime: string): string => key + (EXT[mime] ?? '');
export const smallKey = (key: string): string => `${key}-klein.webp`;

/**
 * Was gerade in der Ablage unterwegs ist – damit ein Hochladen und ein
 * Aufräumen denselben Schlüssel nicht gleichzeitig anfassen. Je Datenbank, und
 * nur im Speicher: es gibt genau einen Server.
 */
type Lane = {
  uploading: Set<string>;
  deleting: Map<string, Promise<void>>;
  /** Kopien, deren Original fehlt – einmal gemeldet, danach nicht mehr versucht. */
  failed: Set<string>;
  running: Promise<SyncResult> | null;
  timer: NodeJS.Timeout | null;
};
const lanes = new WeakMap<DbCtx, Lane>();
const laneOf = (ctx: DbCtx): Lane => {
  let lane = lanes.get(ctx);
  if (!lane) {
    lane = { uploading: new Set(), deleting: new Map(), failed: new Set(), running: null, timer: null };
    lanes.set(ctx, lane);
  }
  return lane;
};

/* --------------------------------------------------------------- Anlegen */

export type NewImage = {
  projectId: string;
  /** Der Ordner, in dem die Galerie gerade steht – sonst ganz oben. */
  folderId?: string | null;
  name: string;
  mime: string;
  width: number;
  height: number;
  bytes: Buffer;
  thumb: Buffer;
  /** Of an encrypted picture: made with the key, see `sealedHash`. */
  hash?: string;
};

/** Ein Bild ohne Projekt gibt es nicht. */
export class NoProject extends Error {
  constructor() {
    super(tx('images.imagesAlwaysBelongToA'));
  }
}

const findInProject = (ctx: DbCtx, projectId: string, hash: string): Row | undefined =>
  ctx.sqlite
    .prepare(`SELECT ${META_COLUMNS} FROM image WHERE project_id = ? AND hash = ?`)
    .get(projectId, hash) as Row | undefined;

/** Lag es im Papierkorb, kommt es zurück: es wird ja gerade wieder gebraucht. */
function revive(ctx: DbCtx, found: Row): ImageMeta {
  if (!found.deleted_at) return toMeta(found);
  ctx.sqlite.prepare('UPDATE image SET deleted_at = NULL WHERE id = ?').run(found.id);
  ctx.sqlite.prepare("DELETE FROM trash WHERE kind = 'image' AND payload LIKE ?").run(`%"${found.id}"%`);
  return { ...toMeta(found), deletedAt: null };
}

/**
 * Legt ein Bild an – oder gibt das vorhandene zurück, wenn dasselbe Projekt
 * denselben Inhalt schon hat.
 *
 * Erst die Bytes in die Ablage, dann die Zeile: scheitert die Ablage, gibt es
 * kein Bild ohne Bytes. Scheitert danach die Datenbank, bleibt höchstens eine
 * Datei ohne Zeile – die räumt `sweepStore` weg.
 */
export async function putImage(ctx: DbCtx, input: NewImage): Promise<ImageMeta> {
  if (!input.projectId) throw new NoProject();
  const hash = input.hash ?? hashOf(input.bytes);
  const projectId = input.projectId;
  const found = findInProject(ctx, projectId, hash);
  if (found) return ctx.sqlite.transaction(() => revive(ctx, found))() as ImageMeta;

  const id = imageId(projectId, hash);
  const key = storageKey(projectId, id);
  const lane = laneOf(ctx);
  // Ein Aufräumen, das gerade denselben Schlüssel löscht, muss erst fertig sein.
  await lane.deleting.get(key);
  lane.uploading.add(key);
  try {
    ctx.sqlite.prepare('DELETE FROM image_gone WHERE key = ?').run(key);
    const store = imageStore(ctx);
    await store.put(bigKey(key, input.mime), input.bytes, input.mime);
    await store.put(smallKey(key), input.thumb, 'image/webp');

    return ctx.sqlite.transaction(() => {
      // Zwei gleichzeitige Uploads desselben Bildes: der zweite findet den ersten.
      const again = findInProject(ctx, projectId, hash);
      if (again) return revive(ctx, again);
      ctx.sqlite
        .prepare(
          `INSERT INTO image (id, project_id, hash, folder_id, name, mime, width, height, size, sealed)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          projectId,
          hash,
          input.folderId ?? null,
          input.name,
          input.mime,
          input.width,
          input.height,
          input.bytes.length,
          bytesSealedFor(input.bytes),
        );
      // Durch `toMeta`, wie der Fall oben: sonst ginge die rohe Zeile mit ihren
      // Spaltennamen (`project_id`, `folder_id` …) an den Browser.
      return toMeta(ctx.sqlite.prepare(`SELECT ${META_COLUMNS} FROM image WHERE id = ?`).get(id) as Row);
    })() as ImageMeta;
  } finally {
    lane.uploading.delete(key);
  }
}

/** Puts other bytes in place of those of a picture: the same picture, sealed with another key or readable. */
export async function replaceImage(ctx: DbCtx, id: string, to: Pick<NewImage, 'bytes' | 'thumb' | 'name' | 'hash'>): Promise<boolean> {
  // Copies still take their bytes from the original, and this may be either of the two.
  await syncImages(ctx);
  const row = ctx.sqlite.prepare('SELECT project_id, mime, copy_from FROM image WHERE id = ?').get(id) as Pick<FullRow, 'project_id' | 'mime' | 'copy_from'> | undefined;
  if (!row?.project_id) return false;
  const key = storageKey(row.project_id, id);
  if (row.copy_from || ctx.sqlite.prepare('SELECT 1 FROM image WHERE copy_from = ?').get(key)) return false;
  const store = imageStore(ctx);
  await store.put(bigKey(key, row.mime), to.bytes, row.mime);
  await store.put(smallKey(key), to.thumb, 'image/webp');
  ctx.sqlite
    .prepare('UPDATE image SET name = ?, size = ?, sealed = ?, updated_at = ?, version = version + 1 WHERE id = ?')
    .run(to.name, to.bytes.length, bytesSealedFor(to.bytes), new Date().toISOString(), id);
  // The same picture may have been uploaded again meanwhile. Then the old hash stays, and there are two.
  ctx.sqlite.prepare('UPDATE OR IGNORE image SET hash = ? WHERE id = ?').run(to.hash ?? hashOf(to.bytes), id);
  return true;
}

/**
 * Die Bytes zum Ausliefern – `klein` ist die Vorschau. Noch nicht umkopierte
 * Kopien kommen vom Original.
 */
export async function imageBytes(
  ctx: DbCtx,
  id: string,
  size: 'gross' | 'klein',
): Promise<{ bytes: Buffer; mime: string } | null> {
  const row = ctx.sqlite.prepare('SELECT project_id, mime, copy_from FROM image WHERE id = ?').get(id) as
    | { project_id: string | null; mime: string; copy_from: string | null }
    | undefined;
  if (!row?.project_id) return null;
  const mime = size === 'klein' ? 'image/webp' : row.mime;
  const key = row.copy_from ?? storageKey(row.project_id, id);
  const bytes = await imageStore(ctx).get(size === 'klein' ? smallKey(key) : bigKey(key, row.mime));
  return bytes ? { bytes, mime } : null;
}

export const listImages = (ctx: DbCtx, scope: Scope): ImageMeta[] =>
  (
    ctx.sqlite
      .prepare(`SELECT ${META_COLUMNS} FROM image WHERE ${inScope('project_id')} ORDER BY created_at DESC`)
      .all(scopeParams(scope)) as Row[]
  ).map(toMeta);

export const getImage = (ctx: DbCtx, id: string): ImageMeta | null => {
  const row = ctx.sqlite.prepare(`SELECT ${META_COLUMNS} FROM image WHERE id = ?`).get(id) as
    | Row
    | undefined;
  return row ? toMeta(row) : null;
};

/* --------------------------------------------------------------- Kopieren */

type FullRow = Row & {
  hash: string;
  copy_from: string | null;
  sealed: string | null;
};

/**
 * Die Kopie eines Bildes in einem anderen Projekt – oder das Bild, das dieses
 * Projekt mit demselben Inhalt schon hat. Gibt die ID zurück, `null`, wenn es
 * das Bild nicht gibt.
 *
 * Die Bytes werden nicht hier kopiert (das hier läuft in einer Transaktion),
 * sondern die Kopie merkt sich ihr Original in `copy_from`; der Abgleich
 * kopiert danach. Bis dahin liefert `imageBytes` vom Original aus.
 */
export function copyImageInto(
  ctx: DbCtx,
  id: string,
  projectId: string,
  folderId: string | null = null,
): string | null {
  const src = ctx.sqlite.prepare('SELECT * FROM image WHERE id = ?').get(id) as FullRow | undefined;
  if (!src?.project_id) return null;
  if (src.project_id === projectId) return src.id;
  // Somebody else's picture stays theirs, even if its address stands in a text.
  if (ownerOf(ctx, src.project_id) !== ownerOf(ctx, projectId)) return null;

  const found = findInProject(ctx, projectId, src.hash);
  if (found) {
    revive(ctx, found);
    return found.id;
  }

  const copyId = imageId(projectId, src.hash);
  // Die Kopie zeigt auf dieselbe Datei wie ihr Original – auch wenn das selbst eine Kopie ist.
  const pending = src.copy_from ?? storageKey(src.project_id, src.id);
  ctx.sqlite
    .prepare(
      `INSERT INTO image (id, project_id, hash, folder_id, name, mime, width, height, size, copy_from, sealed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      copyId,
      projectId,
      src.hash,
      folderId,
      src.name,
      src.mime,
      src.width,
      src.height,
      src.size,
      pending,
      src.sealed,
    );
  ctx.sqlite.prepare('DELETE FROM image_gone WHERE key = ?').run(storageKey(projectId, copyId));
  return copyId;
}

/** Wo Bilder verwendet werden können: Texte und Titelbilder. */
export type ImageHolder = { kind: 'task' | 'milestone' | 'project' | 'mark' | 'note'; id: string };

/**
 * Sorgt dafür, dass diese Einträge nur Bilder ihres eigenen Projekts
 * verwenden: jedes fremde Bild wird ins Projekt kopiert und der Verweis auf die
 * Kopie umgeschrieben. Aufzurufen überall, wo sich Projekt, Text oder Titelbild
 * ändern können. Gibt zurück, wie viele Einträge umgeschrieben wurden.
 */
export function adoptImages(ctx: DbCtx, holders: ImageHolder[]): number {
  // Ohne ein einziges Bild gibt es nichts zu kopieren.
  if (!holders.length || !ctx.sqlite.prepare('SELECT 1 FROM image LIMIT 1').get()) return 0;
  let changed = 0;
  const at = new Date().toISOString();
  for (const h of holders) {
    const table = h.kind === 'mark' ? 'mark' : h.kind;
    const hasDesc = h.kind === 'task' || h.kind === 'milestone' || h.kind === 'note';
    const hasCover = h.kind !== 'milestone' && h.kind !== 'note';
    const row = ctx.sqlite
      .prepare(
        `SELECT ${h.kind === 'project' ? 'id' : 'project_id'} AS project_id
                ${hasDesc ? ', desc' : ''} ${hasCover ? ', cover_image_id' : ''}
           FROM ${table} WHERE id = ?`,
      )
      .get(h.id) as { project_id: string | null; desc?: string; cover_image_id?: string | null } | undefined;
    if (!row?.project_id) continue;
    const project = row.project_id;

    const swap = new Map<string, string>();
    const own = (imageId: string): string => {
      if (!swap.has(imageId)) swap.set(imageId, copyImageInto(ctx, imageId, project) ?? imageId);
      return swap.get(imageId) as string;
    };

    let desc = row.desc;
    if (hasDesc && desc) {
      for (const ref of new Set(imageRefs(desc))) {
        const next = own(ref);
        if (next !== ref) desc = desc.split(`/api/bilder/${ref}`).join(`/api/bilder/${next}`);
      }
    }
    const cover = row.cover_image_id ? own(row.cover_image_id) : row.cover_image_id;

    if (desc === row.desc && cover === row.cover_image_id) continue;
    const sets = [
      ...(desc !== row.desc ? ['desc = @desc'] : []),
      ...(cover !== row.cover_image_id ? ['cover_image_id = @cover'] : []),
    ];
    ctx.sqlite
      .prepare(`UPDATE ${table} SET ${sets.join(', ')}, updated_at = @at, version = version + 1 WHERE id = @id`)
      .run({ desc: desc ?? null, cover: cover ?? null, at, id: h.id });
    changed++;
  }
  return changed;
}

/** Alles auf einmal – beim Start, für den Bestand von vor der Trennung. */
export function adoptAll(ctx: DbCtx): number {
  return ctx.sqlite.transaction(() => {
    const holders: ImageHolder[] = [];
    for (const kind of ['task', 'milestone', 'note'] as const) {
      for (const r of ctx.sqlite
        .prepare(`SELECT id FROM ${kind} WHERE desc LIKE '%/api/bilder/%'${kind === 'task' ? ' OR cover_image_id IS NOT NULL' : ''}`)
        .all() as { id: string }[]) {
        holders.push({ kind, id: r.id });
      }
    }
    for (const kind of ['project', 'mark'] as const) {
      for (const r of ctx.sqlite
        .prepare(`SELECT id FROM ${kind} WHERE cover_image_id IS NOT NULL`)
        .all() as { id: string }[]) {
        holders.push({ kind, id: r.id });
      }
    }
    return adoptImages(ctx, holders);
  })() as number;
}

/* ----------------------------------------------------------------- Ordner */

/**
 * Ordner sind eine reine Ablage: sie gehören einem Projekt, dürfen ineinander
 * liegen, und ein Bild liegt in genau einem oder in keinem. Verwendungen und
 * Filter kümmern sich nicht um sie – ein Bild bleibt auffindbar, egal wo es
 * abgelegt ist.
 */
export type FolderMeta = {
  id: string;
  projectId: string | null;
  parentId: string | null;
  name: string;
  createdAt: string;
};

type FolderRow = {
  id: string;
  project_id: string | null;
  parent_id: string | null;
  name: string;
  created_at: string;
};

const toFolder = (r: FolderRow): FolderMeta => ({
  id: r.id,
  projectId: r.project_id,
  parentId: r.parent_id,
  name: r.name,
  createdAt: r.created_at,
});

const FOLDER_COLUMNS = 'id, project_id, parent_id, name, created_at';

export const listFolders = (ctx: DbCtx, scope: Scope): FolderMeta[] =>
  (
    ctx.sqlite
      .prepare(`SELECT ${FOLDER_COLUMNS} FROM image_folder WHERE ${inScope('COALESCE(project_id, id)')} ORDER BY name`)
      .all(scopeParams(scope)) as FolderRow[]
  ).map(toFolder);

export const getFolder = (ctx: DbCtx, id: string): FolderMeta | null => {
  const row = ctx.sqlite.prepare(`SELECT ${FOLDER_COLUMNS} FROM image_folder WHERE id = ?`).get(id) as
    | FolderRow
    | undefined;
  return row ? toFolder(row) : null;
};

export function addFolder(
  ctx: DbCtx,
  input: { id: string; projectId: string | null; parentId: string | null; name: string },
): FolderMeta {
  ctx.sqlite
    .prepare('INSERT INTO image_folder (id, project_id, parent_id, name) VALUES (?, ?, ?, ?)')
    .run(input.id, input.projectId, input.parentId, input.name);
  return getFolder(ctx, input.id) as FolderMeta;
}

/** Die IDs eines Ordners samt allem, was darin liegt – für Umhängen und Löschen. */
export function folderTree(ctx: DbCtx, id: string): string[] {
  const kids = ctx.sqlite.prepare('SELECT id FROM image_folder WHERE parent_id = ?');
  const out: string[] = [];
  const walk = (at: string): void => {
    out.push(at);
    for (const r of kids.all(at) as { id: string }[]) walk(r.id);
  };
  walk(id);
  return out;
}

export function renameFolder(ctx: DbCtx, id: string, name: string): FolderMeta | null {
  const res = ctx.sqlite
    .prepare('UPDATE image_folder SET name = ?, updated_at = ?, version = version + 1 WHERE id = ?')
    .run(name, new Date().toISOString(), id);
  return res.changes ? getFolder(ctx, id) : null;
}

/**
 * Umhängen. Ein Ordner darf nicht in sich selbst wandern – sonst hinge der
 * ganze Ast danach nirgends mehr und wäre in der Galerie nicht mehr erreichbar.
 */
export function moveFolder(ctx: DbCtx, id: string, parentId: string | null): FolderMeta | null {
  return ctx.sqlite.transaction(() => {
    const self = getFolder(ctx, id);
    if (!self) return null;
    const tree = folderTree(ctx, id);
    if (parentId && tree.includes(parentId)) return null;
    const parent = parentId ? getFolder(ctx, parentId) : null;
    if (parentId && !parent) return null;
    // Projekte bleiben getrennt: ein Ordner samt Bildern wechselt sie nicht.
    if (parent && parent.projectId !== self.projectId) {
      throw new Error(tx('images.foldersStayInTheirProject'));
    }

    ctx.sqlite
      .prepare('UPDATE image_folder SET parent_id = ?, updated_at = ?, version = version + 1 WHERE id = ?')
      .run(parentId, new Date().toISOString(), id);
    return getFolder(ctx, id);
  })() as FolderMeta | null;
}

/**
 * Ein Ordner ist nur eine Hülle. Standardmäßig wirft das Löschen deshalb nichts
 * weg, sondern hebt seinen Inhalt eine Ebene höher.
 *
 * Auf Wunsch geht der Inhalt mit: die Bilder des ganzen Astes wandern dann in
 * den Papierkorb – nicht endgültig, sie lassen sich von dort einzeln
 * zurückholen – und die Unterordner fallen als leere Hüllen weg.
 */
export function deleteFolder(
  ctx: DbCtx,
  id: string,
  o: { withContents?: boolean; trashId?: () => string } = {},
): { images: number } | null {
  return ctx.sqlite.transaction(() => {
    const folder = getFolder(ctx, id);
    if (!folder) return null;

    if (!o.withContents) {
      ctx.sqlite.prepare('UPDATE image SET folder_id = ? WHERE folder_id = ?').run(folder.parentId, id);
      ctx.sqlite
        .prepare('UPDATE image_folder SET parent_id = ? WHERE parent_id = ?')
        .run(folder.parentId, id);
      ctx.sqlite.prepare('DELETE FROM image_folder WHERE id = ?').run(id);
      return { images: 0 };
    }

    const tree = folderTree(ctx, id);
    const list = tree.map(() => '?').join(', ');
    const drin = ctx.sqlite
      .prepare(`SELECT id FROM image WHERE deleted_at IS NULL AND folder_id IN (${list})`)
      .all(...tree) as { id: string }[];
    for (const b of drin) trashImage(ctx, b.id, o.trashId ? o.trashId() : `x${b.id}`);
    ctx.sqlite.prepare(`DELETE FROM image_folder WHERE id IN (${list})`).run(...tree);
    return { images: drin.length };
  })() as { images: number } | null;
}

/**
 * Bilder in einen Ordner legen. Unter „Alle Projekte“ liegen die Ordner mehrerer
 * Projekte nebeneinander; landet ein Bild im Ordner eines anderen Projekts,
 * bekommt das eine Kopie, und das Original bleibt, wo es war – die Texte im
 * alten Projekt verwenden es ja vielleicht noch.
 */
export function moveImages(
  ctx: DbCtx,
  ids: string[],
  folderId: string | null,
): { moved: number; copied: number } {
  const folder = folderId ? getFolder(ctx, folderId) : null;
  if (folderId && !folder) return { moved: 0, copied: 0 };
  const at = new Date().toISOString();
  return ctx.sqlite.transaction(() => {
    let moved = 0;
    let copied = 0;
    for (const id of ids) {
      const img = getImage(ctx, id);
      if (!img) continue;
      if (folder?.projectId && folder.projectId !== img.projectId) {
        const copyId = copyImageInto(ctx, id, folder.projectId, folderId);
        if (copyId) {
          ctx.sqlite
            .prepare('UPDATE image SET folder_id = ?, updated_at = ? WHERE id = ?')
            .run(folderId, at, copyId);
          copied++;
        }
        continue;
      }
      moved += ctx.sqlite
        .prepare('UPDATE image SET folder_id = ?, updated_at = ? WHERE id = ?')
        .run(folderId, at, id).changes;
    }
    return { moved, copied };
  })() as { moved: number; copied: number };
}

/* ------------------------------------------------------------ Verwendungen */

/**
 * Im Text steht ein Bild als gewöhnliches Markdown: `![Name](/api/bilder/<id>)`.
 * Das rendert `marked` ohne Zutun und bleibt auch in einem Export lesbar.
 */
const REF = /\/api\/bilder\/(b[A-Za-z0-9_-]+)/g;

export const imageRefs = (text: string | null | undefined): string[] =>
  [...(text ?? '').matchAll(REF)].map((m) => m[1] as string);

/** Wo ein Bild überall steckt – und in welchem Zustand das Umgebende ist. */
export type Usage = {
  /**
   * Lebende, nicht archivierte Aufgaben und Milestones – und Projekte,
   * Markierungen, deren Vorgabe für Titelbilder es ist.
   */
  live: UsageEntry[];
  /** Dasselbe für Archiviertes. */
  archived: UsageEntry[];
  /** Und für das, was nur noch im Papierkorb liegt. */
  trashed: UsageEntry[];
};

export type UsageEntry = {
  kind: 'task' | 'milestone' | 'project' | 'mark' | 'note';
  id: string;
  title: string;
};

/** Wo ein Titelbild stehen kann. */
const COVER_TABLES = ['task', 'project', 'mark'] as const;

const empty = (): Usage => ({ live: [], archived: [], trashed: [] });

type DescRow = { id: string; title: string; desc: string; archived_at: string | null };

/**
 * Sucht alle Verwendungen in einem Durchgang. Beschreibungen gibt es nur an
 * zwei Stellen, dazu die Nutzlasten im Papierkorb – dort stecken die Texte
 * gelöschter Aufgaben als JSON.
 */
export function usage(ctx: DbCtx, scope: Scope): Map<string, Usage> {
  const out = new Map<string, Usage>();
  const where = scopeParams(scope);
  const add = (
    imageId: string,
    state: keyof Usage,
    entry: UsageEntry,
  ): void => {
    const u = out.get(imageId) ?? empty();
    if (!u[state].some((e) => e.id === entry.id)) u[state].push(entry);
    out.set(imageId, u);
  };

  for (const kind of ['task', 'milestone', 'note'] as const) {
    const rows = ctx.sqlite
      .prepare(`SELECT id, title, desc, ${kind === 'note' ? 'NULL AS' : ''} archived_at FROM ${kind} WHERE desc <> '' AND ${inScope('project_id')}`)
      .all(where) as DescRow[];
    for (const r of rows) {
      const state = r.archived_at ? 'archived' : 'live';
      for (const imageId of imageRefs(r.desc)) add(imageId, state, { kind, id: r.id, title: r.title });
    }
  }

  // Karten: ein Titelbild ist auch eine Verwendung.
  const covers = ctx.sqlite
    .prepare(`SELECT id, title, archived_at, cover_image_id FROM task WHERE cover_image_id IS NOT NULL AND ${inScope('project_id')}`)
    .all(where) as (DescRow & { cover_image_id: string })[];
  for (const r of covers) {
    add(r.cover_image_id, r.archived_at ? 'archived' : 'live', { kind: 'task', id: r.id, title: r.title });
  }
  // … und die Vorgaben an Projekt und Markierung.
  const defaults = ctx.sqlite
    .prepare(
      `SELECT 'project' AS kind, id, name AS title, cover_image_id FROM project WHERE cover_image_id IS NOT NULL AND ${inScope('id')}
       UNION ALL
       SELECT 'mark', id, emoji || ' ' || name, cover_image_id FROM mark WHERE cover_image_id IS NOT NULL AND ${inScope('project_id')}`,
    )
    .all(where) as { kind: 'project' | 'mark'; id: string; title: string; cover_image_id: string }[];
  for (const r of defaults) add(r.cover_image_id, 'live', { kind: r.kind, id: r.id, title: r.title });
  // … und die Bilder der Labels im Designbuch – sie hängen am Projekt.
  for (const p of labelCoverRows(ctx)) {
    if (scope !== 'all' && !scope.includes(p.id)) continue;
    for (const [tag, imageId] of Object.entries(p.covers)) {
      add(imageId, 'live', { kind: 'project', id: p.id, title: tx('images.label', tag) });
    }
  }

  // Der Papierkorb: die gelöschten Zeilen liegen als JSON im Eintrag.
  const entries = ctx.sqlite
    .prepare(`SELECT x.payload FROM trash x WHERE x.kind != 'image' AND ${inScope(TRASH_PROJECT)}`)
    .all(where) as { payload: string }[];
  for (const e of entries) {
    let p: {
      tasks?: DescRow[];
      milestones?: DescRow[];
      notes?: DescRow[];
      row?: DescRow;
      kind?: 'task' | 'milestone' | string;
    };
    try {
      p = JSON.parse(e.payload);
    } catch {
      continue;
    }
    const rows: { kind: 'task' | 'milestone' | 'note'; row: DescRow }[] = [
      ...(p.tasks ?? []).map((row) => ({ kind: 'task' as const, row })),
      ...(p.milestones ?? []).map((row) => ({ kind: 'milestone' as const, row })),
      ...(p.notes ?? []).map((row) => ({ kind: 'note' as const, row })),
      ...(p.row && (p.kind === 'task' || p.kind === 'milestone' || p.kind === 'note')
        ? [{ kind: p.kind as 'task' | 'milestone' | 'note', row: p.row }]
        : []),
    ];
    for (const { kind, row } of rows) {
      for (const imageId of imageRefs(row?.desc)) {
        add(imageId, 'trashed', { kind, id: row.id, title: row.title });
      }
    }
  }

  return out;
}

/* ------------------------------------------------------------- Papierkorb */

/**
 * Gelöscht heißt: die Bytes bleiben liegen, im Papierkorb entsteht ein Eintrag.
 * Der trägt nur die Angaben zum Bild, nicht das Bild selbst – als Base64 wäre
 * es ein Drittel größer, über `JSON.stringify` eines Buffers ein Vielfaches.
 */
export function trashImage(ctx: DbCtx, id: string, trashId: string): ImageMeta | null {
  return ctx.sqlite.transaction(() => {
    const meta = getImage(ctx, id);
    if (!meta || meta.deletedAt) return null;
    const at = new Date().toISOString();
    ctx.sqlite.prepare('UPDATE image SET deleted_at = ? WHERE id = ?').run(at, id);
    ctx.sqlite
      .prepare(
        `INSERT INTO trash (id, kind, title, project_id, payload, deleted_at)
         VALUES (?, 'image', ?, ?, ?, ?)`,
      )
      .run(trashId, meta.name, meta.projectId, JSON.stringify({ kind: 'image', row: { id } }), at);
    return { ...meta, deletedAt: at };
  })() as ImageMeta | null;
}

/**
 * Aus dem Papierkorb zurück: die Markierung fällt weg. Gibt es den Ordner des
 * Bildes nicht mehr, rückt es ganz nach oben – sonst wäre es nirgends zu sehen.
 */
export function untrashImage(ctx: DbCtx, id: string): boolean {
  const res = ctx.sqlite
    .prepare(
      `UPDATE image SET deleted_at = NULL,
         folder_id = CASE WHEN folder_id IN (SELECT id FROM image_folder) THEN folder_id END
       WHERE id = ?`,
    )
    .run(id);
  return res.changes > 0;
}

/** Was an der Stelle eines endgültig entfernten Bildes im Text stehen bleibt. */
export const GONE_NOTE = tx('images.imageWasDeleted');

/**
 * Ersetzt jeden Verweis auf dieses Bild durch den Hinweis. Wird nur beim
 * endgültigen Entfernen aufgerufen: solange das Bild im Papierkorb liegt, ist es
 * noch da und wird auch noch ausgeliefert – erst danach stünde in den
 * Beschreibungen ein kaputtes Bild.
 *
 * Deshalb braucht es auch keinen Rückweg: das Entfernen selbst hat keinen.
 */
export function stripRefs(ctx: DbCtx, imageId: string): number {
  const pattern = new RegExp(String.raw`!\[[^\]]*\]\(\s*/api/bilder/${imageId}[^)]*\)`, 'g');
  let n = 0;
  for (const kind of ['task', 'milestone', 'note'] as const) {
    const rows = ctx.sqlite
      .prepare(`SELECT id, desc FROM ${kind} WHERE desc LIKE ?`)
      .all(`%/api/bilder/${imageId}%`) as { id: string; desc: string }[];
    for (const r of rows) {
      const next = r.desc.replace(pattern, GONE_NOTE);
      if (next === r.desc) continue;
      // Version mit hochzählen, sonst schreibt ein offener Tab auf altem Stand darüber.
      ctx.sqlite
        .prepare(
          `UPDATE ${kind} SET desc = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
        )
        .run(next, new Date().toISOString(), r.id);
      n++;
    }
  }

  /**
   * Und dasselbe in den Papierkorb-Einträgen: dort stehen die Texte gelöschter
   * Aufgaben als JSON. Ohne das zeigte eine wiederhergestellte Aufgabe später
   * ein kaputtes Bild ohne jede Erklärung – und genau der Fall ist häufig, weil
   * man ja gerade die Bilder aufräumt, die nur noch dort hängen.
   */
  const entries = ctx.sqlite
    .prepare("SELECT id, payload FROM trash WHERE kind != 'image' AND payload LIKE ?")
    .all(`%/api/bilder/${imageId}%`) as { id: string; payload: string }[];
  for (const e of entries) {
    let p: { row?: { desc?: string }; tasks?: { desc?: string }[]; milestones?: { desc?: string }[]; notes?: { desc?: string }[] };
    try {
      p = JSON.parse(e.payload);
    } catch {
      continue;
    }
    let hit = false;
    for (const row of [p.row, ...(p.tasks ?? []), ...(p.milestones ?? []), ...(p.notes ?? [])]) {
      if (typeof row?.desc !== 'string') continue;
      const next = row.desc.replace(pattern, GONE_NOTE);
      if (next === row.desc) continue;
      row.desc = next;
      hit = true;
    }
    if (!hit) continue;
    ctx.sqlite.prepare('UPDATE trash SET payload = ? WHERE id = ?').run(JSON.stringify(p), e.id);
    n++;
  }

  return n;
}

/** Endgültig – hier sind die Bytes wirklich weg, und die Texte sagen es. */
export function purgeImage(ctx: DbCtx, id: string): void {
  stripRefs(ctx, id);
  // Karten: ein Titelbild, das es nicht mehr gibt, fällt einfach weg – am Task
  // wie an den Vorgaben von Projekt und Markierung.
  const at = new Date().toISOString();
  for (const table of COVER_TABLES) {
    ctx.sqlite
      .prepare(
        `UPDATE ${table} SET cover_image_id = NULL, updated_at = ?, version = version + 1 WHERE cover_image_id = ?`,
      )
      .run(at, id);
  }
  for (const p of labelCoverRows(ctx)) {
    const kept = Object.fromEntries(Object.entries(p.covers).filter(([, imageId]) => imageId !== id));
    if (Object.keys(kept).length === Object.keys(p.covers).length) continue;
    ctx.sqlite
      .prepare('UPDATE project SET label_covers = ?, updated_at = ?, version = version + 1 WHERE id = ?')
      .run(JSON.stringify(kept), at, p.id);
  }
  dropRow(ctx, id);
}

/** Die Projekte mit Bildern an Labels, die Zuordnung schon gelesen. */
function labelCoverRows(ctx: DbCtx): { id: string; covers: Record<string, string> }[] {
  const rows = ctx.sqlite
    .prepare("SELECT id, label_covers FROM project WHERE label_covers NOT IN ('', '{}')")
    .all() as { id: string; label_covers: string }[];
  return rows.map((r) => {
    try {
      return { id: r.id, covers: JSON.parse(r.label_covers) as Record<string, string> };
    } catch {
      return { id: r.id, covers: {} };
    }
  });
}

/**
 * Die Zeile fällt, und ihre Dateien kommen auf die Liste fürs Aufräumen – die
 * Ablage selbst fasst erst der Abgleich an, nach der Transaktion.
 */
function dropRow(ctx: DbCtx, id: string): void {
  const row = ctx.sqlite.prepare('SELECT project_id, mime FROM image WHERE id = ?').get(id) as
    | { project_id: string | null; mime: string }
    | undefined;
  if (!row) return;
  if (row.project_id) {
    ctx.sqlite
      .prepare('INSERT OR IGNORE INTO image_gone (key, mime, image_id) VALUES (?, ?, ?)')
      .run(storageKey(row.project_id, id), row.mime, id);
  }
  ctx.sqlite.prepare('DELETE FROM image WHERE id = ?').run(id);
}

/* -------------------------------------------------------------- Projekte */

/**
 * Ein Projekt geht in den Papierkorb, seine Bilder mit ihm: sie verschwinden
 * aus der Galerie, bleiben aber da. Gibt die IDs zurück – die gehören in den
 * Eintrag, damit das Wiederherstellen genau diese zurückholt und nicht auch
 * die, die schon vorher einzeln im Papierkorb lagen.
 */
export function trashProjectImages(ctx: DbCtx, projectId: string): string[] {
  const ids = (
    ctx.sqlite
      .prepare('SELECT id FROM image WHERE project_id = ? AND deleted_at IS NULL')
      .all(projectId) as { id: string }[]
  ).map((r) => r.id);
  ctx.sqlite
    .prepare('UPDATE image SET deleted_at = ? WHERE project_id = ? AND deleted_at IS NULL')
    .run(new Date().toISOString(), projectId);
  return ids;
}

export function untrashProjectImages(ctx: DbCtx, ids: string[]): void {
  ctx.sqlite
    .prepare('UPDATE image SET deleted_at = NULL WHERE id IN (SELECT value FROM json_each(?))')
    .run(JSON.stringify(ids));
}

/**
 * Ein Projekt ist endgültig weg – und mit ihm jedes seiner Bilder, auch die
 * einzeln im Papierkorb, samt den Ordnern der Galerie. In der Ablage verschwindet
 * damit der ganze Projektordner. Gibt zurück, wie viele Bilder es waren.
 */
export function purgeProjectImages(ctx: DbCtx, projectId: string): number {
  const ids = (
    ctx.sqlite.prepare('SELECT id FROM image WHERE project_id = ?').all(projectId) as { id: string }[]
  ).map((r) => r.id);
  const single = ctx.sqlite.prepare("DELETE FROM trash WHERE kind = 'image' AND payload LIKE ?");
  for (const id of ids) {
    single.run(`%"${id}"%`);
    // Die Texte des Projekts sind schon weg; was an anderen Stellen noch darauf
    // zeigt, bekommt den Hinweis wie beim einzelnen Bild.
    purgeImage(ctx, id);
  }
  ctx.sqlite.prepare('DELETE FROM image_folder WHERE project_id = ?').run(projectId);
  return ids.length;
}

/** Die Bild-ID aus einem Papierkorb-Eintrag, oder `null` bei allem anderen. */
export function imageIdIn(entry: { kind: string; payload: string }): string | null {
  if (entry.kind !== 'image') return null;
  try {
    return (JSON.parse(entry.payload) as { row?: { id?: string } }).row?.id ?? null;
  } catch {
    return null;
  }
}

/** Die Projekt-ID aus einem Papierkorb-Eintrag eines Projekts, sonst `null`. */
const projectIdIn = (entry: { kind: string; payload: string }): string | null => {
  if (entry.kind !== 'project') return null;
  try {
    const id = (JSON.parse(entry.payload) as { row?: { id?: unknown } }).row?.id;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
};

/**
 * Beim Leeren des Papierkorbs: für jeden Bild-Eintrag fällt auch die Zeile, für
 * jedes Projekt alle seine Bilder. Gibt zurück, wie viele Bilder es waren – das
 * gehört in die Meldung, denn anders als beim übrigen Papierkorb bringt ein
 * „Rückgängig“ die Bytes nicht zurück. `final` sind die Einträge, die deshalb
 * nicht in die Rückgängig-Liste dürfen.
 */
export function purgeImagesFor<E extends { kind: string; payload: string }>(
  ctx: DbCtx,
  entries: E[],
): { images: number; final: Set<E> } {
  let images = 0;
  const final = new Set<E>();
  for (const e of entries) {
    const id = imageIdIn(e);
    if (id) {
      purgeImage(ctx, id);
      images++;
      final.add(e);
      continue;
    }
    const projectId = projectIdIn(e);
    if (!projectId) continue;
    const n = purgeProjectImages(ctx, projectId);
    images += n;
    if (n + purgeProjectFiles(ctx, projectId)) final.add(e);
  }
  return { images, final };
}

/* -------------------------------------------------------------- Abgleich */

export type SyncResult = {
  /** Kopien, deren Bytes jetzt im eigenen Projektordner liegen. */
  copied: number;
  /** Dateien, die in der Ablage gelöscht wurden. */
  deleted: number;
  /** Bilder ohne Projekt, die weggefallen sind. */
  orphans: number;
  errors: number;
};

/**
 * Bringt Ablage und Datenbank in Einklang, ein Schritt nach dem anderen und
 * jeder für sich wiederholbar:
 *
 * 1. Bilder ohne Projekt fallen weg – die gibt es nicht mehr. Ebenso Bilder,
 *    deren Projekt weder da ist noch im Papierkorb liegt.
 * 2. Kopien bekommen ihre eigene Datei.
 * 3. Was endgültig gelöscht wurde, verschwindet aus der Ablage.
 *
 * Läuft nie doppelt: ein zweiter Aufruf bekommt den laufenden Durchgang.
 */
export function syncImages(ctx: DbCtx): Promise<SyncResult> {
  const lane = laneOf(ctx);
  if (!lane.running) {
    lane.running = runSync(ctx, lane).finally(() => {
      lane.running = null;
    });
  }
  return lane.running;
}

/** Stößt den Abgleich kurz nach einer Änderung an – mehrere Änderungen, ein Durchgang. */
export function kickSync(ctx: DbCtx, ms = 300): void {
  const lane = laneOf(ctx);
  if (lane.timer) return;
  lane.timer = setTimeout(() => {
    lane.timer = null;
    if (!ctx.sqlite.open) return;
    syncImages(ctx).catch((e: unknown) => console.error(tx('images.imageSyncFailed'), e));
  }, ms);
  lane.timer.unref();
}

async function runSync(ctx: DbCtx, lane: Lane): Promise<SyncResult> {
  const store = imageStore(ctx);
  const out: SyncResult = { copied: 0, deleted: 0, orphans: 0, errors: 0 };

  // 1. Ohne Projekt
  out.orphans = ctx.sqlite.transaction(() => {
    const trashed = new Set(
      (ctx.sqlite.prepare("SELECT payload FROM trash WHERE kind = 'project'").all() as { payload: string }[])
        .map((e) => projectIdIn({ kind: 'project', payload: e.payload }))
        .filter((id): id is string => !!id),
    );
    const orphans = (
      ctx.sqlite
        .prepare('SELECT id, project_id FROM image WHERE project_id IS NULL OR project_id NOT IN (SELECT id FROM project)')
        .all() as { id: string; project_id: string | null }[]
    ).filter((r) => !r.project_id || !trashed.has(r.project_id));
    for (const r of orphans) {
      ctx.sqlite.prepare("DELETE FROM trash WHERE kind = 'image' AND payload LIKE ?").run(`%"${r.id}"%`);
      purgeImage(ctx, r.id);
    }
    return orphans.length;
  })() as number;

  // 2. Kopien
  const pending = ctx.sqlite
    .prepare('SELECT id, project_id, mime, copy_from FROM image WHERE copy_from IS NOT NULL AND project_id IS NOT NULL')
    .all() as { id: string; project_id: string; mime: string; copy_from: string }[];
  for (const r of pending) {
    if (lane.failed.has(r.id)) continue;
    const key = storageKey(r.project_id, r.id);
    try {
      await store.copy(bigKey(r.copy_from, r.mime), bigKey(key, r.mime));
      await store.copy(smallKey(r.copy_from), smallKey(key));
      const done = ctx.sqlite
        .prepare('UPDATE image SET copy_from = NULL WHERE id = ? AND copy_from = ?')
        .run(r.id, r.copy_from).changes;
      if (done) out.copied++;
    } catch (e) {
      out.errors++;
      lane.failed.add(r.id);
      console.error(tx('images.imageCouldNotBeCopied', r.id, r.copy_from), e);
    }
  }

  // 3. Aufräumen
  const gone = ctx.sqlite.prepare('SELECT key, mime, image_id FROM image_gone').all() as {
    key: string;
    mime: string;
    image_id: string;
  }[];
  for (const g of gone) {
    if (lane.uploading.has(g.key)) continue;
    // Inzwischen wieder da (dasselbe Bild neu eingefügt), oder noch Original einer Kopie.
    const needed = ctx.sqlite
      .prepare('SELECT 1 FROM image WHERE id = ? OR copy_from = ? LIMIT 1')
      .get(g.image_id, g.key);
    if (needed) {
      if (ctx.sqlite.prepare('SELECT 1 FROM image WHERE id = ?').get(g.image_id)) {
        ctx.sqlite.prepare('DELETE FROM image_gone WHERE key = ?').run(g.key);
      }
      continue;
    }
    const job = (async () => {
      await store.delete(bigKey(g.key, g.mime));
      await store.delete(smallKey(g.key));
    })();
    lane.deleting.set(g.key, job.catch(() => undefined));
    try {
      await job;
      ctx.sqlite.prepare('DELETE FROM image_gone WHERE key = ?').run(g.key);
      out.deleted++;
    } catch (e) {
      out.errors++;
      console.error(tx('images.imageCouldNotBeDeleted', g.key), e);
    } finally {
      lane.deleting.delete(g.key);
    }
  }

  return out;
}

/** So alt muss eine Datei ohne Zeile sein, bevor `sweepStore` sie löscht. */
const SWEEP_AGE_MS = 60 * 60_000;

/**
 * Das Netz unter allem: löscht Dateien in der Ablage, zu denen es kein Bild
 * mehr gibt – etwa weil der Server zwischen Hochladen und Speichern starb. Nur
 * ältere Dateien, damit ein Hochladen, das gerade läuft, seine nicht verliert.
 */
export async function sweepStore(ctx: DbCtx, now = Date.now()): Promise<number> {
  const store = imageStore(ctx);
  const PATTERN = /^projekte\/([^/]+)\/bilder\/(b[A-Za-z0-9_-]+?)(-klein)?\.(webp|png)$/;
  let n = 0;
  for (const o of await store.list('projekte/')) {
    if (now - o.modified.getTime() < SWEEP_AGE_MS) continue;
    const m = PATTERN.exec(o.key);
    if (!m) continue;
    const [, projectId, id] = m as unknown as [string, string, string];
    const base = storageKey(projectId, id);
    if (laneOf(ctx).uploading.has(base)) continue;
    const needed = ctx.sqlite
      .prepare('SELECT 1 FROM image WHERE (id = ? AND project_id = ?) OR copy_from = ? LIMIT 1')
      .get(id, projectId, base);
    if (needed) continue;
    await store.delete(o.key);
    n++;
  }
  return n;
}

/** Width and height as they stand in a PNG or WebP; `null` for anything else. */
export function sizeOf(b: Buffer): { width: number; height: number } | null {
  if (b.length < 30) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') return null;
  const kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
  if (kind === 'VP8L') {
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return kind === 'VP8 ' ? { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff } : null;
}
