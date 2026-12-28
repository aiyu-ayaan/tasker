import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parseMarkdown } from './markdown.js';
import { loneLinks } from './plugins.js';

it('finds the links of lines that are nothing else', () => {
  const of = (md: string): string[] => loneLinks(parseMarkdown(md).firstChild!);
  assert.deepEqual(of('https://a.example/x?v=1'), ['https://a.example/x?v=1']);
  assert.deepEqual(of('www.a.example'), ['https://www.a.example']);
  assert.deepEqual(of('[A page](https://a.example)'), ['https://a.example']);
  assert.deepEqual(of('Read this:\nhttps://a.example\n[B](https://b.example)\nand https://c.example'), ['https://a.example', 'https://b.example']);
  for (const md of ['see https://a.example', '[A](https://a.example) and more', '[A](https://a.example) [B](https://b.example)', '[A](/s/abc)', '`https://a.example`', '# https://a.example', 'text']) assert.deepEqual(of(md), [], md);
});
