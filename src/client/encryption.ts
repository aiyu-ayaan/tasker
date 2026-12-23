import { tx } from '@shared/i18n/index.js';
import { importKey, newKey, openText } from '@shared/sealed.js';
import type { TextKind } from '@shared/sealedFields.js';
import { api } from './api.js';
import { reseal } from './crossing.js';
import { wrapFor } from './keyring.js';
import { sealer } from './sealer.js';

/** What the server put together from sealed texts and words of its own. Everything in it has to open. */
async function openParts(s: string): Promise<string> {
  const locked = '\0';
  const plain = await openText(s, (p) => sealer.need(p), { locked, removed: tx('images.imageWasDeleted') });
  if (plain.includes(locked)) throw new Error(tx('sealing.needsKey'));
  return plain;
}

/**
 * Turns encryption of a project on or off. This device seals or opens every stored text, and the
 * server swaps them all at once, or none. `raw` is the new key; without one it is turned off.
 */
async function turn(user: string, project: string, raw: ReturnType<typeof newKey> | null): Promise<void> {
  const seal = raw && { project, key: await importKey(raw) };
  const wrapped = raw && (await wrapFor(user, project, raw));
  if (!raw) sealer.need(project);
  const { hold, texts } = await api.texts([project], []);
  const turned = (kind: TextKind, value: string | number, label: boolean): Promise<string | number> =>
    kind === 'trash' && !seal ? openParts(String(value)) : reseal(value, label, seal);
  const swapped = [];
  for (const { kind, id, was, texts: slots } of texts) swapped.push({ kind, id, was, texts: await Promise.all(slots.map((x) => turned(kind, x.value, x.label))) });
  await api.putEncryption(project, { hold, key: wrapped, texts: swapped });
  if (seal) sealer.turnedOn(project, seal.key);
}

export const encrypt = (user: string, project: string): Promise<void> => turn(user, project, newKey());
export const decrypt = (user: string, project: string): Promise<void> => turn(user, project, null);
