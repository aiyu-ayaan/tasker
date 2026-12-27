import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditorState, TextSelection } from 'prosemirror-state';
import { parseMarkdown } from './markdown.js';
import { selectCode } from './plugins.js';

test('Strg+A im Codeblock nimmt nur den Code', () => {
  const doc = parseMarkdown('davor\n\n```\nab\ncd\n```\n');
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, doc.firstChild!.nodeSize + 2) });
  let picked = '';
  assert.ok(selectCode(state, (tr) => (picked = tr.doc.textBetween(tr.selection.from, tr.selection.to))));
  assert.equal(picked, 'ab\ncd');
  assert.equal(selectCode(EditorState.create({ doc })), false);
});
