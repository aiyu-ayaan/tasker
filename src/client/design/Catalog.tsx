import { useEffect, useRef, useState } from 'react';
import { CATALOG_COLUMN_TYPES, type Catalog, type CatalogColumn, type CatalogColumnType, type CatalogRow } from '@shared/model.js';
import { imageUrl } from '../api.js';
import { useStore } from '../store.js';
import { useUpload } from '../ui/imageDrop.js';
import { refLabel, useRefResolver } from '../ui/refs.js';

/**
 * Ein Katalog im Text (T6–T9): Gegner, Level, Gegenstände. Spalten frei
 * wählbar (Text, Zahl, Bild, Aufgabe), als Tabelle oder Karten. Jede Änderung
 * geht sofort an den Server; die Zelle behält ihren Entwurf, solange sie den
 * Fokus hat.
 */

const TYPE_LABEL: Record<CatalogColumnType, string> = { text: 'Text', number: 'Zahl', image: 'Bild', task: 'Aufgabe' };
const uid = (): string => Math.random().toString(36).slice(2, 10);

export const NEW_CATALOG_COLUMNS = (): CatalogColumn[] => [
  { id: uid(), name: 'Bild', type: 'image' },
  { id: uid(), name: 'Name', type: 'text' },
  { id: uid(), name: 'Aufgabe', type: 'task' },
];

/** Ein Feld, das seinen Entwurf behält, solange man darin schreibt. */
function Cell({
  value,
  onCommit,
  className,
  placeholder,
  label,
}: {
  value: string;
  onCommit: (v: string) => void;
  className?: string;
  placeholder?: string;
  label: string;
}) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);
  return (
    <input
      className={`cat-in ${className ?? ''}`}
      value={draft}
      placeholder={placeholder}
      aria-label={label}
      onFocus={() => (focused.current = true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        focused.current = false;
        if (draft !== value) onCommit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setDraft(value);
          requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
        }
      }}
    />
  );
}

const isUrl = (v: unknown): v is string => typeof v === 'string' && /^\/api\/bilder\//.test(v);

function ImageCell({
  value,
  projectId,
  onCommit,
  big,
}: {
  value: string | number | null | undefined;
  projectId: string;
  onCommit: (v: string) => void;
  big?: boolean;
}) {
  const gddFolder = useStore((s) => s.settings.designImageFolder);
  const uploader = useUpload(projectId, { top: gddFolder });
  const file = useRef<HTMLInputElement>(null);
  const v = value === null || value === undefined ? '' : String(value);
  return (
    <span className={big ? 'art' : 'av'}>
      {isUrl(v) ? (
        <img src={v} alt="" />
      ) : (
        <Cell value={v} onCommit={onCommit} className="emoji" placeholder="❔" label="Emoji oder Bild" />
      )}
      <button
        type="button"
        className="cat-pic"
        title={isUrl(v) ? 'Bild entfernen' : 'Bild hochladen'}
        onClick={() => (isUrl(v) ? onCommit('') : file.current?.click())}
      >
        {isUrl(v) ? '✕' : '⤒'}
      </button>
      <input
        ref={file}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const [m] = await uploader.upload(e.target.files);
          e.target.value = '';
          if (m) onCommit(imageUrl(m.id));
        }}
      />
    </span>
  );
}

export function CatalogBlock({
  name,
  catalog,
  projectId,
  sectionId,
  sectionNum,
  onRename,
  onCreate,
}: {
  name: string;
  catalog: Catalog | undefined;
  projectId: string;
  sectionId: string;
  sectionNum: string;
  onRename: (from: string, to: string) => void;
  onCreate: () => void;
}) {
  const patch = useStore((s) => s.patch);
  const addTask = useStore((s) => s.addTask);
  const say = useStore((s) => s.say);
  const resolve = useRefResolver();
  // Das Spaltenmenü schwebt über allem – die Tabelle selbst scrollt in schmalen Spalten.
  const [colMenu, setColMenu] = useState<{ id: string; left: number; top: number } | null>(null);

  if (!catalog) {
    return (
      <div className="cat missing">
        <div className="cat-head">
          <b>Katalog: {name}</b>
          <span className="n">gibt es nicht (mehr)</span>
          <span className="sp" />
          <button type="button" className="linkbtn" onClick={onCreate}>
            Anlegen
          </button>
        </div>
      </div>
    );
  }

  const c = catalog;
  const save = (changes: Partial<Pick<Catalog, 'rows' | 'columns' | 'view' | 'name'>>): void => void patch('catalog', c.id, changes);
  const setCell = (row: CatalogRow, col: CatalogColumn, raw: string | number | null): void => {
    let v: string | number | null = raw;
    if (col.type === 'number' && typeof raw === 'string') {
      const n = Number(raw.replace(',', '.'));
      v = raw.trim() === '' ? null : Number.isFinite(n) ? n : raw;
    }
    save({ rows: c.rows.map((r) => (r.id === row.id ? { ...r, cells: { ...r.cells, [col.id]: v } } : r)) });
  };
  const nameCol = c.columns.find((x) => x.type === 'text');
  const imageCol = c.columns.find((x) => x.type === 'image');
  const rowName = (r: CatalogRow): string => String((nameCol && r.cells[nameCol.id]) ?? '').trim();

  const makeTask = async (row: CatalogRow, col: CatalogColumn): Promise<void> => {
    const title = `${c.name}: ${rowName(row) || 'Eintrag'}`;
    const id = await addTask({ projectId, title, sectionId });
    const t = id ? useStore.getState().ws?.task(id) : null;
    if (!t) return;
    const fresh = useStore.getState().boot?.catalogs.find((x) => x.id === c.id) ?? c;
    void patch('catalog', c.id, {
      rows: fresh.rows.map((r) => (r.id === row.id ? { ...r, cells: { ...r.cells, [col.id]: t.ref } } : r)),
    });
    say(`$${t.ref} angelegt und mit §${sectionNum} verknüpft`);
  };

  const taskCell = (row: CatalogRow, col: CatalogColumn) => {
    const ref = Number(row.cells[col.id]);
    const target = ref ? resolve?.(ref) : null;
    if (target)
      return (
        <span className="cat-ref">
          <a
            className={`ref${target.done ? ' done' : ''}`}
            href={`#${ref}`}
            onClick={(e) => {
              e.preventDefault();
              useStore.getState().reveal(target.id);
            }}
          >
            {refLabel(target)}
          </a>
          <button type="button" className="x" title="Verknüpfung lösen" onClick={() => setCell(row, col, null)}>
            ✕
          </button>
        </span>
      );
    return (
      <button type="button" className="linkbtn" onClick={() => void makeTask(row, col)}>
        ＋ Aufgabe
      </button>
    );
  };

  const moveCol = (i: number, d: -1 | 1): void => {
    const cols = [...c.columns];
    const [x] = cols.splice(i, 1);
    cols.splice(i + d, 0, x as CatalogColumn);
    save({ columns: cols });
  };

  const head = (
    <div className="cat-head">
      <b>
        Katalog:{' '}
        <Cell
          value={c.name}
          label="Name des Katalogs"
          className="cat-name"
          onCommit={(v) => {
            const to = v.trim();
            if (!to || to === c.name) return;
            onRename(c.name, to);
            save({ name: to });
          }}
        />
      </b>
      <span className="n">{c.rows.length} Einträge</span>
      <span className="sp" />
      <nav className="dseg">
        <button type="button" className={c.view === 'table' ? 'on' : ''} onClick={() => save({ view: 'table' })}>
          Tabelle
        </button>
        <button type="button" className={c.view === 'cards' ? 'on' : ''} onClick={() => save({ view: 'cards' })}>
          Karten
        </button>
      </nav>
    </div>
  );

  const addRow = (): void => save({ rows: [...c.rows, { id: uid(), cells: {} }] });

  if (c.view === 'cards') {
    const textCols = c.columns.filter((x) => x.type === 'text' && x !== nameCol);
    const stats = c.columns.filter((x) => x.type === 'number');
    return (
      <div className="cat">
        {head}
        <div className="cards">
          {c.rows.map((r) => (
            <div className="ecard" key={r.id}>
              {imageCol && <ImageCell big value={r.cells[imageCol.id]} projectId={projectId} onCommit={(v) => setCell(r, imageCol, v)} />}
              <div className="nm">{rowName(r) || 'Ohne Namen'}</div>
              {textCols[0] && <div className="rl">{String(r.cells[textCols[0].id] ?? '') || '–'}</div>}
              <div className="st">
                {stats.map((s) => (
                  <span key={s.id} style={{ display: 'contents' }}>
                    <span>{s.name}</span>
                    <b>{r.cells[s.id] ?? '–'}</b>
                  </span>
                ))}
              </div>
            </div>
          ))}
          <button type="button" className="ecard add" onClick={addRow}>
            ＋ Eintrag
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="cat">
      {head}
      <div className="cat-scroll">
      <table>
        <thead>
          <tr>
            {c.columns.map((col, i) => (
              <th key={col.id} className={col.type === 'number' ? 'num' : ''}>
                <span className="th">
                  <Cell
                    value={col.name}
                    label="Spaltenname"
                    className="th-in"
                    onCommit={(v) => save({ columns: c.columns.map((x) => (x.id === col.id ? { ...x, name: v.trim() } : x)) })}
                  />
                  <button
                    type="button"
                    className="th-more"
                    title="Spalte bearbeiten"
                    onClick={(e) => {
                      const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
                      setColMenu(colMenu?.id === col.id ? null : { id: col.id, left: Math.min(b.left, innerWidth - 210), top: b.bottom + 4 });
                    }}
                  >
                    ⋯
                  </button>
                </span>
                {colMenu?.id === col.id && (
                  <div className="col-menu" style={{ left: colMenu.left, top: colMenu.top }} onMouseLeave={() => setColMenu(null)}>
                    <div className="col-types">
                      {CATALOG_COLUMN_TYPES.map((t) => (
                        <button
                          type="button"
                          key={t}
                          className={col.type === t ? 'on' : ''}
                          onClick={() => save({ columns: c.columns.map((x) => (x.id === col.id ? { ...x, type: t } : x)) })}
                        >
                          {TYPE_LABEL[t]}
                        </button>
                      ))}
                    </div>
                    <div className="col-acts">
                      <button type="button" disabled={i === 0} onClick={() => moveCol(i, -1)}>
                        ← nach links
                      </button>
                      <button type="button" disabled={i === c.columns.length - 1} onClick={() => moveCol(i, 1)}>
                        nach rechts →
                      </button>
                      <button
                        type="button"
                        className="danger"
                        onClick={() => {
                          setColMenu(null);
                          save({ columns: c.columns.filter((x) => x.id !== col.id) });
                        }}
                      >
                        Spalte löschen
                      </button>
                    </div>
                  </div>
                )}
              </th>
            ))}
            <th className="add-col">
              <button
                type="button"
                title="Spalte hinzufügen"
                onClick={() => save({ columns: [...c.columns, { id: uid(), name: 'Neue Spalte', type: 'text' }] })}
              >
                ＋
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          {c.rows.map((r) => (
            <tr key={r.id}>
              {c.columns.map((col) => (
                <td key={col.id} className={col.type === 'number' ? 'num' : ''}>
                  {col.type === 'image' ? (
                    <ImageCell value={r.cells[col.id]} projectId={projectId} onCommit={(v) => setCell(r, col, v)} />
                  ) : col.type === 'task' ? (
                    taskCell(r, col)
                  ) : (
                    <Cell
                      value={r.cells[col.id] === null || r.cells[col.id] === undefined ? '' : String(r.cells[col.id])}
                      label={col.name}
                      className={col === nameCol ? 'who' : ''}
                      onCommit={(v) => setCell(r, col, v)}
                    />
                  )}
                </td>
              ))}
              <td className="row-x">
                <button type="button" className="x" title="Eintrag löschen" onClick={() => save({ rows: c.rows.filter((x) => x.id !== r.id) })}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
          <tr className="add-row">
            <td colSpan={c.columns.length + 1} onClick={addRow}>
              ＋ Eintrag
            </td>
          </tr>
        </tbody>
      </table>
      </div>
    </div>
  );
}
