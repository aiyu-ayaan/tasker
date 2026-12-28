import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { packPoints, unpackPoints, type Ink } from './canvas.js';
import { alongRuler, boxOf, caught, even, hits, moved, outline, pointsOf, rub, shapeOf, smooth, type Pt } from './ink.js';

const ink = (points: Pt[], size = 2): Ink => ({ t: 'ink', z: 0, tool: 'pen', color: '', size, ...packPoints(points.map((p) => ({ ...p, w: 1 }))) });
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

  it('is rubbed out in the middle also if it has only its two ends', () => {
    const long = ink([{ x: 0, y: 0 }, { x: 5000, y: 0 }]);
    for (const x of [30, 2503, 4990]) assert.equal(rub(long, { x, y: -20 }, { x, y: 20 }, 2)?.length, 2, `at ${x}`);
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

describe('the edge of a stroke', () => {
  /** A circle as a mouse gives it: whole pixels, and a width that jumps. */
  const mouse = Array.from({ length: 180 }, (_, i) => ({ x: Math.round(100 * Math.cos(i / 29)), y: Math.round(100 * Math.sin(i / 29)), w: 0.5 + (i % 3) * 0.1 }));
  const wobble = (p: Pt[]): number => Math.max(...p.map((q) => Math.abs(Math.hypot(q.x, q.y) - 100)));

  it('is even although the points of a mouse are not', () => {
    const soft = even(mouse, 3, 4.5);
    assert.ok(wobble(mouse) > 0.5);
    assert.ok(wobble(soft) < 0.45, `${wobble(soft)}`);
    assert.deepEqual([soft[0]!.x, soft.at(-1)!.y], [mouse[0]!.x, mouse.at(-1)!.y]);
    assert.ok(soft.slice(10, -10).every((p) => Math.abs(p.w - 0.6) < 0.01));
  });

  it('is one ring for a gentle bend, and begins anew at a sharp turn', () => {
    const { rings, dots } = outline({ ...ink([]), size: 6, ...packPoints(even(mouse, 3, 4.5)) });
    assert.deepEqual([rings.length, dots.length], [1, 2]);
    // Both sides lie as far from the middle as the ink is wide.
    assert.ok(rings[0]!.every((p) => Math.abs(Math.abs(Math.hypot(p.x, p.y) - 100) - 3 * (0.25 + 0.75 * 0.6)) < 0.7));
    assert.equal(outline(ink([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 0, y: 1 }])).rings.length > 1, true);
    assert.equal(outline(ink([{ x: 5, y: 5 }])).dots.length, 1);
  });

  it('keeps hundredths, and reads the tenths of before', () => {
    assert.deepEqual(unpackPoints(packPoints([{ x: 1.23, y: -4.56, w: 0.5 }])), [{ x: 1.23, y: -4.56, w: 0.5 }]);
    assert.deepEqual(unpackPoints({ pts: [12, -45, 50] }), [{ x: 1.2, y: -4.5, w: 0.5 }]);
  });
});
