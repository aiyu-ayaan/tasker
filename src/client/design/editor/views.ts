import type { Node as PMNode } from 'prosemirror-model';
import type { EditorView, NodeView, ViewMutationRecord } from 'prosemirror-view';
import { shortDay } from '@shared/designStats.js';
import { tx } from '../../../shared/i18n/index.js';

/**
 * Wie die besonderen Blöcke im Editor aussehen. Was keine Schreibstelle ist
 * (Knöpfe, Kopfzeilen, eingebettete Zeichnungen und Kataloge), ist
 * `contenteditable=false` – so landet die Schreibmarke nie darin.
 */

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

const fixed = <T extends HTMLElement>(e: T): T => {
  e.contentEditable = 'false';
  return e;
};

type GetPos = () => number | undefined;

/** Eine Frage: „?“-Kästchen, Text, Knopf „beantworten“; beantwortet mit Antwortzeile (T4). */
export class QuestionView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private icon: HTMLElement;
  private btn: HTMLButtonElement;
  private answer: HTMLElement;
  private input: HTMLInputElement;

  constructor(
    private node: PMNode,
    private view: EditorView,
    private getPos: GetPos,
  ) {
    this.dom = el('div', 'q');
    this.icon = fixed(el('span', 'qi'));
    this.contentDOM = el('span', 'qt');
    this.btn = fixed(el('button'));
    this.btn.type = 'button';
    this.btn.addEventListener('mousedown', (e) => e.preventDefault());
    this.btn.addEventListener('click', () => this.toggle());
    this.answer = fixed(el('div', 'qa'));
    this.input = el('input');
    this.input.placeholder = tx('views.answerOptional');
    this.input.setAttribute('aria-label', tx('views.answer'));
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        this.commit();
        view.focus();
      }
    });
    this.input.addEventListener('blur', () => this.commit());
    this.answer.append(el('span', 'qa-arrow', '→'), this.input);
    const main = el('div', 'q-main');
    main.append(this.icon, this.contentDOM, this.btn);
    this.dom.append(main, this.answer);
    this.render();
  }

  private render(): void {
    const answered = this.node.attrs['answer'] !== null;
    this.dom.classList.toggle('answered', answered);
    this.icon.textContent = answered ? '✓' : '?';
    this.btn.textContent = answered ? tx('views.reopen') : tx('views.answerIt');
    this.answer.hidden = !answered;
    if (document.activeElement !== this.input) this.input.value = (this.node.attrs['answer'] as string | null) ?? '';
  }

  private setAnswer(answer: string | null): void {
    const pos = this.getPos();
    if (pos === undefined) return;
    this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, null, { ...this.node.attrs, answer }));
  }

  private toggle(): void {
    if (this.node.attrs['answer'] !== null) {
      this.setAnswer(null);
      return;
    }
    this.setAnswer('');
    requestAnimationFrame(() => this.input.focus());
  }

  private commit(): void {
    if (this.node.attrs['answer'] === null) return;
    const v = this.input.value.trim();
    if (v !== this.node.attrs['answer']) this.setAnswer(v);
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.render();
    return true;
  }

  stopEvent(e: Event): boolean {
    return e.target instanceof Node && (this.btn.contains(e.target) || this.answer.contains(e.target));
  }

  ignoreMutation(m: ViewMutationRecord): boolean {
    return m.type !== 'selection' && !this.contentDOM.contains(m.target);
  }
}

/** Eine Entscheidung: Kopf „Entscheidung · 28.11.“, darunter Titel und Begründung (T5). */
export class DecisionView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private head: HTMLElement;

  constructor(private node: PMNode) {
    this.dom = el('div', 'dec');
    this.head = fixed(el('div', 'dh'));
    this.contentDOM = el('div', 'dec-body');
    this.dom.append(this.head, this.contentDOM);
    this.render();
  }

  private render(): void {
    const date = (this.node.attrs['date'] as string) || '';
    this.head.textContent = date ? tx('views.decision', shortDay(date)) : tx('views.decision2');
    this.head.title = date;
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.render();
    return true;
  }

  ignoreMutation(m: ViewMutationRecord): boolean {
    return m.type !== 'selection' && !this.contentDOM.contains(m.target);
  }
}

/**
 * Platz für eine eingebettete Zeichnung oder einen Katalog. Gezeichnet wird
 * sie von React (über ein Portal in `dom`), damit dieselben Bausteine wie im
 * übrigen Tasker gelten.
 */
export type EmbedSlot = { dom: HTMLElement; kind: string; name: string; selected: boolean };

export class EmbedRegistry {
  private slots = new Set<EmbedSlot>();
  private listeners = new Set<() => void>();
  private snapshot: EmbedSlot[] = [];

  subscribe = (on: () => void): (() => void) => {
    this.listeners.add(on);
    return () => this.listeners.delete(on);
  };
  get = (): EmbedSlot[] => this.snapshot;
  private emit(): void {
    this.snapshot = [...this.slots].map((s) => ({ ...s }));
    for (const l of this.listeners) l();
  }
  add(slot: EmbedSlot): void {
    this.slots.add(slot);
    this.emit();
  }
  change(slot: EmbedSlot): void {
    this.emit();
    void slot;
  }
  remove(slot: EmbedSlot): void {
    this.slots.delete(slot);
    this.emit();
  }
}

export class EmbedView implements NodeView {
  dom: HTMLElement;
  private slot: EmbedSlot;

  constructor(
    private node: PMNode,
    private registry: EmbedRegistry,
  ) {
    this.dom = fixed(el('div', 'embed'));
    this.slot = { dom: this.dom, kind: node.attrs['kind'] as string, name: node.attrs['name'] as string, selected: false };
    registry.add(this.slot);
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    if (this.slot.kind !== node.attrs['kind'] || this.slot.name !== node.attrs['name']) {
      this.slot.kind = node.attrs['kind'] as string;
      this.slot.name = node.attrs['name'] as string;
      this.registry.change(this.slot);
    }
    return true;
  }

  selectNode(): void {
    this.dom.classList.add('sel');
  }
  deselectNode(): void {
    this.dom.classList.remove('sel');
  }

  // Was in der Zeichnung oder im Katalog passiert, geht ProseMirror nichts an.
  stopEvent(e: Event): boolean {
    return !(e.type === 'mousedown' && e.target === this.dom) && !e.type.startsWith('drag');
  }
  ignoreMutation(): boolean {
    return true;
  }
  destroy(): void {
    this.registry.remove(this.slot);
  }
}

/** Ein Verweis-Chip – Beschriftung und Klick kommen vom Designbuch. */
export type RefLook = (n: number) => { label: string; className: string; title: string };

export class RefView implements NodeView {
  dom: HTMLElement;

  constructor(
    private node: PMNode,
    private look: () => RefLook,
  ) {
    this.dom = el('span');
    this.dom.dataset['ref'] = String(node.attrs['n']);
    this.render();
  }

  render(): void {
    const l = this.look()(this.node.attrs['n'] as number);
    this.dom.className = l.className;
    this.dom.textContent = l.label;
    this.dom.title = l.title;
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.dom.dataset['ref'] = String(node.attrs['n']);
    this.render();
    return true;
  }

  ignoreMutation(): boolean {
    return true;
  }
}
