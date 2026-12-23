import { eq } from 'drizzle-orm';
import { settings } from '../../db/schema.js';
import type { GraphLayout } from '../shared/api.js';
import { FONTS, type Settings } from '../shared/model.js';
import type { DbCtx } from './db.js';

export type { Settings };

/**
 * Schlüssel-Wert-Tabelle. Theme, Schrift und Tempo gehören dem Nutzer und
 * stehen unter `user.<id>.…`; die Bildgrenzen und Ordnernamen gelten für alle.
 *
 * Die Datenbank wird übergeben, nicht importiert – sonst hängen Tests und
 * Routen an der Datenbank der Anwendung statt an ihrer eigenen.
 */
export function getSetting(ctx: DbCtx, key: string): string | null {
  const row = ctx.db.select().from(settings).where(eq(settings.key, key)).get();
  return row?.value ?? null;
}

export function setSetting(ctx: DbCtx, key: string, value: string): void {
  ctx.db
    .insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value, updatedAt: new Date().toISOString() },
    })
    .run();
}

const DEFAULTS: Settings = {
  velocity: 8,
  theme: 'system',
  font: FONTS[0],
  imageMaxKb: 500,
  imageMaxEdge: 2560,
  designImageFolder: 'GDD',
  coverImageFolder: 'Cardimages',
  headingTitles: true,
};

/** Ordnername ohne Ränder; leer oder zu lang fällt auf die Vorgabe zurück. */
const folderName = (raw: string | null | undefined, fallback: string): string => {
  const name = (raw ?? '').trim();
  return name && name.length <= 120 ? name : fallback;
};

/** Zahl aus der Tabelle, mit Grenzen – Unsinn in der Zeile fällt auf die Vorgabe zurück. */
const num = (ctx: DbCtx, key: string, fallback: number, min: number, max: number): number => {
  const n = Number(getSetting(ctx, key) ?? fallback);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};

/** Settings for the whole server; only the administrator changes them. */
export const SERVER_SETTINGS = ['imageMaxKb', 'imageMaxEdge', 'designImageFolder', 'coverImageFolder'] as const;

const own = (userId: string, key: string): string => `user.${userId}.${key}`;

export function getSettings(ctx: DbCtx, userId: string): Settings {
  const theme = (getSetting(ctx, own(userId, 'ui.theme')) ?? DEFAULTS.theme) as Settings['theme'];
  return {
    velocity: num(ctx, own(userId, 'ui.velocity'), DEFAULTS.velocity, 1, 200),
    theme: ['system', 'light', 'dark'].includes(theme) ? theme : DEFAULTS.theme,
    font: FONTS.find((f) => f === getSetting(ctx, own(userId, 'ui.font'))) ?? DEFAULTS.font,
    imageMaxKb: num(ctx, 'bild.maxKb', DEFAULTS.imageMaxKb, 50, 5000),
    imageMaxEdge: num(ctx, 'bild.maxKante', DEFAULTS.imageMaxEdge, 400, 8000),
    designImageFolder: folderName(getSetting(ctx, 'bild.ordnerDesign'), DEFAULTS.designImageFolder),
    coverImageFolder: folderName(getSetting(ctx, 'bild.ordnerTitelbild'), DEFAULTS.coverImageFolder),
    headingTitles: getSetting(ctx, own(userId, 'ui.headingTitles')) !== 'false',
  };
}

export function putSettings(ctx: DbCtx, userId: string, patch: Partial<Settings>): Settings {
  if (patch.velocity !== undefined) {
    setSetting(ctx, own(userId, 'ui.velocity'), String(Math.min(200, Math.max(1, Math.round(patch.velocity)))));
  }
  if (patch.theme !== undefined) setSetting(ctx, own(userId, 'ui.theme'), patch.theme);
  if (patch.font !== undefined) setSetting(ctx, own(userId, 'ui.font'), patch.font);
  if (patch.headingTitles !== undefined) setSetting(ctx, own(userId, 'ui.headingTitles'), String(patch.headingTitles));
  if (patch.imageMaxKb !== undefined) {
    setSetting(ctx, 'bild.maxKb', String(Math.min(5000, Math.max(50, Math.round(patch.imageMaxKb)))));
  }
  if (patch.imageMaxEdge !== undefined) {
    setSetting(
      ctx,
      'bild.maxKante',
      String(Math.min(8000, Math.max(400, Math.round(patch.imageMaxEdge)))),
    );
  }
  if (patch.designImageFolder !== undefined) {
    setSetting(ctx, 'bild.ordnerDesign', folderName(patch.designImageFolder, DEFAULTS.designImageFolder));
  }
  if (patch.coverImageFolder !== undefined) {
    setSetting(ctx, 'bild.ordnerTitelbild', folderName(patch.coverImageFolder, DEFAULTS.coverImageFolder));
  }
  return getSettings(ctx, userId);
}

/**
 * Das Abhängigkeits-Board liegt je Ausgangspunkt (Task oder Milestone) als
 * eine Zeile hier – nur Positionen.
 */
export function getGraph(ctx: DbCtx, id: string): GraphLayout {
  try {
    const raw = JSON.parse(getSetting(ctx, `graph.${id}`) ?? '') as GraphLayout;
    return raw && typeof raw.nodes === 'object' ? raw : { nodes: {} };
  } catch {
    return { nodes: {} };
  }
}

export function putGraph(ctx: DbCtx, id: string, layout: GraphLayout): void {
  setSetting(ctx, `graph.${id}`, JSON.stringify(layout));
}
