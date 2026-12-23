import type { AiKind } from '@shared/ai.js';

/** A service one can choose by its name. The list is made by `scripts/ai-services.mjs`. */
export type Service = { id: string; name: string; kind: AiKind; baseUrl: string; models: string[] };

/** Large, so only when somebody opens the dialog. */
export const loadServices = (): Promise<Service[]> => import('./aiServices.json').then((m) => m.default as Service[]);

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
