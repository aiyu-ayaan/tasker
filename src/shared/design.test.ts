import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  dropAt,
  dropLevel,
  indent,
  indentBlocked,
  makeChapter,
  moveUnder,
  movedMessage,
  numbered,
  outdent,
  outlineToTree,
  step,
  validOutline,
  type OutlineRow,
} from './design.js';
import { decisions, decisionDay } from './designStats.js';
import { termCount, termHits } from './glossary.js';
import { refsIn } from './refs.js';

/** Die Gliederung aus den Beispieldaten des Entwurfs (mockups/gdd/app.js). */
const TITLES: Record<string, string> = {
  s1: 'Vision',
  's1-1': 'Spielgefühl & Zielgruppe',
  s2: 'Core Loop',
  s3: 'Kampf',
  's3-1': 'Steuerung & Angriffe',
  's3-2': 'Rüstung & Gear',
  's3-3': 'Gegner',
  's3-3-1': 'Bosse',
  's3-4': 'Jubel-Leiste',
  s4: 'Arena',
  's4-1': 'Wellen',
  's4-2': 'Händler & Shop',
  s5: 'Welt & Ton',
  s6: 'Permadeath für Gear',
};
const START: OutlineRow[] = [
  ['s1', 1],
  ['s1-1', 2],
  ['s2', 1],
  ['s3', 1],
  ['s3-1', 2],
  ['s3-2', 2],
  ['s3-3', 2],
  ['s3-3-1', 3],
  ['s3-4', 2],
  ['s4', 1],
  ['s4-1', 2],
  ['s4-2', 2],
  ['s5', 1],
  ['s6', 1],
].map(([id, level]) => ({ id: id as string, level: level as number }));

const num = (rows: OutlineRow[], id: string): string | undefined => numbered(rows).find((r) => r.id === id)?.num;
const ok = <T>(x: T | null): T => {
  assert.ok(x, 'Umbau sollte gehen');
  return x;
};

describe('Designbuch: Nummern', () => {
  it('rechnet §3, §3.3, §3.3.1 aus Reihenfolge und Ebene', () => {
    assert.equal(num(START, 's3-3-1'), '3.3.1');
    assert.equal(num(START, 's3-4'), '3.4');
    assert.equal(num(START, 's6'), '6');
  });
  it('prüft die Gliederung: oben ein Kapitel, nie zwei Ebenen auf einmal, nie tiefer als 3', () => {
    assert.equal(validOutline(START), true);
    assert.equal(validOutline([{ id: 'a', level: 2 }]), false);
    assert.equal(validOutline([{ id: 'a', level: 1 }, { id: 'b', level: 3 }]), false);
    assert.equal(validOutline([{ id: 'a', level: 1 }, { id: 'b', level: 2 }, { id: 'c', level: 3 }, { id: 'd', level: 4 }]), false);
  });
  it('macht aus der Gliederung Eltern und Platz', () => {
    const tree = outlineToTree(START);
    assert.deepEqual(tree.find((r) => r.id === 's3-3-1'), { id: 's3-3-1', parentId: 's3-3', order: 0 });
    assert.deepEqual(tree.find((r) => r.id === 's3-4'), { id: 's3-4', parentId: 's3', order: 3 });
    assert.deepEqual(tree.find((r) => r.id === 's5'), { id: 's5', parentId: null, order: 4 });
  });
});

describe('Designbuch: Gliederung umbauen (Fälle aus dem Entwurf)', () => {
  it('1. Tab auf §3.4 Jubel-Leiste → §3.3.2', () => {
    const m = ok(indent(START, 's3-4'));
    assert.equal(num(m.rows, 's3-4'), '3.3.2');
    assert.equal(m.flattened, 0);
  });

  it('2. Kapitel Arena unter §3.2 → §3.2.1, Unterabschnitte rücken auf Ebene 3 hoch', () => {
    const m = ok(moveUnder(START, 's4', 's3-2'));
    assert.equal(num(m.rows, 's4'), '3.2.1');
    assert.equal(num(m.rows, 's4-1'), '3.2.2');
    assert.equal(num(m.rows, 's4-2'), '3.2.3');
    assert.equal(m.flattened, 2);
    assert.match(movedMessage('4', '3.2.1', 'Arena', m.flattened) ?? '', /2 Abschnitte darunter rücken auf Ebene 3 hoch/);
  });

  it('3. Shift+Tab auf Bosse → §3.4 hinter Gegner, Jubel-Leiste wird §3.3.1', () => {
    const after1 = ok(indent(START, 's3-4')).rows;
    const m = ok(outdent(after1, 's3-3-1'));
    assert.equal(num(m.rows, 's3-3-1'), '3.4');
    assert.equal(num(m.rows, 's3-4'), '3.3.1');
  });

  it('4. Alt+↑ auf §3.1 Steuerung → §2.1, letzter unter Core Loop', () => {
    const m = ok(step(START, 's3-1', -1));
    assert.equal(num(m.rows, 's3-1'), '2.1');
    assert.equal(num(m.rows, 's3-2'), '3.1');
  });

  it('5. Kampf unter §2 → §2.1, sein Teilbaum geht eine Ebene tiefer mit', () => {
    const m = ok(moveUnder(START, 's3', 's2'));
    assert.equal(num(m.rows, 's3'), '2.1');
    assert.equal(num(m.rows, 's3-1'), '2.1.1');
    assert.equal(num(m.rows, 's3-2'), '2.1.2');
    assert.equal(num(m.rows, 's3-4'), '2.1.5');
    // Bosse stand schon auf Ebene 3 und bleibt dort (O8).
    assert.equal(num(m.rows, 's3-3-1'), '2.1.4');
    assert.equal(m.flattened, 1);
    assert.equal(num(m.rows, 's4'), '3');
  });

  it('6. Shift+Tab auf §4.2 Händler → §5, danach Alt+↑ → §4 vor Arena', () => {
    const a = ok(outdent(START, 's4-2'));
    assert.equal(num(a.rows, 's4-2'), '5');
    const b = ok(step(a.rows, 's4-2', -1));
    assert.equal(num(b.rows, 's4-2'), '4');
    assert.equal(num(b.rows, 's4'), '5');
  });

  it('7. Welt & Ton rechts unter Core Loop gezogen → §2.1', () => {
    const level = dropLevel(START, 's5', 's2', true, 80);
    assert.equal(level, 2);
    const m = ok(dropAt(START, 's5', 's2', true, level));
    assert.equal(num(m.rows, 's5'), '2.1');
  });

  it('8. Händler weit rechts hinter Bosse gezogen → §3.3.2', () => {
    const level = dropLevel(START, 's4-2', 's3-3-1', true, 140);
    assert.equal(level, 3);
    const m = ok(dropAt(START, 's4-2', 's3-3-1', true, level));
    assert.equal(num(m.rows, 's4-2'), '3.3.2');
  });

  it('landet nie zwischen den Unterabschnitten eines anderen (O9)', () => {
    // Als Kapitel vor „Steuerung“ fallen gelassen: hinter Kampfs Teilbaum, nicht mitten hinein.
    const m = ok(dropAt(START, 's5', 's3-1', false, 1));
    assert.equal(num(m.rows, 's3-1'), '3.1');
    assert.equal(num(m.rows, 's5'), '4');
  });

  it('meldet, warum Einrücken nicht geht (O11)', () => {
    assert.match(indentBlocked(START, 's1') ?? '', /Darüber steht kein Abschnitt/);
    assert.equal(indentBlocked(START, 's3-3-1'), 'Tiefer als drei Ebenen geht es nicht');
    assert.equal(indent(START, 's1'), null);
  });

  it('als eigenes Kapitel hinter das bisherige Kapitel', () => {
    const m = ok(makeChapter(START, 's3-3-1'));
    assert.equal(num(m.rows, 's3-3-1'), '4');
  });

  it('ohne Nummernwechsel keine Meldung (O10)', () => {
    assert.equal(movedMessage('3', '3', 'Kampf', 0), null);
  });

  it('nimmt nichts unter sich selbst', () => {
    assert.equal(moveUnder(START, 's3', 's3-3'), null);
  });
});

describe('Designbuch: Verweise', () => {
  it('9. Ein Verweis hängt an der festen Nummer, die angezeigte §-Nummer folgt dem Umbau', () => {
    const refOf: Record<string, number> = { 's3-2': 215 };
    const text = 'Umsetzung, siehe $215.';
    const target = Object.keys(refOf).find((id) => refsIn(text).includes(refOf[id]!))!;
    const m = ok(moveUnder(START, 's3', 's2'));
    assert.equal(num(m.rows, target), '2.1.2');
  });

  it('10. „Erwähnt in“ sucht den festen Verweis, nicht ähnliche Nummern', () => {
    const permadeath = 'Ersetzt durch Bruch in $2150.';
    assert.equal(refsIn(permadeath).includes(215), false);
    assert.equal(refsIn('siehe $215').includes(215), true);
  });
});

describe('Designbuch: Glossar', () => {
  const terms = ['Jubel', 'Welle', 'Gear', 'Lauf'];
  it('11. erkennt „jubel“, „JUBEL“ und „Wellen“ – je Abschnitt nur das erste Vorkommen', () => {
    const seen = new Set<string>();
    const a = termHits('Mehr jubel für alle, JUBEL!', terms, seen);
    assert.deepEqual(a.map((h) => h.term), ['Jubel']);
    const b = termHits('Die Wellen kommen, JUBEL.', terms, seen);
    assert.deepEqual(b.map((h) => h.term), ['Welle']);
    assert.deepEqual(termHits('Alles JUBEL', terms).map((h) => h.term), ['Jubel']);
  });
  it('nur ganze Wörter, höchstens drei Buchstaben Endung', () => {
    assert.deepEqual(termHits('Gearsystem Ablauf Laufen', terms).map((h) => h.term), ['Lauf']);
  });
  it('zählt die Vorkommen über alle Abschnitte', () => {
    assert.equal(termCount('Welle', ['Eine Welle', 'zwei Wellen, keine Wellenbrecher']), 2);
  });
});

describe('Designbuch: Entscheidungen', () => {
  it('liest Datum, Titel und Begründung aus dem Zitat-Block', () => {
    const d = decisions('Text\n\n> [!Entscheidung 28.11.2026] Händler nur zwischen Wellen\n> Sonst bricht der Rhythmus.\n> Getestet.\n\nWeiter');
    assert.deepEqual(d.map(({ date, title, why }) => ({ date, title, why })), [
      { date: '28.11.2026', title: 'Händler nur zwischen Wellen', why: 'Sonst bricht der Rhythmus.\nGetestet.' },
    ]);
    assert.ok(decisionDay('02.12.2026') > decisionDay('28.11.2026'));
  });
});

describe('Verlauf: Wort-Vergleich', () => {
  it('zeigt Gestrichenes und Neues zwischen gleichem Text', async () => {
    const { wordDiff } = await import('./designStats.js');
    const parts = wordDiff('Der Spieler hat drei Leben', 'Der Spieler hat fünf Leben');
    assert.deepEqual(
      parts.filter((p) => p.kind !== 'same').map((p) => [p.kind, p.text]),
      [
        ['del', 'drei'],
        ['ins', 'fünf'],
      ],
    );
  });
});
