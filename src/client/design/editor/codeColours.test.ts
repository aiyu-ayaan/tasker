import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CODE_LANGUAGES } from '../../../shared/codeLanguage.js';
import { colours } from './codeColours.js';

describe('code colours', () => {
  it('gibt Stellen im unveränderten Text an', () => {
    const code = 'const a = "<&>"; // x';
    const found = colours(code, 'js')!.map(([from, to, cls]) => [code.slice(from, to), cls]);
    assert.deepEqual(found, [['const', 'hljs-keyword'], ['"<&>"', 'hljs-string'], ['// x', 'hljs-comment']]);
  });

  it('färbt jede Sprache des Menüs und lässt fremde Namen in Ruhe', () => {
    for (const [fence] of CODE_LANGUAGES) assert.ok(colours('x = 1', fence), fence);
    assert.equal(colours('x = 1', 'brainfuck'), null);
    assert.equal(colours('x = 1', ''), null);
  });
});
