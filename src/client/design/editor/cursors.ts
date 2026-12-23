import { Plugin, PluginKey, type EditorState } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from 'y-prosemirror';
import * as Y from 'yjs';
import { nameOf, type LiveDoc, type Person } from '../../liveSocket.js';
import { tagHue } from '../../ui/colors.js';

/** Where the others are writing. A cursor is tied to the letter beside it, not to a number. */

const key = new PluginKey<DecorationSet>('live-cursors');

type Sync = { type: Y.XmlFragment; doc: Y.Doc; binding: { mapping: Map<Y.AbstractType<unknown>, never> } | null };
const syncOf = (state: EditorState): Sync | undefined => ySyncPluginKey.getState(state) as Sync | undefined;

/** Ties a place to the letter beside it. `null` in a text that is not live. */
export const encode = (state: EditorState, pos = state.selection.head): string | null => {
  const s = syncOf(state);
  if (!s?.binding) return null;
  const at = absolutePositionToRelativePosition(pos, s.type, s.binding.mapping) as Y.RelativePosition;
  return btoa(String.fromCharCode(...Y.encodeRelativePosition(at)));
};

export const decode = (state: EditorState, cursor: string): number | null => {
  const s = syncOf(state);
  if (!s?.binding) return null;
  try {
    const at = Y.decodeRelativePosition(Uint8Array.from(atob(cursor), (c) => c.charCodeAt(0)));
    return relativePositionToAbsolutePosition(s.doc, s.type, at, s.binding.mapping);
  } catch {
    // Anybody can send anything as their cursor.
    return null;
  }
};

const caret = (p: Person) => (): HTMLElement => {
  const el = document.createElement('span');
  el.className = 'live-cursor';
  el.style.setProperty('--h', String(tagHue(nameOf(p))));
  const label = document.createElement('span');
  label.textContent = nameOf(p);
  el.append(label);
  return el;
};

/** What of the text can be seen, so that only cursors in it are drawn. */
function visible(view: EditorView): { from: number; to: number } {
  const box = view.dom.getBoundingClientRect();
  const x = box.left + Math.min(box.width / 2, 40);
  const at = (y: number): number | undefined => view.posAtCoords({ left: x, top: y })?.pos;
  return {
    from: box.top >= 0 ? 0 : (at(1) ?? 0),
    to: box.bottom <= innerHeight ? view.state.doc.content.size : (at(innerHeight - 1) ?? view.state.doc.content.size),
  };
}

/**
 * The browser reports a moved caret a moment later. If the text is redrawn before that, the caret
 * jumps back, so with others typing every tenth press of an arrow key would be lost.
 */
const readCaret = (view: EditorView): void => {
  if (view.isDestroyed || view.composing) return;
  // Not part of the public types, but the only way to ask for it.
  const { domObserver } = view as unknown as { domObserver: { flushingSoon: number; flush(): void; forceFlush(): void } };
  if (domObserver.flushingSoon > -1) domObserver.forceFlush();
  else domObserver.flush();
};

export const liveCursors = (page: LiveDoc): Plugin<DecorationSet> =>
  new Plugin<DecorationSet>({
    key,
    state: {
      init: () => DecorationSet.empty,
      apply: (tr, set) => (tr.getMeta(key) as DecorationSet | undefined) ?? set.map(tr.mapping, tr.doc),
    },
    props: { decorations: (state) => key.getState(state) },
    view: (view) => {
      let frame = 0;
      const draw = (): void => {
        frame = 0;
        if (view.isDestroyed) return;
        const people = page.others.filter((p) => p.cursor);
        const before = key.getState(view.state);
        if (!people.length && before === DecorationSet.empty) return;
        readCaret(view);
        const { from, to } = visible(view);
        const decos = people.flatMap((p) => {
          const at = decode(view.state, p.cursor as string);
          if (at === null || at < from || at > to) return [];
          return [Decoration.widget(at, caret(p), {
            // With the place in the key a cursor that moved is drawn anew and shows its name again.
            key: `${p.id} ${nameOf(p)} ${p.cursor}`,
            side: 10,
          })];
        });
        // Not `addToHistory: false`: that ends the step one is in, and undoing would go letter by letter.
        view.dispatch(view.state.tr.setMeta(key, DecorationSet.create(view.state.doc, decos)));
      };
      const soon = (): void => {
        frame ||= requestAnimationFrame(draw);
      };
      const send = (): void => page.setCursor(view.hasFocus() && view.editable ? encode(view.state) : null);
      const read = (): void => readCaret(view);
      page.beforeRemote = read;
      const jump = (cursor: string): void => {
        const at = decode(view.state, cursor);
        if (at === null) return;
        const { node } = view.domAtPos(at);
        // One's own caret stays where it is.
        (node instanceof Element ? node : node.parentElement)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      };
      page.jumpTo = jump;
      const unsubscribe = page.subscribe(soon);
      // Which element scrolls differs; all of them are heard on the way down.
      document.addEventListener('scroll', soon, { capture: true, passive: true });
      view.dom.addEventListener('focus', send);
      view.dom.addEventListener('blur', send);
      soon();
      return {
        update: (_v, before) => {
          if (!before.selection.eq(view.state.selection) || !before.doc.eq(view.state.doc)) send();
          if (before.doc !== view.state.doc) soon();
        },
        destroy: () => {
          cancelAnimationFrame(frame);
          unsubscribe();
          if (page.beforeRemote === read) page.beforeRemote = null;
          if (page.jumpTo === jump) page.jumpTo = null;
          document.removeEventListener('scroll', soon, { capture: true });
          view.dom.removeEventListener('focus', send);
          view.dom.removeEventListener('blur', send);
          page.setCursor(null);
        },
      };
    },
  });
