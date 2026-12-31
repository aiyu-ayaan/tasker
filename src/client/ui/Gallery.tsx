import { ProjectMark } from './ProjectMark.js';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ImageEntry, ImageFolder, ImageUse } from '../api.js';
import { imageUrl } from '../api.js';
import { folderPath, scopeProjectIds, useStore } from '../store.js';
import { startTilt } from './cardTilt.js';
import { dragSource, dropTarget, useZone } from './dnd.js';
import { hasFiles, useUpload } from './imageDrop.js';
import { noteTitle } from './NotesNav.js';
import { humanSize } from './imageFile.js';
import { useMenu, type MenuItem } from './Menu.js';
import { coverMenu } from './Cards.js';
import { FILE } from '../file.js';
import { LOCALE, tx } from '../../shared/i18n/index.js';

/**
 * Die Galerie: ein Bestand wie das Archiv, keine Liste von Aufgaben. Sie zeigt
 * zu jedem Bild, wo es steckt, und hilft beim Aufräumen – denn ein Bild, das
 * niemand mehr erwähnt, merkt sonst niemand.
 *
 * Wer ein Bild verwendet, wird beim Laden nachgesehen und nicht mitgeschrieben
 * (siehe images.ts). „Ohne Verwendung“ ist deshalb eine Auskunft und keine
 * Vermutung – das ist bei einer Ansicht, aus der heraus gelöscht wird, der
 * entscheidende Punkt.
 */

type Filter = 'alle' | 'ungenutzt' | 'archiviert' | 'papierkorb' | 'alt';
type Sort = 'neu' | 'gross';

const FILTER_LABEL: Record<Filter, string> = {
  alle: tx('gallery.all'),
  ungenutzt: tx('gallery.unused'),
  archiviert: tx('gallery.onlyArchivedLeft'),
  papierkorb: tx('gallery.onlyInTrashLeft'),
  alt: tx('gallery.olderThan'),
};

/** Die Altersstufen des letzten Filters. */
const AGES: { months: number; label: string }[] = [
  { months: 3, label: tx('gallery.3Months') },
  { months: 6, label: tx('gallery.6Months') },
  { months: 12, label: tx('gallery.1Year') },
  { months: 24, label: tx('gallery.2Years') },
];

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const uses = (b: ImageEntry): ImageUse[] => [
  ...(b.usage?.live ?? []),
  ...(b.usage?.archived ?? []),
  ...(b.usage?.trashed ?? []),
];

/** Nur noch da drin, und sonst nirgends. */
const onlyIn = (b: ImageEntry, where: 'archived' | 'trashed'): boolean => {
  const u = b.usage;
  if (!u || !u[where].length) return false;
  return !u.live.length && (where === 'archived' ? !u.trashed.length : !u.archived.length);
};

export function Gallery() {
  const state = useStore();
  const { images, loadImages, scope, trashImage, restoreImage, select, reveal } = state;
  const { ws, imageSel, setImageSel, toggleImageSel, clearImageSel, trashImages } = state;
  const { folders, folderAt, openFolder, addFolder, renameFolder, deleteFolder, sortIntoFolder } = state;
  const [filter, setFilter] = useState<Filter>('alle');
  const [months, setMonths] = useState(12);
  const [sort, setSort] = useState<Sort>('neu');
  const [over, setOver] = useState(false);
  /** Ankerkachel für die Bereichsauswahl mit der Umschalttaste. */
  const [anchor, setAnchor] = useState<string | null>(null);
  const menu = useMenu();
  const projectId = scope === 'all' ? null : scope;
  const here = folders.find((f) => f.id === folderAt) ?? null;
  // Im Ordner gilt dessen Projekt: dort abgelegte Bilder gehören dorthin.
  const uploader = useUpload(here ? here.projectId : projectId, folderAt);

  // Every time: text stored since the last look changes who uses what.
  useEffect(() => void loadImages(), [loadImages]);

  // Ein anderer Filter zeigt andere Bilder; eine Auswahl, die man nicht mehr
  // sieht, aber noch löschen könnte, wäre eine Falle.
  useEffect(() => {
    clearImageSel();
    setAnchor(null);
  }, [filter, months, scope, clearImageSel]);

  const projectIds = scopeProjectIds(state);
  /** With several projects in view, pictures and folders say whose they are. */
  const whose = (id: string | null): React.ReactNode => {
    const p = projectIds.length > 1 && id ? ws?.project(id) : null;
    return p ? (
      <span className="gal-meta">
        <ProjectMark of={p} /> {p.name}
      </span>
    ) : null;
  };

  /** Ein Ordner mit allem, was darin liegt – für Zählung und für die Filter. */
  const subtree = useCallback(
    (id: string): Set<string> => {
      const ids = new Set([id]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const f of folders) {
          if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) {
            ids.add(f.id);
            grew = true;
          }
        }
      }
      return ids;
    },
    [folders],
  );

  const shown = useMemo(() => {
    const cutoff = new Date(Date.now() - months * 30 * 864e5).toISOString();
    // „Alle“ zeigt einen Ordner; die übrigen Filter suchen – und zwar in diesem
    // Ordner und allem darunter, sonst verlöre die Suche ihren Ort.
    const tree = folderAt ? subtree(folderAt) : null;
    const list = images.filter((b) => {
      // Ein Bild aus einem gelöschten Projekt hat keinen Bezug mehr – es steht
      // unter „Alle Projekte“ und muss dort erreichbar bleiben.
      const bekannt = !b.projectId || projectIds.includes(b.projectId);
      if (scope !== 'all' && !bekannt) return false;
      if (b.deletedAt) return false;
      if (filter === 'alle') {
        if ((b.folderId ?? null) !== folderAt) return false;
      } else if (tree && !(b.folderId && tree.has(b.folderId))) {
        return false;
      }
      switch (filter) {
        case 'ungenutzt':
          return uses(b).length === 0;
        case 'archiviert':
          return onlyIn(b, 'archived');
        case 'papierkorb':
          return onlyIn(b, 'trashed');
        case 'alt':
          return b.createdAt < cutoff;
        default:
          return true;
      }
    });
    return list.sort((a, b) => (sort === 'gross' ? b.size - a.size : b.createdAt.localeCompare(a.createdAt)));
  }, [images, filter, months, sort, scope, projectIds, folderAt, subtree]);

  const total = shown.reduce((n, b) => n + b.size, 0);
  const deleted = images.filter((b) => b.deletedAt);
  const ungenutzt = images.filter((b) => !b.deletedAt && uses(b).length === 0);

  /** Die Ordner dieser Ebene. Ein Ordner ohne Projekt steht überall. */
  const hier = folders
    .filter((f) => (f.parentId ?? null) === folderAt)
    .filter((f) => scope === 'all' || !f.projectId || projectIds.includes(f.projectId))
    .sort((a, b) => a.name.localeCompare(b.name, LOCALE));

  /** Wie viele Bilder in einem Ordner liegen – samt allem darunter. */
  const countInFolder = (id: string): number => {
    const ids = subtree(id);
    return images.filter((b) => !b.deletedAt && b.folderId && ids.has(b.folderId)).length;
  };

  const spur = folderPath(folderAt, folders);

  /**
   * Eine Verwendung anspringen. Die Vorgaben für Titelbilder haben keine Zeile
   * in der Liste – dafür öffnet sich der Dialog, in dem sie gesetzt werden.
   */
  const goUse = (u: ImageUse): void => {
    if (u.kind === 'project') state.openMarks(u.id);
    else if (u.kind === 'mark') state.openMarks(ws?.mark(u.id)?.projectId);
    else {
      select(u.id);
      reveal(u.id);
    }
  };

  /** Anklicken: einzeln, mit Strg dazu, mit Umschalt der Bereich dazwischen. */
  const pick = (e: React.MouseEvent, id: string): void => {
    if (e.ctrlKey || e.metaKey) {
      toggleImageSel(id);
      setAnchor(id);
      return;
    }
    const ids = shown.map((b) => b.id);
    const from = anchor ? ids.indexOf(anchor) : -1;
    const to = ids.indexOf(id);
    if (e.shiftKey && from >= 0 && to >= 0) {
      setImageSel(ids.slice(Math.min(from, to), Math.max(from, to) + 1));
      return;
    }
    setImageSel([id]);
    setAnchor(id);
  };

  /**
   * Die Sammelaktionen im Kontextmenü. „Anhängen“ gibt es hier nicht – im
   * Menü machte es das Menü unruhig, und der offene Inspektor nimmt Bilder
   * per Ziehen (Wunsch des Nutzers).
   */
  const bulkMenu = (ids: string[]): MenuItem[] => {
    const list = ids.map((id) => images.find((b) => b.id === id)).filter((b) => !!b);
    return [
      ...(list.length > 1 ? [{ head: count(list.length, tx('gallery.image'), tx('gallery.images')) + tx('gallery.selected') } as MenuItem] : []),
      // Titelbilder: für genau ein Bild – als Vorgabe für Projekt, Abschnitt
      // und Markierung.
      ...(ws
        ? coverMenu(ws, scope === 'all' ? null : scope, list.length === 1 ? (list[0]?.id ?? null) : null)
        : []),
      { label: tx('gallery.moveToFolder'), sub: folderTargets((to) => void sortIntoFolder(ids, to)) },
      { sep: true },
      { label: tx('gallery.selectAll'), onSelect: () => setImageSel(shown.map((b) => b.id)) },
      { label: tx('gallery.clearSelection'), disabled: !imageSel.size, onSelect: clearImageSel },
      { sep: true },
      {
        label: list.length > 1 ? tx('gallery.imagesToTrash', list.length) : tx('gallery.moveToTrash'),
        danger: true,
        onSelect: () => void trashImages(ids),
      },
      {
        label: list.length > 1 ? tx('gallery.deleteImagesPermanently', list.length) : tx('gallery.deletePermanently'),
        danger: true,
        onSelect: () => void state.destroyImages(ids),
      },
    ];
  };

  /**
   * Alle Ordner als Ziele, eingerückt nach Tiefe – dieselbe Liste dient dem
   * Einsortieren von Bildern und dem Umhängen eines Ordners. `skip` nimmt den
   * Ordner samt Inhalt heraus, der gerade selbst verschoben wird.
   */
  const folderTargets = (go: (to: string | null) => void, skip?: string): MenuItem[] => {
    const aus = skip ? subtree(skip) : null;
    const out: MenuItem[] = [{ label: tx('gallery.toTheVeryTop'), onSelect: () => go(null) }];
    const walk = (parent: string | null, depth: number): void => {
      for (const f of folders
        .filter((f) => (f.parentId ?? null) === parent)
        .filter((f) => scope === 'all' || !f.projectId || projectIds.includes(f.projectId))
        .sort((a, b) => a.name.localeCompare(b.name, LOCALE))) {
        if (aus?.has(f.id)) continue;
        out.push({ label: '   '.repeat(depth) + f.name, onSelect: () => go(f.id) });
        walk(f.id, depth + 1);
      }
    };
    walk(null, 0);
    return out.length > 1 ? out : [{ label: tx('gallery.noFoldersYet'), disabled: true }];
  };

  /** Das Menü einer Ordnerkachel. */
  const folderMenu = (folder: ImageFolder): MenuItem[] => [
    { label: tx('gallery.open'), onSelect: () => openFolder(folder.id) },
    {
      label: tx('gallery.rename'),
      sub: [{ input: folder.name, onSubmit: (name) => void renameFolder(folder.id, name) }],
    },
    { label: tx('gallery.moveTo'), sub: folderTargets((to) => void moveFolderTo(folder, to), folder.id) },
    { sep: true },
    { label: tx('gallery.newFolderInside'), sub: [{ input: tx('gallery.name'), onSubmit: (name) => void addFolder(name, folder.projectId, folder.id) }] },
    { sep: true },
    // Zwei verschiedene Dinge, deshalb zwei Einträge: die Hülle wegnehmen oder
    // den Inhalt mitnehmen. Verloren geht dabei nichts – die Bilder gehen in
    // den Papierkorb und sind von dort einzeln zurückzuholen.
    { label: tx('gallery.dissolveFolder'), danger: true, onSelect: () => void deleteFolder(folder.id) },
    { label: tx('gallery.deleteFolder'), danger: true, onSelect: () => void deleteFolder(folder.id, true) },
  ];

  const moveFolderTo = (folder: ImageFolder, to: string | null): Promise<void> =>
    state.moveFolder(folder.id, to);

  /**
   * Das Menü der freien Fläche – hier entsteht ein Ordner an der Stelle, an der
   * man gerade steht. Rechtsklick statt Knopf: so liegt die Handlung dort, wo
   * sie wirkt, und die Leiste bleibt frei.
   */
  const emptyMenu = (): MenuItem[] => [
    {
      label: tx('gallery.newFolder'),
      sub: [
        {
          input: tx('gallery.folderName'),
          onSubmit: (name) => void addFolder(name, here ? here.projectId : projectId, folderAt),
        },
      ],
    },
    { sep: true },
    { label: tx('gallery.selectAll'), disabled: !shown.length, onSelect: () => setImageSel(shown.map((b) => b.id)) },
    { label: tx('gallery.clearSelection'), disabled: !imageSel.size, onSelect: clearImageSel },
  ];

  /**
   * Rechtsklick auf eine Kachel außerhalb der Auswahl meint nur diese Kachel –
   * er öffnet ihr Menü, wählt sie aber nicht aus (wie bei den Zeilen der Liste).
   */
  const onContext = (e: React.MouseEvent, id: string): void => {
    e.preventDefault();
    if (FILE) return;
    const ids = imageSel.has(id) ? [...imageSel] : [id];
    menu.openAtPoint(e.clientX, e.clientY, bulkMenu(ids));
  };

  /** Dateien ins Fenster gezogen: hier landen sie nur im Bestand. */
  const dropZone = {
    onDragOver: (e: React.DragEvent) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: React.DragEvent) => {
      setOver(false);
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      void uploader.upload(e.dataTransfer.files);
    },
  };

  return (
    <div className={`gallery ${over ? 'dz-on' : ''}`} {...(FILE ? {} : dropZone)}>
      {/* Die Spur: wo man steht, und zugleich der Weg zurück. Man kann Bilder
          und Ordner auf eine Stufe ziehen, um sie dorthin zu heben. */}
      <div className="gal-path">
        <Crumb id={null} label={tx('gallery.allImages')} at={folderAt} onGo={openFolder} />
        {spur.map((f) => (
          <span key={f.id} className="gal-crumb-wrap">
            <span className="sep" aria-hidden="true">
              ›
            </span>
            <Crumb id={f.id} label={f.name} at={folderAt} onGo={openFolder} />
          </span>
        ))}
      </div>

      <div className="gal-bar">
        <div className="seg" role="radiogroup" aria-label={tx('gallery.filter')}>
          {(Object.keys(FILTER_LABEL) as Filter[]).map((f) => (
            <button
              key={f}
              role="radio"
              aria-checked={filter === f}
              className={filter === f ? 'on' : ''}
              onClick={() => setFilter(f)}
            >
              {FILTER_LABEL[f]}
            </button>
          ))}
        </div>

        {filter === 'alt' && (
          <select
            className="gal-age"
            aria-label={tx('gallery.age')}
            value={months}
            onChange={(e) => setMonths(Number(e.target.value))}
          >
            {AGES.map((a) => (
              <option key={a.months} value={a.months}>
                {a.label}
              </option>
            ))}
          </select>
        )}

        <span className="spacer" />

        <select
          className="gal-age"
          aria-label={tx('gallery.sorting')}
          value={sort}
          onChange={(e) => setSort(e.target.value as Sort)}
        >
          <option value="neu">{tx('gallery.newestFirst')}</option>
          <option value="gross">{tx('gallery.largestFirst')}</option>
        </select>

        <span className="sum">
          {count(shown.length, tx('gallery.image'), tx('gallery.images'))} · {humanSize(total)}
        </span>

        {/* Die Verwendungen werden beim Laden nachgesehen – nach Änderungen
            anderswo holt man sich damit den frischen Stand. */}
        <button
          className="btn tiny ghost"
          title={tx('gallery.reReadTheCollectionAnd')}
          onClick={() => void loadImages()}
        >
          {tx('gallery.refresh')}
        </button>
      </div>

      {/* Gescrollt wird nur unterhalb der Leiste – so verdeckt sie nichts. */}
      <div
        className="gal-scroll"
        // Daneben geklickt heißt: nichts mehr gemeint – die Leiste zum Aufräumen
        // hebt die Auswahl aber nicht auf.
        onClick={(e) => {
          if (!(e.target as HTMLElement).closest('.gal-item, .gal-sweep')) clearImageSel();
        }}
        // Rechtsklick daneben: das Menü der Fläche, nicht das einer Kachel.
        onContextMenu={(e) => {
          if ((e.target as HTMLElement).closest('.gal-item')) return;
          e.preventDefault();
          if (!FILE) menu.openAtPoint(e.clientX, e.clientY, emptyMenu());
        }}
      >
      {!FILE && ungenutzt.length > 0 && filter === 'ungenutzt' && (
        <div className="gal-sweep">
          <span>{count(ungenutzt.length, tx('gallery.imageIs'), tx('gallery.imagesAre'))}{' '}{tx('gallery.notMentionedAnywhereAnymore')}</span>
          <button
            className="btn tiny ghost"
            onClick={() => {
              for (const b of ungenutzt) void trashImage(b.id);
            }}
          >
            {tx('gallery.moveAllToTrash')}
          </button>
        </div>
      )}

      {/* Unter einem Filter verschwinden die Ordner – dann ist es eine Suche
          und keine Ablage. Das sollte dastehen, sonst wirkt der Bestand leer. */}
      {filter !== 'alle' && folders.length > 0 && (
        <div className="gal-hint">
          {tx('gallery.searchingInAllFolders')}{here ? tx('gallery.below', here.name) : ''}.
        </div>
      )}

      {shown.length === 0 && (filter !== 'alle' || hier.length === 0) ? (
        <div className="empty-state">
          {here
            ? tx('gallery.thisFolderIsEmptyDrag')
            : images.length
              ? tx('gallery.noImageMatchesThisFilter')
              : tx('gallery.noImagesYetAddOne')}
        </div>
      ) : (
        <div className="gal-grid">
          {filter === 'alle' &&
            hier.map((f) => (
              <FolderTile
                key={f.id}
                folder={f}
                count={countInFolder(f.id)}
                project={whose(f.projectId)}
                onOpen={() => openFolder(f.id)}
                onMenu={(e) => {
                  e.preventDefault();
                  if (!FILE) menu.openAtPoint(e.clientX, e.clientY, folderMenu(f));
                }}
              />
            ))}
          {shown.map((b) => (
            <figure
              key={b.id}
              className={`gal-item ${imageSel.has(b.id) ? 'sel' : ''}`}
              aria-selected={imageSel.has(b.id)}
              onClick={(e) => pick(e, b.id)}
              onContextMenu={(e) => onContext(e, b.id)}
              {...dragSource('image', b.id)}
              // Bilder kippen beim Ziehen wie die Karten (`cardTilt.ts`).
              onDragStart={(e) => {
                dragSource('image', b.id).onDragStart(e);
                startTilt(e);
              }}
            >
              <img src={imageUrl(b.id, 'klein')} alt={b.name} loading="lazy" draggable={false} />
              <figcaption>
                <span className="gal-name" title={b.name}>
                  {b.name}
                </span>
                <span className="gal-meta">
                  {b.width}×{b.height} · {humanSize(b.size)}
                </span>
                {whose(b.projectId)}
                {/* Die Verweise darin springen weg – ein Klick darauf ist keine Auswahl. */}
                <Usage entry={b} onGo={goUse} />
                {!FILE && <button
                  className="linkish gal-del"
                  title={tx('gallery.moveToTrash')}
                  onClick={(e) => {
                    e.stopPropagation();
                    void trashImage(b.id);
                  }}
                >
                  {tx('gallery.delete')}
                </button>}
              </figcaption>
            </figure>
          ))}
        </div>
      )}

      {deleted.length > 0 && (
        <div className="gal-deleted">
          <h3>{tx('gallery.inTrash')}</h3>
          <div className="gal-grid">
            {deleted.map((b) => (
              <figure key={b.id} className="gal-item gone">
                <img src={imageUrl(b.id, 'klein')} alt={b.name} loading="lazy" />
                <figcaption>
                  <span className="gal-name">{b.name}</span>
                  <span className="gal-meta">{humanSize(b.size)}</span>
                  <button className="linkish" onClick={() => void restoreImage(b.id)}>
                    {tx('gallery.restore')}
                  </button>
                </figcaption>
              </figure>
            ))}
          </div>
        </div>
      )}
      </div>
      {menu.node}
    </div>
  );
}

/**
 * Eine Stufe der Spur. Sie ist zugleich Ablagefläche: ein Bild oder ein Ordner
 * darauf gezogen wandert eine oder mehrere Ebenen nach oben, ohne dass man erst
 * dorthin wechseln muss.
 */
function Crumb({
  id,
  label,
  at,
  onGo,
}: {
  id: string | null;
  label: string;
  at: string | null;
  onGo: (id: string | null) => void;
}) {
  const target = { type: 'folder', id } as const;
  const zone = useZone(target);
  return (
    <button
      className={`gal-crumb ${at === id ? 'on' : ''} ${zone ? 'dz-into' : ''}`}
      onClick={() => onGo(id)}
      {...dropTarget(target)}
    >
      {label}
    </button>
  );
}

/** Ein Ordner im Raster – er sieht aus wie eine Kachel und nimmt welche auf. */
function FolderTile({
  folder,
  count: n,
  project,
  onOpen,
  onMenu,
}: {
  folder: ImageFolder;
  count: number;
  project: React.ReactNode;
  onOpen: () => void;
  onMenu: (e: React.MouseEvent) => void;
}) {
  const target = { type: 'folder', id: folder.id } as const;
  const zone = useZone(target);
  return (
    <figure
      className={`gal-item gal-folder ${zone ? 'dz-into' : ''}`}
      onClick={onOpen}
      onContextMenu={onMenu}
      {...dragSource('folder', folder.id)}
      {...dropTarget(target)}
      // Ordner kippen beim Ziehen wie Bilder und Karten (`cardTilt.ts`).
      onDragStart={(e) => {
        dragSource('folder', folder.id).onDragStart(e);
        startTilt(e);
      }}
    >
      <div className="gal-folder-face" aria-hidden="true">
        📁
      </div>
      <figcaption>
        <span className="gal-name" title={folder.name}>
          {folder.name}
        </span>
        <span className="gal-meta">{n === 1 ? tx('gallery.1Image') : tx('gallery.images2', n)}</span>
        {project}
      </figcaption>
    </figure>
  );
}

/** Die Vorgaben für Titelbilder, so wie sie in der Verwendung heißen. */
const USE_KIND: Partial<Record<ImageUse['kind'], string>> = {
  project: tx('gallery.project'),
  mark: tx('gallery.mark'),
};

/** Wo das Bild steckt – anklickbar, der Klick springt dorthin. */
function Usage({ entry, onGo }: { entry: ImageEntry; onGo: (use: ImageUse) => void }) {
  const u = entry.usage;
  const alle = uses(entry);
  // The server cannot name a page after its heading; the page here can.
  const notes = useStore((s) => s.boot?.notes);
  const titled = (e: ImageUse): string => {
    const note = e.kind === 'note' ? notes?.find((n) => n.id === e.id) : null;
    return note ? noteTitle(note) : e.title || tx('gallery.untitled');
  };
  if (!alle.length) return <span className="gal-use none">{tx('gallery.unused')}</span>;

  return (
    <span className="gal-use">
      {u?.live.map((e) => (
        <button
          key={e.id}
          className="linkish"
          onClick={(ev) => {
            ev.stopPropagation();
            onGo(e);
          }}
          title={USE_KIND[e.kind] ? tx('gallery.defaultForCoverImagesManage') : tx('gallery.jumpThere')}
        >
          {e.kind === 'milestone' ? '◆ ' : ''}
          {USE_KIND[e.kind] ? `${USE_KIND[e.kind]}: ` : ''}
          {titled(e)}
        </button>
      ))}
      {/* Archiviertes und Gelöschtes ist nicht anspringbar – es steht nicht in der Liste. */}
      {!!u?.archived.length && <span className="gal-tag">{count(u.archived.length, tx('gallery.archived'), tx('gallery.archived'))}</span>}
      {!!u?.trashed.length && <span className="gal-tag">{count(u.trashed.length, tx('gallery.inTrash2'), tx('gallery.inTrash2'))}</span>}
    </span>
  );
}
