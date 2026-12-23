import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EditorState, TextSelection } from 'prosemirror-state';
import { insertAnswer, modeOf, moved, pageText, replaceWith, spotOf } from './aiText.js';
import { parseMarkdown, serializeMarkdown } from './markdown.js';

/** `[` and `]` in the text mark the selection, `|` alone the caret. */
function at(marked: string): EditorState {
  const doc = parseMarkdown(marked.replace(/[«»¦]/g, ''));
  const find = (sign: string): number => {
    const whole = parseMarkdown(marked);
    let found = -1;
    whole.descendants((n, pos) => {
      if (n.isText && n.text!.includes(sign)) found = pos + n.text!.indexOf(sign);
    });
    return found;
  };
  const caret = find('¦');
  const state = EditorState.create({ doc });
  return state.apply(state.tr.setSelection(TextSelection.create(doc, caret >= 0 ? caret : find('«'), caret >= 0 ? caret : find('»') - 1)));
}
const replaced = (marked: string, answer: string): string | null => {
  const state = at(marked);
  const tr = replaceWith(state, spotOf(state), answer);
  return tr && serializeMarkdown(tr.doc);
};
const inserted = (marked: string, answer: string): string => {
  const state = at(marked);
  return serializeMarkdown(insertAnswer(state, spotOf(state), answer).doc);
};

describe('an answer of the AI in the text', () => {
  it('takes the place of the selection, and what is around it stays what it is', () => {
    assert.equal(replaced('One «two» three', 'TWO'), 'One TWO three');
    assert.equal(replaced('One «two» three', 'a **bold** $12'), 'One a **bold** $12 three');
    assert.equal(replaced('## «Old title»\n\nText', '## New title'), '## New title\n\nText');
    assert.equal(replaced('## «Old title»\n\nText', 'New title'), '## New title\n\nText');
    assert.equal(replaced('- a\n- «b»\n- c', '- B'), '- a\n- B\n- c');
    assert.equal(replaced('- [ ] «b»\n- [x] c', '- [ ] B'), '- [ ] B\n- [x] c');
    assert.equal(replaced('«One\n\nTwo»\n\nThree', 'Eins\n\nZwei\n\nDrei'), 'Eins\n\nZwei\n\nDrei\n\nThree');
    assert.equal(replaced('«One»\n\nTwo', 'Eins\n\nZwei'), 'Eins\n\nZwei\n\nTwo');
    assert.equal(replaced('One\n\n«Two»', '- a\n- b'), 'One\n\n- a\n- b');
  });

  it('the same answer as the text changes nothing', () => {
    for (const text of ['«One\n\nTwo»', '- «a\n- b\n- c»', '1. «a\n2. b»', '- [ ] «a\n- [x] b»', '# «T\n\nText»', '- «a\n  - b\n- c»', '> «a\n>\n> b»', '«a» **b**', '«T\n\n- a\n- b»']) {
      const state = at(text);
      const spot = spotOf(state);
      assert.equal(replaced(text, spot.markdown), serializeMarkdown(state.doc), text);
    }
  });

  it('in a cell it stays one line, and across cells it has no place', () => {
    const table = (a: string, b: string): string => `| A | B |\n| --- | --- |\n| ${a} | ${b} |`;
    assert.equal(replaced(table('«x»', 'y'), 'one\n\ntwo'), serializeMarkdown(parseMarkdown(table('one two', 'y'))));
    assert.equal(replaced(table('«x', 'y»'), 'z'), null);
  });

  it('goes below what was selected, or into the empty line', () => {
    assert.equal(inserted('«One»\n\nTwo', 'A\n\n- b'), 'One\n\nA\n\n- b\n\nTwo');
    assert.equal(inserted('- «a»\n- b\n\nEnd', 'A'), '- a\n- b\n\nA\n\nEnd');
    const empty = EditorState.create({ doc: parseMarkdown('') });
    assert.equal(serializeMarkdown(insertAnswer(empty, spotOf(empty), '# A\n\nB').doc), '# A\n\nB');
  });

  it('follows its text, and does not write over what somebody changed in it', () => {
    let state = at('One «two» three');
    let spot = spotOf(state);
    const type = (text: string, pos: number): void => {
      const tr = state.tr.insertText(text, pos);
      spot = moved(spot, tr);
      state = state.apply(tr);
    };
    type('Zero ', 1);
    type('!', spot.to);
    assert.equal(serializeMarkdown(replaceWith(state, spot, 'TWO')!.doc), 'Zero One TWO! three');
    type('X', spot.from + 1);
    assert.equal(replaceWith(state, spot, 'TWO'), null);
    assert.match(serializeMarkdown(insertAnswer(state, spot, 'TWO').doc), /three\n\nTWO$/);
  });

  it('gets the page, or what is above the caret', () => {
    const state = at('# T\n\nOne¦\n\nTwo');
    assert.equal(modeOf(state), 'page');
    assert.equal(pageText(state, spotOf(state), true), '# T\n\nOne');
    assert.equal(pageText(state, spotOf(state), false), '# T\n\nOne\n\nTwo');
    assert.equal(modeOf(at('«a»')), 'selection');
  });
});
