import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dependencyScope, impliedEdges } from './graphLayout.js';

describe('Ausschnitt um einen Eintrag', () => {
  // a → b → c → d, x → c, b → y, z → w (unverbunden)
  const edges = [
    { source: 'a', target: 'b' },
    { source: 'b', target: 'c' },
    { source: 'c', target: 'd' },
    { source: 'x', target: 'c' },
    { source: 'b', target: 'y' },
    { source: 'z', target: 'w' },
  ];

  it('nimmt Vorgänger und Nachfolger in jeder Tiefe mit', () => {
    assert.deepEqual([...dependencyScope(['b'], edges)].sort(), ['a', 'b', 'c', 'd', 'y']);
  });

  it('lässt aus, was nur über einen gemeinsamen Vorgänger daneben hängt', () => {
    const scope = dependencyScope(['c'], edges);
    assert.ok(scope.has('x') && scope.has('a'));
    assert.ok(!scope.has('y'), 'y wartet auf b, hat mit c aber nichts zu tun');
    assert.ok(!scope.has('w') && !scope.has('z'));
  });

  it('geht von mehreren Ausgangspunkten aus', () => {
    assert.deepEqual([...dependencyScope(['d', 'z'], edges)].sort(), ['a', 'b', 'c', 'd', 'w', 'x', 'z']);
  });
});

describe('Stillschweigende Pfeile zu Unteraufgaben', () => {
  // Task p mit Unteraufgaben s, a, b; a und b warten auf s.
  const pairs = [
    { source: 'p', target: 's' },
    { source: 'p', target: 'a' },
    { source: 'p', target: 'b' },
  ];

  it('zeigt nur den Pfeil zur Unteraufgabe, die nicht schon über eine andere hängt', () => {
    const deps = [
      { source: 's', target: 'a' },
      { source: 's', target: 'b' },
    ];
    assert.deepEqual(impliedEdges(pairs, deps), [{ source: 'p', target: 's' }]);
  });

  it('zeigt ohne Abhängigkeiten jede Unteraufgabe', () => {
    assert.deepEqual(impliedEdges(pairs, []), pairs);
  });

  it('lässt weg, was es schon gibt oder einen Kreis schlösse', () => {
    assert.deepEqual(impliedEdges([{ source: 'p', target: 's' }], [{ source: 'p', target: 's' }]), []);
    assert.deepEqual(impliedEdges([{ source: 'p', target: 's' }], [{ source: 's', target: 'p' }]), []);
  });

  it('zählt Wege über echte Pfeile außerhalb der Familie mit', () => {
    const deps = [
      { source: 'p', target: 'x' },
      { source: 'x', target: 's' },
    ];
    assert.deepEqual(impliedEdges([{ source: 'p', target: 's' }], deps), []);
  });
});
