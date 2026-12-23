import MarkdownIt, { type StateBlock, type StateCore, type StateInline, type Token } from 'markdown-it';
import type { Mark, Node as PMNode } from 'prosemirror-model';
import { MarkdownParser, MarkdownSerializer, MarkdownSerializerState } from 'prosemirror-markdown';
import { type Align, tableMarkdown } from '@shared/table.js';
import { schema } from './schema.js';

/**
 * Markdown lesen und schreiben für den Editor des Designbuchs. Der Text bleibt
 * gewöhnliches Markdown (D4), damit Suche, Export, MCP und Godot ihn lesen:
 *
 * - Frage:        `- ? Frage`, beantwortet mit `  → Antwort` darunter
 * - Entscheidung: `> [!Entscheidung 28.11.2026] Titel` und `> Begründung`
 * - Verweis:      `$142` (auch auf Abschnitte)
 * - markierte Stelle mit Aufgabe: `==Text==($181)`
 * - Einbettung:   `![[zeichnung:Name]]`, `![[katalog:Name]]` – eine Zeile für sich
 * - Checkliste:   `- [ ] Punkt` / `- [x] Punkt`
 * - Tabelle:      `| a | b |`, darunter `| --- | --- |` (`table.ts`)
 *
 * Wie in Tasker sonst (`marked` mit `breaks`) ist ein einfacher Zeilenumbruch
 * ein Umbruch.
 */

const md = new MarkdownIt('default', { html: false, linkify: false, typographer: false, breaks: true });

/* ------------------------------------------------------------ Block-Regeln */

const lineText = (s: StateBlock, line: number): string => s.src.slice(s.bMarks[line]! + s.tShift[line]!, s.eMarks[line]);
const QUESTION_LINE = /^[-*+][ \t]+\?(?:[ \t]+|$)(.*)$/;
const ANSWER_LINE = /^(?:→|->)[ \t]?(.*)$/;
const DECISION_LINE = /^>[ \t]?\[!(?:Decision|Entscheidung)(?:[ \t]+([^\]]*))?\][ \t]*(.*)$/;
const EMBED_LINE = /^!\[\[(zeichnung|katalog):([^\]\n]+)\]\][ \t]*$/;

const isQuestion = (s: StateBlock, line: number): boolean =>
  s.sCount[line]! - s.blkIndent < 4 && QUESTION_LINE.test(lineText(s, line));

function inlineToken(s: StateBlock, content: string, map: [number, number]): void {
  const t = s.push('inline', '', 0);
  t.content = content;
  t.map = map;
  t.children = [];
}

/** `- ? Frage` mit der Antwort darunter. */
function question(s: StateBlock, start: number, _end: number, silent: boolean): boolean {
  if (!isQuestion(s, start)) return false;
  if (silent) return true;
  const m = QUESTION_LINE.exec(lineText(s, start))!;
  let next = start + 1;
  let answer: string | null = null;
  if (next < s.lineMax && s.sCount[next]! > s.sCount[start]!) {
    const a = ANSWER_LINE.exec(lineText(s, next));
    if (a) {
      answer = (a[1] ?? '').trim();
      next++;
    }
  }
  const open = s.push('question_open', 'div', 1);
  open.meta = { answer };
  open.map = [start, next];
  inlineToken(s, (m[1] ?? '').trim(), [start, start + 1]);
  s.push('question_close', 'div', -1);
  s.line = next;
  return true;
}

/** `> [!Entscheidung Datum] Titel` und die Begründung in den Zeilen darunter. */
function decision(s: StateBlock, start: number, end: number, silent: boolean): boolean {
  if (s.sCount[start]! - s.blkIndent >= 4) return false;
  const m = DECISION_LINE.exec(lineText(s, start));
  if (!m) return false;
  if (silent) return true;
  let next = start + 1;
  const why: string[] = [];
  while (next < end && s.sCount[next]! >= s.blkIndent && lineText(s, next).startsWith('>')) {
    why.push(lineText(s, next).replace(/^>[ \t]?/, ''));
    next++;
  }
  const open = s.push('decision_open', 'div', 1);
  open.meta = { date: (m[1] ?? '').trim() };
  open.map = [start, next];
  s.push('dec_title_open', 'div', 1);
  inlineToken(s, (m[2] ?? '').trim(), [start, start + 1]);
  s.push('dec_title_close', 'div', -1);
  s.push('dec_why_open', 'div', 1);
  inlineToken(s, why.join('\n').trim(), [start + 1, next]);
  s.push('dec_why_close', 'div', -1);
  s.push('decision_close', 'div', -1);
  s.line = next;
  return true;
}

function embed(s: StateBlock, start: number, _end: number, silent: boolean): boolean {
  if (s.sCount[start]! - s.blkIndent >= 4) return false;
  const m = EMBED_LINE.exec(lineText(s, start));
  if (!m) return false;
  if (silent) return true;
  const t = s.push('embed', 'div', 0);
  t.meta = { kind: m[1], name: (m[2] ?? '').trim() };
  t.map = [start, start + 1];
  s.line = start + 1;
  return true;
}

md.block.ruler.before('list', 'question', question, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
md.block.ruler.before('blockquote', 'decision', decision, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
md.block.ruler.before('paragraph', 'embed', embed, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });

type BlockRule = (s: StateBlock, start: number, end: number, silent: boolean) => boolean;
const ruleOf = (name: string): BlockRule =>
  (md.block.ruler as unknown as { __rules__: { name: string; fn: BlockRule }[] }).__rules__.find((r) => r.name === name)!.fn;

// Eine Liste endet vor einer Frage-Zeile gleicher Einrückung – sonst schluckte sie die Frage als Punkt.
const listRule = ruleOf('list');
md.block.ruler.at('list', (s, start, end, silent) => {
  let stop = end;
  for (let l = start + 1; l < end; l++) {
    if (s.sCount[l] === s.sCount[start] && isQuestion(s, l)) {
      stop = l;
      break;
    }
  }
  return listRule(s, start, stop, silent);
}, { alt: ['paragraph', 'reference', 'blockquote'] });

/* ----------------------------------------------------------- Inline-Regeln */

/** `$142` – nicht hinter einem Wortzeichen oder `$`. */
function ref(s: StateInline, silent: boolean): boolean {
  if (s.src.charCodeAt(s.pos) !== 0x24) return false;
  const prev = s.pos > 0 ? s.src[s.pos - 1]! : '';
  if (prev && /[\w$]/.test(prev)) return false;
  const m = /^\$([1-9]\d*)(?![\w$])/.exec(s.src.slice(s.pos));
  if (!m) return false;
  if (!silent) {
    const t = s.push('ref', '', 0);
    t.meta = { n: Number(m[1]) };
  }
  s.pos += m[0].length;
  return true;
}

/** `==Text==($181)`: die Stelle, aus der Aufgabe $181 wurde. */
function linked(s: StateInline, silent: boolean): boolean {
  if (!s.src.startsWith('==', s.pos)) return false;
  const rest = s.src.slice(s.pos + 2);
  const m = /^([^\n]*?[^=\s\\]|[^=\s\\])==\(\$([1-9]\d*)\)/.exec(rest);
  if (!m) return false;
  if (!silent) {
    const open = s.push('linked_open', 'mark', 1);
    open.meta = { ref: Number(m[2]) };
    const oldPos = s.pos;
    const oldMax = s.posMax;
    s.pos = oldPos + 2;
    s.posMax = oldPos + 2 + m[1]!.length;
    s.md.inline.tokenize(s);
    s.pos = oldPos;
    s.posMax = oldMax;
    s.push('linked_close', 'mark', -1);
  }
  s.pos += 2 + m[0].length;
  return true;
}

md.inline.ruler.before('emphasis', 'ref', ref);
md.inline.ruler.before('emphasis', 'linked', linked);

/** `[ ] ` und `[x] ` am Anfang eines Listenpunkts machen ihn zum Punkt einer Checkliste. */
md.core.ruler.push('checklist', (s: StateCore) => {
  const toks = s.tokens;
  for (let i = 0; i < toks.length - 2; i++) {
    if (toks[i]!.type !== 'list_item_open' || toks[i + 1]!.type !== 'paragraph_open') continue;
    const inline = toks[i + 2]!;
    const first = inline.children?.[0];
    const m = first?.type === 'text' ? /^\[([ xX])\](?:[ \t]+|$)/.exec(first.content) : null;
    if (!m || !first) continue;
    toks[i]!.meta = { ...(toks[i]!.meta ?? {}), checked: m[1] !== ' ' };
    first.content = first.content.slice(m[0].length);
    inline.content = inline.content.replace(/^\[[ xX]\](?:[ \t]+|$)/, '');
  }
});

/* ------------------------------------------------------------------ Lesen */

const listTight = (tokens: Token[], i: number): boolean => {
  while (++i < tokens.length) if (tokens[i]!.type !== 'list_item_open') return tokens[i]!.hidden;
  return false;
};

/** Die Ausrichtung einer Zelle – markdown-it schreibt sie als `style="text-align:…"`. */
const cellAlign = (tok: Token): Align => {
  const m = /text-align:\s*(left|center|right)/.exec(String(tok.attrGet('style') ?? ''));
  return (m?.[1] as Align | undefined) ?? null;
};

const parser = new MarkdownParser(schema, md, {
  blockquote: { block: 'blockquote' },
  paragraph: { block: 'paragraph' },
  list_item: { block: 'list_item', getAttrs: (tok) => ({ checked: tok.meta?.checked ?? null }) },
  bullet_list: { block: 'bullet_list', getAttrs: (_, tokens, i) => ({ tight: listTight(tokens, i) }) },
  ordered_list: {
    block: 'ordered_list',
    getAttrs: (tok, tokens, i) => ({ order: Number(tok.attrGet('start') ?? 1), tight: listTight(tokens, i) }),
  },
  heading: { block: 'heading', getAttrs: (tok) => ({ level: Number(tok.tag.slice(1)) }) },
  code_block: { block: 'code_block', noCloseToken: true },
  fence: { block: 'code_block', getAttrs: (tok) => ({ params: tok.info || '' }), noCloseToken: true },
  table: { block: 'table' },
  thead: { ignore: true },
  tbody: { ignore: true },
  tr: { block: 'table_row' },
  th: { block: 'table_header', getAttrs: (tok) => ({ align: cellAlign(tok) }) },
  td: { block: 'table_cell', getAttrs: (tok) => ({ align: cellAlign(tok) }) },
  hr: { node: 'horizontal_rule' },
  question: { block: 'question', getAttrs: (tok) => ({ answer: tok.meta?.answer ?? null }) },
  decision: { block: 'decision', getAttrs: (tok) => ({ date: tok.meta?.date ?? '' }) },
  dec_title: { block: 'decision_title' },
  dec_why: { block: 'decision_why' },
  embed: { node: 'embed', getAttrs: (tok) => ({ kind: tok.meta?.kind, name: tok.meta?.name }) },
  image: {
    node: 'image',
    getAttrs: (tok) => ({
      src: tok.attrGet('src'),
      title: tok.attrGet('title') || null,
      alt: (tok.children?.[0] && tok.children[0].content) || '',
    }),
  },
  hardbreak: { node: 'hard_break' },
  softbreak: { node: 'hard_break' },
  ref: { node: 'ref', getAttrs: (tok) => ({ n: tok.meta?.n }) },
  em: { mark: 'em' },
  strong: { mark: 'strong' },
  s: { mark: 'strike' },
  linked: { mark: 'linked', getAttrs: (tok) => ({ ref: tok.meta?.ref }) },
  link: {
    mark: 'link',
    getAttrs: (tok) => ({ href: tok.attrGet('href'), title: tok.attrGet('title') || null }),
  },
  code_inline: { mark: 'code', noCloseToken: true },
});

/** Markdown → Dokument. Leer ergibt eine leere Zeile, in die man schreiben kann. */
export function parseMarkdown(text: string): PMNode {
  const doc = parser.parse(text ?? '');
  return doc && doc.childCount ? doc : schema.node('doc', null, [schema.node('paragraph')]);
}

/* --------------------------------------------------------------- Schreiben */

/**
 * Nur maskieren, was sonst anders gelesen würde – nicht jedes `*` und `_`,
 * damit ein Text, der nur gelesen und wieder gespeichert wird, gleich bleibt.
 */
function escapeText(str: string, startOfLine: boolean): string {
  let out = str
    .replace(/\\(?=[!-/:-@[-`{-~])/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/(^|[^\s*])\*|\*(?=[^\s*])/g, (m) => m.replace('*', '\\*'))
    .replace(/(^|[^\p{L}\p{N}\s_])_|_(?=[^\p{L}\p{N}\s_]|$)/gu, (m) => m.replace('_', '\\_'))
    .replace(/~~/g, '\\~\\~')
    .replace(/==/g, '\\=\\=')
    .replace(/(^|[^\w$])\$(?=[1-9])/g, '$1\\$')
    .replace(/\[(?=[^\]]*\]\()/g, '\\[')
    .replace(/&(?=#?\w+;)/g, '\\&');
  if (startOfLine) {
    out = out
      .replace(/^(#{1,6})(?=\s|$)/, '\\$1')
      .replace(/^([-+*])(?=\s)/, '\\$1')
      .replace(/^>/, '\\>')
      .replace(/^(\d+)([.)])(?=\s)/, '$1\\$2')
      .replace(/^!\[\[/, '!\\[[');
  }
  return out;
}

/** Was `MarkdownSerializerState` hat, aber nicht in seinen Typen nennt. */
type Internals = MarkdownSerializerState & { out: string; closed: unknown; flushClose(size?: number): void };
const Base = MarkdownSerializerState as unknown as new (nodes: unknown, marks: unknown, options: object) => Internals;

class State extends Base {
  /** In a link: a bracket without its partner would end it. */
  inLink = false;
  override esc(str: string, startOfLine = false): string {
    const out = escapeText(str, startOfLine);
    return this.inLink && !balanced(str) ? out.replace(/\\?([[\]])/g, '\\$1') : out;
  }
}

function balanced(str: string): boolean {
  let open = 0;
  for (const c of str) if ((open += c === '[' ? 1 : c === ']' ? -1 : 0) < 0) return false;
  return !open;
}

/** Fragen folgen dicht aufeinander, ohne Leerzeile – wie man sie von Hand schreibt. */
const tightAfterQuestion = (state: MarkdownSerializerState, parent: PMNode, index: number): void => {
  const prev = index > 0 ? parent.child(index - 1) : null;
  const s = state as Internals;
  if (prev?.type.name === 'question' && s.closed) s.flushClose(1);
};

const inlineText = (state: MarkdownSerializerState, node: PMNode): string => {
  // Für die Begründung einer Entscheidung: jede Zeile bekommt `> `.
  const sub = new State((state as unknown as { nodes: never }).nodes, (state as unknown as { marks: never }).marks, {});
  sub.renderInline(node);
  return sub.out;
};

const serializer = new MarkdownSerializer(
  {
    blockquote(state, node) {
      state.wrapBlock('> ', null, node, () => state.renderContent(node));
    },
    code_block(state, node) {
      const fence = node.textContent.includes('```') ? '~~~' : '```';
      state.write(fence + (node.attrs['params'] || '') + '\n');
      state.text(node.textContent, false);
      state.ensureNewLine();
      state.write(fence);
      state.closeBlock(node);
    },
    table(state, node) {
      const rows: string[][] = [];
      const align: Align[] = [];
      node.forEach((row, _, r) => {
        const cells: string[] = [];
        row.forEach((cell) => {
          if (r === 0) align.push(cell.attrs['align'] as Align);
          cells.push(inlineText(state, cell));
          // Verbundene Zellen kennt Markdown nicht: der Rest der Spanne bleibt leer.
          for (let i = 1; i < (cell.attrs['colspan'] as number); i++) cells.push('');
        });
        rows.push(cells);
      });
      // Line by line, so that in a list each gets its indentation.
      for (const line of tableMarkdown(rows, align).split('\n')) {
        state.ensureNewLine();
        state.write(line);
      }
      state.closeBlock(node);
    },
    heading(state, node) {
      state.write('#'.repeat(node.attrs['level'] as number) + ' ');
      state.renderInline(node, false);
      state.closeBlock(node);
    },
    horizontal_rule(state, node) {
      state.write('---');
      state.closeBlock(node);
    },
    bullet_list(state, node) {
      state.renderList(node, '  ', () => '- ');
    },
    ordered_list(state, node) {
      const start = (node.attrs['order'] as number) || 1;
      state.renderList(node, '   ', (i) => `${start + i}. `);
    },
    list_item(state, node) {
      const c = node.attrs['checked'];
      if (c !== null) state.write(c ? '[x] ' : '[ ] ');
      state.renderContent(node);
    },
    paragraph(state, node) {
      state.renderInline(node);
      state.closeBlock(node);
    },
    question(state, node, parent, index) {
      tightAfterQuestion(state, parent, index);
      state.write('- ? ');
      state.renderInline(node, false);
      const answer = node.attrs['answer'] as string | null;
      if (answer !== null) {
        state.ensureNewLine();
        state.write(`  → ${answer.replace(/\s*\n\s*/g, ' ')}`.trimEnd());
      }
      state.closeBlock(node);
    },
    decision(state, node) {
      const date = (node.attrs['date'] as string) || '';
      const title = inlineText(state, node.child(0));
      const why = inlineText(state, node.child(1));
      state.write(`> [!Decision${date ? ' ' + date : ''}]${title ? ' ' + title : ''}`);
      for (const line of why ? why.split('\n') : []) {
        state.ensureNewLine();
        state.write(line ? `> ${line}` : '>');
      }
      state.closeBlock(node);
    },
    decision_title(state, node) {
      state.renderInline(node, false);
    },
    decision_why(state, node) {
      state.renderInline(node, false);
    },
    embed(state, node) {
      state.write(`![[${node.attrs['kind']}:${node.attrs['name']}]]`);
      state.closeBlock(node);
    },
    image(state, node) {
      const alt = String(node.attrs['alt'] ?? '').replace(/[[\]]/g, '');
      const src = String(node.attrs['src']).replace(/[()]/g, '\\$&');
      const title = node.attrs['title'] ? ` "${String(node.attrs['title']).replace(/"/g, '\\"')}"` : '';
      state.write(`![${alt}](${src}${title})`);
    },
    hard_break(state, node, parent, index) {
      for (let i = index + 1; i < parent.childCount; i++) {
        if (parent.child(i).type !== node.type) {
          state.write('\n');
          return;
        }
      }
    },
    ref(state, node) {
      state.write(`$${node.attrs['n']}`);
    },
    text(state, node) {
      const s = state as unknown as State;
      s.inLink = node.marks.some((m) => m.type.name === 'link');
      state.text(node.text ?? '', !(state as unknown as { inAutolink?: boolean }).inAutolink);
      s.inLink = false;
    },
  },
  {
    em: { open: '*', close: '*', mixable: true, expelEnclosingWhitespace: true },
    strong: { open: '**', close: '**', mixable: true, expelEnclosingWhitespace: true },
    strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
    linked: {
      open: '==',
      close: (_state: MarkdownSerializerState, mark: Mark) => `==($${mark.attrs['ref']})`,
      expelEnclosingWhitespace: true,
    },
    link: {
      open: '[',
      close: (_state: MarkdownSerializerState, mark: Mark) =>
        `](${String(mark.attrs['href']).replace(/[()"]/g, '\\$&')}${mark.attrs['title'] ? ` "${String(mark.attrs['title']).replace(/"/g, '\\"')}"` : ''})`,
    },
    code: {
      open: (_s: MarkdownSerializerState, _m: Mark, parent: PMNode, index: number) => backticks(parent.child(index), -1),
      close: (_s: MarkdownSerializerState, _m: Mark, parent: PMNode, index: number) => backticks(parent.child(index - 1), 1),
      escape: false,
    },
  },
);

function backticks(node: PMNode, side: number): string {
  const ticks = /`+/g;
  let len = 0;
  if (node.isText) for (let m = ticks.exec(node.text ?? ''); m; m = ticks.exec(node.text ?? '')) len = Math.max(len, m[0].length);
  let result = len > 0 && side > 0 ? ' `' : '`';
  for (let i = 0; i < len; i++) result += '`';
  if (len > 0 && side < 0) result += ' ';
  return result;
}

/** Dokument → Markdown. */
export function serializeMarkdown(doc: PMNode): string {
  const state = new State(
    (serializer as unknown as { nodes: never }).nodes,
    (serializer as unknown as { marks: never }).marks,
    { tightLists: false },
  );
  state.renderContent(doc);
  return state.out.replace(/\n+$/, '');
}

/** Ein Abschnitt aus dem gespeicherten Text, einmal hin und zurück – für Vergleiche und Tests. */
export const roundTrip = (text: string): string => serializeMarkdown(parseMarkdown(text));

/** Ein Dokument mit Zeile am Ende, wie es `trailingLine` hält. */
export function withTrailingLine(doc: PMNode): PMNode {
  if (doc.lastChild?.type === schema.nodes.paragraph) return doc;
  return doc.copy(doc.content.append(schema.node('doc', null, [schema.nodes.paragraph.create()]).content));
}
