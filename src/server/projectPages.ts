import type { Row, Rows } from './projectArchive.js';
import { tx } from '../shared/i18n/index.js';

/** A project as Markdown to read on GitHub. It is only for reading: bringing a project back uses the rows. */

const BY_ORDER = (a: Row, b: Row): number => Number(a['sort_order']) - Number(b['sort_order']);

/** A name for a file or folder that every system takes. */
const fileName = (title: string): string => title.replace(/[^\p{L}\p{N} ._-]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 80).trim() || tx('app.untitled');

/** Pictures and files point into the repository; `up`: how many folders lie above. */
const linked = (md: string, up: number, names: Map<string, string>): string =>
  md.replace(/\/api\/(?:bilder|files)\/([\w-]+)(?:\.[a-z0-9]{1,8})?/g, (all, id: string) => (names.has(id) ? `${'../'.repeat(up)}files/${names.get(id)}` : all));

export function readablePages(rows: Rows): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  const unique = (folder: string, title: string): string => {
    const name = `${folder}${fileName(title)}`;
    for (let n = 1; ; n++) {
      const path = n > 1 ? `${name} ${n}` : name;
      if (taken.has(path.toLowerCase())) continue;
      taken.add(path.toLowerCase());
      return path;
    }
  };
  const names = new Map([
    ...rows['image']!.map((r) => [String(r['id']), `${r['id']}${r['mime'] === 'image/png' ? '.png' : '.webp'}`] as const),
    ...rows['file']!.map((r) => [String(r['id']), `${r['id']}.${r['ext']}`] as const),
  ]);
  const projects = rows['project']!;
  const several = projects.length > 1;

  for (const p of projects) {
    const mine = (part: string): Row[] => rows[part]!.filter((r) => r['project_id'] === p['id']).sort(BY_ORDER);
    const home = several ? `${unique('', String(p['name']))}/` : '';
    const depth = several ? 1 : 0;

    const notes = mine('note');
    const pages = (parent: string | null, folder: string, up: number): void => {
      for (const n of notes.filter((x) => x['parent_id'] === parent)) {
        const path = unique(folder, String(n['title']));
        out.set(`pages/${path}.md`, `# ${String(n['icon']) ? `${n['icon']} ` : ''}${n['title'] || tx('app.untitled')}\n\n${linked(String(n['desc']), up, names)}\n`);
        pages(String(n['id']), `${path}/`, up + 1);
      }
    };
    pages(null, home, depth + 1);

    const tasks = mine('task');
    const below = (id: string | null, of: Row[]): Row[] => of.filter((t) => t['parent_id'] === id);
    const line = (t: Row, level: number): string[] => [
      `${'  '.repeat(level)}- [${t['status'] === 'done' ? 'x' : ' '}] ${String(t['title']).replace(/\n/g, ' ')} ($${t['ref']})`,
      ...below(String(t['id']), tasks).flatMap((k) => line(k, level + 1)),
    ];
    const roots = tasks.filter((t) => !t['doc'] && t['parent_id'] === null);
    const parts: string[] = [`# ${p['name']}`];
    for (const m of mine('milestone')) {
      const list = roots.filter((t) => t['milestone_id'] === m['id']).flatMap((t) => line(t, 0));
      parts.push(`## ${m['title']} ($${m['ref']})`, ...(m['desc'] ? [linked(String(m['desc']), depth + 1, names)] : []), ...(list.length ? [list.join('\n')] : []));
    }
    const loose = roots.filter((t) => t['milestone_id'] === null).flatMap((t) => line(t, 0));
    if (loose.length) parts.push(`## ${tx('github.otherTasks')}`, loose.join('\n'));
    if (parts.length > 1) out.set(`tasks/${home}${fileName(String(p['name']))}.md`, `${parts.join('\n\n')}\n`);

    const sections = tasks.filter((t) => t['doc']);
    const chapter = (t: Row, level: number): string[] => [
      `${'#'.repeat(Math.min(6, level + 2))} ${t['title']}`,
      ...(t['desc'] ? [linked(String(t['desc']), depth + 1, names)] : []),
      ...below(String(t['id']), sections).flatMap((k) => chapter(k, level + 1)),
    ];
    const book = sections.filter((t) => t['parent_id'] === null).flatMap((t) => chapter(t, 0));
    if (book.length) out.set(`design/${home}${fileName(String(p['name']))}.md`, `# ${p['name']}\n\n${book.join('\n\n')}\n`);
  }
  return out;
}
