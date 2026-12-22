import type { TextEdit } from './listEdit.js';
import { tx } from './i18n/index.js';

/**
 * Tabellen in Beschreibungen und im Designbuch – gespeichert als Markdown
 * (`| a | b |`, darunter die Trennzeile `| --- | --- |`), damit Suche,
 * Export, MCP und Godot sie lesen wie jeden anderen Text.
 */

/** Ausrichtung einer Spalte, wie sie die Trennzeile festhält. */
export type Align = 'left' | 'center' | 'right' | null;

/** Was neu eingefügt wird: Kopfzeile, Trennzeile, eine leere Zeile. */
export const TABLE_TEMPLATE = tx('table.column1Column2');

/** Eine Zelle als Markdown: `|` maskiert, Umbrüche werden Leerzeichen. */
export const tableCell = (text: string): string => text.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim();

const rule = (a: Align): string => (a === 'left' ? ':---' : a === 'center' ? ':---:' : a === 'right' ? '---:' : '---');

/**
 * Zeilen (die erste ist der Kopf) als Markdown-Tabelle. Die Zellen sind schon
 * Markdown; kürzere Zeilen werden mit leeren Zellen aufgefüllt.
 */
export function tableMarkdown(rows: readonly (readonly string[])[], align: readonly Align[] = []): string {
  const width = Math.max(1, align.length, ...rows.map((r) => r.length));
  const line = (cells: readonly string[]): string =>
    `| ${Array.from({ length: width }, (_, i) => tableCell(cells[i] ?? '')).join(' | ')} |`;
  const [head = [], ...body] = rows;
  return [line(head), `| ${Array.from({ length: width }, (_, i) => rule(align[i] ?? null)).join(' | ')} |`, ...body.map(line)].join('\n');
}

const blank = (s: string | undefined): boolean => !s?.trim();

/**
 * Eine neue Tabelle ins Textfeld: `from..to` (etwa ein getipptes `/tabelle`)
 * fällt weg. Ist die Zeile danach leer, steht die Tabelle an ihrer Stelle,
 * sonst darunter. Davor und danach bleibt eine Leerzeile, damit Text drumherum
 * nicht in die Tabelle rutscht. Markiert ist danach „Spalte 1“.
 */
export function insertTable(value: string, from: number, to = from): TextEdit {
  const lineStart = from > 0 ? value.lastIndexOf('\n', from - 1) + 1 : 0;
  const end = value.indexOf('\n', to);
  const lineEnd = end < 0 ? value.length : end;
  const line = value.slice(lineStart, from) + value.slice(to, lineEnd);
  const lines = (s: string): string[] => s.split('\n');
  const prev = lineStart > 0 ? lines(value.slice(0, lineStart - 1)).pop() : undefined;
  const next = end < 0 ? undefined : lines(value.slice(lineEnd + 1))[0];
  const after = blank(next) ? '' : '\n';
  const text = blank(line)
    ? `${blank(prev) ? '' : '\n'}${TABLE_TEMPLATE}${after}`
    : `${line.trimEnd()}\n\n${TABLE_TEMPLATE}${after}`;
  const at = lineStart + text.indexOf(TABLE_TEMPLATE) + 2;
  return { from: lineStart, to: lineEnd, text, selStart: at, selEnd: at + tx('table.column1').length };
}
