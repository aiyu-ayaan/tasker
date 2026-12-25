import { constants, mkdirSync, readdirSync, statSync } from 'node:fs';
import { access, open, readFile, rm, writeFile, copyFile, mkdir } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { Readable } from 'node:stream';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import type { DbCtx } from './db.js';

/**
 * Wo die Bytes der Bilder liegen. In Betrieb ist das ein Bucket (Railway, über
 * die S3-Schnittstelle), lokal und in den Tests ein Ordner neben der Datenbank.
 * Beide kennen nur Schlüssel und Bytes – was ein Schlüssel bedeutet, weiß
 * images.ts.
 */
export type ImageStore = {
  readonly kind: 'bucket' | 'ordner';
  /** Where the folder is; a bucket has none. */
  readonly folder?: string;
  put(key: string, bytes: Buffer, mime: string): Promise<void>;
  /** `null`, wenn es den Schlüssel nicht gibt. */
  get(key: string): Promise<Buffer | null>;
  /** For large files, whole or in part (`end` included). `null` as with `get`. */
  stream(key: string, range?: { start: number; end: number }): Promise<ReadableStream | null>;
  copy(from: string, to: string): Promise<void>;
  /** Fehlt der Schlüssel schon, ist das kein Fehler. */
  delete(key: string): Promise<void>;
  /** Alle Schlüssel unter einem Präfix, mit dem Zeitpunkt der letzten Änderung. */
  list(prefix: string): Promise<{ key: string; modified: Date }[]>;
  /** Throws if the store cannot be reached. One request at most, whatever it holds. */
  check(signal: AbortSignal): Promise<void>;
};

/* ---------------------------------------------------------------- Bucket */

/** Die Variablen, die Railway beim Verbinden des Buckets setzt (Stil „AWS SDK (Generic)“). */
export function bucketConfig(env = process.env): {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
} | null {
  const endpoint = env['AWS_ENDPOINT_URL'];
  const bucket = env['AWS_S3_BUCKET_NAME'];
  const accessKeyId = env['AWS_ACCESS_KEY_ID'];
  const secretAccessKey = env['AWS_SECRET_ACCESS_KEY'];
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return {
    endpoint,
    bucket,
    region: env['AWS_DEFAULT_REGION'] || env['AWS_REGION'] || 'auto',
    accessKeyId,
    secretAccessKey,
  };
}

const missing = (e: unknown): boolean =>
  e instanceof NoSuchKey ||
  (e instanceof S3ServiceException && (e.name === 'NotFound' || e.$metadata.httpStatusCode === 404));

export function bucketStore(cfg: NonNullable<ReturnType<typeof bucketConfig>>): ImageStore {
  const s3 = new S3Client({
    endpoint: cfg.endpoint,
    region: cfg.region,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    forcePathStyle: process.env['AWS_S3_FORCE_PATH_STYLE'] === 'true',
  });
  const Bucket = cfg.bucket;

  return {
    kind: 'bucket',
    async put(key, bytes, mime) {
      await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: bytes, ContentType: mime }));
    },
    async get(key) {
      try {
        const res = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
        if (!res.Body) return null;
        return Buffer.from(await res.Body.transformToByteArray());
      } catch (e) {
        if (missing(e)) return null;
        throw e;
      }
    },
    async stream(key, range) {
      try {
        const Range = range && `bytes=${range.start}-${range.end}`;
        const res = await s3.send(new GetObjectCommand({ Bucket, Key: key, Range }));
        return res.Body?.transformToWebStream() ?? null;
      } catch (e) {
        if (missing(e)) return null;
        throw e;
      }
    },
    async copy(from, to) {
      await s3.send(
        new CopyObjectCommand({ Bucket, Key: to, CopySource: `${Bucket}/${encodeURIComponent(from).replace(/%2F/g, '/')}` }),
      );
    },
    async delete(key) {
      try {
        await s3.send(new DeleteObjectCommand({ Bucket, Key: key }));
      } catch (e) {
        if (!missing(e)) throw e;
      }
    },
    async list(prefix) {
      const out: { key: string; modified: Date }[] = [];
      let token: string | undefined;
      do {
        const res = await s3.send(
          new ListObjectsV2Command({ Bucket, Prefix: prefix, ContinuationToken: token }),
        );
        for (const o of res.Contents ?? []) {
          if (o.Key) out.push({ key: o.Key, modified: o.LastModified ?? new Date(0) });
        }
        token = res.IsTruncated ? res.NextContinuationToken : undefined;
      } while (token);
      return out;
    },
    async check(signal) {
      await s3.send(new ListObjectsV2Command({ Bucket, MaxKeys: 1 }), { abortSignal: signal });
    },
  };
}

/* ---------------------------------------------------------------- Ordner */

/** Dieselbe Ablage als Ordner – Schlüssel sind relative Pfade darin. */
export function folderStore(root: string): ImageStore {
  const at = (key: string): string => join(root, ...key.split('/'));
  const absent = (e: unknown): boolean => (e as NodeJS.ErrnoException).code === 'ENOENT';

  return {
    kind: 'ordner',
    folder: root,
    async put(key, bytes) {
      await mkdir(dirname(at(key)), { recursive: true });
      await writeFile(at(key), bytes);
    },
    async get(key) {
      try {
        return await readFile(at(key));
      } catch (e) {
        if (absent(e)) return null;
        throw e;
      }
    },
    async stream(key, range) {
      try {
        const file = await open(at(key));
        return Readable.toWeb(file.createReadStream(range)) as ReadableStream;
      } catch (e) {
        if (absent(e)) return null;
        throw e;
      }
    },
    async copy(from, to) {
      await mkdir(dirname(at(to)), { recursive: true });
      await copyFile(at(from), at(to));
    },
    async delete(key) {
      await rm(at(key), { force: true });
    },
    async list(prefix) {
      const out: { key: string; modified: Date }[] = [];
      const walk = (dir: string): void => {
        let names: string[];
        try {
          names = readdirSync(dir);
        } catch (e) {
          if (absent(e)) return;
          throw e;
        }
        for (const name of names) {
          const path = join(dir, name);
          const st = statSync(path);
          if (st.isDirectory()) walk(path);
          else out.push({ key: relative(root, path).split(sep).join('/'), modified: st.mtime });
        }
      };
      mkdirSync(root, { recursive: true });
      walk(root);
      return out.filter((o) => o.key.startsWith(prefix));
    },
    async check() {
      await mkdir(root, { recursive: true });
      await access(root, constants.R_OK | constants.W_OK);
    },
  };
}

/* ------------------------------------------------------------- Zuordnung */

const stores = new WeakMap<DbCtx, ImageStore>();

/**
 * Die Ablage zu einer Datenbank. Mit Bucket-Variablen ist es der Bucket, sonst
 * ein Ordner `bilder` neben der Datenbankdatei – so bekommt jeder Test mit
 * seiner eigenen Datenbank auch seine eigene Ablage.
 */
export function imageStore(ctx: DbCtx): ImageStore {
  let store = stores.get(ctx);
  if (!store) {
    const cfg = bucketConfig();
    store = cfg ? bucketStore(cfg) : folderStore(join(dirname(ctx.sqlite.name), 'bilder'));
    stores.set(ctx, store);
  }
  return store;
}

/** Für Tests: eine bestimmte Ablage vorgeben. */
export function useImageStore(ctx: DbCtx, store: ImageStore): void {
  stores.set(ctx, store);
}
