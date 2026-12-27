import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergeText } from './mergeText.js';
import type { Note } from './model.js';
import { excerpt, headingOf, named, notePath, notesByDay, notesByRef, noteTree, placeNote, isBlankPage } from './notes.js';
import { parseQuery, searchNotes } from './search.js';

const note = (id: string, parentId: string | null, order: number, o: Partial<Note> = {}): Note => ({
  id, version: 1, projectId: 'p1', parentId, icon: '', title: id, desc: '', order, updatedAt: '', ...o,
});
const notes = [note('a', null, 0), note('b', null, 1), note('a1', 'a', 0), note('a2', 'a', 1), note('x', null, 0, { projectId: 'p2' })];

describe('notes', () => {
  it('reads the first heading without its Markdown', () => {
    assert.equal(headingOf('intro\n\n## The **plan** for [next](https://x.y) week ##\n# later'), 'The plan for next week');
    assert.equal(headingOf('```sh\n# only a comment\n```\n# snake_case and `code` \\*kept\\*'), 'snake_case and code *kept*');
    assert.equal(headingOf('# ![a](/api/bilder/x)\n# [red](color:red) _soon_ ==marked==($4)'), 'red soon marked');
    assert.equal(headingOf('#no heading\ntext'), '');
  });

  it('names a page after its heading only while nobody named it', () => {
    const list = [note('a', null, 0, { title: '', desc: '# Found' }), note('b', null, 1, { desc: '# Other' })];
    assert.deepEqual(named(list, true).map((n) => n.title), ['Found', 'b']);
    assert.deepEqual(named(list, false).map((n) => n.title), ['', 'b']);
    assert.equal(named(list, true)[1], list[1]);
  });

  it('builds the tree in order and keeps orphans visible', () => {
    const tree = noteTree([...notes, note('lost', 'gone', 9)]);
    assert.deepEqual(tree.map((n) => n.note.id), ['a', 'x', 'b', 'lost']);
    assert.deepEqual(tree[0]?.kids.map((n) => n.note.id), ['a1', 'a2']);
    assert.deepEqual(notePath(notes, 'a2').map((n) => n.id), ['a', 'a2']);
  });

  it('places a page before, after and into another', () => {
    assert.deepEqual(placeNote(notes, 'b', 'a2', 'before'), { parentId: 'a', order: 0.5 });
    assert.deepEqual(placeNote(notes, 'b', 'a2', 'after'), { parentId: 'a', order: 2 });
    assert.deepEqual(placeNote(notes, 'a2', 'b', 'into'), { parentId: 'b', order: 0 });
  });

  it('knows which pages mention a task, once each', () => {
    const list = [note('a', null, 0, { desc: 'See $12, $12 and ==this part==($7).' }), note('b', null, 1, { desc: '- [ ] $12\nabc$9' })];
    const by = notesByRef(list);
    assert.deepEqual(by.get(12)?.map((n) => n.id), ['a', 'b']);
    assert.deepEqual(by.get(7)?.map((n) => n.id), ['a']);
    assert.equal(by.has(9), false);
    assert.equal(notesByRef(list), by);
  });

  it('groups pages by the local day of the last edit, newest first', () => {
    const at = (d: number, h: number): string => new Date(2026, 2, d, h).toISOString();
    const list = [note('old', null, 0, { updatedAt: at(1, 9) }), note('am', null, 1, { updatedAt: at(30, 0) }), note('pm', null, 2, { updatedAt: at(30, 23) }), note('y', null, 3, { updatedAt: at(29, 23) })];
    assert.deepEqual(
      notesByDay(list, new Date(2026, 2, 30, 12)).map((d) => [d.day, d.ago, d.notes.map((n) => n.id)]),
      [['2026-03-30', 0, ['pm', 'am']], ['2026-03-29', 1, ['y']], ['2026-03-01', 29, ['old']]],
    );
  });

  it('refuses a page under itself, its subpages or another project', () => {
    assert.equal(placeNote(notes, 'a', 'a', 'into'), null);
    assert.equal(placeNote(notes, 'a', 'a1', 'into'), null);
    assert.equal(placeNote(notes, 'a', 'x', 'after'), null);
  });

  it('finds notes by title before body, in the own project only unless asked', () => {
    const list = [note('n1', null, 0, { title: 'Shopping', desc: 'buy milk' }), note('n2', null, 1, { title: 'Milk' }), note('n3', null, 2, { title: 'milk', projectId: 'p2' })];
    const ids = (all: boolean) => searchNotes(list, parseQuery('milk'), { projectId: 'p1', all }).map((h) => h.note.id);
    assert.deepEqual(ids(false), ['n2', 'n1']);
    assert.deepEqual(ids(true).sort(), ['n1', 'n2', 'n3']);
    assert.deepEqual(searchNotes(list, parseQuery('#milk'), { projectId: null, all: true }), []);
  });
});

describe('mergeText', () => {
  const base = 'one\n\ntwo\n\nthree';
  it('keeps changes in different places', () => {
    assert.deepEqual(mergeText(base, 'ONE\n\ntwo\n\nthree', 'one\n\ntwo\n\nthree!'), { text: 'ONE\n\ntwo\n\nthree!', lost: false });
    assert.deepEqual(mergeText(base, 'one\n\ntwo\n\nTHREE', 'zero\n\n' + base), { text: 'zero\n\none\n\ntwo\n\nTHREE', lost: false });
  });
  it('takes the only change there is', () => {
    assert.equal(mergeText(base, base, 'new').text, 'new');
    assert.equal(mergeText(base, 'mine', base).text, 'mine');
  });
  it('keeps what stands between two changes of the other', () => {
    assert.deepEqual(mergeText('one\ntwo\nthree', 'ONE\ntwo\nTHREE', 'one\nTWO\nthree'), { text: 'ONE\nTWO\nTHREE', lost: false });
    const long = 'a\n\nb\n\nc\n\nd';
    assert.deepEqual(mergeText(long, 'A\n\nb\n\nc\n\nD', 'a\n\nb\n\nnew\n\nc\n\nd'), { text: 'A\n\nb\n\nnew\n\nc\n\nD', lost: false });
    assert.deepEqual(mergeText(long, 'A\n\nb\n\nc\n\nD', 'a\n\nb\n\nd'), { text: 'A\n\nb\n\nD', lost: false });
  });
  it('drops only the spot that both changed', () => {
    assert.deepEqual(mergeText('1\n2\n3\n4\n5', '1a\n2\nX\n4\n5', '1\n2\nY\n4\n5b'), { text: '1a\n2\nX\n4\n5b', lost: true });
  });
  it('loses no line that only one of them wrote', () => {
    // Many small random texts: every letter one side added and the other did not touch has to be there.
    let seed = 7;
    const rnd = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    for (let run = 0; run < 3000; run++) {
      const lines = Array.from({ length: 1 + rnd(7) }, (_, i) => `l${i}`);
      const add = (mark: string): string => lines.flatMap((l, i) => (rnd(3) ? [l] : [l, `${mark}${i}`])).join('\n');
      const [ours, theirs] = [add('o'), add('t')];
      const got = mergeText(lines.join('\n'), ours, theirs);
      if (got.lost) continue;
      for (const l of [...ours.split('\n'), ...theirs.split('\n')]) assert.ok(got.text.includes(l), JSON.stringify([lines, ours, theirs, got.text]));
    }
  });
  it('keeps ours where both changed the same spot', () => {
    assert.deepEqual(mergeText('a cat b', 'a dog b', 'a cow b'), { text: 'a dog b', lost: true });
  });
});

it('excerpt keeps the signs that belong to words, code and formulas', () => {
  assert.equal(excerpt('`snake_case_name` a_b_c 2*3 = 6'), 'snake_case_name a_b_c 2*3 = 6');
  assert.equal(excerpt('- [ ] write **test_plan** and _soon ~~gone~~_ \\*kept\\*'), 'write test_plan and soon gone *kept*');
  assert.equal(excerpt('$`\\sum_{i=1}^{n}`$ and\n```math\na_1*b_2*c\n```\nend'), '\\sum_{i=1}^{n} and\na_1*b_2*c\nend');
  assert.equal(excerpt('# **Plan**\n**two** *lines*'), 'Plan\ntwo lines');
  assert.equal(excerpt('| Name | Qty |\n| --- | :-: |\n| Apple | 3 |').replace(/\s+/g, ' '), 'Name Qty Apple 3');
  assert.equal(excerpt('One\n\n---\n\nTwo --- three').replace(/\s+/g, ' '), 'One Two --- three');
});

it('Nur eine ganz leere Seite darf verschwinden', () => {
  const page = { id: 'a', title: '', icon: '', desc: ' \n', parentId: null } as Note;
  assert.equal(isBlankPage(page, [page], []), true);
  assert.equal(isBlankPage({ ...page, title: 'x' }, [page], []), false);
  assert.equal(isBlankPage({ ...page, desc: 'x' }, [page], []), false);
  assert.equal(isBlankPage({ ...page, icon: '⭐' }, [page], []), false);
  assert.equal(isBlankPage(page, [page, { ...page, id: 'b', parentId: 'a' }], []), false);
  assert.equal(isBlankPage(page, [page], ['a']), false);
});
