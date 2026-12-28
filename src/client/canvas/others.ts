import { readItem, type CanvasItem, type Ink } from '@shared/canvas.js';
import { even, pointsOf, type Pt } from '@shared/ink.js';
import { openWhole, sealText } from '@shared/sealed.js';
import { packPoints } from '@shared/canvas.js';
import type { LiveDoc } from '../liveSocket.js';
import { sealer } from '../sealer.js';

/**
 * Where the others are on a canvas, and what they are drawing right now. It travels as the cursor in the room the canvas
 * has on the live server, sealed in an encrypted project. What is finished comes as a change like any other.
 * `Others.kt` speaks the same.
 */

const SEND_MS = 90;
/** The live server takes 4000 bytes, sealed as they are. */
const MAX_POINTS = 190;
/** A finished stroke is still shown until it has come as a change, but no longer than this. */
const STAYS_MS = 4000;

export type Stroke = { id: string; ink: Ink };
export type Sign = { at: Pt | null; stroke: Stroke | null };

/** With so few points that it fits; the whole stroke arrives once it is finished. */
function thin(ink: Ink): Ink {
  const p = pointsOf(ink);
  if (p.length <= MAX_POINTS) return ink;
  const far = p.reduce((sum, q, i) => (i ? sum + Math.hypot(q.x - p[i - 1]!.x, q.y - p[i - 1]!.y) : 0), 0);
  const step = far / (MAX_POINTS - 10);
  return { ...ink, ...packPoints(even(p, step, step / 4)) };
}
export const writeSign = ({ at, stroke }: Sign): string => JSON.stringify({ ...(at ? { p: [Math.round(at.x), Math.round(at.y)] } : {}), ...(stroke ? { i: stroke.id, s: thin(stroke.ink) } : {}) });

/** Comes from other people's devices, so nothing in it is taken as given. */
export function readSign(said: string): Sign | null {
  try {
    const { p, i, s } = JSON.parse(said) as { p?: unknown; i?: unknown; s?: unknown };
    const at = Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Math.abs(n) <= 1e8) ? { x: p[0] as number, y: p[1] as number } : null;
    const item: CanvasItem | null = s && typeof i === 'string' && /^i[\w-]{12}$/.test(i) ? readItem(JSON.stringify(s)) : null;
    return { at, stroke: item?.t === 'ink' ? { id: i as string, ink: item } : null };
  } catch {
    return null;
  }
}

export class Others {
  readonly at = new Map<number, Pt>();
  private strokes = new Map<string, { ink: Ink; from: number; until: number }>();
  private heard = new Map<number, string>();
  private mine: Sign = { at: null, stroke: null };
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sending: Promise<void> = Promise.resolve();
  private readonly off: () => void;

  constructor(
    private readonly id: string,
    readonly page: LiveDoc,
    private readonly has: (item: string) => boolean,
    private readonly changed: () => void,
  ) {
    this.off = page.subscribe(() => this.hear());
    this.hear();
  }
  stop(): void {
    this.off();
    clearTimeout(this.timer);
    this.page.setCursor(null);
  }

  /** What the others are drawing. */
  get drawing(): Ink[] {
    const now = Date.now();
    for (const [id, s] of this.strokes) if (this.has(id) || s.until < now) this.strokes.delete(id);
    return [...this.strokes.values()].map((s) => s.ink);
  }

  tell(sign: Partial<Sign>): void {
    this.mine = { ...this.mine, ...sign };
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      const said = this.mine.at || this.mine.stroke ? writeSign(this.mine) : null;
      // One after the other, as sealing takes a moment.
      this.sending = this.sending.then(async () => {
        const project = sealer.projectOf(this.id);
        const key = project && sealer.keyOf(project);
        if (project && !key) return;
        this.page.setCursor(said && key ? await sealText(key, project!, said) : said);
      }).catch(console.error);
    }, SEND_MS);
  }

  async read(cursor: string): Promise<Sign | null> {
    const project = sealer.projectOf(this.id);
    if (!project) return readSign(cursor);
    const key = sealer.keyOf(project);
    return key ? openWhole(key, project, cursor, '').then(readSign, () => null) : null;
  }

  private hear(): void {
    const here = new Set<number>();
    for (const { id, cursor } of this.page.others) {
      here.add(id);
      if (this.heard.get(id) === (cursor ?? '')) continue;
      this.heard.set(id, cursor ?? '');
      void (cursor ? this.read(cursor) : Promise.resolve(null)).then((sign) => this.heard.get(id) === (cursor ?? '') && this.take(id, sign));
    }
    for (const id of this.heard.keys()) {
      if (here.has(id)) continue;
      this.heard.delete(id);
      this.take(id, null);
    }
  }
  private take(person: number, sign: Sign | null): void {
    if (sign?.at) this.at.set(person, sign.at);
    else this.at.delete(person);
    const now = Date.now();
    for (const [id, s] of this.strokes) if (s.from === person && id !== sign?.stroke?.id && s.until === Infinity) s.until = now + STAYS_MS;
    if (sign?.stroke && !this.has(sign.stroke.id)) this.strokes.set(sign.stroke.id, { ink: sign.stroke.ink, from: person, until: Infinity });
    this.changed();
    // One that never came as a change, because it was refused or taken back.
    if (this.strokes.size) setTimeout(this.changed, STAYS_MS + 50);
  }
}
