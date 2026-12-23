import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EditorState, TextSelection, type Command } from 'prosemirror-state';
import { isCallout, pageIdOf, searchPages } from '@shared/pageBlocks.js';
import type { Note } from '@shared/model.js';
import { deleteBlock, duplicateBlock, flipToggle, insertPageLink, makeCallout, makeToggle, pageBlocks, turnInto } from './blocks.js';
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
  return !!pageBlocks()[0]!.props.handleKeyDown!.call(pageBlocks()[0]!, { state, dispatch } as never, press);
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
});
