/** Languages of code blocks. The Android client has the same in `CodeLanguage.kt`. */

/** What the menu offers: the name behind ``` and the name shown. Any other can be typed. */
export const CODE_LANGUAGES: [fence: string, name: string][] = [
  ['bash', 'Bash'], ['c', 'C'], ['cpp', 'C++'], ['csharp', 'C#'], ['css', 'CSS'], ['dockerfile', 'Dockerfile'], ['go', 'Go'],
  ['ini', 'INI, TOML'], ['java', 'Java'], ['javascript', 'JavaScript'], ['json', 'JSON'], ['kotlin', 'Kotlin'], ['mermaid', 'Mermaid'], ['php', 'PHP'],
  ['python', 'Python'], ['ruby', 'Ruby'], ['rust', 'Rust'], ['sql', 'SQL'], ['swift', 'Swift'], ['typescript', 'TypeScript'],
  ['xml', 'HTML, XML'], ['yaml', 'YAML'],
];

/** Marks that hardly anything else has, the telling ones first: a wrong name is worse than none. */
const SIGNS: [string, RegExp][] = [
  ['bash', /^#!.*\b(ba|z)?sh\b/],
  ['python', /^#!.*\bpython/],
  ['php', /^\s*<\?php/],
  ['xml', /^\s*<(!doctype|!--|\/?[a-z][\w:-]*[\s/>])/i],
  ['cpp', /^\s*#include\s*[<"][\s\S]*(\bstd::|\bclass\b|<iostream>)/m],
  ['c', /^\s*#include\s*[<"]/m],
  ['go', /^package \w+[\s\S]*^func\b/m],
  ['rust', /\bfn \w+\s*[<(][\s\S]*(\blet\b|->|::|\bfn main\b)|\bfn main\(/],
  ['swift', /^import (Foundation|SwiftUI|UIKit)\b|\bguard let\b/m],
  ['kotlin', /\bfun (\w+\.)?\w+\s*\(|^\s*(data class|val \w+\s*=)/m],
  ['csharp', /^using System\b|^namespace [\w.]+/m],
  ['java', /\bpublic (static |final |abstract )*(class|void|interface|enum)\b/],
  ['dockerfile', /^FROM \S+[\s\S]*^(RUN|COPY|CMD|WORKDIR|ENTRYPOINT) /m],
  ['sql', /^\s*(SELECT\b[\s\S]*\bFROM|INSERT INTO|UPDATE \w+\s+SET|DELETE FROM|CREATE TABLE|ALTER TABLE)\b/i],
  ['ruby', /^\s*(def \w+|class \w+|require ['"])[\s\S]*^\s*end\s*$/m],
  ['python', /^\s*(def \w+\(.*\).*:\s*$|from [\w.]+ import |import [\w.]+\s*$|class \w+.*:\s*$)/m],
  ['typescript', /^\s*(export )?(interface|type) \w+.*[={]|\b(const|let|function)\b[\s\S]*:\s*(string|number|boolean)\b/m],
  ['javascript', /\b(const|let|var) [\w{[].*=|=>|\bfunction\s*\w*\(|\bconsole\.\w+\(|^import .+ from ['"]/m],
  ['bash', /^\s*(\$ |sudo |apt(-get)? |pnpm |npm |yarn |git |docker |cd |ls |echo |curl |mkdir |export \w+=)/m],
  ['css', /^[^\n{}]+\{\s*\n\s*[\w-]+\s*:[^;\n]+;/m],
  ['ini', /^\[[\w. -]+\]\s*\n\s*[\w.-]+\s*=/m],
  ['yaml', /^[\w-]+:( [^\n]+)?\n(\s*[\w-]+:( |$)|\s*- )/m],
];

/** The language a block most likely is in, or '' if nothing tells. Only its beginning is looked at. */
export function guessLanguage(code: string): string {
  const start = code.slice(0, 2000);
  if (/^\s*[[{]/.test(code) && code.length < 20_000) {
    try {
      JSON.parse(code);
      return 'json';
    } catch {
      // Something else in braces.
    }
  }
  return SIGNS.find(([, sign]) => sign.test(start))?.[0] ?? '';
}

/** A typed name as it can stand behind ``` in Markdown. */
export const fenceName = (typed: string): string => typed.replace(/[`~\s]+/g, '').slice(0, 40);
