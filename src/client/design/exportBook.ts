import { MATURITY_LABEL, pillarLetter } from '@shared/design.js';
import { REF_PATTERN } from '@shared/refs.js';
import type { Book } from './data.js';
import type { RefResolver } from '../ui/refs.js';
import { refLabel } from '../ui/refs.js';

/**
 * Das Designbuch als eine Markdown-Datei (X2, D9): Säulen, Abschnitte mit
 * Nummer und Reifegrad, Kataloge als Tabellen, Glossar am Ende. Verweise
 * werden zu „§3.2 Titel“ bzw. zum Titel der Aufgabe – die feste Nummer sagt
 * draußen niemandem etwas.
 */
export function exportMarkdown(book: Book, title: string, resolve: RefResolver, onlyFest: boolean): string {
  const out: string[] = [`# ${title}`, '', `*Designbuch · Stand ${new Date().toLocaleDateString('de-DE')}*`, ''];

  if (book.pillars.length) {
    out.push('## Säulen', '');
    book.pillars.forEach((p, i) => out.push(`- **${pillarLetter(i)} · ${p.name || 'ohne Namen'}** – ${p.desc}`.trimEnd()));
    out.push('');
  }

  const refs = (text: string): string =>
    text.replace(REF_PATTERN, (m, lead: string, n: string) => {
      const t = resolve(Number(n));
      return t ? `${lead}*${refLabel(t)}*` : m;
    });
  const catalog = (name: string): string => {
    const c = book.catalogs.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
    if (!c || !c.columns.length) return `*Katalog „${name}“*`;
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
      `**Katalog: ${c.name}**`,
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
    out.push(`*${MATURITY_LABEL[s.maturity]}${pillars ? ` · Säulen ${pillars}` : ''}*`, '');
    const body = (s.task.desc || '')
      .replace(/^!\[\[katalog:([^\]\n]+)\]\][ \t]*$/gm, (_m, name: string) => catalog(name))
      .replace(/==([^=\n]+)==\(\$(\d+)\)/g, '$1')
      .replace(/^>\s?\[!Entscheidung(?:\s+([^\]]*))?\]\s*(.*)$/gm, (_m, date: string | undefined, t: string) =>
        `> **Entscheidung${date ? ` ${date}` : ''}:** ${t}`,
      );
    if (body.trim()) out.push(refs(body).trim(), '');
  }

  const terms = [...book.terms].filter((t) => t.term.trim()).sort((a, b) => a.term.localeCompare(b.term, 'de', { sensitivity: 'base' }));
  if (terms.length) {
    out.push('## Glossar', '');
    for (const t of terms) out.push(`**${t.term}** – ${t.desc || '*noch ohne Erklärung*'}`, '');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
