import { existsSync, readdirSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { DbCtx } from './db.js';
import type { ImageStore } from './imageStore.js';
import type { Live } from './live.js';
import { toUpload } from './restore.js';

/** What is left to do once a backup is in place. */

/** Sends its pictures and files to the bucket. Each goes from the folder when it is there, so a start that was cut off goes on. */
export async function uploadRestored(database: string, store: ImageStore): Promise<void> {
  const root = toUpload(database);
  if (store.kind !== 'bucket' || !existsSync(root)) return;
  for (const e of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const path = join(e.parentPath, e.name);
    const key = path.slice(root.length + 1).replaceAll('\\', '/');
    const mime = key.endsWith('.webp') ? 'image/webp' : key.endsWith('.png') ? 'image/png' : 'application/octet-stream';
    await store.put(key, await readFile(path), mime);
    await rm(path);
  }
  await rm(root, { recursive: true, force: true });
}

/** The live server still has the texts from before. It starts over from what the backup says. */
export async function forgetLive(ctx: DbCtx, live: Live): Promise<void> {
  const ids = ['note', 'task', 'milestone', 'release'].flatMap((t) => ctx.sqlite.prepare(`SELECT id FROM "${t}"`).pluck().all() as string[]);
  for (;;) {
    const hold = await live.hold([], 60_000);
    if (hold.ok()) return hold.release(true, ids);
    hold.release(false);
    await new Promise((done) => setTimeout(done, 250));
  }
}
