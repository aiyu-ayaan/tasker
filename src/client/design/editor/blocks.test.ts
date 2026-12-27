import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EditorState, TextSelection, type Command } from 'prosemirror-state';
import { isCallout, pageIdOf, searchPages } from '@shared/pageBlocks.js';
import type { Note } from '@shared/model.js';
import {
  belowColumnTitle,
  deleteBlock,
  duplicateBlock,
  flipToggle,
  insertBelow,
  insertEquation,
  insertLink,
  insertPageLink,
  insertSynced,
  liftItem,
  makeCallout,
  makeColumns,
  makeToggle,
  newTodo,
  pageBlocks,
  setColor,
  turnInto,
} from './blocks.js';
import { insertBlock, moveBlock, toggleList } from './plugins.js';
import { parseMarkdown, roundTrip, serializeMarkdown } from './markdown.js';
import { schema } from './schema.js';

/** Puts the caret behind `at`, runs the command, and gives the text back. */
function run(text: string, at: string, cmd: Command): string {
  const doc = parseMarkdown(text);
  let pos = at ? -1 : 1;
  doc.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text?.includes(at)) pos = p + n.text.indexOf(at) + at.length;
  });
  assert.ok(pos >= 0, `"${at}" not found`);
  let state = EditorState.create({ doc, selection: TextSelection.create(doc, pos) });
  cmd(state, (tr) => (state = state.apply(tr)));
  state.doc.check();
  return serializeMarkdown(state.doc);
}
const N = schema.nodes;
const key = (name: string): Command => (state, dispatch) => {
  const press = { key: name, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, keyCode: 0 } as KeyboardEvent;
  const keys = pageBlocks({ page: () => null, person: () => null } as never)[0]!;
  return !!keys.props.handleKeyDown!.call(keys, { state, dispatch } as never, press);
};

describe('Editor: the blocks of the / menu', () => {
  it('turns a line into another kind, also out of a list or quote', () => {
    assert.equal(run('Title', 'Title', turnInto(N.heading, { level: 1 })), '# Title');
    assert.equal(run('- a\n- b\n- c', 'b', turnInto(N.heading, { level: 2 })), '- a\n\n## b\n\n- c');
    assert.equal(run('- a\n  - b', 'b', turnInto(N.paragraph)), '- a\n\nb');
    assert.equal(run('> a', 'a', turnInto(N.code_block)), '```\na\n```');
    assert.equal(run('# a', 'a', turnInto(N.blockquote)), '> a');
    assert.equal(run('> a', 'a', turnInto(N.blockquote)), '> a');
  });

  it('callout and toggle are ordinary Markdown', () => {
    assert.equal(run('Mind this', 'Mind', makeCallout), '> 💡 Mind this');
    assert.equal(run('More', 'More', makeToggle), '- ▾ More');
    assert.equal(run('- [ ] More', 'More', makeToggle), '- ▾ More');
    assert.equal(run('- ▾ More', 'More', makeToggle), '- ▾ More');
    for (const t of ['> 💡 Mind this', '- ▸ More\n\n  Hidden', '[TOC]', '[A page](/s/n-1_x) and more']) assert.equal(roundTrip(t), t);
    assert.ok(isCallout('💡 a') && isCallout('⚠️ a') && !isCallout('a 💡') && !isCallout('1'));
  });

  it('a toggle opens, closes, and Enter goes on inside it', () => {
    assert.equal(run('- ▾ More\n\n  Inside', 'Inside', flipToggle()), '- ▸ More\n\n  Inside');
    assert.equal(run('- ▸ More', 'More', flipToggle()), '- ▾ More');
    assert.equal(run('- ▾ MoreInside', 'More', key('Enter')), '- ▾ More\n\n  Inside');
    // What is folded away stays where it is.
    assert.equal(run('- ▸ MoreNext\n\n  Inside', 'More', key('Enter')), '- ▸ More\n\n  Inside\n\n- Next');
  });

  it('duplicates and deletes a block or list entry', () => {
    assert.equal(run('a\n\nb', 'a', duplicateBlock), 'a\n\na\n\nb');
    assert.equal(run('- a\n- b', 'a', duplicateBlock), '- a\n- a\n- b');
    assert.equal(run('- a\n- b', 'a', deleteBlock), '- b');
    assert.equal(run('- a\n\nb', 'a', deleteBlock), 'b');
    assert.equal(run('a', 'a', deleteBlock), '');
  });

  it('links to a page, and removes the link as one', () => {
    assert.equal(run('See ', 'See', insertPageLink('n1', 'My [draft]')), 'See[My draft](/s/n1) ');
    assert.equal(run('See [Page](/s/n1) now', 'Page', key('Backspace')), 'See  now');
    assert.equal(run('See [Page](https://x.y) now', 'Page', key('Backspace')), 'See [Page](https://x.y) now');
    assert.equal(pageIdOf('/s/n1'), 'n1');
    assert.equal(pageIdOf('/s/n1/../x'), null);
  });

  it('finds pages: this project first, never the page itself', () => {
    const page = (id: string, title: string, projectId = 'p'): Note => ({ id, title, projectId, version: 1, parentId: null, icon: '', desc: '', order: 0, updatedAt: '2026-01-01' });
    const notes = [page('a', 'Big plan', 'q'), page('b', 'Big plan'), page('c', 'Plan'), page('d', 'Plan B')];
    assert.deepEqual(searchPages(notes, 'plan', 'p', 'd').map((n) => n.id), ['c', 'b', 'a']);
  });

  it('every new block is stored as the text it was', () => {
    for (const t of [
      '[a](color:red) b [c](color:blue-bg)',
      '$`E=mc^2`$ and $`x_1`$',
      '```math\n\\frac{a}{b}\n```',
      '- ▥ One\n\n  Text\n\n  - a\n  - b\n\n  ![[katalog:x]]\n\n  ---\n\n  | a |\n  | --- |\n  | b |\n\n- ▥ Two\n\n  - [ ] c',
      '[⟳ Title](/s/n1)',
      '[Call](button:task?title=Call%20Bob%20%28now%29)',
      '[@Name](person:u-1)',
      '[my_film (1).mp4](/api/files/f1.mp4)',
    ]) {
      assert.equal(roundTrip(t), t);
    }
  });

  it('colours a line without its sign and without touching links', () => {
    assert.equal(run('Hello', 'He', setColor('color:red')), '[Hello](color:red)');
    assert.equal(run('- ▾ More', 'Mo', setColor('color:red')), '- ▾ [More](color:red)');
    assert.equal(run('a [b](https://x.y) c', 'a', setColor('color:red-bg')), '[a ](color:red-bg)[b](https://x.y)[ c](color:red-bg)');
    assert.equal(run('[a](color:red) [b](/s/n1)', 'a', setColor(null)), 'a [b](/s/n1)');
    assert.equal(run('[a](color:red)', 'a', setColor('color:blue')), '[a](color:blue)');
    assert.equal(run('[TOC]', 'TOC', setColor('color:red')), '[TOC]');
    // A bracket alone would end the link.
    const odd = run('see a] b', 'see', setColor('color:red'));
    assert.equal(roundTrip(odd), odd);
    assert.equal(parseMarkdown(odd).textContent, 'see a] b');
  });

  it('makes a checklist of every selected line, and of no other', () => {
    const doc = parseMarkdown('one\n\ntwo\n\nthree');
    let state = EditorState.create({ doc, selection: TextSelection.create(doc, 2, 8) });
    toggleList(N.bullet_list, false)(state, (tr) => (state = state.apply(tr)));
    assert.equal(serializeMarkdown(state.doc), '- [ ] one\n- [ ] two\n\nthree');
  });

  it('columns keep every entry a column', () => {
    assert.equal(run('', '', makeColumns(2)), '- ▥ Column 1\n- ▥ Column 2');
    const two = '- ▥ One\n\n  Body\n\n  - a\n  - b\n\n- ▥ Two';
    assert.equal(run('- ▥ OneX\n- ▥ Two', 'One', key('Enter')), '- ▥ One\n\n  X\n- ▥ Two');
    // Whatever is done in a column, the list stays one of columns.
    const kept = (text: string, at: string, cmd: Command, has: string): void => {
      const now = roundTrip(run(text, at, cmd));
      assert.ok(now.startsWith('- ▥ One\n') && now.endsWith('\n- ▥ Two') && now.includes(has), now);
    };
    kept('- ▥ One\n- ▥ Two', 'One', belowColumnTitle, '');
    kept(two, 'Body', turnInto(N.heading, { level: 2 }), '\n  ## Body\n');
    kept(two, 'Body', toggleList(N.bullet_list, false), '\n  - [ ] Body\n');
    kept(two, 'Body', insertBlock(N.horizontal_rule.create()), '\n  Body\n\n  ---\n');
    kept(two, 'b', liftItem, '\n  - a\n\n  b\n');
    kept(two, 'Body', makeToggle, '\n  - ▾ Body\n');
    assert.equal(run(two, 'Body', moveBlock(-1)), two);
    assert.equal(run(two, 'Two', moveBlock(-1)), '- ▥ Two\n\n- ▥ One\n\n  Body\n\n  - a\n  - b');
    assert.equal(run('- ▥ One\n- ▥ Two', '▥ ', key('Backspace')), 'One\n\n- ▥ Two');
  });

  it('equations, synced pages, buttons and persons', () => {
    assert.equal(run('ab', 'a', insertEquation), 'a$`x`$b');
    assert.equal(run('See', 'See', insertSynced('n1', 'A [draft]')), 'See\n\n[⟳ A draft](/s/n1)');
    assert.equal(run('Hi', 'Hi', insertLink('@Bob', 'person:u1')), 'Hi[@Bob](person:u1) ');
    assert.equal(run('Hi [@Bob](person:u1) x', '@Bob', key('Backspace')), 'Hi  x');
    assert.equal(run('Hi [Red](color:red) x', 'Red', key('Backspace')), 'Hi [Red](color:red) x');
  });

  it('a button puts its line below the block it stands in', () => {
    const below = (text: string, at: string) => run(text, at, (state, d) => (d?.(insertBelow(state, state.selection.from, newTodo('New'))), true));
    assert.equal(below('[B](button:todo?title=x)\n\nafter', 'B'), '[B](button:todo?title=x)\n\n- [ ] New\n\nafter');
    assert.equal(below('[B](button:todo?title=x)\n\n- [ ] Old', 'B'), '[B](button:todo?title=x)\n\n- [ ] New\n- [ ] Old');
    assert.equal(below('| [B](button:todo?title=x) |\n| --- |\n| c |', 'B'), '| [B](button:todo?title=x) |\n| --- |\n| c |\n\n- [ ] New');
    assert.equal(below('- ▥ [B](button:todo?title=x)\n- ▥ Two', 'B'), '- ▥ [B](button:todo?title=x)\n  - [ ] New\n- ▥ Two');
  });
});
