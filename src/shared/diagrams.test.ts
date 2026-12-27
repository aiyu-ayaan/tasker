import assert from 'node:assert/strict';
import { it } from 'node:test';
import { diagramsIn } from './diagrams.js';

it('finds the diagrams of a text', () => {
  assert.deepEqual(diagramsIn('# A\n\n```mermaid\nflowchart TD\n  a --> b\n```\n\nText\n\n~~~ Mermaid\npie\n~~~\n'), ['flowchart TD\n  a --> b', 'pie']);
  assert.deepEqual(diagramsIn('- one\n\n  ```mermaid\n  mindmap\n    root\n  ```'), ['mindmap\n  root']);
});

it('leaves out other code, examples, empty and unfinished ones', () => {
  assert.deepEqual(diagramsIn('```js\nmermaid\n```\n\n````md\n```mermaid\npie\n```\n````\n\n```mermaid\n```\n\n```mermaid\npie'), []);
});
