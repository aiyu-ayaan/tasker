import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { answerQuestion, hasOpenQuestion, prependQuestion, questions, removeQuestion } from './questions.js';

describe('Offene Fragen in der Beschreibung', () => {
  it('erkennt `- ?` als Frage, nicht aber ein Fragezeichen mitten im Punkt', () => {
    const qs = questions('- ? Wie?\n- Was?\n* ?Nein\n1. ? Nummer\n  - ? eingerückt\n- ?');
    assert.deepEqual(
      qs.map((q) => q.text),
      ['Wie?', 'Nummer', 'eingerückt', ''],
    );
  });

  it('zählt nicht in Code-Blöcken', () => {
    assert.equal(hasOpenQuestion('```\n- ? nein\n```'), false);
    assert.equal(hasOpenQuestion('```\n- ? nein\n```\n- ? ja'), true);
  });

  it('eine eingerückte Zeile mit → direkt darunter beantwortet die Frage', () => {
    const [q] = questions('- ? Wie?\n  → So.');
    assert.equal(q?.answer, 'So.');
    assert.equal(hasOpenQuestion('- ? Wie?\n  → So.'), false);
    assert.equal(hasOpenQuestion('- ? Wie?\n  -> So.'), false);
    // Nicht eingerückt oder nicht direkt darunter: keine Antwort.
    assert.equal(hasOpenQuestion('- ? Wie?\n→ So.'), true);
    assert.equal(hasOpenQuestion('- ? Wie?\n  mehr\n  → So.'), true);
  });

  it('löscht eine Frage samt allem, was zu ihr gehört', () => {
    const s = 'Vorher\n- ? A\n  → ja\n  - Unterpunkt\n- ? B\nNachher';
    assert.equal(removeQuestion(s, 0), 'Vorher\n- ? B\nNachher');
    assert.equal(removeQuestion(s, 1), 'Vorher\n- ? A\n  → ja\n  - Unterpunkt\nNachher');
  });

  it('setzt, ändert und entfernt die Antwort', () => {
    const s = '- ? A\n  - ? B\n- ? C';
    const a = answerQuestion(s, 1, 'weil');
    assert.equal(a, '- ? A\n  - ? B\n    → weil\n- ? C');
    assert.equal(answerQuestion(a, 1, 'anders'), '- ? A\n  - ? B\n    → anders\n- ? C');
    assert.equal(answerQuestion(a, 1, '  '), s);
    assert.equal(answerQuestion(s, 5, 'nichts'), s);
  });

  it('fügt eine Frage oben ein', () => {
    assert.equal(prependQuestion('', 'Was?'), '- ? Was?');
    assert.equal(prependQuestion('Text', 'Was?'), '- ? Was?\n\nText');
  });
});
