import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseMarkdown, roundTrip, serializeMarkdown } from './markdown.js';

/**
 * Was im Abschnitt steht, muss den Weg durch den Editor unverändert
 * überstehen – sonst änderte schon das bloße Anklicken den gespeicherten Text.
 */
const same = (text: string): void => assert.equal(roundTrip(text), text);

describe('Editor: Markdown hin und zurück', () => {
  it('Absätze, Hervorhebungen, Links', () => {
    same('Ein Absatz mit **fett**, *kursiv*, ~~weg~~ und `code`.');
    same('Erster Absatz.\n\nZweiter Absatz.');
    same('Siehe [Wiki](https://example.com/a_b) und Foo_bar_baz.');
    same('Zeile eins\nZeile zwei');
  });

  it('Listen und Checklisten', () => {
    same('- eins\n- zwei\n  - drei');
    same('1. eins\n2. zwei');
    same('- [ ] offen\n- [x] erledigt');
  });

  it('Fragen dicht hintereinander, mit Antwort', () => {
    same('- ? Wie viele Leben hat der Spieler?\n- ? Gibt es Checkpoints?\n  → Ja, alle 3 Räume');
    same('Text davor.\n\n- ? Frage\n\nText danach.');
  });

  it('Frage zwischen Listenpunkten bleibt eine Frage', () => {
    const doc = parseMarkdown('- eins\n- ? Frage\n- zwei');
    assert.deepEqual(
      doc.content.content.map((n) => n.type.name),
      ['bullet_list', 'question', 'bullet_list'],
    );
  });

  it('Entscheidungen mit Datum und Begründung', () => {
    same('> [!Entscheidung 28.11.2026] Kein Doppelsprung\n> Passt nicht zum Gewicht der Figur.');
    same('> [!Entscheidung] Ohne Datum');
    const doc = parseMarkdown('> [!Entscheidung 01.12.2026] Titel\n> Grund');
    assert.equal(doc.firstChild?.type.name, 'decision');
    assert.equal(doc.firstChild?.attrs['date'], '01.12.2026');
  });

  it('Verweise, markierte Stellen, Einbettungen, Bilder', () => {
    same('Siehe $142 und §-Verweis $3.');
    same('Der ==Spieler verliert Leben==($181) beim Fallen.');
    same('![[zeichnung:Ablauf]]');
    same('Davor\n\n![[katalog:Gegner]]\n\nDanach');
    same('![Skizze.png](/api/bilder/abc123)');
    const doc = parseMarkdown('Preis $5 und $142');
    const refs: number[] = [];
    doc.descendants((n) => {
      if (n.type.name === 'ref') refs.push(n.attrs['n'] as number);
    });
    assert.deepEqual(refs, [5, 142]);
  });

  it('Überschriften, Zitate, Code, Tabellen bleiben stehen', () => {
    same('### Zwischenzeile\n\nText');
    same('> zitiert');
    same('```ts\nconst a = 1;\n```');
    same('| A | B |\n| - | - |\n| 1 | 2 |');
    same('---');
  });

  it('Zeichen, die nichts bedeuten, werden nicht maskiert', () => {
    same('5 * 3 = 15, a_b, 50% – (Klammer) [eckig] #hash');
    same('Preis: $ 5');
  });

  it('Leer ergibt eine Zeile zum Schreiben', () => {
    const doc = parseMarkdown('');
    assert.equal(doc.childCount, 1);
    assert.equal(serializeMarkdown(doc), '');
  });

  it('eine typische Abschnittsbeschreibung', () => {
    same(
      [
        'Der Spieler läuft durch die **Manege** und sammelt Lose.',
        '',
        '- ? Wie schnell ist der Lauf?',
        '  → 6 m/s',
        '- ? Gibt es Rennen?',
        '',
        '> [!Entscheidung 28.11.2026] Kein Doppelsprung',
        '> Passt nicht zum Gewicht.',
        '',
        '![[zeichnung:Sprungkurve]]',
        '',
        '- [ ] Animation prüfen ($181)',
        '- [x] Steuerung festlegen',
      ].join('\n'),
    );
  });
});
