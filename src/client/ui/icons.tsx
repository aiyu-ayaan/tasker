import type { Prio, Settings, Status } from '@shared/model.js';
import type { Segment } from '@shared/progress.js';
import { tx } from '../../shared/i18n/index.js';

/** Die Symbole der Seitenleiste, unverändert aus dem Prototyp. */
/** Next to projects and pages that others may open. */
export const SHARED_ICON = (
  <svg className="shared-ico" width="13" height="13" viewBox="0 0 16 16" role="img" aria-label={tx('share.isShared')}>
    <title>{tx('share.isShared')}</title>
    <circle cx="6" cy="5" r="2.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="M1.5 13.5c.3-2.6 2-4 4.500-4s4.200 1.400 4.500 4M10.500 2.800a2.500 2.500 0 0 1 0 4.400M12.300 9.900c1.300.6 2.100 1.900 2.300 3.600" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

export const BACK_ICON = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M13 8H3.5M7.5 3.5 3 8l4.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const BIN_ICON = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2.5 4.5h11M6 4.5V2.75h4V4.5M4 4.5l.6 8.75h6.8L12 4.5M6.75 7v3.75M9.25 7v3.75" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const SIDE_ICON = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="1.5" y="2.5" width="13" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="M6 2.5v11" stroke="currentColor" strokeWidth="1.4" />
  </svg>
);

export const THEME_LABEL: Record<Settings['theme'], string> = {
  system: tx('icons.system'),
  light: tx('icons.light'),
  dark: tx('icons.dark'),
};

export const THEME_ICON: Record<Settings['theme'], React.ReactNode> = {
  system: (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M8 2a6 6 0 0 1 0 12z" fill="currentColor" />
    </svg>
  ),
  light: (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="3" fill="currentColor" />
      <path
        d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  ),
  dark: (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M13.5 10.2A5.8 5.8 0 0 1 5.8 2.5a5.8 5.8 0 1 0 7.7 7.7z" fill="currentColor" />
    </svg>
  ),
};

export const STATUS_LABEL: Record<Status, string> = {
  open: tx('icons.open'),
  ready: tx('icons.ready'),
  progress: tx('icons.inProgress'),
  done: tx('icons.done'),
  unclear: tx('icons.unclear'),
  blocked: tx('icons.blocked'),
};

export const PRIO_LABEL: Record<1 | 2 | 3, string> = {
  1: tx('icons.high'),
  2: tx('icons.medium'),
  3: tx('icons.low'),
};

/** Signalbalken wie im Prototyp: P1 = drei volle Balken, P0 bleibt blass sichtbar. */
export function PrioIcon({ prio, cell = false }: { prio: Prio; cell?: boolean }) {
  const label = prio ? tx('icons.priority', PRIO_LABEL[prio]) : tx('icons.noPriority');
  // In der Listenzelle wie im Prototyp (`prioIconAny`): mit Stufe und Hinweis aufs Klicken.
  const title = cell
    ? tx('icons.clickToChange', prio ? tx('icons.priorityP', prio, PRIO_LABEL[prio]) : tx('icons.noPriority'))
    : label;
  return (
    <span className={`prio-ico p${prio}`} role="img" aria-label={label} title={title}>
      <svg width="14" height="12" viewBox="0 0 14 12" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <rect
            key={i}
            x={1 + i * 4.5}
            y={8 - i * 3}
            width="3"
            height={4 + i * 3}
            rx="1"
            fill="currentColor"
            opacity={prio && i < 4 - prio ? 1 : 0.22}
          />
        ))}
      </svg>
    </span>
  );
}

/** Nur diese drei Stufen kennt ein Milestone. */
export const MS_STATUS: Record<'open' | 'progress' | 'done', string> = {
  open: tx('icons.open'),
  progress: tx('icons.inProgress'),
  done: tx('icons.done'),
};

/** Statuszeichen im Inspektor: dieselbe Kreis-Familie für Tasks und Milestones. */
export function StatusIcon({ status }: { status: Status }) {
  return (
    <svg className="st-ico" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      {status === 'ready' && <circle cx="7" cy="7" r="2" fill="currentColor" />}
      {status === 'progress' && <path d="M7 2.4a4.6 4.6 0 010 9.2z" fill="currentColor" />}
      {status === 'unclear' && (
        <>
          <path
            d="M5.5 5.4a1.6 1.6 0 112.1 1.5c-.4.2-.6.5-.6.9v.3"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <circle cx="7" cy="10" r=".85" fill="currentColor" />
        </>
      )}
      {status === 'blocked' && <path d="M4.6 7h4.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />}
      {status === 'done' && (
        <path
          d="M4.5 7.1l1.8 1.8 3.2-3.7"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

/** Das Statuszeichen in einem Menü – farbig wie in der Seitenleiste. */
export const statusMenuIcon = (status: Status): React.ReactNode => (
  <span className={`st-nav st-${status}`}>
    <StatusIcon status={status} />
  </span>
);

/** Statuszeichen in der Zeile: erledigt, blockiert, unklar – sonst leer. */
export const statusMark = (status: Status): string =>
  status === 'done' ? '✓' : status === 'blocked' ? '!' : status === 'unclear' ? '?' : '';

const SEG_CLASS: Record<Status, string> = {
  done: 'done',
  progress: 'prog',
  blocked: 'blocked',
  unclear: 'unclear',
  ready: 'ready',
  open: 'open',
};

/** Reihenfolge der Segmente: erledigt, in Arbeit, eigene Checkliste, dann der Rest. */
const RANK: Record<string, number> = {
  done: 0,
  prog: 1,
  cl: 2,
  blocked: 3,
  unclear: 4,
  ready: 5,
  open: 6,
};

/** The narrowest bar has room for this many pieces of their own; more would run out of it. */
const MAX_PIECES = 18;

/**
 * Ein durchgehender Balken, ein Abschnitt je Checklisten-Punkt und Blatt-Aufgabe.
 * With many of them one per colour, as wide as its share (`SegBar` in `Status.kt` does the same).
 */
export function SegBar({ segments, className = '' }: { segments: Segment[]; className?: string }) {
  if (!segments.length) return null;

  const classes = segments
    .map((s) => (s.kind === 'checklist' ? (s.done ? 'done' : 'cl') : SEG_CLASS[s.status]))
    .sort((a, b) => (RANK[a] ?? 9) - (RANK[b] ?? 9));

  const counts = classes.reduce<Record<string, number>>((acc, c) => {
    acc[c] = (acc[c] ?? 0) + 1;
    return acc;
  }, {});
  const title = Object.entries(counts)
    .map(([c, n]) => `${n}× ${SEG_TITLE[c] ?? c}`)
    .join(' · ');

  return (
    <span className={`segbar ${className}`} title={title} role="img" aria-label={title}>
      {classes.length > MAX_PIECES
        ? Object.entries(counts).map(([c, n]) => <span key={c} className={`sg ${c}`} style={{ flexGrow: n }} />)
        : classes.map((c, i) => <span key={i} className={`sg ${c}`} />)}
    </span>
  );
}

const SEG_TITLE: Record<string, string> = {
  done: tx('icons.segDone'),
  prog: tx('icons.inProgress2'),
  cl: tx('icons.checklistOpen'),
  blocked: tx('icons.segBlocked'),
  unclear: tx('icons.segUnclear'),
  ready: tx('icons.segReady'),
  open: tx('icons.segOpen'),
};

/** Die Aufklapppfeile des Prototyps (`CHEV_D`, `CHEV_R`). */
export const CHEVRON_DOWN = (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <path
      d="M2.5 4.5L6 8l3.5-3.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
export const CHEVRON_RIGHT = (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <path
      d="M4.5 2.5L8 6l-3.5 3.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** Schloss für blockierte Aufgaben. */
export const LOCK_ICON = (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <rect x="2" y="5.5" width="8" height="5.5" rx="1.2" fill="currentColor" />
    <path d="M3.8 5.5V4a2.2 2.2 0 0 1 4.4 0v1.5" stroke="currentColor" strokeWidth="1.4" fill="none" />
  </svg>
);

/** Kästchen für die Checkliste in der Beschreibung. */
export const CHECK_ICON = (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <rect x="1" y="1" width="10" height="10" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path
      d="M3.6 6.1l1.6 1.6 3.2-3.4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** Erledigte aus- und einblenden: ein Haken im Kreis. */
export const HIDE_DONE_ICON = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path
      d="M5.3 8.2l1.8 1.8 3.6-3.8"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** Hinweis auf eine Zeichnung an der Aufgabe. */
export const DRAW_ICON = (
  <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="1.5" y="3" width="6" height="5" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <circle cx="12" cy="11.5" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="M8 6.5c2 0 3.5 1 3.8 2.6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

/** Öffnet den Abhängigkeits-Graph eines Milestones. */
export const GRAPH_ICON = (
  <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="3.5" cy="4" r="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <circle cx="3.5" cy="12" r="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <circle cx="12.5" cy="8" r="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path
      d="M5.4 4.9 10.6 7.1M5.4 11.1l5.2-2.2"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
    />
  </svg>
);

/** Seitensymbol in der Doku-Ansicht. */
export const DOC_ICON = (
  <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M4 1.8h5.2L12.5 5v9.2H4z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    <path
      d="M9 2v3.2h3.3M6 8.5h4.5M6 11h3.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
    />
  </svg>
);

/** Darstellung „Liste“ – der Umschalter im schmalen Kopf. */
export const LIST_ICON = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2 4h12M2 8h12M2 12h12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

/** Darstellung „Karten“ – der Umschalter im schmalen Kopf. */
export const CARDS_ICON = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="2" width="5" height="5" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <rect x="9" y="2" width="5" height="5" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <rect x="2" y="9" width="5" height="5" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <rect x="9" y="9" width="5" height="5" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
  </svg>
);

/** Die Suche – Knopf im Kopf und Zeichen im Suchfeld. */
export const SEARCH_ICON = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path d="M10.5 10.5 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

/** Den Inspektor in einem eigenen Fenster öffnen: ein Fenster, aus dem ein Pfeil herauszeigt. */
export const WINDOW_ICON = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path
      d="M7 2.5H3.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V9M9.5 2.5h4v4M13.3 2.7 7.5 8.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** A page from the pane to full size: two arrows apart. */
export const EXPAND_ICON = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <path
      d="M9.5 2.5h4v4M13.3 2.7 9.3 6.7M6.5 13.5h-4v-4M2.7 13.3l4-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/** „Erledigte archivieren“ im schmalen Kopf. */
export const ARCHIVE_ICON = (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <rect x="1.8" y="2.5" width="12.4" height="3.3" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
    <path
      d="M3 5.8v6.7a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5.8M6.3 8.7h3.4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
    />
  </svg>
);

/** Ohne eigene Markierung gilt die Standard-Markierung „Aufgabe“. */
export const DEFAULT_MARK = { emoji: '📋', name: tx('icons.task') };

/** Werkzeugleiste der Beschreibung – alle gleich groß, Strich wie die übrigen. */
const tool = (children: React.ReactNode) => (
  <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);

/** Was Claude erledigt: zwei Funken, das übliche Zeichen für KI. */
export const AI_ICON = (
  <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
    <path d="M6.5 2.2c.5 2.9 1.8 4.2 4.7 4.7-2.9.5-4.2 1.8-4.7 4.7-.5-2.9-1.8-4.2-4.7-4.7 2.9-.5 4.2-1.8 4.7-4.7z" />
    <path d="M12.3 9.6c.25 1.4.9 2.05 2.3 2.3-1.4.25-2.05.9-2.3 2.3-.25-1.4-.9-2.05-2.3-2.3 1.4-.25 2.05-.9 2.3-2.3z" />
  </svg>
);

export const TOOL_ICON = {
  /** Diktieren: ein Mikrofon. */
  mic: tool(
    <>
      <rect x="5.6" y="1.6" width="4.8" height="8" rx="2.4" />
      <path d="M3.2 7.6a4.8 4.8 0 0 0 9.6 0M8 12.4v2" />
    </>,
  ),
  todo: tool(
    <>
      <rect x="1.8" y="1.8" width="12.4" height="12.4" rx="3" />
      <path d="M5 8.2l2 2 4-4.4" />
    </>,
  ),
  /** Offene Frage: ein Fragezeichen im Kreis. */
  question: tool(
    <>
      <circle cx="8" cy="8" r="6.4" />
      <path d="M6.2 6.3a1.9 1.9 0 0 1 3.7.4c0 1.3-1.9 1.6-1.9 2.9" />
      <circle cx="8" cy="11.4" r="0.55" fill="currentColor" />
    </>,
  ),
  /** Blockiert: ein Kreis mit Querbalken, wie beim Status. */
  blocked: tool(
    <>
      <circle cx="8" cy="8" r="6.4" />
      <path d="M5 8h6" />
    </>,
  ),
  list: tool(
    <>
      <path d="M6 4h8M6 8h8M6 12h8" />
      <circle cx="2.6" cy="4" r="0.6" fill="currentColor" />
      <circle cx="2.6" cy="8" r="0.6" fill="currentColor" />
      <circle cx="2.6" cy="12" r="0.6" fill="currentColor" />
    </>,
  ),
  ref: tool(<path d="M11 4.6C10.4 3.6 9.3 3 8 3 6.3 3 5 4 5 5.4c0 3.1 6 1.9 6 5 0 1.5-1.3 2.6-3 2.6-1.4 0-2.6-.7-3.1-1.8M8 1.5v13" />),
  image: tool(
    <>
      <rect x="1.8" y="2.5" width="12.4" height="11" rx="2" />
      <circle cx="5.6" cy="6.2" r="1.2" />
      <path d="M2.5 12.2 6.4 8.6l2.8 2.6 2-1.7 2.6 2.4" />
    </>,
  ),
  draw: tool(
    <>
      <rect x="1.5" y="3" width="6" height="5" rx="1.2" />
      <circle cx="12" cy="11.5" r="2.6" />
      <path d="M8 6.5c2 0 3.5 1 3.8 2.6" />
    </>,
  ),
  subtasks: tool(
    <>
      <rect x="1.8" y="1.8" width="5" height="4" rx="1.2" />
      <rect x="8.5" y="10.2" width="5.7" height="4" rx="1.2" />
      <path d="M4.3 5.8v4.4a2 2 0 0 0 2 2h2.2" />
    </>,
  ),
  /** Nummerierte Liste: Ziffern statt Punkte. */
  olist: tool(
    <>
      <path d="M6.5 4h7.5M6.5 8h7.5M6.5 12h7.5" />
      <path d="M2 2.8l1-.6v3.4M1.8 9.2c.2-.6.7-.9 1.2-.9.6 0 1 .4 1 .9 0 .8-2.2 1.6-2.2 2.6H4" strokeWidth="1.1" />
    </>,
  ),
  /** Entscheidung: ein Wegweiser mit Haken. */
  decision: tool(
    <>
      <path d="M2 2.5v11" />
      <path d="M4.2 3.5h7.6l2 2.2-2 2.2H4.2z" />
      <path d="M6.4 5.7l1 1 1.8-2" />
    </>,
  ),
  /** Katalog: eine kleine Tabelle. */
  catalog: tool(
    <>
      <rect x="1.8" y="2.5" width="12.4" height="11" rx="2" />
      <path d="M1.8 6h12.4M1.8 9.6h12.4M6.2 6v7.5" />
    </>,
  ),
  /** Tabelle: Kopfzeile, zwei Spalten. */
  table: tool(
    <>
      <rect x="1.8" y="2.5" width="12.4" height="11" rx="2" />
      <path d="M1.8 6.2h12.4M1.8 9.8h12.4M8 2.5v11" />
    </>,
  ),
  /** Zeile darunter einfügen. */
  rowAdd: tool(
    <>
      <rect x="1.8" y="2" width="12.4" height="6" rx="1.5" />
      <path d="M8 10.2v4.6M5.7 12.5h4.6" />
    </>,
  ),
  /** Spalte rechts einfügen. */
  colAdd: tool(
    <>
      <rect x="2" y="1.8" width="6" height="12.4" rx="1.5" />
      <path d="M10.2 8h4.6M12.5 5.7v4.6" />
    </>,
  ),
  /** Zeile löschen. */
  rowDel: tool(
    <>
      <rect x="1.8" y="2" width="12.4" height="6" rx="1.5" />
      <path d="M5.7 12.5h4.6" />
    </>,
  ),
  /** Spalte löschen. */
  colDel: tool(
    <>
      <rect x="2" y="1.8" width="6" height="12.4" rx="1.5" />
      <path d="M10.2 8h4.6" />
    </>,
  ),
  /** Verweis auf einen Abschnitt im Designbuch. */
  section: tool(<path d="M10.6 3.6C10.1 2.6 9.2 2 8 2 6.5 2 5.4 2.9 5.4 4.1c0 2.6 5.4 2.2 5.4 5 0 .9-.6 1.6-1.5 2M5.4 4.9c-.9.4-1.5 1.1-1.5 2 0 2.8 5.4 2.4 5.4 5 0 1.2-1.1 2.1-2.6 2.1-1.2 0-2.1-.6-2.6-1.6" />),
};
