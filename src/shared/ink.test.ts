import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { packPoints, type Ink } from './canvas.js';
import { alongRuler, boxOf, caught, hits, moved, pointsOf, rub, shapeOf, smooth, type Pt } from './ink.js';

const ink = (points: Pt[], size = 2): Ink => ({ t: 'ink', z: 0, tool: 'pen', color: '', size, pts: packPoints(points.map((p) => ({ ...p, w: 1 }))) });
const line = ink([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }]);
/** Along these corners, a little shaky as by hand. */
const drawn = (corners: Pt[], shake = 1): Pt[] =>
  corners.slice(1).flatMap((b, i) => Array.from({ length: 20 }, (_, k) => ({ x: corners[i]!.x + ((b.x - corners[i]!.x) * k) / 20 + shake * Math.sin(k * 7), y: corners[i]!.y + ((b.y - corners[i]!.y) * k) / 20 + shake * Math.cos(k * 5) })));

describe('ink', () => {
  it('goes through all points of a stroke, with others between them', () => {
    const got = smooth(pointsOf(line), 5);
    assert.equal(got.length, 21);
    for (const p of pointsOf(line)) assert.ok(got.some((q) => q.x === p.x && q.y === p.y));
  });

  it('is hit on its line, not beside it', () => {
    assert.ok(hits(line, { x: 25, y: 3 }, 3));
    assert.ok(!hits(line, { x: 25, y: 9 }, 3));
    const frame = { t: 'shape', z: 0, kind: 'rect', x: 0, y: 0, x2: 100, y2: 100, color: '', size: 2, fill: false } as const;
    assert.ok(hits(frame, { x: 0, y: 50 }, 3));
    assert.ok(!hits(frame, { x: 50, y: 50 }, 3));
    assert.ok(hits({ ...frame, fill: true }, { x: 50, y: 50 }, 3));
  });

  it('is rubbed out in the middle and leaves two ends, also between two far points', () => {
    const left = rub(line, { x: 30, y: -20 }, { x: 30, y: 20 }, 5)!;
    assert.equal(left.length, 2);
    assert.ok(boxOf(left[0]!).x + boxOf(left[0]!).w <= 26 && boxOf(left[1]!).x >= 34);
    assert.equal(rub(line, { x: 30, y: 20 }, { x: 60, y: 20 }, 5), null);
    assert.deepEqual(rub(ink([{ x: 0, y: 0 }]), { x: 0, y: 0 }, { x: 0, y: 0 }, 5), []);
  });

  it('is caught by a loop around most of it', () => {
    const loop = (w: number): Pt[] => [{ x: -5, y: -5 }, { x: w, y: -5 }, { x: w, y: 5 }, { x: -5, y: 5 }];
    assert.ok(caught(line, loop(60)));
    assert.ok(!caught(line, loop(40)));
  });

  it('moves and grows', () => {
    const got = moved(line, 10, 5, 2, { x: 10, y: 5 }) as Ink;
    assert.deepEqual(pointsOf(got).map((p) => [p.x, p.y]), [[10, 5], [110, 5], [210, 5]]);
    assert.equal(got.size, 4);
  });

  it('follows the edge of the ruler that is near', () => {
    const snap = alongRuler({ x: 0, y: 22 }, { x: 0, y: 0, angle: 0 }, 20, 8)!;
    assert.deepEqual(snap({ x: 40, y: 31 }), { x: 40, y: 20 });
    assert.equal(alongRuler({ x: 0, y: 40 }, { x: 0, y: 0, angle: 0 }, 20, 8), null);
  });
});

describe('a shape drawn by hand', () => {
  const kind = (points: Pt[]) => shapeOf(points)?.kind ?? null;
  it('is known', () => {
    assert.equal(kind(drawn([{ x: 0, y: 0 }, { x: 120, y: 40 }])), 'line');
    assert.equal(kind(drawn([{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 80 }, { x: 0, y: 80 }, { x: 0, y: 0 }])), 'rect');
    assert.equal(kind(drawn([{ x: 60, y: 0 }, { x: 120, y: 100 }, { x: 0, y: 100 }, { x: 60, y: 0 }])), 'triangle');
    assert.equal(kind(drawn([{ x: 60, y: 0 }, { x: 120, y: 60 }, { x: 60, y: 120 }, { x: 0, y: 60 }, { x: 60, y: 0 }])), 'diamond');
    assert.equal(kind(Array.from({ length: 60 }, (_, i) => ({ x: 50 * Math.cos(i / 9.5), y: 30 * Math.sin(i / 9.5) }))), 'ellipse');
  });
  it('is not seen where there is none', () => {
    assert.equal(kind(Array.from({ length: 60 }, (_, i) => ({ x: i * 3, y: 20 * Math.sin(i / 3) }))), null);
    assert.equal(kind([{ x: 0, y: 0 }, { x: 3, y: 1 }, { x: 5, y: 0 }]), null);
    assert.equal(kind(Array.from({ length: 80 }, (_, i) => ({ x: (i / 2) * Math.cos(i / 5), y: (i / 2) * Math.sin(i / 5) }))), null);
  });
});
