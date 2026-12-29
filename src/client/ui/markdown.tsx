import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { type HeadingSection, toggleChecklistItem } from '@shared/checklist.js';
import { BLOCK_RE, blockNotes } from '@shared/blockNotes.js';
import { isCallout, isColumn, isOwnHref, ownClass, signLength, toggleOpen } from '@shared/pageBlocks.js';
import { questions } from '@shared/questions.js';
import type { Drawing } from '../api.js';
import { linkRefs, type RefResolver } from './refs.js';
import { tx, type Key as I18nKey } from '../../shared/i18n/index.js';

/**
 * Die Beschreibung als Markdown, wie im Prototyp: Checklisten sind anklickbar
 * und `![[zeichnung:Name]]` wird durch die Zeichnung selbst ersetzt. Über den
 * Prototyp hinaus werden `- ?`-Zeilen zu Fragen mit eigenem Kästchen.
 *
 * Gerendert wird in zwei Schritten – erst der Text zu HTML (bereinigt), dann
 * an den Platzhaltern aufgeteilt, damit die Zeichnungen echte Komponenten sind
 * und nicht in fremdem HTML stecken.
 */
const TOKEN = /!\[\[zeichnung:([^\]]+)\]\]/g;
const PLACEHOLDER = /^DRAWEMBED([A-Za-z0-9_-]+)END$/;

/**
 * Markdown zu bereinigtem HTML; Checkboxen bekommen ihre laufende Nummer, und
 * mit `resolve` werden Verweise ($142) zu Links. Jeder Zeilenumbruch bleibt
 * einer (Wunsch des Nutzers).
 *
 * `subtasks` sind die Nummern der Checkboxen, die neben sich einen Knopf zum
 * Umwandeln in eine Unteraufgabe bekommen, `sections` die Überschriften, für
 * die dasselbe gilt.
 */
export function markdownHtml(
  src: string,
  resolve?: RefResolver,
  subtasks?: ReadonlySet<number>,
  sections?: readonly HeadingSection[],
): string {
  return serialize(markdownDom(src, resolve, subtasks, sections).childNodes);
}

// DOMPurify would take these addresses away; `markdownDom` makes plain text of the links right after.
DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
  if (node.nodeName === 'A' && data.attrName === 'href' && isOwnHref(data.attrValue)) data.forceKeepAttr = true;
});

/**
 * Alles nach dem Bereinigen geschieht am DOM, nie am HTML-Text: ein Regex über
 * HTML trifft auch, was in einem Attribut steht, und kann es dort aufbrechen.
 * Die Beschreibung kommt nicht nur vom Nutzer (MCP, Token, Import).
 */
function markdownDom(
  src: string,
  resolve?: RefResolver,
  subtasks?: ReadonlySet<number>,
  sections?: readonly HeadingSection[],
): DocumentFragment {
  const raw = marked.parse(withBlockQuotes(src ?? ''), { async: false, gfm: true, breaks: true }) as string;
  const root = DOMPurify.sanitize(raw, { RETURN_DOM_FRAGMENT: true });

  // Colours, buttons and persons look like they do in notes, but no link is left.
  for (const a of root.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href') ?? '';
    if (!isOwnHref(href)) continue;
    const span = document.createElement('span');
    span.className = ownClass(href);
    span.append(...a.childNodes);
    a.replaceWith(span);
  }
  // Links nach draußen öffnen einen neuen Tab – sonst verlässt ein Klick die Anwendung.
  for (const a of root.querySelectorAll('a[href]')) {
    if (!/^https?:/i.test(a.getAttribute('href') ?? '')) continue;
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
  }
  if (resolve) linkRefs(root, resolve);
  markKeys(root);
  markBlocks(root);
  markPageBlocks(root);

  // Im Text zählt eine Checkbox im Blockiert-Block nicht mit – hier also auch nicht.
  let i = 0;
  root.querySelectorAll('input[type="checkbox"]').forEach((old) => {
    if (old.closest('blockquote.md-blocked')) {
      old.setAttribute('disabled', '');
      return;
    }
    const n = i++;
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'md-cb';
    box.dataset['cb'] = String(n);
    if (old.hasAttribute('checked')) box.setAttribute('checked', '');
    box.setAttribute('aria-label', tx('markdown.toggleChecklistItem'));
    old.replaceWith(box);
    if (subtasks?.has(n)) box.after(subButton('sub', n, tx('markdown.convertToSubtask')));
  });
  markQuestions(root, src);
  if (!sections?.length) return root;

  // Die Überschriften im HTML und die im Text werden der Reihe nach über Ebene
  // und Wortlaut zusammengeführt – was nicht sicher passt, bekommt keinen Knopf.
  let at = 0;
  for (const h of root.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    const level = Number(h.tagName.slice(1));
    const text = letters(h.textContent ?? '');
    const hit = sections.findIndex((s, i) => i >= at && s.level === level && letters(s.title) === text);
    if (hit < 0) continue;
    at = hit + 1;
    h.append(subButton('head', (sections[hit] as HeadingSection).n, tx('markdown.convertSectionToSubtask')));
  }
  return root;
}

/**
 * Frage-Zeilen (`- ? Frage`): statt des Punkts ein Kästchen mit „?“, eine
 * Antwort darunter (`→ …`) abgesetzt und das Kästchen mit „✓“. Die Fragen im
 * HTML und im Text werden der Reihe nach zusammengeführt – wie die Checkboxen.
 */
function markQuestions(root: DocumentFragment, src: string): void {
  const list = questions(src);
  let n = 0;
  for (const li of root.querySelectorAll('li')) {
    if (n >= list.length) return;
    // Im Zitat zählt der Text keine Frage – also auch das HTML nicht.
    if (li.closest('blockquote')) continue;
    const first = li.firstElementChild;
    const host = first instanceof HTMLParagraphElement && li.firstChild === first ? first : li;
    const text = host.firstChild;
    if (!text || text.nodeType !== Node.TEXT_NODE) continue;
    const m = /^\?(?:\s+|$)/.exec(text.textContent ?? '');
    if (!m) continue;

    const q = list[n] as (typeof list)[number];
    const answered = q.answerLine !== null;
    text.textContent = (text.textContent ?? '').slice(m[0].length);
    const box = document.createElement('button');
    box.type = 'button';
    box.className = `md-q ${answered ? 'answered' : 'open'}`;
    box.dataset['q'] = String(n);
    box.textContent = answered ? '✓' : '?';
    box.title = answered ? tx('markdown.answeredClickToChangeOr') : tx('markdown.openQuestionClickToAnswer');
    box.setAttribute('aria-label', answered ? tx('markdown.answeredQuestion') : tx('markdown.openQuestion'));
    host.insertBefore(box, text);
    li.classList.add('md-q-li', answered ? 'answered' : 'open');

    // Die Antwort ist die Zeile nach dem ersten Umbruch – sie bekommt eine eigene Zeile.
    if (answered) {
      const br = [...host.childNodes].find((c) => c.nodeName === 'BR');
      const after = br?.nextSibling;
      if (br && after?.nodeType === Node.TEXT_NODE && /^\s*(?:→|->)/.test(after.textContent ?? '')) {
        after.textContent = (after.textContent ?? '').replace(/^\s*(?:→|->)\s*/, '');
        const span = document.createElement('span');
        span.className = 'md-answer';
        let node: ChildNode | null = after;
        while (node && node.nodeName !== 'BR' && !/^(UL|OL|P|PRE|BLOCKQUOTE)$/.test(node.nodeName)) {
          const next: ChildNode | null = node.nextSibling;
          span.append(node);
          node = next;
        }
        br.replaceWith(span);
        // Ein Umbruch dahinter ist schon durch die eigene Zeile der Antwort da.
        if (node?.nodeName === 'BR') node.remove();
      }
    }
    n++;
  }
}

/** `[[Strg]]` – eine Taste; davor kein `!`, das ist eine eingebettete Zeichnung. */
const KEY = /(^|[^!])\[\[([^\[\]\n]{1,24})\]\]/g;

/** Maustasten, in `[[…]]` geschrieben, und welche Seite der Maus sie zeigen. */
const MOUSE: Record<string, { side: 'left' | 'right' | 'middle'; title: I18nKey }> = {
  lmb: { side: 'left', title: 'markdown.leftMouseButton' },
  linksklick: { side: 'left', title: 'markdown.leftMouseButton' },
  rmb: { side: 'right', title: 'markdown.rightMouseButton' },
  rechtsklick: { side: 'right', title: 'markdown.rightMouseButton' },
  mmb: { side: 'middle', title: 'markdown.middleMouseButton' },
  mittelklick: { side: 'middle', title: 'markdown.middleMouseButton' },
};

/** Pfeiltasten, als Name in `[[…]]` geschrieben. */
const ARROWS: Record<string, { sign: string; title: I18nKey }> = {
  hoch: { sign: '↑', title: 'markdown.arrowUp' },
  runter: { sign: '↓', title: 'markdown.arrowDown' },
  links: { sign: '←', title: 'markdown.arrowLeft' },
  rechts: { sign: '→', title: 'markdown.arrowRight' },
  up: { sign: '↑', title: 'markdown.arrowUp' },
  down: { sign: '↓', title: 'markdown.arrowDown' },
  left: { sign: '←', title: 'markdown.arrowLeft' },
  right: { sign: '→', title: 'markdown.arrowRight' },
};

/** Gefüllter Teil der Maus je Taste (viewBox 12 × 16). */
const MOUSE_FILL = {
  left: 'M6 1A5 5 0 0 0 1 6V7H6Z',
  right: 'M6 1A5 5 0 0 1 11 6V7H6Z',
  middle: 'M5 3.2h2v3.4H5Z',
} as const;

/**
 * Tasten (`[[Strg]]+[[K]]`, `[[Hoch]]` als ↑) werden zu Tastenkappen, Maustasten (`[[LMB]]`,
 * `[[Rechtsklick]]` …) zu einer kleinen Maus mit der gedrückten Taste. In Code
 * und Links bleibt der Text, wie er ist.
 */
function markKeys(root: DocumentFragment): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.parentElement?.closest('code, pre, a')) continue;
    if ((n.textContent ?? '').includes('[[')) nodes.push(n as Text);
  }
  for (const node of nodes) {
    const text = node.textContent ?? '';
    const frag = document.createDocumentFragment();
    let last = 0;
    for (const m of text.matchAll(KEY)) {
      const label = (m[2] as string).trim();
      if (!label) continue;
      const start = (m.index ?? 0) + (m[1] as string).length;
      frag.append(text.slice(last, start));
      frag.append(keyCap(label));
      last = (m.index ?? 0) + m[0].length;
    }
    if (last === 0) continue;
    frag.append(text.slice(last));
    node.replaceWith(frag);
  }
}

function keyCap(label: string): HTMLElement {
  const kbd = document.createElement('kbd');
  kbd.className = 'md-key';
  const arrow = ARROWS[label.toLowerCase()];
  if (arrow) {
    const title = tx(arrow.title);
    kbd.textContent = arrow.sign;
    kbd.title = title;
    kbd.setAttribute('aria-label', title);
    return kbd;
  }
  const mouse = MOUSE[label.toLowerCase()];
  if (!mouse) {
    kbd.textContent = label;
    return kbd;
  }
  kbd.classList.add('md-mouse');
  const mouseTitle = tx(mouse.title);
  kbd.title = mouseTitle;
  kbd.setAttribute('aria-label', mouseTitle);
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 12 16');
  svg.setAttribute('aria-hidden', 'true');
  const body = document.createElementNS(ns, 'rect');
  for (const [k, v] of Object.entries({ x: '1', y: '1', width: '10', height: '14', rx: '5' })) body.setAttribute(k, v);
  const split = document.createElementNS(ns, 'path');
  split.setAttribute('d', 'M1 7H11M6 1V7');
  const fill = document.createElementNS(ns, 'path');
  fill.setAttribute('class', 'on');
  fill.setAttribute('d', MOUSE_FILL[mouse.side]);
  svg.append(fill, body, split);
  kbd.append(svg);
  return kbd;
}

/** Steht am Anfang jedes Blockiert-Blocks, bis `markBlocks` ihn findet. */
const BLOCK_MARK = /^BLOCKNOTE(\d+)END$/;

/**
 * Blockiert-Blöcke (`!> Grund`, siehe `blockNotes.ts`) werden für Markdown zu
 * einem Zitat, das als eigenen ersten Absatz eine Marke mit seiner Nummer
 * trägt. Danach eine Leerzeile, damit der Text darunter nicht ins Zitat rutscht.
 */
function withBlockQuotes(src: string): string {
  const notes = blockNotes(src);
  if (!notes.length) return src;
  const lines = src.split('\n');
  for (const b of [...notes].reverse()) {
    const indent = /^ */.exec(lines[b.from] as string)?.[0] ?? '';
    const body = lines.slice(b.from, b.to).map((l) => `${indent}> ${l.replace(BLOCK_RE, '')}`);
    const after = (lines[b.to] ?? '').trim() ? [''] : [];
    lines.splice(b.from, b.to - b.from, `${indent}> BLOCKNOTE${b.n}END`, `${indent}>`, ...body, ...after);
  }
  return lines.join('\n');
}

/**
 * Die markierten Zitate werden zu Blockiert-Blöcken: rot abgesetzt, oben ein
 * Knopf „Blockiert“, der das Menü des Blocks öffnet.
 */
function markBlocks(root: DocumentFragment): void {
  for (const p of root.querySelectorAll('blockquote > p:first-child')) {
    const m = BLOCK_MARK.exec(p.textContent?.trim() ?? '');
    if (!m) continue;
    const quote = p.parentElement as HTMLElement;
    quote.classList.add('md-blocked');
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'md-block';
    head.dataset['b'] = m[1];
    head.textContent = tx('markdown.blocked');
    head.title = tx('markdown.blockedClickToLift');
    p.replaceWith(head);
  }
}

/** The first words in an entry or a quote. */
const firstText = (el: Element): Text | null => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) if (n.data.trim()) return n;
  return null;
};

/** Toggles, columns and callouts look as they do in the editor (`pageBlocks.ts`). All of a toggle shows: here nobody opens it. */
function markPageBlocks(root: DocumentFragment): void {
  for (const quote of root.querySelectorAll('blockquote:not(.md-blocked)')) if (isCallout(firstText(quote)?.data ?? '')) quote.classList.add('callout');
  for (const list of root.querySelectorAll('ul')) {
    const entries = [...list.children].map((li) => ({ li, text: firstText(li) }));
    if (entries.length && entries.every(({ text }) => text && isColumn(text.data))) {
      list.classList.add('page-cols');
      for (const { text } of entries) text!.data = text!.data.slice(signLength(text!.data));
      continue;
    }
    for (const { li, text } of entries) {
      if (!text || toggleOpen(text.data) === null) continue;
      li.classList.add('toggle');
      const arrow = document.createElement('span');
      arrow.className = 'toggle-arrow';
      arrow.textContent = text.data[0]!;
      text.data = text.data.slice(1);
      text.before(arrow);
    }
  }
}

function subButton(key: 'sub' | 'head', n: number, title: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'md-cb-sub';
  b.dataset[key] = String(n);
  b.title = title;
  b.textContent = tx('markdown.subtask');
  return b;
}

/** Über ein `template`, damit nichts davon schon hier lädt oder ausgeführt wird. */
const serialize = (nodes: Iterable<Node>): string => {
  const tpl = document.createElement('template');
  tpl.content.append(...[...nodes].map((n) => n.cloneNode(true)));
  return tpl.innerHTML;
};

/** Nur Buchstaben und Ziffern – zum Vergleich von Markdown-Text und gerendertem HTML. */
const letters = (s: string): string => s.replace(/[^\p{L}\p{N}]/gu, '');

export type MarkdownPart =
  | { kind: 'html'; html: string }
  | { kind: 'drawing'; drawing: Drawing };

/** Zerlegt die Beschreibung in HTML-Stücke und eingebettete Zeichnungen. */
export function markdownParts(
  desc: string,
  drawings: Drawing[],
  resolve?: RefResolver,
  subtasks?: ReadonlySet<number>,
  sections?: readonly HeadingSection[],
): { parts: MarkdownPart[]; embedded: Set<string> } {
  const embedded = new Set<string>();
  const src = (desc || '').replace(TOKEN, (m, name: string) => {
    const d = drawings.find((z) => z.name === name.trim());
    if (!d) return m;
    embedded.add(d.id);
    return `\n\nDRAWEMBED${d.id}END\n\n`;
  });

  // Aufgeteilt wird an den Absätzen der obersten Ebene, die nur aus einem
  // Platzhalter bestehen – jedes Stück bleibt so ganzes, bereinigtes HTML.
  const parts: MarkdownPart[] = [];
  let pending: Node[] = [];
  const flush = (): void => {
    const html = serialize(pending);
    if (html.trim()) parts.push({ kind: 'html', html });
    pending = [];
  };
  for (const node of markdownDom(src, resolve, subtasks, sections).childNodes) {
    const id =
      node instanceof HTMLParagraphElement && node.children.length === 0
        ? PLACEHOLDER.exec(node.textContent ?? '')?.[1]
        : undefined;
    if (id === undefined) {
      pending.push(node);
      continue;
    }
    flush();
    const d = drawings.find((z) => z.id === id);
    if (d) parts.push({ kind: 'drawing', drawing: d });
  }
  flush();
  return { parts, embedded };
}

/**
 * Klick auf den Umwandeln-Knopf einer Checkbox oder Überschrift: ihre Nummer,
 * sonst `null`.
 */
export function subtaskClick(e: React.MouseEvent): { item: number } | { heading: number } | null {
  const button = (e.target as HTMLElement).closest?.('button.md-cb-sub') as HTMLElement | null;
  if (!button) return null;
  e.stopPropagation();
  const heading = button.dataset.head !== undefined;
  const n = Number(heading ? button.dataset.head : button.dataset.sub);
  if (Number.isNaN(n)) return null;
  return heading ? { heading: n } : { item: n };
}

/** Klick auf den Kopf eines Blockiert-Blocks: seine Nummer und der Kopf, sonst `null`. */
export function blockClick(e: React.MouseEvent): { n: number; el: HTMLElement } | null {
  const el = (e.target as HTMLElement).closest?.('button.md-block') as HTMLElement | null;
  if (!el) return null;
  e.stopPropagation();
  const n = Number(el.dataset.b);
  return Number.isNaN(n) ? null : { n, el };
}

/** Klick auf das Kästchen einer Frage: ihre Nummer und das Kästchen, sonst `null`. */
export function questionClick(e: React.MouseEvent): { n: number; el: HTMLElement } | null {
  const el = (e.target as HTMLElement).closest?.('button.md-q') as HTMLElement | null;
  if (!el) return null;
  e.stopPropagation();
  const n = Number(el.dataset.q);
  return Number.isNaN(n) ? null : { n, el };
}

/**
 * Klick auf eine Checkbox im gerenderten Markdown: den Punkt umschalten, ohne
 * in den Editor zu wechseln. Gibt den neuen Text zurück oder `null`, wenn der
 * Klick keiner Checkbox galt.
 */
export function checkboxClick(e: React.MouseEvent, desc: string): string | null {
  const target = e.target as HTMLElement;
  if (!target.matches?.('input.md-cb')) return null;
  e.stopPropagation();
  const n = Number(target.dataset.cb);
  return Number.isNaN(n) ? null : toggleChecklistItem(desc, n);
}
