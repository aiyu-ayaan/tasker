import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  LEVEL_NAME,
  MATURITIES,
  MATURITY_LABEL,
  MAX_LEVEL,
  MAX_PILLARS,
  TEMPLATES,
  dropAt,
  dropLevel,
  indent,
  indentBlocked,
  makeChapter,
  moveUnder,
  outdent,
  parentIdx,
  pillarColor,
  pillarLetter,
  prevSib,
  step,
  subtreeIds,
  type TemplateKey,
} from '@shared/design.js';
import {
  TOC_FILTERS,
  decisionDay,
  decisions,
  firstSteps,
  matchesFilter,
  missingTask,
  overviewWarning,
  sectionQuestions,
  shortDay,
  showFirstSteps,
  withoutPillar,
  wordDiff,
  type SectionInfo,
  type TocFilter,
} from '@shared/designStats.js';
import { findTerm, termCount } from '@shared/glossary.js';
import { projectTags, sectionLabel } from '@shared/inherit.js';
import { tagHue } from '../ui/colors.js';
import type { Maturity, Pillar, Term } from '@shared/model.js';
import { questions } from '@shared/questions.js';
import type { Workspace } from '@shared/workspace.js';
import { api, imageUrl } from '../api.js';
import { useStore } from '../store.js';
import { refResolver, refsAsText, searchRefs, useRefResolver } from '../ui/refs.js';
import { exportMarkdown } from './exportBook.js';
import { addSection, createDesign, saveOutline, useBook, type Book } from './data.js';
import { SectionEditor, freshTasks } from './SectionEditor.js';
import { useMenu, type MenuItem } from '../ui/Menu.js';
import { setCover, uploadCover } from '../ui/Cards.js';
import './design.css';

/**
 * Das Designbuch (Reiter „Design“): das Game Design Document eines Projekts.
 * Links die Gliederung, in der Mitte das Dokument am Stück, rechts das
 * Kontextfeld zum Abschnitt, in dem man gerade ist. Maßstab sind der Entwurf
 * in `mockups/gdd/` und die Verhaltensliste dort (VERHALTEN.md).
 */

type Mode = 'doc' | 'overview' | 'log';
const PILLARS = 'pillars';
const GLOSSARY = 'glossar';

const secDom = (id: string): HTMLElement | null => document.getElementById(`sec-${id}`);
const shortDate = (iso: string | null | undefined): string => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`;
};

/** Schreibmarke ans Ende eines Felds. */
function focusEnd(el: HTMLElement | null | undefined, select = false): void {
  if (!el) return;
  el.focus();
  const r = document.createRange();
  r.selectNodeContents(el);
  if (!select) r.collapse(false);
  const s = getSelection();
  s?.removeAllRanges();
  s?.addRange(r);
}

/** Ein Feld, das man direkt anklickt und beschreibt (Titel, Säulen, Glossar). */
function Editable({
  value,
  onSave,
  placeholder,
  single = true,
  className,
  tag = 'div',
  field,
}: {
  value: string;
  onSave: (v: string) => void;
  placeholder?: string;
  single?: boolean;
  className?: string;
  tag?: 'div' | 'span' | 'h1';
  field?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  // Nur von außen setzen, solange niemand darin schreibt.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && document.activeElement !== el && el.textContent !== value) el.textContent = value;
  }, [value]);
  const Tag = tag as 'div';
  return (
    <Tag
      ref={ref as React.RefObject<HTMLDivElement>}
      className={className}
      contentEditable
      suppressContentEditableWarning
      spellCheck={false}
      data-ph={placeholder}
      data-field={field}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && single) {
          e.preventDefault();
          (e.target as HTMLElement).blur();
        }
        if (e.key === 'Escape') {
          (e.target as HTMLElement).textContent = value;
          (e.target as HTMLElement).blur();
        }
      }}
      onPaste={(e) => {
        // Nur Text – sonst landet fremdes HTML im Titel.
        e.preventDefault();
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain').replace(/\s*\n\s*/g, single ? ' ' : '\n'));
      }}
      onBlur={(e) => {
        const v = (e.target as HTMLElement).innerText.replace(/ /g, ' ').trim();
        if (!v) (e.target as HTMLElement).textContent = '';
        if (v !== value) onSave(v);
      }}
    />
  );
}

/** Reifegrad-Punkt mit Umsetzungs-Ring (G4). */
/** Kopiert den festen Verweis eines Abschnitts, nicht seine Nummer (N4). */
function copySectionRef(s: SectionInfo): void {
  void navigator.clipboard?.writeText(`$${s.task.ref}`).catch(() => undefined);
  useStore.getState().say(`Verweis auf §${s.num} kopiert ($${s.task.ref}) – im Text wird daraus „§${s.num} ${s.task.title}“`);
}

/**
 * Ein Bild dezent hinter Kopf oder Abschnitt – wie das Titelbild hinter dem
 * Inspektor: oben bündig, auf Breite gebracht, unten weich ausgeblendet.
 */
function BgCover({ id }: { id: string }) {
  return (
    <div className="bg-cover" aria-hidden>
      <img src={imageUrl(id)} alt="" />
    </div>
  );
}

/** Dateidialog für das Hintergrundbild eines Abschnitts. */
function pickSectionCover(s: SectionInfo): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = () => void uploadCover({ kind: 'task', item: s.task }, input.files);
  input.click();
}

/** Ein Bild vom Rechner auf die Überschrift ziehen setzt es als Hintergrund. */
function coverDrop(s: SectionInfo): Pick<React.HTMLAttributes<HTMLElement>, 'onDragOver' | 'onDrop'> {
  const files = (e: React.DragEvent): boolean => [...e.dataTransfer.types].includes('Files');
  return {
    onDragOver: (e) => {
      if (!files(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    onDrop: (e) => {
      if (!files(e)) return;
      e.preventDefault();
      void uploadCover({ kind: 'task', item: s.task }, e.dataTransfer.files);
    },
  };
}

/** Rechtsklick auf einen Abschnitt in Gliederung und Dokument (C3). Wählt nichts aus. */
function sectionMenu(book: Book, s: SectionInfo, onGo?: (id: string) => void): MenuItem[] {
  const store = useStore.getState();
  const below = subtreeIds(book.rows, s.id).length - 1;
  return [
    ...(onGo ? [{ label: 'Hinspringen', onSelect: () => onGo(s.id) }, { sep: true as const }] : []),
    { label: 'Verweis kopieren', onSelect: () => copySectionRef(s) },
    {
      label: 'Reifegrad',
      sub: MATURITIES.map((m) => ({
        label: MATURITY_LABEL[m],
        check: s.maturity === m,
        onSelect: () => void store.patch('task', s.id, { maturity: m }),
      })),
    },
    ...(s.level < MAX_LEVEL
      ? [{ label: 'Unterabschnitt anlegen', onSelect: () => void addSection(book.projectId, 'Neuer Abschnitt', s.id) }]
      : []),
    { sep: true },
    {
      label: s.task.coverImageId ? 'Hintergrundbild ersetzen …' : 'Hintergrundbild wählen …',
      onSelect: () => pickSectionCover(s),
    },
    ...(s.task.coverImageId
      ? [{ label: 'Hintergrundbild entfernen', onSelect: () => void setCover({ kind: 'task', item: s.task }, null) }]
      : []),
    { sep: true },
    {
      label: below ? `In den Papierkorb (mit ${below} darunter)` : 'In den Papierkorb',
      danger: true,
      onSelect: () => void store.remove('task', s.id, `§${s.num} ${s.task.title} liegt im Papierkorb`),
    },
    {
      label: below ? `Endgültig löschen (mit ${below} darunter)` : 'Endgültig löschen',
      danger: true,
      onSelect: () => void store.destroy('task', s.id, `§${s.num} ${s.task.title} endgültig gelöscht`),
    },
  ];
}

function MatDot({ s }: { s: SectionInfo }) {
  const n = s.tasks.length;
  const d = s.done;
  const col = { idee: 'var(--faint)', entwurf: 'var(--cl)', fest: 'var(--ok)', verworfen: 'var(--line-strong)' }[s.maturity];
  const C = 2 * Math.PI * 5.8;
  return (
    <span className="mat" title={`${MATURITY_LABEL[s.maturity]}${n ? ` · ${d} von ${n} Aufgaben erledigt` : ''}`}>
      <svg viewBox="0 0 14 14">
        {n > 0 && (
          <>
            <circle cx="7" cy="7" r="5.8" fill="none" stroke="var(--line-strong)" strokeWidth="1.6" />
            <circle
              cx="7"
              cy="7"
              r="5.8"
              fill="none"
              stroke="var(--info)"
              strokeWidth="1.6"
              strokeDasharray={`${(C * d) / n} ${C}`}
              transform="rotate(-90 7 7)"
            />
          </>
        )}
        {s.maturity === 'idee' ? (
          <circle cx="7" cy="7" r="2.6" fill="none" stroke={col} strokeWidth="1.3" strokeDasharray="1.6 1.4" />
        ) : (
          <circle cx="7" cy="7" r="3" fill={col} />
        )}
      </svg>
    </span>
  );
}

const Bar = ({ s }: { s: SectionInfo }) =>
  s.tasks.length ? (
    <div className="dbar">
      {s.tasks.map((t) => (
        <i key={t.id} className={t.status} />
      ))}
    </div>
  ) : null;

const nextMaturity = (m: Maturity): Maturity => MATURITIES[(MATURITIES.indexOf(m) + 1) % MATURITIES.length] as Maturity;

/* =================================================================== Ansicht */

export default function DesignBook({ ws }: { ws: Workspace }) {
  const scope = useStore((s) => s.scope);
  const projectId = scope === 'all' ? null : scope;
  const book = useBook(projectId);
  if (!projectId || !book) {
    // Ein Designbuch gehört zu einem Spiel (C6).
    return (
      <div className="book-empty">
        <b>Projekt wählen</b>
        <span>Das Designbuch gehört zu einem Projekt – links oben eines auswählen.</span>
      </div>
    );
  }
  return <Book ws={ws} book={book} />;
}

function Book({ ws, book }: { ws: Workspace; book: Book }) {
  const { say, select } = useStore.getState();
  const selected = useStore((s) => s.selected);
  const project = ws.project(book.projectId);
  const [mode, setMode] = useState<Mode>('doc');
  const [cur, setCur] = useState<string>(book.sections[0]?.id ?? PILLARS);
  const [filter, setFilter] = useState<TocFilter>('all');
  const [reading, setReading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [panel, setPanel] = useState<'toc' | 'ctx' | null>(null);
  const [stand, setStand] = useState<{ count: number; last: string | null; sections: Record<string, string> } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<string | null>(null);
  // Nach einem Sprung bleibt der angesprungene Abschnitt gewählt, auch wenn das
  // Dokument zu kurz ist, um ihn ganz nach oben zu holen.
  const jumpedAt = useRef(0);

  // Zum Abschnitt springen (G5) – auch aus Übersicht und Fragen.
  const go = useCallback((id: string) => {
    setMode('doc');
    setCur(id);
    setPanel(null);
    jumpedAt.current = Date.now();
    requestAnimationFrame(() => {
      const el = id === PILLARS ? document.getElementById('pillars') : id === GLOSSARY ? document.getElementById('glossar') : secDom(id);
      const sc = scroller.current;
      if (el && sc) sc.scrollTo({ top: el.offsetTop - 6 });
    });
  }, []);

  // Von außen geöffnet (Suche, Verweis aus einer Aufgabe): hin zur Stelle (D2, C4).
  useEffect(() => {
    if (selected && book.byId.has(selected)) go(selected);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  // Stand seit dem letzten Release, zuletzt geändert (A5, T2).
  const since = book.release?.at ?? null;
  const descStamp = book.sections.map((s) => s.task.version).join(',');
  useEffect(() => {
    let alive = true;
    const t = window.setTimeout(() => {
      void api
        .designStand(book.projectId, since)
        .then((r) => alive && setStand(r))
        .catch(() => undefined);
    }, 400);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [book.projectId, since, descStamp]);

  // Abschnitt im Blick: der letzte, dessen Kopf oben vorbei ist (G6).
  const onScroll = (): void => {
    if (mode !== 'doc' || Date.now() - jumpedAt.current < 700) return;
    const sc = scroller.current;
    if (!sc) return;
    const top = sc.scrollTop + 90;
    let id = PILLARS;
    for (const el of sc.querySelectorAll<HTMLElement>('#pillars, .dsec')) if (el.offsetTop <= top) id = el.dataset['sec'] ?? el.id;
    if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4) id = GLOSSARY;
    if (id !== cur) setCur(id);
  };

  // Nach dem Anlegen eines Abschnitts: Titel markieren (G7).
  useEffect(() => {
    const id = pendingFocus.current;
    if (!id || !book.byId.has(id)) return;
    pendingFocus.current = null;
    go(id);
    requestAnimationFrame(() => focusEnd(document.querySelector<HTMLElement>(`[data-title="${id}"]`), true));
  }, [book, go]);

  const newSection = async (): Promise<void> => {
    const id = await addSection(book.projectId, 'Neuer Abschnitt');
    if (id) pendingFocus.current = id;
  };

  const useTemplate = async (key: TemplateKey): Promise<void> => {
    const tpl = TEMPLATES[key];
    const parents: string[] = [];
    let first: string | null = null;
    try {
      for (const [level, title] of tpl.secs) {
        const parentId = level > 1 ? (parents[level - 2] ?? null) : null;
        const created = await api.create<{ id: string }>('task', {
          projectId: book.projectId,
          title,
          doc: true,
          maturity: 'idee',
          ...(parentId ? { parentId } : {}),
        });
        parents[level - 1] = created.id;
        first ??= created.id;
      }
    } finally {
      await useStore.getState().load();
    }
    if (first) setCur(first);
    say(`${tpl.secs.length} Abschnitte angelegt – alle „Idee“, mit Leitfragen statt Text`);
  };

  const addTerm = async (text: string): Promise<void> => {
    const word = text.trim();
    const have = word ? findTerm(book.terms, word) : undefined;
    if (have) {
      go(GLOSSARY);
      requestAnimationFrame(() => focusEnd(document.querySelector<HTMLElement>(`[data-field="gdesc-${have.id}"]`)));
      say(`„${word}“ steht schon im Glossar`);
      return;
    }
    const created = await createDesign<Term>('term', { projectId: book.projectId, term: word, desc: '' });
    if (!created) return;
    go(GLOSSARY);
    requestAnimationFrame(() =>
      focusEnd(document.querySelector<HTMLElement>(`[data-field="${word ? 'gdesc' : 'gterm'}-${created.id}"]`)),
    );
    if (word) say(`„${word}“ ist im Glossar – jetzt nur noch erklären`);
  };

  const fest = book.sections.filter((s) => s.maturity === 'fest').length;
  const sub = book.sections.length
    ? [
        `Designbuch · ${book.sections.length} Abschnitte, ${fest} festgelegt`,
        stand?.last ? `zuletzt geändert ${shortDate(stand.last)}` : '',
        book.release ? `Stand Release ${book.release.release.name || book.release.release.title} + ${stand?.count ?? 0} Änderungen` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : 'Designbuch · noch leer';

  return (
    <div className={`book${reading ? ' reading' : ''}${panel ? ` show-${panel}` : ''}`} spellCheck={false}>
      <Toc
        book={book}
        cur={cur}
        filter={filter}
        setFilter={setFilter}
        onGo={(id) => {
          go(id);
          if (book.byId.has(id)) select(id);
        }}
        onAdd={() => void newSection()}
      />
      <div className="center">
        <div className="docbar">
          <button type="button" className="ghost narrow-only" onClick={() => setPanel(panel === 'toc' ? null : 'toc')}>
            ☰ Gliederung
          </button>
          <nav className="dseg">
            {(
              [
                ['doc', 'Dokument'],
                ['overview', 'Übersicht'],
                ['log', 'Fragen & Entscheidungen'],
              ] as const
            ).map(([k, l]) => (
              <button
                type="button"
                key={k}
                className={mode === k ? 'on' : ''}
                onClick={() => {
                  setMode(k);
                  if (k === 'doc') go(cur);
                }}
              >
                {l}
              </button>
            ))}
          </nav>
          <span className="docbar-sp" />
          <label className="mini-check">
            <input type="checkbox" checked={reading} onChange={(e) => setReading(e.target.checked)} /> Lesemodus
          </label>
          <button type="button" className="ghost" onClick={() => setExporting(true)}>
            ⤓ Export
          </button>
          <button type="button" className="ghost narrow-only" onClick={() => setPanel(panel === 'ctx' ? null : 'ctx')}>
            Kontext
          </button>
        </div>
        <div className="scroller" ref={scroller} onScroll={onScroll}>
          {mode === 'doc' && (
            <div className="doc">
              <div className="doc-head">
                {project?.coverImageId && <BgCover id={project.coverImageId} />}
                <Editable
                  tag="h1"
                  className="doc-title"
                  value={project?.name ?? ''}
                  placeholder="Ohne Namen"
                  onSave={(v) => v && void useStore.getState().renameProject(book.projectId, v)}
                />
                <div className="doc-sub">{sub}</div>
                <Pillars book={book} />
              </div>
              {!book.sections.length && <Start onPick={(k) => void useTemplate(k)} />}
              {book.sections.map((s) => (
                <Section
                  key={s.id}
                  s={s}
                  book={book}
                  reading={reading}
                  changed={stand?.sections[s.id] ?? null}
                  onJump={go}
                  onAddTerm={(t) => void addTerm(t)}
                  onFocus={() => setCur(s.id)}
                />
              ))}
              <Glossary book={book} onAdd={() => void addTerm('')} />
            </div>
          )}
          {mode === 'overview' && <Overview book={book} onGo={go} />}
          {mode === 'log' && <Log book={book} onGo={go} />}
        </div>
      </div>
      <aside className="dctx">
        {book.byId.has(cur) ? (
          <SectionContext book={book} s={book.byId.get(cur) as SectionInfo} onGo={go} />
        ) : cur === GLOSSARY ? (
          <GlossaryContext book={book} onGo={go} />
        ) : (
          <PillarsContext book={book} onGo={go} />
        )}
      </aside>
      <TermTip book={book} />
      {exporting && <ExportDialog book={book} title={project?.name ?? 'Designbuch'} onClose={() => setExporting(false)} />}
    </div>
  );
}

/* ================================================================ Gliederung */

function Toc({
  book,
  cur,
  filter,
  setFilter,
  onGo,
  onAdd,
}: {
  book: Book;
  cur: string;
  filter: TocFilter;
  setFilter: (f: TocFilter) => void;
  onGo: (id: string) => void;
  onAdd: () => void;
}) {
  const say = useStore((s) => s.say);
  const menu = useMenu();
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [ind, setInd] = useState<{ top: number; left: number; label: string } | null>(null);
  const rows = book.rows;
  const undef = book.terms.filter((t) => !t.desc.trim()).length;
  const focusRow = (id: string): void => {
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-row="${id}"]`)?.focus({ preventScroll: true }));
  };

  const act = (id: string, moved: ReturnType<typeof indent>): void => {
    void saveOutline(book, id, moved).then(() => focusRow(id));
  };

  const onKey = (e: React.KeyboardEvent, s: SectionInfo): void => {
    if (e.key === 'Tab' && !e.shiftKey) {
      const blocked = indentBlocked(rows, s.id);
      if (blocked) say(blocked);
      else act(s.id, indent(rows, s.id));
    } else if (e.key === 'Tab' && e.shiftKey) {
      if (s.level > 1) act(s.id, outdent(rows, s.id));
    } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      act(s.id, step(rows, s.id, e.key === 'ArrowUp' ? -1 : 1));
    } else if (e.key === 'Enter') {
      onGo(s.id);
    } else return;
    e.preventDefault();
  };

  const target = (e: React.DragEvent): { id: string; after: boolean; level: number; row: HTMLElement } | null => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-row]');
    if (!row || !drag) return null;
    const id = row.dataset['row'] as string;
    if (subtreeIds(rows, drag).includes(id)) return null;
    const r = row.getBoundingClientRect();
    const after = e.clientY > r.top + r.height / 2;
    const x = e.clientX - (box.current?.getBoundingClientRect().left ?? 0);
    return { id, after, level: dropLevel(rows, drag, id, after, x), row };
  };

  return (
    <nav className="toc" ref={box} aria-label="Gliederung">
      {menu.node}
      {book.sections.length > 0 && (
        <div className="toc-filter">
          {TOC_FILTERS.map(([k, l]) => (
            <button type="button" key={k} className={`chipbtn${filter === k ? ' on' : ''}`} onClick={() => setFilter(k)}>
              {l}
            </button>
          ))}
        </div>
      )}
      <div className={`toc-row l1 fixed${cur === PILLARS ? ' cur' : ''}`} onClick={() => onGo(PILLARS)}>
        <span />
        <span className="t">
          <span className="num">◇</span>Säulen
        </span>
        {book.pillars.length ? <span className="cnt">{book.pillars.length}</span> : <span />}
        <span />
      </div>
      {book.sections.map((s) => {
        const i = rows.findIndex((r) => r.id === s.id);
        return (
          <div
            key={s.id}
            data-row={s.id}
            tabIndex={0}
            draggable
            className={`toc-row l${s.level}${s.id === cur ? ' cur' : ''}${matchesFilter(filter, s) ? '' : ' dim'}${drag && subtreeIds(rows, drag).includes(s.id) ? ' dragging' : ''}`}
            onClick={() => onGo(s.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              menu.openAtPoint(e.clientX, e.clientY, sectionMenu(book, s, onGo));
            }}
            onKeyDown={(e) => onKey(e, s)}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('application/x-tasker-section', s.id);
              setDrag(s.id);
            }}
            onDragOver={(e) => {
              const t = target(e);
              if (!t) {
                setInd(null);
                return;
              }
              e.preventDefault();
              const top = t.row.offsetTop + (t.after ? t.row.offsetHeight : 0) - 1;
              setInd({ top, left: 10 + (t.level - 1) * 24, label: `als ${LEVEL_NAME[t.level]}` });
            }}
            onDrop={(e) => {
              const t = target(e);
              setInd(null);
              if (!t || !drag) return;
              e.preventDefault();
              const id = drag;
              setDrag(null);
              act(id, dropAt(rows, id, t.id, t.after, t.level));
            }}
            onDragEnd={() => {
              setDrag(null);
              setInd(null);
            }}
          >
            <MatDot s={s} />
            <span className="t">
              <span className="num">{s.num}</span>
              {s.task.title || 'Ohne Titel'}
            </span>
            {s.openQuestions ? (
              <span className="qbadge" title={`${s.openQuestions} offene Fragen`}>
                ?{s.openQuestions}
              </span>
            ) : (
              <span />
            )}
            <span className="acts">
              {s.level > 1 && (
                <button
                  type="button"
                  title="Eine Ebene höher (Shift+Tab)"
                  onClick={(e) => {
                    e.stopPropagation();
                    act(s.id, makeChapter(rows, s.id));
                  }}
                >
                  ⇤
                </button>
              )}
              {s.level < MAX_LEVEL && prevSib(rows, i) >= 0 && (
                <button
                  type="button"
                  title="Unter den Abschnitt darüber (Tab)"
                  onClick={(e) => {
                    e.stopPropagation();
                    act(s.id, indent(rows, s.id));
                  }}
                >
                  ⇥
                </button>
              )}
            </span>
          </div>
        );
      })}
      {ind && <div className="drop-ind" style={{ top: ind.top, left: ind.left }} data-label={ind.label} />}
      {!book.sections.length && (
        <div className="toc-empty">
          Noch keine Abschnitte.
          <br />
          Starte mit einer Vorlage oder lege einen an.
        </div>
      )}
      <button type="button" className="toc-add" onClick={onAdd}>
        ＋ Abschnitt
      </button>
      <div className={`toc-row l1 fixed${cur === GLOSSARY ? ' cur' : ''}`} onClick={() => onGo(GLOSSARY)}>
        <span />
        <span className="t">
          <span className="num">A</span>Glossar
        </span>
        {book.terms.length ? (
          <span className="cnt" title={undef ? `${undef} ohne Erklärung` : ''}>
            {book.terms.length}
            {undef ? ` · ${undef}!` : ''}
          </span>
        ) : (
          <span />
        )}
        <span />
      </div>
    </nav>
  );
}

/* =================================================================== Dokument */

function Pillars({ book }: { book: Book }) {
  const patch = useStore((s) => s.patch);
  const add = async (): Promise<void> => {
    const p = await createDesign<Pillar>('pillar', { projectId: book.projectId, name: '', desc: '' });
    if (p) requestAnimationFrame(() => focusEnd(document.querySelector<HTMLElement>(`[data-field="pname-${p.id}"]`)));
  };
  return (
    <div className="pillars-wrap" id="pillars" data-sec={PILLARS}>
      {!book.pillars.length && (
        <div className="pill-intro">
          <b>Säulen</b> sind die drei bis fünf Sätze, an denen sich jede Idee messen muss. Sie stehen immer ganz oben; jeder
          Abschnitt sagt rechts, welcher Säule er dient.
        </div>
      )}
      <div className="pillars">
        {book.pillars.map((p, i) => (
          <div className="pillar" key={p.id} style={{ '--pc': pillarColor(i) } as React.CSSProperties}>
            <div className="k">
              Säule {pillarLetter(i)}
              <button
                type="button"
                className="x"
                title="Säule entfernen"
                onClick={() => {
                  const used = book.sections.filter((s) => s.task.pillars.includes(p.id)).length;
                  void useStore
                    .getState()
                    .remove('pillar', p.id, used ? `Säule entfernt – aus ${used} Abschnitten herausgenommen` : 'Säule entfernt');
                }}
              >
                ✕
              </button>
            </div>
            <Editable
              className="n"
              field={`pname-${p.id}`}
              value={p.name}
              placeholder="Kurz und merkbar"
              onSave={(v) => void patch('pillar', p.id, { name: v })}
            />
            <Editable
              className="d"
              field={`pdesc-${p.id}`}
              value={p.desc}
              single={false}
              placeholder="Was heißt das für jedes Feature?"
              onSave={(v) => void patch('pillar', p.id, { desc: v })}
            />
          </div>
        ))}
        {book.pillars.length < MAX_PILLARS && (
          <button type="button" className="pillar add" onClick={() => void add()}>
            ＋ Säule
          </button>
        )}
      </div>
    </div>
  );
}

function Start({ onPick }: { onPick: (k: TemplateKey) => void }) {
  return (
    <div className="start">
      <div className="start-h">Womit willst du anfangen?</div>
      <div className="start-grid">
        {(Object.keys(TEMPLATES) as TemplateKey[]).map((k) => {
          const t = TEMPLATES[k];
          return (
            <button type="button" className="tpl" key={k} onClick={() => onPick(k)}>
              <b>{t.name}</b>
              <span>{t.desc}</span>
              {k !== 'empty' && (
                <ol>
                  {t.secs
                    .filter((x) => x[0] === 1)
                    .map((x) => (
                      <li key={x[1]}>{x[1]}</li>
                    ))}
                </ol>
              )}
            </button>
          );
        })}
      </div>
      <div className="dhint">Die Vorlage legt nur Überschriften mit Leitfragen an – alles bleibt „Idee“, bis du es änderst.</div>
    </div>
  );
}

function Section({
  s,
  book,
  reading,
  changed,
  onJump,
  onAddTerm,
  onFocus,
}: {
  s: SectionInfo;
  book: Book;
  reading: boolean;
  changed: string | null;
  onJump: (id: string) => void;
  onAddTerm: (t: string) => void;
  onFocus: () => void;
}) {
  const patch = useStore((x) => x.patch);
  const menu = useMenu();
  const H = (['h2', 'h3', 'h4'] as const)[s.level - 1] ?? 'h4';
  const pillarIdx = new Map(book.pillars.map((p, i) => [p.id, i]));
  return (
    <section className={`dsec ${s.maturity}`} id={`sec-${s.id}`} data-sec={s.id} onFocusCapture={onFocus}>
      {s.task.coverImageId && <BgCover id={s.task.coverImageId} />}
      <H
        {...coverDrop(s)}
        onContextMenu={(e) => {
          e.preventDefault();
          menu.openAtPoint(e.clientX, e.clientY, sectionMenu(book, s));
        }}
      >
        <span className="num" title="Verweis kopieren" onClick={() => copySectionRef(s)}>
          §{s.num}
        </span>
        <Editable
          tag="span"
          field={`title-${s.id}`}
          value={s.task.title}
          placeholder="Ohne Titel"
          onSave={(v) => void patch('task', s.id, { title: v || 'Ohne Titel' })}
        />
      </H>
      {menu.node}
      <div className="dmeta">
        <button
          type="button"
          className={`matchip ${s.maturity}`}
          title="Reifegrad weiterschalten"
          onClick={() => void patch('task', s.id, { maturity: nextMaturity(s.maturity) })}
        >
          {MATURITY_LABEL[s.maturity]}
        </button>
        <SectionLabel s={s} menu={menu} />
        {s.task.pillars
          .filter((p) => pillarIdx.has(p))
          .sort((a, b) => (pillarIdx.get(a) as number) - (pillarIdx.get(b) as number))
          .map((p) => {
            const i = pillarIdx.get(p) as number;
            return (
              <span key={p} className="pchip" style={{ '--pc': pillarColor(i) } as React.CSSProperties} title={book.pillars[i]?.name}>
                {pillarLetter(i)}
              </span>
            );
          })}
        {s.tasks.length > 0 && (
          <span>
            · {s.done}/{s.tasks.length} Aufgaben erledigt
          </span>
        )}
        {changed && <span>· geändert {shortDate(changed)}</span>}
      </div>
      <SectionEditor section={s} book={book} reading={reading} onJump={onJump} onAddTerm={onAddTerm} />
    </section>
  );
}

/**
 * Das Label des Abschnitts – höchstens eins. Es gilt für die Unterabschnitte
 * und für alle Aufgaben, die mit dem Abschnitt verknüpft sind; ein Abschnitt
 * ohne eigenes zeigt das geerbte blass.
 */
function SectionLabel({ s, menu }: { s: SectionInfo; menu: ReturnType<typeof useMenu> }) {
  const ws = useStore((x) => x.ws);
  if (!ws) return null;
  const own = s.task.tags[0];
  const parent = ws.task(s.task.parentId);
  const inherited = !own && parent ? sectionLabel(ws, parent) : null;
  const tag = own ?? inherited?.tag;
  const set = (next: string | null): void => void useStore.getState().patch('task', s.id, { tags: next ? [next] : [] });
  const items = (): MenuItem[] => {
    const cur = useStore.getState().ws;
    const all = cur ? projectTags(cur, [s.task.projectId]) : [];
    return [
      ...(all.length > 8 ? [{ filter: 'Label suchen …' }] : []),
      { label: inherited ? `Keins – erbt #${inherited.tag}` : 'Keins', check: !own, onSelect: () => set(null) },
      ...(all.length ? [{ sep: true } as const] : []),
      ...all.map((g) => ({ label: `#${g}`, check: own === g, onSelect: () => set(g) })),
      { sep: true },
      { input: 'Neues Label …', onSubmit: (v) => set(v.replace(/^#+/, '').trim() || null) },
    ];
  };
  return (
    <button
      type="button"
      className={tag ? `tag lchip ${own ? '' : 'inherited'}` : 'lchip empty'}
      style={tag ? ({ '--h': tagHue(tag) } as React.CSSProperties) : undefined}
      title={
        own
          ? 'Label des Abschnitts – gilt auch für Unterabschnitte und verknüpfte Aufgaben'
          : inherited
            ? `Geerbt vom Abschnitt „${inherited.section.title || 'Ohne Titel'}“`
            : 'Label vergeben – gilt auch für Unterabschnitte und verknüpfte Aufgaben'
      }
      onClick={(e) => menu.openAt(e.currentTarget, items, e.detail === 0)}
    >
      {tag ? `#${tag}` : '+ Label'}
    </button>
  );
}

function Glossary({ book, onAdd }: { book: Book; onAdd: () => void }) {
  const patch = useStore((s) => s.patch);
  const texts = useMemo(() => book.sections.map((s) => s.task.desc), [book.sections]);
  const list = [...book.terms].sort((a, b) => a.term.localeCompare(b.term, 'de', { sensitivity: 'base' }));
  return (
    <section className="dsec" id="glossar" data-sec={GLOSSARY}>
      <h2>
        <span className="num">A</span>
        <span>Glossar</span>
      </h2>
      <div className="dmeta">
        <span>Begriffe werden im Text von selbst erkannt, auch gebeugt – je Abschnitt ist das erste Vorkommen unterstrichen.</span>
      </div>
      <div className="gloss">
        {list.map((t) => {
          const n = t.term.trim() ? termCount(t.term, texts) : 0;
          return (
            <div className={`gl${t.desc.trim() ? '' : ' nodef'}`} key={t.id} id={`gl-${t.id}`}>
              <Editable
                className="gl-t"
                field={`gterm-${t.id}`}
                value={t.term}
                placeholder="Begriff"
                onSave={(v) => {
                  // Leer verlassen löscht die Zeile wieder (L3).
                  if (!v && !t.desc.trim()) void useStore.getState().destroy('term', t.id);
                  else void patch('term', t.id, { term: v });
                }}
              />
              <Editable
                className="gl-d"
                field={`gdesc-${t.id}`}
                value={t.desc}
                single={false}
                placeholder="Was bedeutet das in diesem Spiel?"
                onSave={(v) => void patch('term', t.id, { desc: v })}
              />
              <div className="gl-n">{n ? `${n}× im Text` : 'kommt nicht vor'}</div>
              <button type="button" className="x" title="Begriff entfernen" onClick={() => void useStore.getState().remove('term', t.id, 'Begriff entfernt')}>
                ✕
              </button>
            </div>
          );
        })}
        {!list.length && (
          <div className="dhint" style={{ padding: '4px 0 10px' }}>
            Noch keine Begriffe. Wort im Text markieren → „Ins Glossar“, oder hier anlegen.
          </div>
        )}
        <button type="button" className="linkbtn" onClick={onAdd}>
          ＋ Begriff
        </button>
      </div>
    </section>
  );
}

/** Erklärung beim Darüberfahren über einen erkannten Begriff (L6). */
function TermTip({ book }: { book: Book }) {
  const [tip, setTip] = useState<{ term: string; desc: string; left: number; top: number } | null>(null);
  useEffect(() => {
    const over = (e: MouseEvent): void => {
      const t = (e.target as HTMLElement).closest?.<HTMLElement>('.book .term');
      if (!t) {
        setTip(null);
        return;
      }
      const word = t.dataset['term'] ?? '';
      const found = findTerm(book.terms, word);
      const r = t.getBoundingClientRect();
      setTip({ term: found?.term ?? word, desc: found?.desc ?? '', left: Math.min(r.left, innerWidth - 300), top: r.bottom + 6 });
    };
    document.addEventListener('mouseover', over);
    return () => document.removeEventListener('mouseover', over);
  }, [book.terms]);
  if (!tip) return null;
  return (
    <div className="tip" style={{ left: tip.left, top: tip.top }}>
      <b>{tip.term}</b>
      {tip.desc ? tip.desc : <i style={{ color: 'var(--faint)' }}>Noch keine Erklärung – im Glossar ergänzen.</i>}
    </div>
  );
}

/* ================================================================ Kontextfeld */

/** Eine Frage als beantwortet markieren oder wieder öffnen (K3). */
function toggleAnswered(desc: string, n: number): string {
  const q = questions(desc)[n];
  if (!q) return desc;
  const lines = desc.split('\n');
  if (q.answerLine !== null) lines.splice(q.answerLine, 1);
  else {
    const lead = /^\s*/.exec(lines[q.from] ?? '')?.[0] ?? '';
    lines.splice(q.from + 1, 0, `${lead}  →`);
  }
  return lines.join('\n');
}

function SectionContext({ book, s, onGo }: { book: Book; s: SectionInfo; onGo: (id: string) => void }) {
  const patch = useStore((x) => x.patch);
  const resolve = useRefResolver();
  const ws = useStore((x) => x.ws);
  const rows = book.rows;
  const own = subtreeIds(rows, s.id);
  const parents = book.sections.filter((c) => c.level < MAX_LEVEL && !own.includes(c.id));
  const pi = parentIdx(rows, rows.findIndex((r) => r.id === s.id));
  const parent = pi >= 0 ? (rows[pi]?.id ?? '') : '';
  const qs = sectionQuestions(s.task.desc);
  const [linking, setLinking] = useState(false);
  const [q, setQ] = useState('');
  const [log, setLog] = useState<Awaited<ReturnType<typeof api.sectionLog>>['entries'] | null>(null);
  const since = book.release?.at ?? null;

  useEffect(() => {
    let alive = true;
    setLog(null);
    void api
      .sectionLog(s.id, since)
      .then((r) => alive && setLog(r.entries))
      .catch(() => alive && setLog([]));
    return () => {
      alive = false;
    };
  }, [s.id, since, s.task.version]);

  // Wer auf diesen Abschnitt verweist (K4).
  const pattern = new RegExp(`(^|[^\\w$])\\$${s.task.ref}(?![\\w$])`);
  const back = book.sections.filter((o) => o.id !== s.id && pattern.test(o.task.desc));
  const backMs = (ws?.milestones ?? []).filter((m) => m.projectId === book.projectId && pattern.test(m.desc ?? ''));

  const hits = linking && ws ? searchRefs(ws, q, book.projectId, s.id).filter((t) => t.kind === 'task' && !t.doc && !t.section) : [];
  const fresh = (id: string): boolean => {
    const at = freshTasks.get(id);
    return !!at && Date.now() - at < 1500;
  };
  const statusOf = (id: string): string => ws?.task(id)?.status ?? 'open';
  const pillarSet = new Set(s.task.pillars);

  return (
    <>
      <div className="ctx-title">
        <span className="num">§{s.num}</span>
        {s.task.title || 'Ohne Titel'}
      </div>
      <h5>Steht</h5>
      <select
        className="place"
        value={parent}
        onChange={(e) => {
          const v = e.target.value;
          void saveOutline(book, s.id, v ? moveUnder(rows, s.id, v) : makeChapter(rows, s.id));
        }}
      >
        <option value="">als eigenes Kapitel</option>
        {parents.map((c) => (
          <option key={c.id} value={c.id}>
            {'   '.repeat(c.level - 1)}unter §{c.num} {c.task.title}
          </option>
        ))}
      </select>
      <div className="dhint">
        Oder in der Gliederung ziehen – je weiter rechts losgelassen, desto tiefer (bis Ebene 3). Tasten dort: Tab / Shift+Tab,
        Alt+↑/↓.
      </div>
      <h5>Reifegrad</h5>
      <div className="matseg">
        {MATURITIES.map((m) => (
          <button type="button" key={m} className={`${m}${s.maturity === m ? ' on' : ''}`} onClick={() => void patch('task', s.id, { maturity: m })}>
            {MATURITY_LABEL[m]}
          </button>
        ))}
      </div>
      <div className="dhint">
        {s.tasks.length ? (
          `Umgesetzt: ${s.done} von ${s.tasks.length} Aufgaben erledigt – das setzt man nicht, das ergibt sich.`
        ) : missingTask(s) ? (
          <span style={{ color: 'var(--bad)' }}>Festgelegt, aber noch keine Aufgabe.</span>
        ) : (
          'Noch keine Aufgaben verknüpft.'
        )}
      </div>
      <h5>Dient den Säulen</h5>
      <div className="pillset">
        {book.pillars.length ? (
          book.pillars.map((p, i) => (
            <button
              type="button"
              key={p.id}
              style={{ '--pc': pillarColor(i) } as React.CSSProperties}
              className={pillarSet.has(p.id) ? 'on' : ''}
              title={p.name}
              onClick={() =>
                void patch('task', s.id, {
                  pillars: pillarSet.has(p.id) ? s.task.pillars.filter((x) => x !== p.id) : [...s.task.pillars, p.id],
                })
              }
            >
              {pillarLetter(i)} · {p.name || 'ohne Namen'}
            </button>
          ))
        ) : (
          <span className="dhint" style={{ margin: 0 }}>
            Noch keine Säulen –{' '}
            <a
              href="#pillars"
              onClick={(e) => {
                e.preventDefault();
                onGo(PILLARS);
              }}
            >
              oben anlegen
            </a>
            .
          </span>
        )}
      </div>
      <h5>
        <span>Umsetzung</span>
        <span>{s.tasks.length ? `${s.done}/${s.tasks.length}` : ''}</span>
      </h5>
      <Bar s={s} />
      <ul className="dtl">
        {s.tasks.length ? (
          s.tasks.map((t) => (
            <li key={t.id} className={fresh(t.id) ? 'new' : ''} onClick={() => useStore.getState().select(t.id)}>
              <span className={`dot ${statusOf(t.id)}`} />
              <span className="tt">{t.title || 'Ohne Titel'}</span>
              <span className="r">${t.ref}</span>
              <button
                type="button"
                className="x"
                title="Verknüpfung lösen"
                onClick={(e) => {
                  e.stopPropagation();
                  void patch('task', t.id, { sectionId: null });
                }}
              >
                ✕
              </button>
            </li>
          ))
        ) : (
          <li className="empty">Text im Abschnitt markieren → „Aufgabe daraus“</li>
        )}
      </ul>
      <button
        type="button"
        className="linkbtn"
        onClick={async () => {
          const id = await useStore.getState().addTask({ projectId: book.projectId, title: 'Neue Aufgabe', sectionId: s.id });
          const t = id ? useStore.getState().ws?.task(id) : null;
          if (!t) return;
          freshTasks.set(t.id, Date.now());
          useStore.getState().say(`$${t.ref} angelegt – landet im Backlog, hängt an §${s.num}`);
        }}
      >
        ＋ Aufgabe
      </button>{' '}
      <button type="button" className="linkbtn" onClick={() => setLinking((x) => !x)}>
        Vorhandene verknüpfen
      </button>
      {linking && (
        <div className="linkpick">
          <input
            autoFocus
            value={q}
            placeholder="Titel oder Nummer"
            aria-label="Aufgabe suchen"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setLinking(false);
              if (e.key === 'Enter' && hits[0]) {
                void patch('task', hits[0].id, { sectionId: s.id });
                setQ('');
                setLinking(false);
              }
            }}
          />
          <ul className="dtl">
            {hits.map((t) => {
              const other = ws?.task(t.id)?.sectionId;
              const at = other ? book.byId.get(other) : null;
              return (
                <li
                  key={t.id}
                  onClick={() => {
                    void patch('task', t.id, { sectionId: s.id });
                    setQ('');
                    setLinking(false);
                  }}
                >
                  <span className={`dot ${statusOf(t.id)}`} />
                  <span className="tt">{t.title}</span>
                  <span className="r">{at ? `§${at.num}` : `$${t.ref}`}</span>
                </li>
              );
            })}
            {!hits.length && <li className="empty">Nichts gefunden.</li>}
          </ul>
        </div>
      )}
      <h5>
        <span>Offene Fragen</span>
        <span>{qs.filter((x) => !x.answered).length || ''}</span>
      </h5>
      <ul className="dtl">
        {qs.length ? (
          qs.map((x) => (
            <li key={x.n} onClick={() => void patch('task', s.id, { desc: toggleAnswered(s.task.desc, x.n) })}>
              <span style={{ color: x.answered ? 'var(--ok)' : 'var(--unclear)', fontWeight: 700 }}>{x.answered ? '✓' : '?'}</span>
              <span style={x.answered ? { color: 'var(--faint)', textDecoration: 'line-through' } : undefined}>{refsAsText(x.text, resolve)}</span>
            </li>
          ))
        ) : (
          <li className="empty">
            Keine. Neue Frage: Zeile mit <code>- ?</code> beginnen.
          </li>
        )}
      </ul>
      <h5>Verlauf{book.release ? ` seit Release ${book.release.release.name || book.release.release.title}` : ''}</h5>
      {!book.release ? (
        <div className="dhint">Noch kein Release – der Verlauf zählt ab dem ersten.</div>
      ) : log === null ? (
        <div className="dhint">Lade …</div>
      ) : log.length ? (
        <div className="hist">
          {log.map((x, i) => (
            <div key={i}>
              <span className="when">{new Date(x.at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
              {x.kind === 'maturity' ? (
                <>
                  Reifegrad: {MATURITY_LABEL[x.before as Maturity] ?? x.before} → <b>{MATURITY_LABEL[x.after as Maturity] ?? x.after}</b>
                </>
              ) : (
                <>
                  {x.kind === 'title' ? 'Titel: ' : ''}
                  {wordDiff(x.before, x.after).map((p, j) => (
                    <span key={j} className={p.kind === 'same' ? '' : p.kind}>
                      {p.text}
                    </span>
                  ))}
                </>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="dhint">Unverändert seit {book.release.release.name || book.release.release.title}.</div>
      )}
      <h5>Erwähnt in</h5>
      <ul className="dtl">
        {back.map((o) => (
          <li key={o.id} onClick={() => onGo(o.id)}>
            <span className="ref sec-ref">§{o.num}</span>
            {o.task.title}
          </li>
        ))}
        {backMs.map((m) => (
          <li key={m.id} onClick={() => useStore.getState().select(m.id)}>
            <span className={`dot ${m.status}`} />
            {m.title} (Milestone)<span className="r">${m.ref}</span>
          </li>
        ))}
        {!back.length && !backMs.length && <li className="empty">Nirgends verlinkt.</li>}
      </ul>
    </>
  );
}

function PillarsContext({ book, onGo }: { book: Book; onGo: (id: string) => void }) {
  const ids = new Set(book.pillars.map((p) => p.id));
  const none = withoutPillar(book.sections, ids);
  return (
    <>
      <div className="ctx-title">
        <span className="num">Oben im Dokument</span>Säulen
      </div>
      {showFirstSteps(book.sections.length) && (
        <>
          <h5>Erste Schritte</h5>
          <ul className="steps">
            {firstSteps({ pillarNames: book.pillars.map((p) => p.name), sections: book.sections, terms: book.terms.length }).map((x) => (
              <li key={x.title} className={x.ok ? 'ok' : ''}>
                <span className="ck">{x.ok ? '✓' : ''}</span>
                <div>
                  <b>{x.title}</b>
                  <span>{x.hint}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      <h5>So setzt du sie</h5>
      <div className="dhint" style={{ marginTop: 0 }}>
        Oben ＋ Säule, Name und Satz direkt hineinschreiben. Höchstens fünf – die Farbe kommt von selbst, die Reihenfolge gibt den
        Buchstaben. Welcher Säule ein Abschnitt dient, wählst du rechts beim Abschnitt.
      </div>
      {book.pillars.length > 0 && (
        <>
          <h5>Wer dient welcher Säule</h5>
          <ul className="dtl">
            {book.pillars.map((p, i) => (
              <li key={p.id} style={{ cursor: 'default' }}>
                <span className="pchip" style={{ '--pc': pillarColor(i) } as React.CSSProperties}>
                  {pillarLetter(i)}
                </span>
                {p.name || 'ohne Namen'}
                <span className="r">{book.sections.filter((s) => s.task.pillars.includes(p.id)).length} Abschn.</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {none.length > 0 && (
        <>
          <h5>Keiner Säule zugeordnet</h5>
          <ul className="dtl">
            {none.map((o) => (
              <li key={o.id} onClick={() => onGo(o.id)}>
                <span className="ref sec-ref">§{o.num}</span>
                {o.task.title}
              </li>
            ))}
          </ul>
          <div className="dhint">Kein Fehler, aber eine Frage wert: braucht es das?</div>
        </>
      )}
    </>
  );
}

function GlossaryContext({ book, onGo }: { book: Book; onGo: (id: string) => void }) {
  const undef = book.terms.filter((t) => !t.desc.trim());
  return (
    <>
      <div className="ctx-title">
        <span className="num">Anhang</span>Glossar
      </div>
      <h5>So pflegst du es</h5>
      <ul className="steps plain">
        <li>
          <div>
            <b>Im Text</b>
            <span>Wort markieren → „Ins Glossar“. Der Begriff landet hier, du schreibst nur noch die Erklärung.</span>
          </div>
        </li>
        <li>
          <div>
            <b>Hier</b>
            <span>＋ Begriff, oder Begriff und Erklärung direkt ändern.</span>
          </div>
        </li>
        <li>
          <div>
            <b>Erkannt</b>
            <span>Wird von selbst, auch gebeugt – keine Klammern im Text nötig. Fährt man darüber, steht die Erklärung da.</span>
          </div>
        </li>
      </ul>
      <h5>
        <span>Ohne Erklärung</span>
        <span>{undef.length || ''}</span>
      </h5>
      <ul className="dtl">
        {undef.length ? (
          undef.map((t) => (
            <li
              key={t.id}
              onClick={() => {
                onGo(GLOSSARY);
                requestAnimationFrame(() => focusEnd(document.querySelector<HTMLElement>(`[data-field="gdesc-${t.id}"]`)));
              }}
            >
              <span style={{ color: 'var(--cl)' }}>!</span>
              {t.term || 'ohne Namen'}
            </li>
          ))
        ) : (
          <li className="empty">Alle Begriffe sind erklärt.</li>
        )}
      </ul>
    </>
  );
}

/* ================================================================= Übersicht */

function Overview({ book, onGo }: { book: Book; onGo: (id: string) => void }) {
  const patch = useStore((s) => s.patch);
  return (
    <div className="overview">
      <div className="ov-h">Wie weit ist das Design?</div>
      <div className="ov-sub">Abschnitte nach Reifegrad. Der Balken zeigt, wie weit die verknüpften Aufgaben sind.</div>
      <div className="ov-grid">
        {MATURITIES.map((m) => {
          const list = book.sections.filter((s) => s.maturity === m);
          return (
            <div className="ov-col" key={m}>
              <h4>
                <span>{MATURITY_LABEL[m]}</span>
                <span style={{ color: 'var(--faint)' }}>{list.length}</span>
              </h4>
              {list.map((s) => {
                const warn = overviewWarning(s);
                return (
                  <div className="ov-card" key={s.id} onClick={() => onGo(s.id)}>
                    <span className="num">§{s.num}</span> {s.task.title}
                    {s.openQuestions > 0 && !warn && (
                      <span className="qbadge" style={{ marginLeft: 4 }}>
                        ?{s.openQuestions}
                      </span>
                    )}
                    <Bar s={s} />
                    {warn && <div className="warn">{warn}</div>}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      <div className="ov-gap">
        <div className="ov-h" style={{ fontSize: 16 }}>
          Aufgaben ohne Design-Abschnitt
        </div>
        <div className="ov-sub">Aus dem Backlog – vielleicht fehlt hier ein Abschnitt, vielleicht braucht es keinen.</div>
        {book.orphans.length ? (
          <table>
            <thead>
              <tr>
                <th />
                <th>Aufgabe</th>
                <th>Nr.</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {book.orphans.map((t) => (
                <tr key={t.id}>
                  <td style={{ width: 20 }}>
                    <span className={`dot ${t.status}`} />
                  </td>
                  <td>
                    <a
                      href={`#${t.ref}`}
                      className="plain"
                      onClick={(e) => {
                        e.preventDefault();
                        useStore.getState().select(t.id);
                      }}
                    >
                      {t.title || 'Ohne Titel'}
                    </a>
                  </td>
                  <td style={{ fontFamily: 'var(--mono)', color: 'var(--faint)' }}>${t.ref}</td>
                  <td style={{ textAlign: 'right' }}>
                    {book.sections.length > 0 && (
                      <select
                        className="assign"
                        value=""
                        aria-label="Abschnitt zuordnen"
                        onChange={(e) => e.target.value && void patch('task', t.id, { sectionId: e.target.value })}
                      >
                        <option value="">Abschnitt zuordnen …</option>
                        {book.sections.map((s) => (
                          <option key={s.id} value={s.id}>
                            {'  '.repeat(s.level - 1)}§{s.num} {s.task.title}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="dhint">Alle Aufgaben hängen an einem Abschnitt.</div>
        )}
      </div>
    </div>
  );
}

/* ===================================================== Fragen & Entscheidungen */

function Log({ book, onGo }: { book: Book; onGo: (id: string) => void }) {
  const resolve = useRefResolver();
  const qs = book.sections.flatMap((s) => sectionQuestions(s.task.desc).filter((q) => !q.answered).map((q) => ({ s, q })));
  const decs = book.sections
    .flatMap((s) => decisions(s.task.desc).map((d) => ({ s, d })))
    .sort((a, b) => decisionDay(b.d.date) - decisionDay(a.d.date));
  return (
    <div className="log">
      <div className="log-cols">
        <div>
          <h4>Offene Fragen ({qs.length})</h4>
          {qs.map(({ s, q }) => (
            <div className="q" key={`${s.id}:${q.n}`} onClick={() => onGo(s.id)}>
              <span className="qi">?</span>
              <span className="qt">
                {refsAsText(q.text, resolve)}
                <span className="src">§{s.num}</span>
              </span>
            </div>
          ))}
        </div>
        <div>
          <h4>Entscheidungen ({decs.length})</h4>
          {decs.map(({ s, d }) => (
            <div className="dec" key={`${s.id}:${d.line}`} onClick={() => onGo(s.id)}>
              <div className="dh">
                {d.date ? `${shortDay(d.date)} · ` : ''}§{s.num} {s.task.title}
              </div>
              <div className="dt">{refsAsText(d.title, resolve)}</div>
              <div className="dw">{refsAsText(d.why, resolve)}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ===================================================================== Export */

function ExportDialog({ book, title, onClose }: { book: Book; title: string; onClose: () => void }) {
  const [onlyFest, setOnlyFest] = useState(false);
  const ws = useStore((s) => s.ws);
  const stubs = useStore((s) => s.boot?.refStubs);
  const download = (): void => {
    if (!ws) return;
    const md = exportMarkdown(book, title, refResolver(ws, stubs), onlyFest);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${title.replace(/[\\/:*?"<>|]+/g, '_')} – Designbuch.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    onClose();
  };
  const print = (): void => {
    document.body.classList.add('print-book');
    document.body.classList.toggle('print-fest', onlyFest);
    const done = (): void => {
      document.body.classList.remove('print-book', 'print-fest');
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    onClose();
    requestAnimationFrame(() => window.print());
  };
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="export-box" role="dialog" aria-label="Export">
        <h3>Designbuch exportieren</h3>
        <label className="mini-check">
          <input type="checkbox" checked={onlyFest} onChange={(e) => setOnlyFest(e.target.checked)} /> nur „Festgelegt“
        </label>
        <div className="dhint">
          PDF über den Druckdialog des Browsers („Als PDF speichern“). Markdown als Datei, mit aufgelösten Verweisen und dem Glossar.
        </div>
        <div className="export-acts">
          <button type="button" className="btn" onClick={print}>
            Als PDF drucken
          </button>
          <button type="button" className="btn" onClick={download}>
            Markdown herunterladen
          </button>
          <button type="button" className="ghost" onClick={onClose}>
            Abbrechen
          </button>
        </div>
      </div>
    </div>
  );
}

