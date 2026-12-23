import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buttonHref, buttonOf, fileKind, freshLinkTitles, isColumn, isOwnHref, personIdOf, signLength, toneOf } from './pageBlocks.js';

describe('The formats of page blocks', () => {
  it('colours: only the names we know', () => {
    assert.equal(toneOf('color:red'), 'tone tone-red');
    assert.equal(toneOf('color:blue-bg'), 'tone tone-blue-bg');
    for (const h of ['color:black', 'color:red;x', 'color:', 'https://color:red']) assert.equal(toneOf(h), null);
    assert.ok(isOwnHref('color:black') && isOwnHref('button:x') && isOwnHref('person:x') && !isOwnHref('/s/person:x'));
  });

  it('a button address holds any title and is safe inside a Markdown link', () => {
    for (const title of ['Call Bob', "a (b) [c] 100% & more? #1 'x' *y* !", 'Grüße 💡', '']) {
      const href = buttonHref('task', title);
      assert.match(href, /^button:task\?title=[\w%.~-]*$/);
      assert.deepEqual(buttonOf(href), { action: 'task', title });
    }
    for (const h of ['button:drop?title=x', 'button:task', 'button:task?title=%E0%A4%A']) assert.equal(buttonOf(h), null);
  });

  it('persons, files, signs', () => {
    assert.equal(personIdOf('person:u-1_x'), 'u-1_x');
    assert.equal(personIdOf('person:a/b'), null);
    assert.deepEqual(['a.mp4', 'a.wav', 'a.html', 'a', '../x.mp4'].map((f) => fileKind(`/api/files/${f}`)), ['video', 'audio', 'file', null, null]);
    assert.equal(fileKind('https://x.y/api/files/a.mp4'), null);
    assert.ok(isColumn('▥ a') && isColumn('▥') && !isColumn('▥a'));
    assert.deepEqual(['▾ a', '▥ a', '💡 a', '⚠️ a', 'a', '1 a'].map(signLength), [2, 2, 3, 3, 0, 0]);
  });

  it('text that leaves the app has the current titles', () => {
    const titleOf = (id: string): string | null => (id === 'a' ? 'New [x] *y*' : null);
    assert.equal(freshLinkTitles('See [Old](/s/a), [⟳ Old](/s/a) and [Gone](/s/b).', titleOf), 'See [New x \\*y\\*](/s/a), [⟳ New x \\*y\\*](/s/a) and [Gone](/s/b).');
    for (const t of ['`[Old](/s/a)`', '```\n[Old](/s/a)\n```', '![Old](/s/a)', '[Old](/s/a/b)', '[Old](https://x.y/s/a)']) assert.equal(freshLinkTitles(t, titleOf), t);
    assert.equal(freshLinkTitles('```\nx\n```\n[Old](/s/a)', () => 'N'), '```\nx\n```\n[N](/s/a)');
  });
});
