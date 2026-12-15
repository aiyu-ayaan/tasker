import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EditorState, TextSelection } from 'prosemirror-state';
import { parseMarkdown, serializeMarkdown } from './markdown.js';
import { moveBlock } from './plugins.js';

/** Schreibmarke in den Text `at` setzen, verschieben, Ergebnis als Markdown. */
function move(text: string, at: string, dir: -1 | 1): string {
  const doc = parseMarkdown(text);
  let pos = -1;
  doc.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text?.includes(at)) pos = p + n.text.indexOf(at);
    return pos < 0;
  });
  assert.ok(pos >= 0, `„${at}“ nicht gefunden`);
  let state = EditorState.create({ doc, selection: TextSelection.create(doc, pos) });
  moveBlock(dir)(state, (tr) => (state = state.apply(tr)));
  // Die Schreibmarke wandert mit.
  assert.ok(state.selection.$from.parent.textContent.includes(at));
  return serializeMarkdown(state.doc);
}

describe('Editor: Alt+Pfeil verschiebt Blöcke', () => {
  it('Fragen tauschen den Platz', () => {
    const t = '- ? Erste\n- ? Zweite\n- ? Dritte';
    assert.equal(move(t, 'Dritte', -1), '- ? Erste\n- ? Dritte\n- ? Zweite');
    assert.equal(move(t, 'Erste', 1), '- ? Zweite\n- ? Erste\n- ? Dritte');
  });

  it('Antwort reist mit der Frage', () => {
    const t = '- ? Eins\n  → Ja\n- ? Zwei';
    assert.equal(move(t, 'Zwei', -1), '- ? Zwei\n- ? Eins\n  → Ja');
  });

  it('Absätze und Listenpunkte', () => {
    assert.equal(move('Oben.\n\nUnten.', 'Unten', -1), 'Unten.\n\nOben.');
    assert.equal(move('- a\n- b\n- c', 'b', 1), '- a\n- c\n- b');
  });

  it('am Rand passiert nichts', () => {
    assert.equal(move('- ? Erste\n- ? Zweite', 'Erste', -1), '- ? Erste\n- ? Zweite');
    assert.equal(move('- a\n- b', 'b', 1), '- a\n- b');
  });
});
