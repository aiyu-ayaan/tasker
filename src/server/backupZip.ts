import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, stat, type FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { ZipReader, ZipWriter, configure, Reader, type FileEntry } from '@zip.js/zip.js';
import { z } from 'zod';
import { tx } from '../shared/i18n/index.js';

/**
 * The archive of a backup: an ordinary zip file, encrypted with AES-256, so that 7-Zip and others
 * open it with `BACKUP_KEY` too. `manifest.json` stands at the end and has the SHA-256 of all else.
 */
configure({ useWebWorkers: false });

export const DB = 'tasker.db';
export const KEYS = 'server.key';
export const FILES = 'files/';
const MANIFEST = 'manifest.json';

const manifest = z.object({
  format: z.literal(1),
  version: z.string(),
  at: z.string(),
  parts: z.record(z.string(), z.object({ size: z.number(), sha256: z.string() })),
});
export type Manifest = z.infer<typeof manifest>;

/** Its message is for the administrator. */
export class BackupError extends Error {}

export const backupKey = (): string | null => {
  const key = process.env['BACKUP_KEY'];
  return key && key.length >= 16 ? key : null;
};
export const keyTooShort = (): boolean => !!process.env['BACKUP_KEY'] && !backupKey();
/** The key, or an error that says what is wrong with it. */
export const needKey = (): string => {
  const key = backupKey();
  if (!key) throw new BackupError(tx(keyTooShort() ? 'backup.shortKey' : 'backup.noKey'));
  return key;
};

/** Passes everything on and counts and hashes it. */
function measured(from: ReadableStream<Uint8Array>): { stream: ReadableStream<Uint8Array>; result: () => { size: number; sha256: string } } {
  const hash = createHash('sha256');
  let size = 0;
  return {
    stream: from.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, c) {
          hash.update(chunk);
          size += chunk.byteLength;
          c.enqueue(chunk);
        },
      }),
    ),
    result: () => ({ size, sha256: hash.digest('hex') }),
  };
}

export type Part = { name: string; read: () => Promise<ReadableStream<Uint8Array> | null>; /** Pictures are packed already. */ packed?: boolean };
export const fromFile = (path: string) => async (): Promise<ReadableStream<Uint8Array>> => Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>;
export const fromText = (text: string) => async (): Promise<ReadableStream<Uint8Array>> => new Blob([text]).stream();

export async function writeArchive(path: string, key: string, about: { version: string; at: string }, parts: AsyncIterable<Part> | Iterable<Part>): Promise<Manifest> {
  const zip = new ZipWriter(Writable.toWeb(createWriteStream(path, { mode: 0o600 })) as WritableStream, { password: key, encryptionStrength: 3 });
  const m: Manifest = { format: 1, ...about, parts: {} };
  for await (const p of parts) {
    const stream = await p.read();
    // Deleted since the database was copied, so nothing in the backup needs it.
    if (!stream) continue;
    const { stream: through, result } = measured(stream);
    await zip.add(p.name, through, { level: p.packed ? 0 : 6 });
    m.parts[p.name] = result();
  }
  await zip.add(MANIFEST, new Blob([JSON.stringify(m)]).stream());
  await zip.close();
  return m;
}

class FileReader extends Reader<FileHandle> {
  constructor(private file: FileHandle) {
    super(file);
  }
  override async init(): Promise<void> {
    await super.init?.();
    this.size = (await this.file.stat()).size;
  }
  override async readUint8Array(offset: number, length: number): Promise<Uint8Array> {
    const bytes = new Uint8Array(Math.min(length, this.size - offset));
    let done = 0;
    while (done < bytes.length) {
      const { bytesRead } = await this.file.read(bytes, done, bytes.length - done, offset + done);
      if (!bytesRead) break;
      done += bytesRead;
    }
    return bytes.subarray(0, done);
  }
}

const safeName = (name: string): boolean =>
  name === DB || name === KEYS || (name.startsWith(FILES) && /^[\w.\-/]+$/.test(name) && name.split('/').every((s) => s !== '' && s !== '.' && s !== '..'));

/**
 * Reads the whole archive and compares everything with the manifest. With `into`, it is also
 * unpacked there. Throws a `BackupError` if anything at all is not as it was written.
 */
export async function readArchive(path: string, key: string, into?: string): Promise<Manifest> {
  const file = await open(path).catch(() => null);
  if (!file) throw new BackupError(tx('backup.damaged'));
  try {
    const zip = new ZipReader(new FileReader(file), { password: key, checkSignature: true });
    const entries = new Map<string, FileEntry>();
    for (const e of await zip.getEntries()) {
      if (e.directory || !e.encrypted || entries.has(e.filename)) throw new BackupError(tx('backup.damaged'));
      entries.set(e.filename, e);
    }
    const last = entries.get(MANIFEST);
    if (!last) throw new BackupError(tx('backup.damaged'));
    const chunks: Uint8Array[] = [];
    await last.getData(new WritableStream<Uint8Array>({ write: (c) => void chunks.push(c.slice()) }));
    const m = manifest.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    entries.delete(MANIFEST);
    const names = Object.keys(m.parts);
    if (!m.parts[DB] || names.length !== entries.size || !names.every((n) => entries.has(n) && safeName(n))) throw new BackupError(tx('backup.damaged'));

    for (const [name, e] of entries) {
      const to = into && join(into, ...name.split('/'));
      if (to) await mkdir(dirname(to), { recursive: true });
      const sink = to ? (Writable.toWeb(createWriteStream(to, { mode: 0o600 })) as WritableStream<Uint8Array>) : new WritableStream<Uint8Array>();
      const pass = new TransformStream<Uint8Array, Uint8Array>();
      const { stream, result } = measured(pass.readable);
      await Promise.all([e.getData(pass.writable), stream.pipeTo(sink)]);
      const got = result();
      const want = m.parts[name]!;
      if (got.size !== want.size || got.sha256 !== want.sha256) throw new BackupError(tx('backup.damaged'));
    }
    return m;
  } catch (e) {
    if (e instanceof BackupError || (e as NodeJS.ErrnoException).code === 'ENOSPC') throw e;
    // A wrong key and a changed byte look alike to whoever reads it.
    throw new BackupError(/password/i.test(String((e as Error).message)) ? tx('backup.wrongKey') : tx('backup.damaged'));
  } finally {
    await file.close();
  }
}

export const sizeOfFile = async (path: string): Promise<number> => (await stat(path)).size;
