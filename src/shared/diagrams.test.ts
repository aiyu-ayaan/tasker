import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { diagramLevel, diagramsIn, FOLDER_ICON } from './diagrams.js';

it('finds the diagrams of a text', () => {
  assert.deepEqual(diagramsIn('# A\n\n```mermaid\nflowchart TD\n  a --> b\n```\n\nText\n\n~~~ Mermaid\npie\n~~~\n'), ['flowchart TD\n  a --> b', 'pie']);
  assert.deepEqual(diagramsIn('- one\n\n  ```mermaid\n  mindmap\n    root\n  ```'), ['mindmap\n  root']);
});

it('leaves out other code, examples, empty and unfinished ones', () => {
  assert.deepEqual(diagramsIn('```js\nmermaid\n```\n\n````md\n```mermaid\npie\n```\n````\n\n```mermaid\n```\n\n```mermaid\npie'), []);
});

it('shows pages above diagrams as folders, one level at a time', () => {
  const d = '```mermaid\npie\n```';
  const page = (id: string, parentId: string | null, desc = '', icon = '') => ({ id, parentId, desc, icon, order: 0 });
  const all = [page('a', null, d), page('b', 'a', d), page('c', 'b', d + '\n\n' + d), page('text', null, 'x'), page('empty', null, '', FOLDER_ICON), page('lost', 'gone', d)];
  const seen = (at: string | null) => {
    const { folders, cards } = diagramLevel(all, at);
    return [folders.map((f) => `${f.note.id}${f.count}`), cards.map((c) => `${c.note.id}${c.i}`)];
  };
  assert.deepEqual(seen(null), [['a3', 'empty0'], ['a0', 'lost0']]);
  assert.deepEqual(seen('a'), [['b2'], ['b0']]);
  assert.deepEqual(seen('b'), [[], ['c0', 'c1']]);
});

it('Android draws with the same Mermaid', () => {
  const same = readFileSync('node_modules/mermaid/dist/mermaid.min.js').equals(readFileSync('android/editor/src/main/assets/diagram/mermaid.min.js'));
  assert.ok(same, 'copy node_modules/mermaid/dist/mermaid.min.js to android/editor/src/main/assets/diagram/');
});
