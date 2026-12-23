import { Schema, type DOMOutputSpec } from 'prosemirror-model';
import { tableNodes } from 'prosemirror-tables';
import { isOwnHref, ownClass } from '@shared/pageBlocks.js';

/**
 * Der Text eines Abschnitts als Dokument für ProseMirror. Gespeichert bleibt
 * Markdown (D4) – `markdown.ts` liest und schreibt es. Was im Designbuch
 * besonders aussieht, ist ein eigener Knoten: Frage, Entscheidung, Verweis,
 * eingebettete Zeichnung oder Katalog, markierte Stelle mit Aufgabe, Tabelle.
 */
export const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: {
      content: 'inline*',
      group: 'block',
      parseDOM: [{ tag: 'p' }],
      toDOM: (): DOMOutputSpec => ['p', 0],
    },
    heading: {
      attrs: { level: { default: 3 } },
      content: 'inline*',
      group: 'block',
      defining: true,
      parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } })),
      // Im Abschnitt sind Überschriften Zwischenzeilen, keine weiteren Abschnitte.
      toDOM: (n): DOMOutputSpec => ['h6', { class: `md-h md-h${n.attrs['level']}` }, 0],
    },
    blockquote: {
      content: 'block+',
      group: 'block',
      defining: true,
      parseDOM: [{ tag: 'blockquote' }],
      toDOM: (): DOMOutputSpec => ['blockquote', 0],
    },
    horizontal_rule: {
      group: 'block',
      parseDOM: [{ tag: 'hr' }],
      toDOM: (): DOMOutputSpec => ['hr'],
    },
    code_block: {
      content: 'text*',
      group: 'block',
      code: true,
      defining: true,
      marks: '',
      attrs: { params: { default: '' } },
      parseDOM: [{ tag: 'pre', preserveWhitespace: 'full' }],
      toDOM: (): DOMOutputSpec => ['pre', ['code', 0]],
    },
    /**
     * Tabelle (`| a | b |`): Zeilen aus Zellen, die erste Zeile ist der Kopf.
     * Eine Zelle ist eine Textzeile – mehr kann eine Markdown-Tabelle nicht.
     */
    ...tableNodes({
      tableGroup: 'block',
      cellContent: 'inline*',
      cellAttributes: {
        align: {
          default: null,
          getFromDOM: (dom) => dom.style.textAlign || null,
          setDOMAttr: (value, attrs) => {
            if (value) attrs['style'] = `${(attrs['style'] as string | undefined) ?? ''}text-align: ${String(value)};`;
          },
        },
      },
    }),
    bullet_list: {
      content: 'list_item+',
      group: 'block',
      attrs: { tight: { default: true } },
      parseDOM: [{ tag: 'ul' }],
      toDOM: (): DOMOutputSpec => ['ul', 0],
    },
    ordered_list: {
      content: 'list_item+',
      group: 'block',
      attrs: { order: { default: 1 }, tight: { default: true } },
      parseDOM: [{ tag: 'ol', getAttrs: (d) => ({ order: Number((d as HTMLElement).getAttribute('start') ?? 1) }) }],
      toDOM: (n): DOMOutputSpec => ['ol', n.attrs['order'] === 1 ? {} : { start: n.attrs['order'] }, 0],
    },
    /** `checked`: `null` ist ein gewöhnlicher Punkt, sonst ein Punkt der Checkliste. */
    list_item: {
      content: 'paragraph block*',
      attrs: { checked: { default: null } },
      defining: true,
      parseDOM: [{ tag: 'li' }],
      // Nicht `check`: so heißt in der App schon das Status-Kästchen einer Zeile.
      toDOM: (n): DOMOutputSpec =>
        n.attrs['checked'] === null
          ? ['li', 0]
          : ['li', { class: `todo${n.attrs['checked'] ? ' on' : ''}`, 'data-check': String(n.attrs['checked']) }, 0],
    },
    /** `- ? Frage`, beantwortet mit `→ Antwort` darunter. `answer`: `null` = offen. */
    question: {
      content: 'inline*',
      group: 'block',
      attrs: { answer: { default: null } },
      defining: true,
      parseDOM: [{ tag: 'div.q' }],
      toDOM: (): DOMOutputSpec => ['div', { class: 'q' }, ['span', { class: 'qt' }, 0]],
    },
    /** Eine Entscheidung: Datum, Titel, Begründung. */
    decision: {
      content: 'decision_title decision_why',
      group: 'block',
      attrs: { date: { default: '' } },
      defining: true,
      isolating: true,
      parseDOM: [{ tag: 'div.dec' }],
      toDOM: (): DOMOutputSpec => ['div', { class: 'dec' }, 0],
    },
    decision_title: {
      content: 'inline*',
      defining: true,
      parseDOM: [{ tag: 'div.dt' }],
      toDOM: (): DOMOutputSpec => ['div', { class: 'dt' }, 0],
    },
    decision_why: {
      content: 'inline*',
      defining: true,
      parseDOM: [{ tag: 'div.dw' }],
      toDOM: (): DOMOutputSpec => ['div', { class: 'dw' }, 0],
    },
    /** `![[zeichnung:Name]]` oder `![[katalog:Name]]` – eine Zeile für sich. */
    embed: {
      group: 'block',
      atom: true,
      selectable: true,
      draggable: false,
      attrs: { kind: { default: 'zeichnung' }, name: { default: '' } },
      toDOM: (n): DOMOutputSpec => ['div', { class: 'embed', 'data-kind': n.attrs['kind'], 'data-name': n.attrs['name'] }],
    },
    text: { group: 'inline' },
    image: {
      inline: true,
      group: 'inline',
      draggable: true,
      attrs: { src: {}, alt: { default: '' }, title: { default: null } },
      parseDOM: [
        {
          tag: 'img[src]',
          getAttrs: (d) => ({
            src: (d as HTMLElement).getAttribute('src'),
            alt: (d as HTMLElement).getAttribute('alt') ?? '',
            title: (d as HTMLElement).getAttribute('title'),
          }),
        },
      ],
      toDOM: (n): DOMOutputSpec => ['img', { src: n.attrs['src'], alt: n.attrs['alt'], title: n.attrs['title'] }],
    },
    /** Ein Verweis `$142` – auf Aufgabe, Milestone oder Abschnitt (dann „§3.2 Titel“). */
    ref: {
      inline: true,
      group: 'inline',
      atom: true,
      selectable: false,
      attrs: { n: {} },
      toDOM: (n): DOMOutputSpec => ['span', { class: 'ref', 'data-ref': String(n.attrs['n']) }, `$${n.attrs['n']}`],
    },
    hard_break: {
      inline: true,
      group: 'inline',
      selectable: false,
      parseDOM: [{ tag: 'br' }],
      toDOM: (): DOMOutputSpec => ['br'],
    },
  },
  marks: {
    /** Eine Stelle, aus der eine Aufgabe wurde (U1): `==Text==($181)`. */
    linked: {
      attrs: { ref: {} },
      inclusive: false,
      excludes: '',
      toDOM: (m): DOMOutputSpec => ['mark', { class: 'linked', 'data-ref': String(m.attrs['ref']) }, 0],
    },
    link: {
      attrs: { href: {}, title: { default: null } },
      inclusive: false,
      parseDOM: [
        { tag: 'a[href]', getAttrs: (d) => ({ href: (d as HTMLElement).getAttribute('href'), title: (d as HTMLElement).getAttribute('title') }) },
        { tag: 'span[data-href]', getAttrs: (d) => ({ href: (d as HTMLElement).dataset['href'] }) },
      ],
      // Colours, buttons and persons are no addresses: the browser must not get to see a link.
      toDOM: (m): DOMOutputSpec =>
        isOwnHref(String(m.attrs['href']))
          ? ['span', { 'data-href': m.attrs['href'], class: ownClass(String(m.attrs['href'])) }, 0]
          : ['a', { href: m.attrs['href'], title: m.attrs['title'], rel: 'noopener noreferrer', target: '_blank' }, 0],
    },
    em: {
      parseDOM: [{ tag: 'i' }, { tag: 'em' }, { style: 'font-style=italic' }],
      toDOM: (): DOMOutputSpec => ['em', 0],
    },
    strong: {
      parseDOM: [{ tag: 'strong' }, { tag: 'b' }],
      toDOM: (): DOMOutputSpec => ['strong', 0],
    },
    strike: {
      parseDOM: [{ tag: 's' }, { tag: 'del' }],
      toDOM: (): DOMOutputSpec => ['s', 0],
    },
    code: {
      parseDOM: [{ tag: 'code' }],
      toDOM: (): DOMOutputSpec => ['code', 0],
    },
  },
});
