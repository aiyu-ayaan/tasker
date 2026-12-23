import { importKey, newKey, openWhole, readKey, showKey, toBase64Url, fromBase64Url, unwrapKey, wrapKey, type Bytes, type Key } from '@shared/sealed.js';
import { tx } from '@shared/i18n/index.js';
import { api, ApiError, type StoredKeys } from './api.js';
import { sealer } from './sealer.js';

/**
 * The keys of a person on this device. The account key opens the keys of the projects, which the
 * server keeps wrapped. It never leaves the device; the person has it written down.
 */

/** `none`: never set up. `locked`: set up, but this device does not have the key. */
export type KeyState = 'none' | 'locked' | 'ready';

const storeKey = (user: string): string => `tasker.accountKey.${user}`;

/** Tells whether a key is the right one without telling anything about it. */
async function proofOf(account: Key): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', account.mac, new TextEncoder().encode('account'))));
}

function rawOf(user: string): Bytes | null {
  const saved = localStorage.getItem(storeKey(user));
  return saved ? fromBase64Url(saved) : null;
}

/* A link carries the keys behind `#`, which browsers do not send to the server. */

/** Of keys that came with a link and opened something. */
const LINK = 'tasker.linkKey.';
/** Of keys that have yet to show that they are the right ones. */
const NEW = 'tasker.newKey.';
const linkKeys = (): string[] =>
  Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) as string).flatMap((k) => (k.startsWith(LINK) ? k.slice(LINK.length) : []));

/** Takes the keys out of the address, so that they do not stay in the history. Whether there were any. */
export function takeLinkKeys(): boolean {
  const given = /^#key=([\w.,-]+)$/.exec(location.hash)?.[1];
  if (!given) return false;
  for (const one of given.split(',')) {
    const [project, key] = one.split('.');
    if (project && key) sessionStorage.setItem(NEW + project, key);
  }
  history.replaceState(history.state, '', location.pathname + location.search);
  return true;
}

/** What a link to these projects needs behind it. Without the key of one, that one stays closed for whoever gets the link. */
export async function linkWith(user: string | null, projects: string[]): Promise<string> {
  const now = user ? await api.keys() : null;
  const account = user && now && (await accountOf(user, now));
  const keys = await Promise.all(
    projects.map(async (p) => {
      const wrapped = now?.keys[p];
      const key = account && wrapped ? toBase64Url(await unwrapKey(account, p, wrapped)) : localStorage.getItem(LINK + p);
      return key ? [`${p}.${key}`] : [];
    }),
  );
  return keys.flat().length ? `#key=${keys.flat().join()}` : '';
}

/** Brings the keys for what just came and is still closed. `body`: the texts as they came. */
export async function unlock(user: string | null, body: unknown): Promise<void> {
  const raw = JSON.stringify(body);
  for (const project of sealer.locked) {
    const sample = new RegExp(`tsk1\\.${project}\\.[\\w-]{38,}\\{[^{}]*\\}`).exec(raw)?.[0];
    for (const saved of [sessionStorage.getItem(NEW + project), localStorage.getItem(LINK + project)]) {
      if (!saved || !sample) continue;
      try {
        const key = await importKey(fromBase64Url(saved));
        await openWhole(key, project, sample, '');
        sealer.setKey(project, key);
        localStorage.setItem(LINK + project, saved);
        break;
      } catch {
        // Of another project or time, or cut off when it was copied.
      }
    }
    sessionStorage.removeItem(NEW + project);
  }
  if (user) await loadKeys(user);
}

/** The account key if this device has the one the server knows. */
async function accountOf(user: string, now: StoredKeys): Promise<Key | null> {
  const raw = rawOf(user);
  if (!raw || !now.proof) return null;
  const account = await importKey(raw);
  return (await proofOf(account)) === now.proof ? account : null;
}

/** Brings the keys of all projects from the server. */
export async function loadKeys(user: string): Promise<KeyState> {
  const now = await api.keys();
  if (!now.proof) return 'none';
  const account = await accountOf(user, now);
  if (!account) return 'locked';
  for (const [project, wrapped] of Object.entries(now.keys)) {
    if (sealer.keyOf(project)) continue;
    try {
      sealer.setKey(project, await importKey(await unwrapKey(account, project, wrapped)));
    } catch (e) {
      // This one stays closed, the others open.
      console.error(`Key of ${project}:`, e);
    }
  }
  // Keys that came with a link before this account had one of its own.
  for (const project of linkKeys()) {
    try {
      if (!now.keys[project]) await keepProjectKey(user, project, fromBase64Url(localStorage.getItem(LINK + project) as string));
      localStorage.removeItem(LINK + project);
    } catch {
      // Not shared with the account, only opened by its link: the key stays on this device.
    }
  }
  return 'ready';
}

/** The first time: makes the account key. The person has to write down what comes back. */
export async function createAccountKey(user: string): Promise<string> {
  const raw = newKey();
  await api.putKeys(null, await proofOf(await importKey(raw)), {});
  localStorage.setItem(storeKey(user), toBase64Url(raw));
  return showKey(raw);
}

/** To write it down again; `null` if this device does not have it. */
export async function recoveryKey(user: string): Promise<string | null> {
  const raw = rawOf(user);
  return raw && showKey(raw);
}

/** On another device: `false` if it is mistyped or belongs to another account. */
export async function enterAccountKey(user: string, shown: string): Promise<boolean> {
  const raw = await readKey(shown);
  if (!raw || (await proofOf(await importKey(raw))) !== (await api.keys()).proof) return false;
  localStorage.setItem(storeKey(user), toBase64Url(raw));
  await loadKeys(user);
  return true;
}

/** Keeps the key of a project, new or received with a link, for all devices of this person. */
export async function keepProjectKey(user: string, project: string, raw: Bytes): Promise<void> {
  const { proof, wrapped } = await wrapFor(user, project, raw);
  await api.putProjectKey(project, proof, wrapped);
  sealer.setKey(project, await importKey(raw));
}

/** The key of a project as the server may keep it for this person. */
export async function wrapFor(user: string, project: string, raw: Bytes): Promise<{ proof: string; wrapped: string }> {
  const now = await api.keys();
  const account = await accountOf(user, now);
  if (!account || !now.proof) throw new ApiError(tx('sealing.enterKeyFirst'), 409);
  return { proof: now.proof, wrapped: await wrapKey(account, project, raw) };
}
