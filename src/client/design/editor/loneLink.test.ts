import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parseMarkdown } from './markdown.js';
import { loneLink } from './plugins.js';

it('finds the link of a line that is nothing else', () => {
  const of = (md: string): string | null => loneLink(parseMarkdown(md).firstChild!);
  assert.equal(of('https://a.example/x?v=1'), 'https://a.example/x?v=1');
  assert.equal(of('www.a.example'), 'https://www.a.example');
  assert.equal(of('[A page](https://a.example)'), 'https://a.example');
  for (const md of ['see https://a.example', '[A](https://a.example) and more', '[A](https://a.example) [B](https://b.example)', '[A](/s/abc)', '`https://a.example`', '# https://a.example', 'text']) assert.equal(of(md), null, md);
});
