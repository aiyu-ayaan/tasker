import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { insertTable, TABLE_TEMPLATE, tableCell, tableMarkdown } from './table.js';

const apply = (value: string, from: number, to = from): { text: string; sel: string } => {
  const e = insertTable(value, from, to);
  const text = value.slice(0, e.from) + e.text + value.slice(e.to);
  return { text, sel: text.slice(e.selStart, e.selEnd) };
};

describe('Tabellen als Markdown', () => {
  it('Kopf, Trennzeile mit Ausrichtung, Zeilen', () => {
    assert.equal(
      tableMarkdown(
        [
          ['Waffe', 'Schaden', 'Preis'],
          ['Schwert', '12', '30'],
        ],
        ['left', 'center', 'right'],
      ),
      '| Waffe | Schaden | Preis |\n| :--- | :---: | ---: |\n| Schwert | 12 | 30 |',
    );
  });

  it('kurze Zeilen werden aufgefüllt, leere Zellen bleiben leer', () => {
    assert.equal(tableMarkdown([['A', 'B'], ['1']]), '| A | B |\n| --- | --- |\n| 1 |  |');
  });

  it('`|` in einer Zelle wird maskiert, Umbrüche werden Leerzeichen', () => {
    assert.equal(tableCell('a | b'), 'a \\| b');
    assert.equal(tableCell('eins\nzwei'), 'eins zwei');
  });
});

describe('Tabelle ins Textfeld einfügen', () => {
  it('in einer leeren Zeile steht sie an ihrer Stelle', () => {
    const r = apply('', 0);
    assert.equal(r.text, TABLE_TEMPLATE);
    assert.equal(r.sel, 'Spalte 1');
  });

  it('nach Text kommt sie mit Leerzeile darunter', () => {
    const r = apply('Werte:', 6);
    assert.equal(r.text, `Werte:\n\n${TABLE_TEMPLATE}`);
    assert.equal(r.sel, 'Spalte 1');
  });

  it('ein getipptes /tabelle fällt weg', () => {
    assert.equal(apply('Text\n/tabelle', 5, 13).text, `Text\n\n${TABLE_TEMPLATE}`);
    assert.equal(apply('Werte: /tab', 7, 11).text, `Werte:\n\n${TABLE_TEMPLATE}`);
  });

  it('Text darunter rutscht nicht in die Tabelle', () => {
    assert.equal(apply('\nDanach', 0).text, `${TABLE_TEMPLATE}\n\nDanach`);
    assert.equal(apply('Davor\n\nDanach', 6).text, `Davor\n\n${TABLE_TEMPLATE}\n\nDanach`);
  });

  it('Checklisten und Fragen drumherum bleiben, wie sie sind', () => {
    const r = apply('- [ ] Punkt\n- ? Frage', 11);
    assert.equal(r.text, `- [ ] Punkt\n\n${TABLE_TEMPLATE}\n\n- ? Frage`);
  });
});
