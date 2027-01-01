/** Which contact counts, and when the ring of tools opens. `CanvasTest.kt` has the same cases. */
import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';
import type { CanvasDoc, Edit } from './doc.js';
import type { Pt } from '@shared/ink.js';

const box = { left: 0, top: 0, width: 800, height: 600 };
const element = () => {
  const heard = new Map<string, (e: unknown) => void>();
  const canvas = { width: 0, height: 0, addEventListener: (n: string, f: (e: unknown) => void) => void heard.set(n, f), removeEventListener: () => {}, setPointerCapture: () => {}, focus: () => {}, getBoundingClientRect: () => box };
  return { heard, el: Object.assign(canvas, { getContext: () => ({ canvas }) }) as unknown as HTMLCanvasElement };
};
const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 };
Object.assign(globalThis, {
  location: { pathname: '/', search: '', hash: '' },
  history: { state: null, replaceState: () => undefined },
  localStorage: storage,
  sessionStorage: storage,
  requestAnimationFrame: () => 1,
  cancelAnimationFrame: () => {},
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  ResizeObserver: class {
    observe(): void {}
    disconnect(): void {}
  },
});
const { activeTool, isSpacePanTarget, onRing, RING, ringAt, ringScale, START, Surface } = await import('./surface.js');
Object.assign(globalThis, { window: { devicePixelRatio: 1 } });

describe('surface', () => {
  let rings: (Pt | null)[];
  let edits: Edit[];
  let pans: boolean[];
  let send: (name: string, type: string, x: number, y: number, t: number, more?: object) => void;
  let surface: InstanceType<typeof Surface>;

  beforeEach(() => {
    mock.timers.reset();
    mock.timers.enable({ apis: ['setTimeout'] });
    [rings, edits, pans] = [[], [], []];
    const doc = { items: new Map(), list: [], top: 1, subscribe: () => () => {}, edit: (e: Edit) => void edits.push(e), preview: () => {} } as unknown as CanvasDoc;
    const live = element();
    surface = new Surface(element().el, element().el, live.el, doc, { view: () => {}, selected: () => {}, write: () => {}, open: () => {}, penSeen: () => {}, ring: (at) => void rings.push(at), tell: () => {}, panning: (on) => void pans.push(on) });
    surface.mayWrite = true;
    surface.settings = { ...START, penSeen: true };
    send = (name, type, x, y, t, more) =>
      live.heard.get(name)!({ pointerType: type, pointerId: type === 'pen' ? 1 : 2, clientX: x, clientY: y, timeStamp: t, button: 0, buttons: 1, pressure: 0.5, tiltX: 0, tiltY: 0, width: 10, height: 10, shiftKey: false, preventDefault: () => {}, ...more });
  });

  it('opens the ring under a pen that is held still, and draws nothing', () => {
    send('pointerdown', 'pen', 300, 300, 0);
    send('pointermove', 'pen', 302, 301, 100);
    mock.timers.tick(500);
    assert.deepEqual(rings, [null, { x: 300, y: 300 }]);
    send('pointermove', 'pen', 400, 400, 600);
    send('pointerup', 'pen', 400, 400, 700);
    assert.equal(edits.length, 0);
  });
  it('leaves a pen that writes alone, also when it rests at the end', () => {
    send('pointerdown', 'pen', 300, 300, 0);
    send('pointermove', 'pen', 340, 300, 100);
    send('pointermove', 'pen', 300, 300, 200);
    mock.timers.tick(2000);
    send('pointerup', 'pen', 300, 300, 2100);
    assert.deepEqual(rings, [null]);
    assert.equal(edits.length, 1);
  });
  it('counts only the time of one contact', () => {
    send('pointerdown', 'pen', 300, 300, 0);
    mock.timers.tick(300);
    send('pointerup', 'pen', 300, 300, 300);
    send('pointerdown', 'pen', 310, 300, 350);
    mock.timers.tick(300);
    assert.deepEqual(rings, [null, null]);
  });
  it('opens it for the right button of a mouse, not for a finger or a reader', () => {
    send('pointerdown', 'mouse', 50, 60, 0, { button: 2, buttons: 2 });
    assert.deepEqual(rings, [null, { x: 50, y: 60 }]);
    send('pointerup', 'mouse', 50, 60, 10);
    rings = [];
    send('pointerdown', 'touch', 300, 300, 1000);
    mock.timers.tick(1000);
    send('pointerup', 'touch', 300, 300, 2000);
    surface.mayWrite = false;
    send('pointerdown', 'pen', 300, 300, 3000);
    mock.timers.tick(1000);
    assert.ok(rings.every((r) => r === null));
  });
  it('knows the hand that holds the pen', () => {
    const touch = (t: number, width = 10) => surface.palm({ pointerType: 'touch', timeStamp: t, width, height: 10 } as PointerEvent);
    assert.equal(touch(0), false);
    assert.equal(touch(0, 90), true);
    send('pointermove', 'pen', 300, 300, 1000);
    assert.equal(touch(1300), true);
    assert.equal(touch(1600), false);
    send('pointerdown', 'pen', 300, 300, 2000);
    assert.equal(touch(9000), true);
  });
  it('keeps the ring inside the window', () => {
    assert.deepEqual(ringAt({ x: 5, y: 590 }, 800, 600), { x: RING.size, y: 600 - RING.size });
    assert.deepEqual(ringAt({ x: 5, y: 300 }, 200, 600), { x: 100, y: 300 });
    assert.equal(ringScale(860, 148), 0.5);
    assert.equal(ringScale(800, 600), 1);
    assert.equal(Math.round(onRing(0, 11, 100).y), -100);
  });
  it('reports panning state for hand tool, Space, middle button, and read-only drags', () => {
    surface.settings = { ...START, tool: 'hand' };
    send('pointerdown', 'mouse', 100, 100, 0);
    send('pointermove', 'mouse', 140, 120, 16);
    send('pointerup', 'mouse', 140, 120, 32);
    assert.deepEqual(pans, [true, false]);

    pans = [];
    surface.settings = { ...START, tool: 'pen' };
    send('pointerdown', 'mouse', 100, 100, 40, { button: 1, buttons: 4 });
    send('pointermove', 'mouse', 130, 110, 56, { button: 1, buttons: 4 });
    send('pointerup', 'mouse', 130, 110, 72, { button: 1, buttons: 0 });
    assert.deepEqual(pans, [true, false]);
    assert.equal(edits.length, 0);

    pans = [];
    surface.space = true;
    send('pointerdown', 'mouse', 100, 100, 80);
    send('pointermove', 'mouse', 150, 130, 96);
    send('pointerup', 'mouse', 150, 130, 112);
    surface.space = false;
    assert.deepEqual(pans, [true, false]);
    assert.equal(edits.length, 0);

    pans = [];
    surface.mayWrite = false;
    send('pointerdown', 'mouse', 100, 100, 120);
    send('pointermove', 'mouse', 120, 120, 136);
    send('pointerup', 'mouse', 120, 120, 152);
    assert.deepEqual(pans, [true, false]);
    assert.equal(edits.length, 0);
  });
  it('switches to hand on Space everywhere on the canvas, but not in text fields', () => {
    const inside = new Set<object>();
    const board = { contains: (n: Node | null) => !!n && inside.has(n) } as unknown as Node;
    const makeEl = (tagName: string, match: string | null = null, inBoard = false) => {
      const el = { tagName, closest: (sel: string) => (match && sel.includes(match) ? el : null) };
      if (inBoard) inside.add(el);
      return el as unknown as EventTarget;
    };

    assert.equal(isSpacePanTarget(makeEl('DIV', null, true), board), true);
    assert.equal(isSpacePanTarget(makeEl('BUTTON', null, true), board), true);
    assert.equal(isSpacePanTarget(makeEl('BODY'), board), true);
    assert.equal(isSpacePanTarget(null, board), true);
    assert.equal(isSpacePanTarget(makeEl('TEXTAREA', 'textarea', true), board), false);
    assert.equal(isSpacePanTarget(makeEl('INPUT', 'input', true), board), false);
    assert.equal(isSpacePanTarget(makeEl('DIV', '[contenteditable]', false), board), false);
    assert.equal(isSpacePanTarget(makeEl('BUTTON', null, false), board), false);

    assert.equal(activeTool('pen', true, false), 'pen');
    assert.equal(activeTool('pen', true, true), 'hand');
    assert.equal(activeTool('eraser', true, true), 'hand');
    assert.equal(activeTool('pen', false, false), 'hand');
  });
  it('blocks all editing tools in read-only mode while allowing pan and zoom', () => {
    surface.mayWrite = false;
    const before = { ...surface.view };
    for (const tool of ['pen', 'pencil', 'marker', 'eraser', 'shape', 'select', 'text', 'sticky'] as const) {
      surface.settings = { ...START, tool };
      send('pointerdown', 'mouse', 200, 200, 10);
      send('pointermove', 'mouse', 240, 230, 26);
      send('pointerup', 'mouse', 240, 230, 42);
    }
    assert.equal(edits.length, 0);
    assert.notDeepEqual(surface.view, before);
    surface.zoom(2);
    assert.equal(surface.view.k, 2);
  });
  it('cancels in-progress strokes and pending ring timer when switching to read-only', () => {
    surface.settings = { ...START, tool: 'pen', penSeen: true };
    send('pointerdown', 'pen', 200, 200, 0);
    send('pointermove', 'pen', 240, 220, 16);
    surface.mayWrite = false;
    send('pointermove', 'pen', 280, 240, 32);
    send('pointerup', 'pen', 280, 240, 48);
    mock.timers.tick(600);
    assert.equal(edits.length, 0);
    assert.ok(rings.every((r) => r === null));
  });
});
