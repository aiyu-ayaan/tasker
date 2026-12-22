/**
 * Was das Designbuch aus seinen Abschnitten ausrechnet: Filter der Gliederung
 * (G1), Warnungen der Übersicht (Ü2, K5), „Keiner Säule zugeordnet“ (S9),
 * „Erste Schritte“ (E4) und die Entscheidungen im Text (T5, F1).
 */
import type { Maturity, SetStatus, Task } from './model.js';
import { openQuestions, questions } from './questions.js';
import { tx } from './i18n/index.js';

/** Eine Aufgabe, die einen Abschnitt umsetzt – so weit, wie die Anzeige sie braucht. */
export type SectionTask = { id: string; ref: number; title: string; status: SetStatus };

/** Ein Abschnitt mit allem, was Gliederung, Kontextfeld und Übersicht zeigen. */
export type SectionInfo = {
  task: Task;
  id: string;
  level: number;
  num: string;
  maturity: Maturity;
  openQuestions: number;
  tasks: SectionTask[];
  done: number;
};

export type TocFilter = 'all' | 'q' | 'entwurf' | 'gap';
export const TOC_FILTERS: [TocFilter, string][] = [
  ['all', tx('designStats.all')],
  ['q', tx('designStats.openQuestions')],
  ['entwurf', tx('designStats.notSettled')],
  ['gap', tx('designStats.withoutTask')],
];

export function sectionInfo(
  task: Task,
  level: number,
  num: string,
  tasks: SectionTask[],
): SectionInfo {
  return {
    task,
    id: task.id,
    level,
    num,
    maturity: task.maturity ?? 'idee',
    openQuestions: openQuestions(task.desc).length,
    tasks,
    done: tasks.filter((t) => t.status === 'done').length,
  };
}

/** Festgelegt, aber keine Aufgabe – Kapitel ausgenommen, die sind Überschriften (G1, K5). */
export const missingTask = (s: SectionInfo): boolean => s.maturity === 'fest' && !s.tasks.length && s.level > 1;

/** Passt die Zeile zum Filter? Nicht passende werden blass, nicht ausgeblendet (G1). */
export function matchesFilter(f: TocFilter, s: SectionInfo): boolean {
  if (f === 'all') return true;
  if (f === 'q') return s.openQuestions > 0;
  if (f === 'entwurf') return s.maturity === 'idee' || s.maturity === 'entwurf';
  return missingTask(s);
}

/** Die rote Warnung auf einer Karte der Übersicht (Ü2), oder leer. */
export function overviewWarning(s: SectionInfo): string {
  if (missingTask(s)) return tx('designStats.settledNoTask');
  if (s.maturity === 'fest' && s.openQuestions) return tx('designStats.openQuestionsDespiteSettled', s.openQuestions);
  return '';
}

/** Kapitel ohne Säule, Verworfene ausgenommen (S9). */
export const withoutPillar = (secs: SectionInfo[], pillarIds: Set<string>): SectionInfo[] =>
  secs.filter((s) => s.level === 1 && s.maturity !== 'verworfen' && !s.task.pillars.some((p) => pillarIds.has(p)));

/** „Erste Schritte“ (E4): solange es weniger als drei Abschnitte gibt. */
export function firstSteps(o: {
  pillarNames: string[];
  sections: SectionInfo[];
  terms: number;
}): { ok: boolean; title: string; hint: string }[] {
  return [
    { ok: o.pillarNames.some((n) => n.trim()), title: tx('designStats.definePillars'), hint: tx('designStats.threeToFiveSentencesAt') },
    { ok: o.sections.length > 0, title: tx('designStats.createAnOutline'), hint: tx('designStats.chooseATemplateOrSection') },
    { ok: o.terms > 0, title: tx('designStats.firstTermsInTheGlossary'), hint: tx('designStats.selectAWordAddTo') },
    { ok: o.sections.some((s) => s.maturity === 'fest'), title: tx('designStats.settleASection'), hint: tx('designStats.onTheRightOfThe') },
  ];
}
export const showFirstSteps = (sections: number): boolean => sections < 3;

/* ---------------------------------------------------------- Entscheidungen */

/**
 * Eine Entscheidung steht im Text als Zitat mit Kennzeichen, damit Suche,
 * Export, MCP und Godot sie weiter als Markdown lesen (D4):
 *
 *     > [!Entscheidung 28.11.2026] Händler nur zwischen Wellen
 *     > Sonst bricht der Rhythmus.
 */
export const DECISION_RE = /^>\s?\[!(?:Decision|Entscheidung)(?:\s+([^\]]*))?\]\s*(.*)$/;

export type Decision = { date: string; title: string; why: string; line: number };

export function decisions(desc: string | null | undefined): Decision[] {
  const lines = (desc ?? '').split('\n');
  const out: Decision[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = DECISION_RE.exec(lines[i]!);
    if (!m) continue;
    const why: string[] = [];
    let j = i + 1;
    while (j < lines.length && /^>/.test(lines[j]!)) {
      why.push(lines[j]!.replace(/^>\s?/, ''));
      j++;
    }
    out.push({ date: (m[1] ?? '').trim(), title: (m[2] ?? '').trim(), why: why.join('\n').trim(), line: i });
    i = j - 1;
  }
  return out;
}

/** „28.11.2026“ oder „28.11.“ → sortierbare Zahl; Unlesbares ganz nach hinten. */
export function decisionDay(date: string): number {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})?/.exec(date.trim());
  if (!m) return 0;
  return Number(m[3] ?? 0) * 10000 + Number(m[2]) * 100 + Number(m[1]);
}

/** Das Datum einer Entscheidung, wie sie angezeigt wird: „28.11.“ */
export const shortDay = (date: string): string => /^(\d{1,2}\.\d{1,2}\.)/.exec(date.trim())?.[1] ?? date;

/** Heute als „15.12.2026“ – das Datum einer neuen Entscheidung. */
export function todayStamp(d = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

/** Alle Fragen eines Abschnitts, offene und beantwortete (K3). */
export const sectionQuestions = (desc: string): { n: number; text: string; answered: boolean }[] =>
  questions(desc).map((q) => ({ n: q.n, text: q.text, answered: q.answerLine !== null }));

/* ---------------------------------------------------------------- Verlauf */

export type DiffPart = { kind: 'same' | 'del' | 'ins'; text: string };

/**
 * Wort-Vergleich für den Verlauf (V2): alt durchgestrichen, neu hervorgehoben.
 * Gleiches am Anfang und Ende wird abgeschnitten und nur als „…“ gezeigt,
 * dazwischen die längste gemeinsame Folge – bei sehr langen Texten grob.
 */
export function wordDiff(before: string, after: string, context = 4): DiffPart[] {
  const a = before.split(/(\s+)/).filter(Boolean);
  const b = after.split(/(\s+)/).filter(Boolean);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const out: DiffPart[] = [];
  const push = (kind: DiffPart['kind'], text: string): void => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last?.kind === kind) last.text += text;
    else out.push({ kind, text });
  };
  const lead = a.slice(Math.max(0, start - context * 2), start).join('');
  if (start - context * 2 > 0) push('same', '… ');
  push('same', lead);

  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  if (x.length * y.length > 250_000) {
    push('del', x.join(''));
    push('ins', y.join(''));
  } else {
    // Längste gemeinsame Folge, von hinten gefüllt.
    const dp: number[][] = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
    for (let i = x.length - 1; i >= 0; i--)
      for (let j = y.length - 1; j >= 0; j--)
        dp[i]![j] = x[i] === y[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    let i = 0;
    let j = 0;
    while (i < x.length && j < y.length) {
      if (x[i] === y[j]) {
        push('same', x[i]!);
        i++;
        j++;
      } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) push('del', x[i++]!);
      else push('ins', y[j++]!);
    }
    while (i < x.length) push('del', x[i++]!);
    while (j < y.length) push('ins', y[j++]!);
  }
  push('same', a.slice(endA, Math.min(a.length, endA + context * 2)).join(''));
  if (endA + context * 2 < a.length) push('same', ' …');
  return out;
}
