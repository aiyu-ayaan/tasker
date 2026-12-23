import { MATURITY_LABEL, pillarLetter } from '@shared/design.js';
import { freshLinkTitles } from '@shared/pageBlocks.js';
import { REF_PATTERN } from '@shared/refs.js';
import type { Book } from './data.js';
import type { RefResolver } from '../ui/refs.js';
import { refLabel } from '../ui/refs.js';
import { LOCALE, tx } from '../../shared/i18n/index.js';

/**
 * Das Designbuch als eine Markdown-Datei (X2, D9): Säulen, Abschnitte mit
 * Nummer und Reifegrad, Kataloge als Tabellen, Glossar am Ende. Verweise
 * werden zu „§3.2 Titel“ bzw. zum Titel der Aufgabe – die feste Nummer sagt
 * draußen niemandem etwas.
 */
export function exportMarkdown(book: Book, title: string, resolve: RefResolver, onlyFest: boolean, titleOf: (id: string) => string | undefined): string {
  const out: string[] = [`# ${title}`, '', tx('exportBook.designBookAsOf', new Date().toLocaleDateString(LOCALE)), ''];

  if (book.pillars.length) {
    out.push(tx('exportBook.pillars'), '');
    book.pillars.forEach((p, i) => out.push(`- **${pillarLetter(i)} · ${p.name || tx('exportBook.unnamed')}** – ${p.desc}`.trimEnd()));
    out.push('');
  }

  const refs = (text: string): string =>
    text.replace(REF_PATTERN, (m, lead: string, n: string) => {
      const t = resolve(Number(n));
      return t ? `${lead}*${refLabel(t)}*` : m;
    });
  const catalog = (name: string): string => {
    const c = book.catalogs.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
    if (!c || !c.columns.length) return tx('exportBook.catalog', name);
    const cell = (v: unknown, type: string): string => {
      if (v === null || v === undefined || v === '') return '';
      if (type === 'task') {
        const t = resolve(Number(v));
        return t ? refLabel(t) : `$${v}`;
      }
      if (type === 'image' && typeof v === 'string' && v.startsWith('/')) return `![](${v})`;
      return String(v).replace(/\|/g, '\\|').replace(/\n/g, ' ');
    };
    return [
      tx('exportBook.catalog2', c.name),
      '',
      `| ${c.columns.map((x) => x.name || ' ').join(' | ')} |`,
      `| ${c.columns.map((x) => (x.type === 'number' ? '---:' : '---')).join(' | ')} |`,
      ...c.rows.map((r) => `| ${c.columns.map((x) => cell(r.cells[x.id], x.type)).join(' | ')} |`),
    ].join('\n');
  };

  for (const s of book.sections) {
    if (onlyFest && s.maturity !== 'fest') continue;
    out.push(`${'#'.repeat(s.level + 1)} §${s.num} ${s.task.title}`, '');
    const pillars = book.pillars
      .map((p, i) => (s.task.pillars.includes(p.id) ? pillarLetter(i) : null))
      .filter(Boolean)
      .join(', ');
    out.push(`*${MATURITY_LABEL[s.maturity]}${pillars ? tx('exportBook.pillars2', pillars) : ''}*`, '');
    const body = freshLinkTitles(s.task.desc || '', titleOf)
      .replace(/^!\[\[katalog:([^\]\n]+)\]\][ \t]*$/gm, (_m, name: string) => catalog(name))
      .replace(/==([^=\n]+)==\(\$(\d+)\)/g, '$1')
      .replace(/^>\s?\[!(?:Decision|Entscheidung)(?:\s+([^\]]*))?\]\s*(.*)$/gm, (_m, date: string | undefined, t: string) =>
        tx('exportBook.decisionLine', date ? ` ${date}` : '', t),
      );
    if (body.trim()) out.push(refs(body).trim(), '');
  }

  const terms = [...book.terms].filter((t) => t.term.trim()).sort((a, b) => a.term.localeCompare(b.term, LOCALE, { sensitivity: 'base' }));
  if (terms.length) {
    out.push(tx('exportBook.glossary'), '');
    for (const t of terms) out.push(`**${t.term}** – ${t.desc || tx('exportBook.noExplanationYet')}`, '');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
