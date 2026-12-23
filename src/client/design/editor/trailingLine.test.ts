import assert from 'node:assert/strict';
import { it } from 'node:test';
import { EditorState } from 'prosemirror-state';
import { ySyncPlugin, ySyncPluginKey } from 'y-prosemirror';
import * as Y from 'yjs';
import { parseMarkdown } from './markdown.js';
import { trailingLine } from './plugins.js';
import { schema } from './schema.js';

it('leaves a list inserted at the end of a live page undoable', () => {
  const state = EditorState.create({ schema, plugins: [ySyncPlugin(new Y.Doc().getXmlFragment('t')), trailingLine] });
  const insert = (quiet: boolean) => {
    const tr = state.tr.replaceWith(0, state.doc.content.size, parseMarkdown('- one').firstChild!);
    return state.apply(quiet ? tr.setMeta('addToHistory', false) : tr);
  };
  const after = insert(false);
  assert.equal(after.doc.lastChild?.type.name, 'paragraph');
  assert.equal(ySyncPluginKey.getState(after).addToHistory, true);
  assert.equal(ySyncPluginKey.getState(insert(true)).addToHistory, false, 'what others wrote stays out');
});
