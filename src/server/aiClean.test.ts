import assert from 'node:assert/strict';
import { it } from 'node:test';
import { amount, promptFor, wordsIn } from './aiPrompt.js';
import { cleaner } from './aiClean.js';

/** However the answer is cut into pieces, the same must come out. */
const clean = (answer: string, source = ''): string => {
  const outs = [1, 3, 7, 1000].map((n) => {
    const c = cleaner(source);
    let out = '';
    for (let i = 0; i < answer.length; i += n) out += c.push(answer.slice(i, i + n));
    return out + c.end();
  });
  assert.equal(new Set(outs).size, 1, JSON.stringify(outs));
  return outs[0]!;
};

it('takes out introductions and a fence around everything', () => {
  assert.equal(clean("Sure! Here's the improved version:\n\nWe ship on Friday."), 'We ship on Friday.');
  assert.equal(clean('Here is a summary of the text:\n\n- One\n- Two'), '- One\n- Two');
  assert.equal(clean('```markdown\n# Plan\n\nText\n```'), '# Plan\n\nText');
  assert.equal(clean('Here are the people we need:\n\n- Bob'), 'Here are the people we need:\n\n- Bob');
  assert.equal(clean('Of course we can ship.\n\nBob agrees.'), 'Of course we can ship.\n\nBob agrees.');
  assert.equal(clean('```js\na();\n```'), '```js\na();\n```');
});

it('comes word by word, whether the space stands before or behind a word', () => {
  for (const words of [['We', ' ship', ' it', ' on', ' Friday'], ['We ', 'ship ', 'it ', 'on ', 'Friday ']]) {
    const c = cleaner('');
    const seen = words.map(c.push);
    assert.ok(seen.slice(3).every((s) => s !== ''), JSON.stringify(seen));
  }
});

it('replaces long dashes and curly quotes the person does not use', () => {
  assert.equal(clean('The bug — found today — is fixed. Pages 3—5.'), 'The bug, found today, is fixed. Pages 3–5.');
  assert.equal(clean('It’s “done”.'), 'It\'s "done".');
  assert.equal(clean('One — two', 'mine — too'), 'One — two');
  assert.equal(clean('Москва — столица России'), 'Москва — столица России');
  assert.equal(clean('Er sagte „Hallo“ und ging.'), 'Er sagte „Hallo“ und ging.');
  assert.equal(clean('Use:\n\n```js\nlog("a — b");\n```\n\na — b'), 'Use:\n\n```js\nlog("a — b");\n```\n\na, b');
});

it('takes out marks of chat windows and leaves the rest as it is', () => {
  assert.equal(clean('Done :contentReference[oaicite:0]{index=0} here'), 'Done  here');
  assert.equal(clean('[Docs](https://a.example/x?utm_source=chatgpt.com) and [b](https://b.example/?a=1&utm_source=openai&c=2)'), '[Docs](https://a.example/x) and [b](https://b.example/?a=1&c=2)');
  const page = '# T\n\n- [ ] Ask $142, §1.2\n  - ![[drawing:A]]\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n今天我们发布了新版本。\n\nEnd';
  assert.equal(clean(page), page);
});

it('says how much to write, by the length of the text', () => {
  const words = (n: number): string => Array(n).fill('word').join(' ');
  assert.match(amount('shorter', words(100)), /about 50\b/);
  assert.match(amount('shorter', words(100)), /never more than 70\b/);
  assert.match(amount('longer', words(100)), /about 160\b/);
  // A few words are not padded.
  assert.match(amount('longer', words(5)), /at most 20\b/);
  assert.equal(amount('summarize', words(20)), 'One sentence.');
  assert.match(amount('summarize', words(2000)), /At most 200 words/);
  assert.match(amount('continue', `${words(50)}\n\n${words(50)}`), /about 50 words/);
  assert.match(amount('continue', 'Bring:\n\n- Milk\n- Bread'), /entries of the list/);
  assert.equal(wordsIn("don't stop, 3 times"), 4);
  assert.equal(wordsIn('今天我们发布'), 3);
  assert.match(promptFor({ action: 'ask', text: '', more: 'x', where: { kind: 'note', title: 'Trip' } }).prompt, /<where>a page of notes, titled: Trip<\/where>\n\nAsked for: x/);
  // An empty description has only its title to go by.
  assert.match(promptFor({ action: 'describe', text: '', more: '', where: { kind: 'task', title: 'Fix login' } }).prompt, /the description of a task, titled: Fix login/);
  assert.match(promptFor({ action: 'describe', text: '', more: '' }).instructions, /Write the description for the title/);
});
