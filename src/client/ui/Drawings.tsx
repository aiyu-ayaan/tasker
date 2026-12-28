import { useEffect, useRef, useState } from 'react';
import { api, type Drawing, type DrawingOwner, drawingsOf } from '../api.js';
import { useStore } from '../store.js';
import { uniqueName } from '@shared/drawingName.js';
import { DrawingEditor } from './DrawingEditor.js';
import { tx } from '../../shared/i18n/index.js';

/**
 * Die Zeichnungen einer Aufgabe oder eines Milestones. Das Startpaket kennt
 * nur ihre Namen; die Szenen werden geholt, sobald der Besitzer im Inspektor
 * steht, denn dort werden sie in der Beschreibung angezeigt.
 */
export type DrawingsApi = {
  list: Drawing[];
  busy: boolean;
  open: (d: Drawing) => void;
  /**
   * Legt eine Zeichnung an, bindet sie in die Beschreibung ein und öffnet sie.
   * Mit `place` kommt der Verweis nicht ans gespeicherte Ende, sondern dorthin,
   * wo `place` ihn einsetzt – im offenen Editor an die Schreibmarke.
   */
  add: (place?: (token: string) => void) => Promise<void>;
  /** Der Editor – gehört an eine Stelle, die nicht mitscrollt. */
  editor: React.ReactNode;
};

export function useDrawings(owner: DrawingOwner, desc: string): DrawingsApi {
  const { boot, say, load, patch } = useStore();
  const { kind, id } = owner;
  const metas = drawingsOf(boot?.drawings, id);
  // Ändert sich eine Version, ist die Szene veraltet und wird neu geholt.
  const stamp = metas.map((d) => `${d.id}:${d.version}`).join('|');

  const [list, setList] = useState<Drawing[]>([]);
  const [open, setOpen] = useState<Drawing | null>(null);
  const [busy, setBusy] = useState(false);

  // Ein anderer Besitzer schließt den Editor. Eine neue Version dagegen nicht:
  // die entsteht schon durch das Speichern im offenen Editor, und jedes
  // Nachladen (anderer Tab, MCP) würde ihn sonst mitten im Zeichnen schließen.
  useEffect(() => setOpen(null), [kind, id]);

  useEffect(() => {
    if (!stamp) {
      setList([]);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const { drawings } = await api.drawings({ kind, id });
        if (alive) setList(drawings);
      } catch (e) {
        if (alive) say(e instanceof Error ? e.message : tx('drawings.couldNotLoadDrawings'));
      }
    })();
    return () => {
      alive = false;
    };
  }, [kind, id, stamp, say]);

  async function add(place?: (token: string) => void): Promise<void> {
    setBusy(true);
    try {
      const created = await api.addDrawing({ kind, id }, uniqueName(undefined, metas));
      // Wie im Prototyp: die neue Zeichnung hängt gleich in der Beschreibung.
      const token = `![[zeichnung:${created.name}]]`;
      if (place) place(token);
      else {
        await patch(kind, id, {
          desc: desc.trim() ? `${desc.replace(/\s+$/, '')}\n\n${token}` : token,
        });
      }
      await load();
      setOpen(created);
    } catch (e) {
      say(e instanceof Error ? e.message : tx('drawings.couldNotCreate'));
    } finally {
      setBusy(false);
    }
  }

  return {
    list,
    busy,
    open: setOpen,
    add,
    editor: open ? <DrawingEditor drawing={open} onClose={() => setOpen(null)} /> : null,
  };
}

/** `?drawing=<name>`: the Android app shows only the editor, and hears from `#closed` that it is done. */
const asked = new URLSearchParams(location.search).get('drawing');

/**
 * Der Editor für die Zeichnung, die das Abzeichen an einer Zeile geöffnet hat.
 * Er holt die Szene selbst, weil der Besitzer nicht im Inspektor stehen muss.
 */
export function BadgeDrawingEditor() {
  const { drawingOpen, openDrawing, say } = useStore();
  const ready = useStore((s) => !!s.boot);
  useEffect(() => {
    const id = location.pathname.split('/')[2];
    if (!ready || !asked || !id) return;
    openDrawing({ owner: { kind: useStore.getState().boot!.milestones.some((m) => m.id === id) ? 'milestone' : 'task', id }, id: asked });
  }, [ready, openDrawing]);
  const close = (): void => {
    openDrawing(null);
    if (asked) history.replaceState(history.state, '', '#closed');
  };
  const [drawing, setDrawing] = useState<Drawing | null>(null);

  useEffect(() => {
    setDrawing(null);
    if (!drawingOpen) return;
    let alive = true;
    void (async () => {
      try {
        const { drawings } = await api.drawings(drawingOpen.owner);
        const d = drawings.find((x) => x.id === drawingOpen.id || x.name === drawingOpen.id);
        if (!alive) return;
        if (d) setDrawing(d);
        else openDrawing(null);
      } catch (e) {
        if (!alive) return;
        say(e instanceof Error ? e.message : tx('drawings.couldNotLoadDrawing'));
        openDrawing(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [drawingOpen, openDrawing, say]);

  return drawing ? <DrawingEditor drawing={drawing} onClose={close} /> : null;
}

/**
 * Eine Zeichnung im Text. Die Vorschau zeichnet Excalidraw selbst
 * (`exportToSvg`), damit sie genau so aussieht wie im Editor; das Paket kommt
 * dafür nachgeladen.
 */
export function DrawingEmbed({ drawing, onOpen }: { drawing: Drawing; onOpen: () => void }) {
  const theme = useStore((s) => s.settings.theme);
  const host = useRef<HTMLSpanElement>(null);
  const elements = (drawing.scene.elements ?? []) as unknown[];
  const empty = elements.length === 0;

  useEffect(() => {
    if (empty) return;
    let alive = true;
    void (async () => {
      const { exportToSvg } = await import('./excalidraw-lazy.js');
      const svg = await exportToSvg({
        elements: elements as never,
        appState: { exportBackground: false, exportWithDarkMode: isDark(theme) } as never,
        files: (drawing.scene.files ?? null) as never,
      });
      if (!alive || !host.current) return;
      // Die feste Größe aus dem Export würde die Spalte sprengen.
      svg.removeAttribute('width');
      svg.removeAttribute('height');
      svg.classList.add('draw-prev');
      host.current.replaceChildren(svg);
    })();
    return () => {
      alive = false;
    };
  }, [drawing.id, drawing.version, theme, empty]);

  return (
    <span
      className="drawing-embed"
      role="button"
      tabIndex={0}
      title={tx('drawings.editDrawing', drawing.name)}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      {empty ? (
        <span className="draw-empty">{tx('drawings.emptyDrawingClickToDraw')}</span>
      ) : (
        <span ref={host} className="draw-host" />
      )}
      <span className="draw-cap">✎ {drawing.name}</span>
    </span>
  );
}

const isDark = (theme: string): boolean =>
  theme === 'dark' ||
  (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
