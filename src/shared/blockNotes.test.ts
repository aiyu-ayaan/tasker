import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { blockNotes, hasBlockNote, ownBlocked, prependBlockNote, removeBlockNote } from './blockNotes.js';

describe('Blockiert-Blöcke in der Beschreibung', () => {
  it('aufeinanderfolgende `!>`-Zeilen sind ein Block, eine Leerzeile trennt', () => {
    const bs = blockNotes('Text\n!> Wartet auf\n!> den Publisher\n\n!> zweiter\nweiter');
    assert.deepEqual(
      bs.map((b) => [b.from, b.to, b.text]),
      [
        [1, 3, 'Wartet auf\nden Publisher'],
        [4, 5, 'zweiter'],
      ],
    );
  });

  it('nur am Zeilenanfang, nicht mitten im Text und nicht in Code-Blöcken', () => {
    assert.equal(hasBlockNote('Das ist !> kein Block'), false);
    assert.equal(hasBlockNote('!>kein Abstand'), false);
    assert.equal(hasBlockNote('!>'), true);
    assert.equal(hasBlockNote('```\n!> nein\n```'), false);
    assert.equal(hasBlockNote('```\n!> nein\n```\n!> ja'), true);
  });

  it('erledigt ist nicht blockiert', () => {
    assert.equal(ownBlocked({ status: 'open', desc: '!> wartet' }), true);
    assert.equal(ownBlocked({ status: 'done', desc: '!> wartet' }), false);
  });

  it('löschen nimmt den Block samt überzähliger Leerzeile weg', () => {
    assert.equal(removeBlockNote('!> a\n!> b\n\nText', 0), 'Text');
    assert.equal(removeBlockNote('Text\n\n!> a\n\nMehr', 0), 'Text\n\nMehr');
    assert.equal(removeBlockNote('Text\n!> a', 0), 'Text');
  });

  it('oben einfügen', () => {
    assert.equal(prependBlockNote('', 'warum?'), '!> warum?');
    assert.equal(prependBlockNote('Text', 'warum?'), '!> warum?\n\nText');
  });
});
