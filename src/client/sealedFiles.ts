import { tx } from '@shared/i18n/index.js';
import { bytesSealedFor, openFile, openText, sealedHash, sealFile, sealText, type Bytes, type Key } from '@shared/sealed.js';
import type { StrayFile } from '@shared/sealedFields.js';
import { sealer } from './sealer.js';

/**
 * Pictures and files of encrypted projects: sealed before they leave, opened for the service
 * worker (`public/sw.js`), and given the right key when their project gets one, loses it, or a
 * move copied them.
 */

const bytesOf = async (b: Blob): Promise<Bytes> => new Uint8Array(await b.arrayBuffer());

/** The parts of an upload, sealed if the project is encrypted. `null`: it is not, they can go as they are. */
export async function sealUpload(project: string | null, name: string, ...blobs: Blob[]): Promise<{ name: string; hash: string; blobs: Blob[] } | null> {
  if (!project || !sealer.isSealed(project)) return null;
  const key = sealer.need(project);
  const plain = await Promise.all(blobs.map(bytesOf));
  return {
    name: await sealText(key, project, name),
    hash: await sealedHash(key, project, plain[0] as Bytes),
    blobs: await Promise.all(plain.map(async (b, i) => new Blob([await sealFile(key, project, b)], { type: (blobs[i] as Blob).type }))),
  };
}

/** Sealed bytes as they were before; `null` without the key. */
export async function openBytesOf(data: Bytes): Promise<Bytes | null> {
  const project = bytesSealedFor(data);
  if (!project) return data;
  const key = sealer.keyOf(project);
  return key ? openFile(key, project, data).catch(() => null) : null;
}

/** Answers the service worker. */
async function onAsked(e: MessageEvent): Promise<void> {
  const { open, name } = e.data as { open?: ArrayBuffer; name?: string };
  if (!open) return;
  const bytes = await openBytesOf(new Uint8Array(open)).catch(() => null);
  const plain = await openText(name ?? '', (p) => sealer.keyOf(p), { locked: tx('sealing.locked'), removed: '' });
  if (bytes) e.ports[0]?.postMessage({ bytes: bytes.buffer, name: plain }, [bytes.buffer]);
  else e.ports[0]?.postMessage(null);
}

let started: Promise<void> | null = null;
/** Before pictures of an encrypted project are shown. Without a service worker they stay closed, all else works. */
export const startOpening = (): Promise<void> =>
  (started ??= (async () => {
    const worker = navigator.serviceWorker as ServiceWorkerContainer | undefined;
    if (!worker) return;
    worker.addEventListener('message', (e) => void onAsked(e));
    worker.startMessages();
    await worker.register('/sw.js');
    const { active } = await worker.ready;
    if (worker.controller) return;
    const controlled = new Promise((r) => worker.addEventListener('controllerchange', r, { once: true }));
    active?.postMessage('claim');
    await Promise.race([controlled, new Promise((r) => setTimeout(r, 3000))]);
  })().catch(console.error));

/** Keeps the app itself in the browser, so that it opens without a connection. */
export async function keepApp(): Promise<void> {
  await startOpening();
  const keep = performance.getEntriesByType('resource').map((r) => r.name).filter((url) => url.startsWith(`${location.origin}/`) && !url.includes('/api/'));
  navigator.serviceWorker?.controller?.postMessage({ keep: keep.filter((url) => /\/(assets\/.+|splash\.css|favicon\.svg)$/.test(url)) });
}

/** What `fix` needs of the server. */
type Io = { get: (url: string) => Promise<Blob>; put: (path: string, form: FormData) => Promise<unknown> };

async function fix(io: Io, f: StrayFile): Promise<void> {
  const raw = `${f.url}?raw=1`;
  const stored = await Promise.all((f.kind === 'image' ? [raw, `${raw}&v=klein`] : [raw]).map(async (url) => ({ blob: await io.get(url) })));
  const plain = await Promise.all(stored.map(async ({ blob }) => openBytesOf(await bytesOf(blob))));
  // Without the key it was sealed with, somebody else has to do it. Its name would be lost, too.
  if (plain.some((b) => !b) || f.name === tx('sealing.locked')) return;
  const project = sealer.isSealed(f.projectId) ? f.projectId : null;
  const key = project ? (sealer.need(project) as Key) : null;
  const form = new FormData();
  for (const [i, b] of (plain as Bytes[]).entries()) {
    const data = key && project ? await sealFile(key, project, b) : b;
    // The stored one is about to go.
    const again = key && project ? await openFile(key, project, data) : b;
    if (again.length !== b.length || again.some((x, n) => x !== b[n])) throw new Error(tx('sealing.changedMeanwhile'));
    form.append(i ? 'small' : 'file', new Blob([data], { type: stored[i]?.blob.type ?? '' }), 'x');
  }
  form.append('name', key && project ? await sealText(key, project, f.name) : f.name);
  if (key && project && f.kind === 'image') form.append('hash', await sealedHash(key, project, plain[0] as Bytes));
  await io.put(`/api/encryption/files/${f.kind}/${f.id}`, form);
}

let running = false;
/** One after the other; what does not work is tried again the next time. `left` hears how many there still are. */
export async function fixFiles(io: Io, files: StrayFile[], left: (n: number) => void): Promise<void> {
  if (running || !files.length) return;
  running = true;
  try {
    for (const [i, f] of files.entries()) {
      left(files.length - i);
      if (!sealer.isSealed(f.projectId) || sealer.keyOf(f.projectId)) await fix(io, f).catch((e: unknown) => console.error(`${f.kind} ${f.id}:`, e));
    }
  } finally {
    running = false;
    left(0);
  }
}
