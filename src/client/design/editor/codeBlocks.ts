import type { Node as PMNode } from 'prosemirror-model';
import { Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { CODE_LANGUAGES, guessLanguage } from '../../../shared/codeLanguage.js';
import { tx } from '../../../shared/i18n/index.js';
import type { Span } from './codeColours.js';

/**
 * Code blocks in the editor and in rendered descriptions: language, copy button, colours. All of it lies
 * on top of the text; the document only changes when somebody chooses a language (the word behind ```).
 */
type Colours = typeof import('./codeColours.js');
let colouring: Colours | undefined;
const loadColours = (): Promise<Colours> => import('./codeColours.js').then((m) => (colouring = m));

export const fenceOf = (params: string): string => params.split(/\s/)[0]!;
const nameOf = (fence: string): string => CODE_LANGUAGES.find(([id]) => id === fence)?.[1] ?? fence;

/** What a block is coloured as; a guess is shown, never stored. */
const colouredAs = (fence: string, code: string): string => fence.toLowerCase() || guessLanguage(code);

function labelOf(fence: string, code: string): string {
  if (fence === 'text') return tx('code.plain');
  if (fence) return nameOf(fence);
  const guess = guessLanguage(code);
  return guess ? tx('code.guessed', nameOf(guess)) : tx('code.plain');
}

/** Without HTTPS there is no clipboard object, and a server at home often has none. */
function copy(text: string): Promise<void> {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const area = document.createElement('textarea');
  area.value = text;
  document.body.append(area);
  area.select();
  const done = document.execCommand('copy');
  area.remove();
  return done ? Promise.resolve() : Promise.reject(new Error());
}

/** The strip above a block. Without `pick` the language is only named. */
function tools(label: string, text: () => string, pick?: (button: HTMLElement) => void): HTMLElement {
  const bar = document.createElement('div');
  bar.className = 'code-tools';
  bar.contentEditable = 'false';

  const language = document.createElement(pick ? 'button' : 'span');
  language.className = 'code-lang';
  language.textContent = label;
  if (language instanceof HTMLButtonElement) {
    language.type = 'button';
    language.title = tx('code.language');
    language.setAttribute('aria-haspopup', 'menu');
    language.addEventListener('click', () => pick!(language));
  }

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'code-copy';
  button.textContent = tx('code.copy');
  button.setAttribute('aria-live', 'polite');
  button.addEventListener('click', () => {
    void copy(text()).then(
      () => {
        button.textContent = tx('code.copied');
        setTimeout(() => (button.textContent = tx('code.copy')), 1500);
      },
      () => (button.textContent = tx('code.copyFailed')),
    );
  });

  bar.append(language, button);
  return bar;
}

/** Gives the code blocks of rendered Markdown what those of the editor have. */
export function dressCode(root: HTMLElement): void {
  for (const code of root.querySelectorAll<HTMLElement>('pre > code:not(.language-math)')) {
    const pre = code.parentElement!;
    if (pre.previousElementSibling?.classList.contains('code-tools')) continue;
    const text = code.textContent!.replace(/\n$/, '');
    const fence = /\blanguage-(\S+)/.exec(code.className)?.[1] ?? '';
    pre.before(tools(labelOf(fence, text), () => text));
    pre.classList.add('code-box');
    void loadColours().then((lib) => {
      const spans = lib.colours(text, colouredAs(fence, text));
      if (!spans) return;
      let at = 0;
      const parts: (Node | string)[] = [];
      for (const [from, to, cls] of spans) {
        const span = document.createElement('span');
        span.className = cls;
        span.textContent = text.slice(from, to);
        parts.push(text.slice(at, from), span);
        at = to;
      }
      code.replaceChildren(...parts, text.slice(at));
    });
  }
}

const key = new PluginKey<DecorationSet>('codeBlocks');
/** Nodes never change, so a block is only gone over again once it is another one. */
const known = new WeakMap<PMNode, Span[]>();

const isCode = (node: PMNode): boolean => !!node.type.spec.code && node.attrs['params'] !== 'math';

/** Asked again at every use: others write above the block while a menu is open. */
type At = () => number | undefined;

function decorate(doc: PMNode, pick?: (button: HTMLElement, at: At) => void): DecorationSet {
  const out: Decoration[] = [];
  let n = 0;
  doc.descendants((node, pos) => {
    if (!isCode(node)) return !node.isTextblock;
    const fence = fenceOf(node.attrs['params'] as string);
    const label = labelOf(fence, node.textContent);
    const bar = (view: EditorView, getPos: At): HTMLElement =>
      tools(
        label,
        () => view.state.doc.nodeAt(getPos()!)!.textContent,
        pick && ((button) => pick(button, getPos)),
      );
    out.push(
      Decoration.widget(pos, bar, { side: -1, key: `code${n++}:${label}`, stopEvent: () => true, ignoreSelection: true }),
      Decoration.node(pos, pos + node.nodeSize, { class: 'code-box' }),
    );
    if (colouring) {
      let spans = known.get(node);
      if (!spans) known.set(node, (spans = colouring.colours(node.textContent, colouredAs(fence, node.textContent)) ?? []));
      for (const [from, to, cls] of spans) out.push(Decoration.inline(pos + 1 + from, pos + 1 + to, { class: cls }));
    }
    return false;
  });
  return DecorationSet.create(doc, out);
}

export function codeBlocks(pick?: (button: HTMLElement, at: At) => void): Plugin {
  return new Plugin<DecorationSet>({
    key,
    state: {
      init: (_config, state) => decorate(state.doc, pick),
      apply: (tr, old) => (tr.docChanged || tr.getMeta(key) ? decorate(tr.doc, pick) : old),
    },
    props: { decorations: (state) => key.getState(state) },
    view: (view) => {
      let asked = false;
      const load = (): void => {
        if (asked || colouring || !key.getState(view.state)!.find().length) return;
        asked = true;
        void loadColours().then(() => !view.isDestroyed && view.dispatch(view.state.tr.setMeta(key, true)));
      };
      load();
      return { update: load };
    },
  });
}
