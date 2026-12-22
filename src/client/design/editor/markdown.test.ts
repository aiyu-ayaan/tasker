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
    same('> [!Decision 28.11.2026] Kein Doppelsprung\n> Passt nicht zum Gewicht der Figur.');
    same('> [!Decision] Ohne Datum');
    const doc = parseMarkdown('> [!Decision 01.12.2026] Titel\n> Grund');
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

  it('Überschriften, Zitate, Code bleiben stehen', () => {
    same('### Zwischenzeile\n\nText');
    same('> zitiert');
    same('```ts\nconst a = 1;\n```');
    same('---');
  });

  it('Tabellen werden echte Tabellen und bleiben stehen', () => {
    const text = '| Waffe | Schaden |\n| --- | --- |\n| Schwert | 12 |\n| Bogen | 8 |';
    same(text);
    const table = parseMarkdown(text).firstChild!;
    assert.equal(table.type.name, 'table');
    assert.deepEqual(
      table.content.content.map((row) => row.content.content.map((c) => `${c.type.name}:${c.textContent}`)),
      [
        ['table_header:Waffe', 'table_header:Schaden'],
        ['table_cell:Schwert', 'table_cell:12'],
        ['table_cell:Bogen', 'table_cell:8'],
      ],
    );
  });

  it('Tabellen: Ausrichtung, leere Zellen, Text drumherum', () => {
    same('| Links | Mitte | Rechts |\n| :--- | :---: | ---: |\n| a |  | 3 |');
    same('Davor.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nDanach.');
    const doc = parseMarkdown('| A | B |\n| :-: | --: |\n| 1 | 2 |');
    assert.deepEqual(
      doc.firstChild!.child(1).content.content.map((c) => c.attrs['align']),
      ['center', 'right'],
    );
  });

  it('Tabellen: Verweise, Hervorhebungen, Bilder und `|` in Zellen', () => {
    same('| Aufgabe | Notiz |\n| --- | --- |\n| $142 | **wichtig** und `a\\|b` |');
    same('| Bild |\n| --- |\n| ![Skizze.png](/api/bilder/abc123) |');
    same('| Formel |\n| --- |\n| a \\| b |');
    const doc = parseMarkdown('| A |\n| --- |\n| a \\| b |');
    assert.equal(doc.firstChild!.child(1).textContent, 'a | b');
    let refs = 0;
    parseMarkdown('| $142 |\n| --- |\n| $7 |').descendants((n) => {
      if (n.type.name === 'ref') refs++;
    });
    assert.equal(refs, 2);
  });

  it('Tabellen werden vereinheitlicht geschrieben', () => {
    assert.equal(roundTrip('|A|B|\n|-|-|\n|1|2|'), '| A | B |\n| --- | --- |\n| 1 | 2 |');
    // Zu kurze Zeilen werden aufgefüllt.
    assert.equal(roundTrip('| A | B |\n| --- | --- |\n| 1 |'), '| A | B |\n| --- | --- |\n| 1 |  |');
  });

  it('Tabelle neben Fragen und Checklisten', () => {
    same('- ? Wie viel Schaden?\n\n| Waffe | Schaden |\n| --- | --- |\n| Schwert | 12 |\n\n- [ ] Werte prüfen');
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
        '> [!Decision 28.11.2026] Kein Doppelsprung',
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

it('decision blocks written by the German version are still read', () => {
  assert.match(roundTrip('> [!Entscheidung 28.11.2026] Title\n> Why.'), /^> \[!Decision 28\.11\.2026\] Title/);
});
