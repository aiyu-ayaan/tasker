/**
 * Markdown-Checklisten in einer Beschreibung: „- [ ]“ offen, „- [x]“ erledigt.
 * Unverändert aus dem Prototyp übernommen, inklusive der Regel, dass Zeilen in
 * Code-Blöcken nicht zählen.
 */
export const CHECK_RE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)( |x|X)(\])/;

export type ChecklistLines = { lines: string[]; out: number[] };

/** Alle Checklisten-Zeilen außerhalb von Code-Blöcken, in Reihenfolge. */
export function checklistLines(s: string | null | undefined): ChecklistLines {
  const lines = (s ?? '').split('\n');
  const out: number[] = [];
  let fence: string | null = null;

  lines.forEach((line, i) => {
    const fenceMatch = line.match(/^\s*(```|~~~)/);
    if (fenceMatch) {
      const mark = fenceMatch[1] as string;
      fence = fence === mark ? null : (fence ?? mark);
      return;
    }
    if (!fence && CHECK_RE.test(line)) out.push(i);
  });

  return { lines, out };
}

const lineDone = (line: string): boolean => (line.match(CHECK_RE)?.[2] ?? ' ') !== ' ';

export type ChecklistCount = { total: number; done: number };

export function checklist(s: string | null | undefined): ChecklistCount {
  const { lines, out } = checklistLines(s);
  return {
    total: out.length,
    done: out.filter((i) => lineDone(lines[i] as string)).length,
  };
}

/** Schaltet den n-ten Punkt um und gibt den neuen Text zurück. */
export function toggleChecklistItem(s: string, n: number): string {
  const { lines, out } = checklistLines(s);
  const i = out[n];
  if (i === undefined) return s;
  lines[i] = (lines[i] as string).replace(
    CHECK_RE,
    (_m, before: string, state: string, after: string) =>
      before + (state === ' ' ? 'x' : ' ') + after,
  );
  return lines.join('\n');
}

/* --------------------------------------------- Checkboxen zu Unteraufgaben */

/**
 * Ein Checklisten-Punkt samt allem, was zu ihm gehört (Wunsch des Nutzers):
 * alles, was tiefer eingerückt ist als die Checkbox,
 * gehört noch zum Punkt, auch über Leerzeilen hinweg und samt eingerückter
 * Checkboxen darin.
 */
export type ChecklistItem = {
  /** Nummer der Checkbox, wie beim Umschalten. */
  n: number;
  /** Erste Zeile (die mit der Checkbox) und die Zeile hinter dem letzten Inhalt. */
  from: number;
  to: number;
  done: boolean;
  /** Steht in keinem anderen Checklisten-Punkt. */
  top: boolean;
  /** Einrückung und Listenzeichen bis vor die Checkbox, etwa `  - `. */
  lead: string;
  title: string;
  /** Der Rest, um die gemeinsame Einrückung gekürzt. */
  desc: string;
};

/** Tabs zählen wie vier Leerzeichen. */
const expandLead = (line: string): string =>
  line.replace(/^[ \t]+/, (ws) => ws.replace(/\t/g, '    '));
const indentOf = (line: string): number => /^ */.exec(expandLead(line))?.[0].length ?? 0;
const FENCE = /^\s*(```|~~~)/;

export function checklistItems(s: string | null | undefined): ChecklistItem[] {
  const { lines, out } = checklistLines(s);
  const items: ChecklistItem[] = [];
  let reach = -1;

  out.forEach((from, n) => {
    const line = lines[from] as string;
    const m = CHECK_RE.exec(line) as RegExpExecArray;
    const width = indentOf(line);
    let to = from + 1;
    let fence: string | null = null;
    for (let j = from + 1; j < lines.length; j++) {
      const l = lines[j] as string;
      const f = FENCE.exec(l)?.[1] ?? null;
      if (fence) {
        if (f === fence) fence = null;
        to = j + 1;
        continue;
      }
      if (!l.trim()) continue;
      if (indentOf(l) <= width) break;
      if (f) fence = f;
      to = j + 1;
    }

    const body = lines.slice(from + 1, to).map((l) => (l.trim() ? expandLead(l) : ''));
    // Das Innere eines Code-Blocks zählt für die gemeinsame Einrückung nicht mit.
    let inCode: string | null = null;
    const widths: number[] = [];
    for (const l of body) {
      const f = FENCE.exec(l)?.[1] ?? null;
      if (!inCode && l) widths.push(indentOf(l));
      if (f) inCode = inCode === f ? null : (inCode ?? f);
    }
    const cut = widths.length ? Math.min(...widths) : 0;
    const desc = body
      .map((l) => l.slice(Math.min(cut, indentOf(l))))
      .join('\n')
      .replace(/^\n+|\n+$/g, '');

    items.push({
      n,
      from,
      to,
      done: m[2] !== ' ',
      top: from >= reach,
      lead: (m[1] as string).slice(0, -1),
      title: line.slice(m[0].length).trim(),
      desc,
    });
    if (from >= reach) reach = to;
  });
  return items;
}

/**
 * Welche Punkte zu Unteraufgaben werden: ohne Auswahl alle offenen der
 * obersten Ebene, sonst die genannten. Abgehakte bleiben stehen, ebenso Punkte
 * ohne Text; was in einem anderen gewählten Punkt steckt, geht mit diesem.
 */
export function convertibleItems(s: string | null | undefined, which?: number[]): ChecklistItem[] {
  const picked = checklistItems(s).filter(
    (it) => !it.done && (it.title || it.desc) && (which ? which.includes(it.n) : it.top),
  );
  return picked.filter((it) => !picked.some((o) => o !== it && o.from < it.from && it.from < o.to));
}

/* ------------------------------------------- Überschriften zu Unteraufgaben */

/**
 * Eine Überschrift samt ihrem Abschnitt (Wunsch des Nutzers): alles bis zur
 * nächsten Überschrift gleicher oder höherer Ebene gehört dazu – tiefere
 * Überschriften gehen also mit.
 */
export type HeadingSection = {
  /** Nummer der Überschrift, in Reihenfolge. */
  n: number;
  /** Zeile der Überschrift und die Zeile hinter dem letzten Inhalt. */
  from: number;
  to: number;
  /** 1 für `#` bis 6 für `######`. */
  level: number;
  /** Was an der Stelle des Abschnitts vor dem Verweis steht. */
  lead: string;
  title: string;
  desc: string;
};

const HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;

/** Alle Überschriften außerhalb von Code-Blöcken und Checklisten-Punkten. */
export function headingSections(s: string | null | undefined): HeadingSection[] {
  const lines = (s ?? '').split('\n');
  const items = checklistItems(s);
  const heads: { from: number; level: number; title: string }[] = [];
  let fence: string | null = null;

  lines.forEach((line, i) => {
    const f = FENCE.exec(line)?.[1];
    if (f) {
      fence = fence === f ? null : (fence ?? f);
      return;
    }
    const m = fence ? null : HEADING_RE.exec(line);
    if (!m || items.some((it) => it.from < i && i < it.to)) return;
    heads.push({ from: i, level: (m[1] as string).length, title: (m[2] ?? '').trim() });
  });

  return heads.map((h, n) => {
    const next = heads.find((o) => o.from > h.from && o.level <= h.level);
    let to = next ? next.from : lines.length;
    while (to > h.from + 1 && !(lines[to - 1] as string).trim()) to--;
    const desc = lines
      .slice(h.from + 1, to)
      .join('\n')
      .replace(/^\n+/, '');
    return { n, from: h.from, to, level: h.level, lead: '- ', title: h.title, desc };
  });
}

/**
 * Die genannten Überschriften, soweit sie einen Titel haben; was in einem
 * anderen gewählten Abschnitt steckt, geht mit diesem.
 */
export function convertibleSections(s: string | null | undefined, which: number[]): HeadingSection[] {
  const picked = headingSections(s).filter((h) => h.title && which.includes(h.n));
  return picked.filter((h) => !picked.some((o) => o !== h && o.from < h.from && h.from < o.to));
}

/** Ersetzt Punkte und Abschnitte durch Verweise auf die neuen Unteraufgaben: `- $123`. */
export function replaceItems(
  s: string,
  done: { item: Pick<ChecklistItem, 'from' | 'to' | 'lead'>; ref: number }[],
): string {
  const lines = s.split('\n');
  for (const { item, ref } of [...done].sort((a, b) => b.item.from - a.item.from)) {
    lines.splice(item.from, item.to - item.from, `${item.lead}$${ref}`);
  }
  return lines.join('\n');
}

/** The checkboxes (without `which` all open ones) and sections that become tasks of their own, in their order. */
export function convertibleParts(desc: string, which?: number[], headings?: number[]): (ChecklistItem | HeadingSection)[] {
  const sections = headings ? convertibleSections(desc, headings) : [];
  // Eine Checkbox in einem gewählten Abschnitt geht mit diesem.
  const items = (headings && !which ? [] : convertibleItems(desc, which)).filter((it) => !sections.some((s) => s.from < it.from && it.from < s.to));
  return [...sections, ...items].sort((a, b) => a.from - b.from);
}
