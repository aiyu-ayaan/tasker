import { lazy, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { uniqueName } from '@shared/drawingName.js';
import { ApiError, api, drawingsOf, type Drawing, type Scene } from '../api.js';
import { useBackClose } from '../back.js';
import { Part } from './Part.js';
import { useStore } from '../store.js';
import { imageOf } from './previews.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * Der Zeichen-Editor ist Excalidraw. Das Paket ist groß, deshalb wird es erst
 * geladen, wenn wirklich jemand zeichnet – der Rest der Anwendung soll davon
 * nichts merken.
 *
 * Gespeichert wird die Szene als Ganzes, mit derselben Versionsprüfung wie
 * überall sonst – und daneben ihr Bild als SVG. Daraus macht der Server das
 * Bild für Clients, die Excalidraw nicht haben; selbst zeichnen kann er nicht.
 */
const Excalidraw = lazy(() =>
  import('./excalidraw-lazy.js').then((m) => ({ default: m.Excalidraw })),
);

/** Wie lange nach der letzten Änderung gespeichert wird. */
const SAVE_AFTER_MS = 1500;

/** Jedes Element führt eine eigene Version – daraus wird der Vergleich billig. */
const signature = (elements: unknown[]): string =>
  elements
    .map((e) => {
      const x = e as { id?: string; version?: number; isDeleted?: boolean };
      return `${x.id}:${x.version}:${x.isDeleted ? 1 : 0}`;
    })
    .join('|');

const dark = (): boolean =>
  document.documentElement.dataset['theme'] === 'dark' ||
  (document.documentElement.dataset['theme'] !== 'light' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches);

export function DrawingEditor({ drawing, onClose }: { drawing: Drawing; onClose: () => void }) {
  const say = useStore((s) => s.say);
  const reload = useStore((s) => s.load);
  const removeDrawing = useStore((s) => s.removeDrawing);
  const [name, setName] = useState(drawing.name);
  const [saving, setSaving] = useState(false);

  // Version und letzter Stand leben in Refs: sie ändern sich beim Zeichnen
  // ständig, sollen aber kein neues Rendern auslösen.
  const version = useRef(drawing.version);
  const pending = useRef<Scene | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Excalidraw meldet auch reine Bedienschritte (Werkzeugwechsel, Auswahl).
  // Gespeichert wird nur, wenn sich an den Elementen wirklich etwas ändert.
  const savedSignature = useRef(signature(drawing.scene.elements));

  // Gespeichert wird immer nur einmal zur Zeit: Zwei Anfragen mit derselben
  // Version würden sich sonst gegenseitig mit 409 abweisen, und die jüngere
  // Änderung ginge verloren.
  const queue = useRef<Promise<void>>(Promise.resolve());

  const save = (changes: { name?: string; scene?: Scene }): Promise<void> => {
    const run = queue.current.then(async () => {
      setSaving(true);
      try {
        const svg = changes.scene && (await imageOf(changes.scene));
        const updated = await api.saveDrawing(drawing.id, version.current, { ...changes, ...(svg ? { svg } : {}) });
        version.current = updated.version;
        // Nur vergessen, was wirklich gespeichert ist – wer während der Anfrage
        // weitergezeichnet hat, hat einen neueren Stand hinterlassen.
        if (pending.current === changes.scene) pending.current = null;
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          say(tx('drawingEditor.drawingWasChangedElsewherePlease'));
        } else {
          say(e instanceof Error ? e.message : tx('drawingEditor.savingFailed'));
        }
      } finally {
        setSaving(false);
      }
    });
    queue.current = run;
    return run;
  };

  const flush = async (): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current) await save({ scene: pending.current });
    else await queue.current;
  };

  // Beim Schließen darf nichts verloren gehen, auch nicht der letzte Strich.
  useEffect(() => () => void flush(), []);
  // Zurück schließt wie „Fertig“.
  useBackClose(() => void close());

  async function close(): Promise<void> {
    await flush();
    if (name.trim() && name !== drawing.name) {
      const others = drawingsOf(useStore.getState().boot?.drawings, (drawing.taskId ?? drawing.milestoneId) as string).filter((d) => d.id !== drawing.id);
      await save({ name: uniqueName(name, others) });
    }
    // Die Namen stehen im Startpaket, deshalb einmal nachladen.
    await reload();
    onClose();
  }

  /**
   * Wie im Prototyp ohne Rückfrage – die Meldung bietet „Rückgängig“ an.
   * Was noch nicht gespeichert war, wird vorher gesichert, damit es beim
   * Zurückholen nicht fehlt.
   */
  async function remove(): Promise<void> {
    await flush();
    onClose();
    await removeDrawing(drawing.id, drawing.name);
  }

  // Direkt an body: im Inspektor wäre der Editor in dessen Ebene gefangen,
  // und Karten oder Leisten der Seite lägen darüber.
  return createPortal(
    <div className="draw-modal" role="dialog" aria-label={tx('drawingEditor.editDrawing')}>
      <header className="draw-head">
        <input
          className="draw-name"
          value={name}
          aria-label={tx('drawingEditor.drawingName')}
          onChange={(e) => setName(e.target.value)}
        />
        <span className="muted small">{saving ? tx('drawingEditor.saving') : tx('drawingEditor.saved')}</span>
        <button className="danger" onClick={() => void remove()}>
          {tx('drawingEditor.delete')}
        </button>
        <button className="btn" onClick={() => void close()}>
          {tx('drawingEditor.done')}
        </button>
      </header>

      <div className="draw-canvas">
        <Part fallback={<p className="muted pad">{tx('drawingEditor.loadingEditor')}</p>}>
          <Excalidraw
            initialData={{
              elements: drawing.scene.elements as never,
              files: (drawing.scene.files ?? {}) as never,
              scrollToContent: true,
            }}
            langCode="en"
            theme={dark() ? 'dark' : 'light'}
            onChange={(elements, _appState, files) => {
              const sig = signature(elements as unknown[]);
              if (sig === savedSignature.current) return;
              savedSignature.current = sig;
              pending.current = { elements: [...elements], files: files as Record<string, unknown> };
              if (timer.current) clearTimeout(timer.current);
              timer.current = setTimeout(() => void flush(), SAVE_AFTER_MS);
            }}
          />
        </Part>
      </div>
    </div>,
    document.body,
  );
}
