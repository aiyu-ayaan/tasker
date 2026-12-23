import { useCallback, useState } from 'react';
import { ApiError, api, imageMarkdown, type FileMeta, type ImageMeta } from '../api.js';
import { useStore } from '../store.js';
import { ImageRejected, imagesIn, prepareImage } from './imageFile.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * Bilder kommen auf zwei Wegen herein: eingefügt aus der Zwischenablage oder
 * ins Fenster gezogen. Einen Dateidialog gibt es bewusst nicht.
 *
 * Beide Wege enden hier: verkleinern, nach WebP umwandeln, hochladen. Was
 * danach mit dem Bild geschieht, entscheidet die Stelle, die den Haken benutzt
 * – der Editor setzt es an der Cursorposition ein, die Karte hängt es an den
 * Text an, die Galerie legt es nur ab.
 */

export type Uploader = {
  /** Lädt hoch und gibt die Angaben zurück; `null`, wenn nichts dabei war. */
  upload: (files: FileList | File[] | null | undefined) => Promise<ImageMeta[]>;
  /** Während der Umwandlung – der Vorgang kann einen Moment dauern. */
  busy: boolean;
};

/**
 * Wohin hochgeladen wird: ein Ordner der Galerie (`null` = ganz oben) oder ein
 * Ordner oben im Projekt, der nach Namen gesucht und bei Bedarf angelegt wird.
 */
export type UploadFolder = string | null | { top: string };

/** Der Ordner mit diesem Namen oben im Projekt – legt ihn an, wenn es ihn nicht gibt. */
export async function topFolder(projectId: string | null, name: string): Promise<string> {
  const find = (): string | undefined =>
    useStore.getState().folders.find((f) => f.projectId === projectId && !f.parentId && f.name === name)?.id;
  // Ohne geladene Galerie kennt der Speicher die Ordner noch nicht.
  if (!useStore.getState().imagesLoaded) await useStore.getState().loadImages();
  const known = find();
  if (known) return known;
  const folder = await api.addFolder({ projectId, parentId: null, name });
  await useStore.getState().loadImages();
  return folder.id;
}

/** As much as the server takes; larger ones are not sent at all. */
const MAX_FILE_MB = 60;

/** Uploads files as they are. What cannot be uploaded is said and left out. */
export async function uploadFiles(list: FileList | File[] | null | undefined, projectId: string): Promise<FileMeta[]> {
  const { say } = useStore.getState();
  const done: FileMeta[] = [];
  let failed: string | null = null;
  for (const file of [...(list ?? [])]) {
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      failed = tx('files.tooLarge', MAX_FILE_MB);
      continue;
    }
    say(tx('sectionEditor.uploading', file.name));
    try {
      done.push(await api.addFile(projectId, file));
    } catch (e) {
      failed = e instanceof ApiError && !e.message.startsWith('HTTP') ? e.message : tx('sectionEditor.uploadFailed', file.name);
    }
  }
  if (failed ?? done.length) say(failed ?? tx('sectionEditor.uploaded', done.at(-1)!.name));
  return done;
}

export function useUpload(projectId: string | null, folder: UploadFolder = null): Uploader {
  const top = folder && typeof folder === 'object' ? folder.top : null;
  const folderAt = typeof folder === 'string' ? folder : null;
  const [busy, setBusy] = useState(false);

  const upload = useCallback(
    async (list: FileList | File[] | null | undefined): Promise<ImageMeta[]> => {
      const files = imagesIn(list);
      if (!files.length) return [];
      // Bilder gehören immer zu einem Projekt – unter „Alle Projekte“ fehlt es.
      if (!projectId) {
        useStore.setState({ toast: tx('imageDrop.imagesBelongToAProject'), toastUndo: false });
        return [];
      }
      const { imageMaxKb, imageMaxEdge } = useStore.getState().settings;
      setBusy(true);
      useStore.setState({ toast: files.length > 1 ? tx('imageDrop.preparingImages', files.length) : tx('imageDrop.preparingImage'), toastUndo: false });
      const done: ImageMeta[] = [];
      try {
        const folderId = top ? await topFolder(projectId, top) : folderAt;
        for (const file of files) {
          const prepared = await prepareImage(file, { maxKb: imageMaxKb, maxEdge: imageMaxEdge });
          done.push(await api.addImage({ ...prepared, projectId, folderId }));
        }
        useStore.setState({
          toast: done.length > 1 ? tx('imageDrop.imagesAdded', done.length) : tx('imageDrop.imageAdded'),
          toastUndo: false,
        });
      } catch (e) {
        useStore.setState({
          toast:
            e instanceof ImageRejected
              ? e.message
              : e instanceof Error
                ? e.message
                : tx('imageDrop.theImageCouldNotBe'),
          toastUndo: false,
        });
      } finally {
        setBusy(false);
        // Our own change does not come back over the event stream.
        if (done.length) refreshGallery();
      }
      return done;
    },
    [projectId, folderAt, top],
  );

  return { upload, busy };
}

/**
 * Die Galerie zieht mit, wenn sie geladen ist – sonst fehlt das eben
 * hinzugefügte Bild dort, bis man neu lädt: der eigene Tab bekommt seinen Hall
 * aus dem Änderungs-Strom ja nicht zurück.
 *
 * Aufgerufen wird das erst, wenn auch der Text steht. Sonst sähe die Galerie
 * das Bild, hätte die Verwendung aber noch nicht gesehen und schriebe „Ohne
 * Verwendung“ darunter.
 */
export const refreshGallery = (): void => {
  if (useStore.getState().imagesLoaded) void useStore.getState().loadImages();
};

/**
 * Eine Datei von außen über einem Feld: `dragleave` kommt auch beim Wechsel auf
 * ein Kindelement, deshalb zählt hier ein Zähler statt eines Schalters. Sonst
 * flackert die Hervorhebung, sobald der Zeiger über den Text wandert.
 */
export function useFileOver(): { over: boolean; events: Record<string, (e: React.DragEvent) => void> } {
  const [depth, setDepth] = useState(0);
  return {
    over: depth > 0,
    events: {
      onDragEnter: (e) => {
        if (hasFiles(e.dataTransfer)) setDepth((n) => n + 1);
      },
      onDragLeave: (e) => {
        if (hasFiles(e.dataTransfer)) setDepth((n) => Math.max(0, n - 1));
      },
      onDropCapture: () => setDepth(0),
      onDragEnd: () => setDepth(0),
    },
  };
}

/** Enthält das Gezogene Dateien? Daran trennt sich der Weg vom Ziehen der Zeilen. */
export const hasFiles = (t: DataTransfer | null): boolean => !!t && [...t.types].includes('Files');

/**
 * Setzt den Verweis an der Cursorposition ein und schiebt den Cursor dahinter.
 * `setRangeText` lässt dabei das Rückgängig des Browsers heil.
 */
export function insertAtCursor(area: HTMLTextAreaElement, text: string): void {
  const before = area.value.slice(0, area.selectionStart);
  // Ein Bild steht für sich – also auf eine eigene, leere Zeile.
  const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  area.setRangeText(lead + text + '\n', area.selectionStart, area.selectionEnd, 'end');
  area.focus();
  area.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Hängt einen Verweis ans Ende eines Textes – mit Leerzeile davor. */
export const appendMarkdown = (desc: string, m: { id: string; name: string }): string =>
  (desc.trimEnd() + '\n\n' + imageMarkdown(m)).trimStart();

/**
 * Bilder aus der Galerie an eine Beschreibung hängen und speichern – der Weg
 * des Ziehens und der des Kontextmenüs enden beide hier, damit mehrere Bilder
 * in einem `patch` landen und nicht in mehreren nacheinander.
 */
export async function appendImages(
  kind: 'task' | 'milestone',
  item: { id: string; title: string; desc: string },
  list: { id: string; name: string }[],
): Promise<void> {
  if (!list.length) return;
  const store = useStore.getState();
  let desc = item.desc;
  for (const b of list) desc = appendMarkdown(desc, b);
  await store.patch(kind, item.id, { desc });
  // Erst jetzt: die Galerie soll die neue Verwendung sehen, nicht den Stand davor.
  refreshGallery();
  const wohin = tx('imageDrop.text', item.title || tx('imageDrop.untitled'));
  store.say(
    list.length === 1
      ? tx('imageDrop.addedTo', list[0]?.name, wohin)
      : tx('imageDrop.imagesAddedTo', list.length, wohin),
  );
}
