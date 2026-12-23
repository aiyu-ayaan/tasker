import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fenceName, guessLanguage } from './codeLanguage.js';

/** `CodeLanguageTest` in Kotlin hat dieselben Fälle. */
const CASES: [language: string, code: string][] = [
  ['python', 'def add(a, b):\n    return a + b\n\nprint(add(1, 2))\n'],
  ['python', 'import os\nfor f in os.listdir("."):\n    print(f)\n'],
  ['ruby', "require 'set'\ndef add(a)\n  a\nend\n"],
  ['javascript', 'const x = await fetch("/api");\nconsole.log(await x.json());\n'],
  ['typescript', 'export function add(a: number, b: number): number {\n  return a + b;\n}\n'],
  ['bash', '#!/bin/sh\ncd /tmp && ls -la | grep foo\n'],
  ['bash', 'sudo apt update\npnpm install\n'],
  ['json', '{\n  "a": 1,\n  "b": [true, null]\n}\n'],
  ['sql', 'SELECT id, name FROM users WHERE age > 3;\n'],
  ['kotlin', 'fun main() {\n    println(listOf(1, 2))\n}\n'],
  ['swift', 'import Foundation\nfunc add(_ a: Int) -> Int { a }\n'],
  ['xml', '<div class="a">\n  <p>Hi</p>\n</div>\n'],
  ['php', '<?php\necho "x";\n'],
  ['css', '.a {\n  color: red;\n  margin: 0 auto;\n}\n'],
  ['yaml', 'name: test\nitems:\n  - a\n  - b\n'],
  ['ini', '[server]\nport = 80\n'],
  ['rust', 'fn main() {\n    let mut v = Vec::new();\n}\n'],
  ['go', 'package main\n\nfunc main() {\n}\n'],
  ['java', 'public class A {\n  public static void main(String[] args) {}\n}\n'],
  ['csharp', 'using System;\nclass A {}\n'],
  ['c', '#include <stdio.h>\nint main(void) { return 0; }\n'],
  ['cpp', '#include <iostream>\nint main() { std::cout << 1; }\n'],
  ['dockerfile', 'FROM node:24\nRUN pnpm install\n'],
  ['', 'Remember to call the harbour master about the berth on Friday and bring the forms.'],
  ['', 'apples\nbananas 3\ncherries\n'],
  ['', 'Note: call him\n'],
];

describe('code languages', () => {
  it('rät die Sprache eines Blocks, und bei Prosa nichts', () => {
    for (const [language, code] of CASES) assert.equal(guessLanguage(code), language, code);
  });

  it('macht aus einer Eingabe einen Namen für den Zaun', () => {
    assert.equal(fenceName('  Objective C `\n'), 'ObjectiveC');
  });
});
