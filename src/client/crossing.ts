import { asText, asValue, type StoredText, type SwappedText } from '@shared/sealedFields.js';
import { openWhole, sealedFor, sealName, sealText, type Key } from '@shared/sealed.js';
import { tx } from '@shared/i18n/index.js';
import type { Mark } from '@shared/model.js';
import { api } from './api.js';
import { sealer } from './sealer.js';

/**
 * Moving between projects with different keys. The request brings all texts of what moves, sealed
 * for the project they go to. This happens where every request leaves, so nothing else has to know.
 */

type Fields = Record<string, unknown>;

/** What a request moves out of its project, and where to. Only if one of the two projects is encrypted. */
export function crossings(path: string, o: Fields): Map<string, string> {
  const out = new Map<string, string>();
  const at = (id: unknown, target: Fields): void => {
    const from = sealer.homeOf(id);
    const to = sealer.homeOf(target['parentId'] ?? target['milestoneId'] ?? target['groupId']) ?? target['projectId'];
    if (from && typeof to === 'string' && from !== to && (sealer.isSealed(from) || sealer.isSealed(to))) out.set(id as string, to);
  };
  const [, area, kind, id] = path.replace(/^\/api/, '').split('/');
  const action = o['action'] as Fields | undefined;
  if (area === 'move') at(o['id'], o);
  else if (area === 'bulk' && action?.['type'] === 'move') for (const i of o['items'] as Fields[]) at(i['id'], action['target'] as Fields);
  else if (area === 'steps') {
    for (const s of o['steps'] as Fields[]) {
      if (s['op'] === 'move') at(s['id'], s['target'] as Fields);
      else if (s['op'] === 'patch' && s['kind'] === 'milestone') at(s['id'], s['changes'] as Fields);
    }
  } else if (area === 'kind' && kind === 'milestone' && id && o['changes']) at(id, o['changes'] as Fields);
  return out;
}

/** The same text for another key, or readable without one. It is opened again and compared, because afterwards the old one is gone. */
export async function reseal(value: string | number, label: boolean, to: { project: string; key: Key } | null): Promise<string | number> {
  if (value === '') return value;
  const removed = tx('images.imageWasDeleted');
  const from = sealedFor(String(value));
  const plain = from ? asValue(await openWhole(sealer.need(from), from, String(value), removed)) : value;
  if (!to) return plain;
  const text = asText(plain);
  const sealed = await (label ? sealName : sealText)(to.key, to.project, text);
  if ((await openWhole(to.key, to.project, sealed, removed)) !== text) throw new Error(tx('sealing.changedMeanwhile'));
  return sealed;
}

/** What the request has to bring along. */
export async function bringTexts(moves: Map<string, string>): Promise<{ hold: string | null; texts: SwappedText[]; marks: Record<string, string> }> {
  // Before anything else: from the next request on nobody can write in these texts for a while.
  for (const [id, to] of moves) for (const p of [sealer.homeOf(id), to]) if (p && sealer.isSealed(p)) sealer.need(p);
  const { hold, texts, marks } = await api.texts([...moves.keys()], [...new Set(moves.values())]);
  const up = new Map(texts.map((t) => [t.id, t.up]));
  const goal = (t: StoredText): string => {
    for (let id: string | null | undefined = t.id; id; id = up.get(id)) {
      const to = moves.get(id);
      if (to) return to;
    }
    throw new Error(tx('sealing.changedMeanwhile'));
  };
  const keyFor = (project: string) => (sealer.isSealed(project) ? { project, key: sealer.need(project) } : null);
  const swapped = await Promise.all(
    texts.map(async (t) => ({ kind: t.kind, id: t.id, was: t.was, texts: await Promise.all(t.texts.map((x) => reseal(x.value, x.label, keyFor(goal(t))))) })),
  );
  // The server finds the same mark by its name, which it cannot read here.
  const same: Record<string, string> = {};
  for (const t of texts) {
    const mark = t.mark && marks.find((m) => m.id === t.mark);
    if (!mark || same[mark.id]) continue;
    const to = goal(t);
    const there = marks.find((m) => m.projectId === to && m.name.toLowerCase() === mark.name.toLowerCase());
    same[mark.id] = (there ?? (await api.create<Mark>('mark', { projectId: to, emoji: mark.emoji, name: mark.name }))).id;
  }
  return { hold, texts: swapped, marks: same };
}
