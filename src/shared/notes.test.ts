import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mergeText } from './mergeText.js';
import type { Note } from './model.js';
import { notePath, noteTree, placeNote } from './notes.js';
import { parseQuery, searchNotes } from './search.js';

const note = (id: string, parentId: string | null, order: number, o: Partial<Note> = {}): Note => ({
  id, version: 1, projectId: 'p1', parentId, icon: '', title: id, desc: '', order, updatedAt: '', ...o,
});
const notes = [note('a', null, 0), note('b', null, 1), note('a1', 'a', 0), note('a2', 'a', 1), note('x', null, 0, { projectId: 'p2' })];

describe('notes', () => {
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
  it('keeps ours where both changed the same spot', () => {
    assert.deepEqual(mergeText('a cat b', 'a dog b', 'a cow b'), { text: 'a dog b', lost: true });
  });
});
