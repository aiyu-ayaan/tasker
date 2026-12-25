/** Takes out of an answer what weaker models leave in it although they are told not to. Works on the pieces as they arrive. */

/** Characters nobody sees. Not the joiners: emoji and some scripts need them. */
const UNSEEN = /[\u200B\u2060-\u2064\uFEFF\u{E0000}-\u{E007F}]/gu;
/** Marks for sources that only mean something in the chat window they come from. */
const LEFTOVERS = /:?contentReference\[oaicite:\d+\](?:\{index=\d+\})?|【\d+[^】\s]*】|[\uE000-\uF8FF]?(?:cite|turn\d+(?:search|view|news|image)\d+)(?:[\uE000-\uF8FF]?turn\d+(?:search|view|news|image)\d+)+[\uE000-\uF8FF]?/gu;
const TRACKED = /([?&])utm_source=(?:chatgpt\.com|openai|copilot\.com|perplexity)(&|(?=[)\s\]>"']|$))/g;
const INTRO =
  /^\s*(?:(?:(?:sure|certainly|of course|absolutely)[!,.]?\s*)?(?:here(?:['’]s| is| are)|below is)\b[^\n]{0,120}\b(?:version|text|summary|outline|translation|list|rewrite|paragraph|draft|checklist|answer|explanation|continuation|notes?)\b[^\n]{0,60}:|(?:sure|certainly|of course|absolutely)!)[ \t]*\n+/i;
const MAYBE_INTRO = /^\s*(?:sure|certainly|of course|absolutely|here|below|```)/i;
const LATIN = String.raw`\p{Script=Latin}\d`;
const DASH = new RegExp(String.raw`([${LATIN}"')\]*_.!?%])\s*—\s*(?=([${LATIN}"'(\[*_]))`, 'gu');

export function cleaner(source: string): { push: (s: string) => string; end: () => string } {
  let held = '';
  let begun = false;
  let wrapped = false;
  let code = false;
  // What the person uses is theirs.
  const [dashes, curly] = [source.includes('—'), /[“”’]/.test(source)];

  const tidy = (t: string): string =>
    t
      .split(/(```)/)
      .map((part) => {
        if (part === '```') code = !code;
        if (code || part === '```') return part;
        let s = part.replace(LEFTOVERS, '').replace(TRACKED, (_, a: string, b: string) => (b ? a : ''));
        if (!dashes) s = s.replace(DASH, (_, a: string, b: string) => (/\d/.test(a) && /\d/.test(b) ? `${a}–` : /[.!?]/.test(a) ? `${a} ` : `${a}, `));
        if (!curly) s = s.replace(/(?<=\p{L})’(?=\p{L})/gu, "'").replace(new RegExp(`“(?=[${LATIN}])`, 'gu'), '"').replace(new RegExp(`(?<=[${LATIN}.,!?])”`, 'gu'), '"');
        return s;
      })
      .join('');

  let some = false;
  const out = (t: string): string => {
    // The empty lines below what was taken out.
    const s = tidy(some ? t : t.replace(/^(?:[ \t]*\n)+/, ''));
    some ||= s !== '';
    return s;
  };

  const begin = (last: boolean): boolean => {
    if (begun) return true;
    if (!last && !held.includes('\n', held.search(/\S/)) && held.length < (MAYBE_INTRO.test(held) || held.trim().length < 12 ? 200 : 0)) return false;
    begun = true;
    if (!INTRO.test(`${source}\n`)) held = held.replace(INTRO, '');
    // The whole answer as a block of code.
    const open = /^\s*```(?:markdown|md)[ \t]*\n/i.exec(held);
    if (open) [wrapped, held] = [true, held.slice(open[0].length)];
    return true;
  };

  return {
    push(s) {
      held += s.replace(UNSEEN, '');
      if (!begin(false)) return '';
      // The last word waits for its end, and a dash for what comes after it. Without spaces nothing would ever go.
      const ready = /^[\s\S]*[^\s—](?=\s+[^\s—]\S*\s*$)/.exec(held)?.[0] ?? (held.length > 200 && !/\s/.test(held) ? held : '');
      held = held.slice(ready.length);
      return out(ready);
    },
    end() {
      begin(true);
      const rest = wrapped ? held.replace(/\n?```\s*$/, '') : held;
      held = '';
      return out(rest);
    },
  };
}
