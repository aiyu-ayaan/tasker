import type { AiKind, AiModel } from '@shared/ai.js';

/** A service one can choose by its name. The list is made by `scripts/ai-services.mjs`. */
export type Service = { id: string; name: string; kind: AiKind; baseUrl: string; models: AiModel[] };

/** Large, so only when somebody opens the dialog. */
export const loadServices = (): Promise<Service[]> =>
  import('./aiServices.json').then((m) =>
    (m.default as (Omit<Service, 'models'> & { models: [string, number?, number?][] })[]).map((s) => ({
      ...s,
      models: s.models.map(([id, a, b]) => ({ id, price: a === undefined || b === undefined ? null : [a, b] })),
    })),
  );

export const isFree = (m: AiModel): boolean => /:free$/.test(m.id) || (!!m.price && !m.price[0] && !m.price[1]);

/** They have a free plan, but which models are in it depends on the account. */
export const FREE_PLAN = new Set(['google', 'groq']);

/** What the service has now, with the prices it does not say itself. The order is that of the list here, newest first; what is missing there comes after it. */
export function withPrices(live: AiModel[], known: AiModel[]): AiModel[] {
  const at = new Map(known.map((m, i) => [m.id, i]));
  return live
    .map((m) => ({ id: m.id, price: m.price ?? known[at.get(m.id) ?? -1]?.price ?? null }))
    .sort((a, b) => (at.get(a.id) ?? known.length) - (at.get(b.id) ?? known.length) || a.id.localeCompare(b.id));
}

/** What the person has to put into the address, such as the name of their account. */
export const hasGap = (url: string): boolean => /[${}]/.test(url);

/** `null`: a service that is not in the list. */
export const serviceOf = (all: Service[], p: { kind: AiKind; baseUrl: string }): Service | null => all.find((s) => s.kind === p.kind && s.baseUrl === p.baseUrl.replace(/\/+$/, '')) ?? null;

export function searchServices(all: Service[], query: string): Service[] {
  const q = query.trim().toLowerCase();
  const at = (s: Service): number => s.name.toLowerCase().indexOf(q);
  if (!q) return all;
  const found = all.filter((s) => at(s) >= 0 || s.id.includes(q) || s.baseUrl.includes(q));
  return found.sort((a, b) => Number(at(b) === 0) - Number(at(a) === 0));
}
