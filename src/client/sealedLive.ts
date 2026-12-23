import type { Doc } from 'yjs';
import { openBytes, openWhole, sealBytes, sealText, type Bytes, type Key } from '@shared/sealed.js';
import { tx } from '@shared/i18n/index.js';
import type { Together } from './liveText.js';

/** What a live document of an encrypted project needs besides the connection. */
export type Sealing = {
  project: string;
  seal: (data: Bytes) => Promise<Bytes>;
  open: (data: Bytes) => Promise<Bytes>;
  sealText: (s: string) => Promise<string>;
  /** Throws instead of giving something that must not be stored. */
  openText: (s: string) => Promise<string>;
  together: (doc: Doc, base: string | null, now: string) => Promise<Together>;
};

export const sealingOf = (key: Key, project: string, id: string): Sealing => ({
  project,
  seal: (data) => sealBytes(key, `live.${id}`, data),
  open: (data) => openBytes(key, `live.${id}`, data),
  sealText: (s) => sealText(key, project, s),
  openText: (s) => openWhole(key, project, s, tx('images.imageWasDeleted')),
  // Loaded when needed: it brings the whole editor along.
  together: async (...args) => (await import('./liveText.js')).bringTogether(...args),
});
