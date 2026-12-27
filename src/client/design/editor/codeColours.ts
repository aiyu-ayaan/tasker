import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import php from 'highlight.js/lib/languages/php';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

/** Loaded only once a text contains a code block. */
const LANGUAGES = { bash, c, cpp, csharp, css, dockerfile, go, ini, java, javascript, json, kotlin, php, python, ruby, rust, sql, swift, typescript, xml, yaml };
for (const [name, language] of Object.entries(LANGUAGES)) hljs.registerLanguage(name, language);
hljs.registerLanguage('mermaid', (lib) => ({
  name: 'Mermaid',
  keywords:
    'flowchart graph subgraph end direction TD TB LR RL BT sequenceDiagram participant actor activate deactivate note loop alt else opt par and over erDiagram classDiagram class stateDiagram state mindmap gantt title section dateFormat pie timeline journey gitGraph commit branch checkout merge quadrantChart classDef style click C4Context C4Container C4Component',
  contains: [lib.COMMENT('%%', '$'), lib.QUOTE_STRING_MODE],
}));

/** Longer blocks stay plain: the text is typed into. */
const COLOURED = 20_000;

export type Span = [from: number, to: number, cls: string];

const ENTITY: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'" };

/** highlight.js answers in HTML of its own making: spans and these five entities, nothing else. */
function spansOf(html: string): Span[] {
  const spans: Span[] = [];
  const open: string[] = [];
  let at = 0;
  for (const [part, cls] of html.matchAll(/<span class="([^"]*)">|<\/span>|&[#\w]+;|[^<&]+/g)) {
    if (cls !== undefined) open.push(cls.split(' ')[0]!);
    else if (part === '</span>') open.pop();
    else {
      const length = ENTITY[part] ? 1 : part.length;
      const top = open[open.length - 1];
      const last = spans[spans.length - 1];
      // An entity splits a stretch of one colour.
      if (top && last?.[1] === at && last[2] === top) last[1] += length;
      else if (top) spans.push([at, at + length, top]);
      at += length;
    }
  }
  return spans;
}

/** Where which colour goes; `null`: nothing to colour, as for a name it does not know. */
export function colours(code: string, language: string): Span[] | null {
  if (!language || code.length > COLOURED || !hljs.getLanguage(language)) return null;
  return spansOf(hljs.highlight(code, { language, ignoreIllegals: true }).value);
}
