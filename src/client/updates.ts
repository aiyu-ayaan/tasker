import { useCallback, useEffect, useState } from 'react';
import { version } from '../../package.json';
import { CHANNELS, channelOf, pick, RELEASES, type Channel, type Offer } from '../shared/updates.mjs';

export type Info = { version: string; channel: Channel; auto: boolean; skipped: string | null };
type Patch = Partial<Pick<Info, 'auto' | 'channel' | 'skipped'>>;
type Updater = {
  info: () => Promise<Info | null>;
  check: () => Promise<Offer | null>;
  set: (patch: Patch) => Promise<Info | null>;
  /** Only the desktop client can install; a browser cannot update a server. */
  install?: () => Promise<string>;
  onProgress?: (listen: (fraction: number | null) => void) => () => void;
};

const desktop = (window as { desktop?: { updates?: Updater } }).desktop?.updates;

const STORED = 'tasker.updates';
const stored = (): Patch => {
  try {
    return JSON.parse(localStorage.getItem(STORED) ?? '{}') as Patch;
  } catch {
    return {};
  }
};
const own = (): Info => {
  const s = stored();
  return { version, channel: s.channel && CHANNELS.includes(s.channel) ? s.channel : channelOf(version), auto: s.auto !== false, skipped: s.skipped ?? null };
};

/** The server's own version against the releases. */
const web: Updater = {
  info: async () => own(),
  check: async () => {
    const res = await fetch(RELEASES, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`GitHub: HTTP ${res.status}`);
    return pick(await res.json(), version, own().channel, null);
  },
  set: async (patch) => {
    localStorage.setItem(STORED, JSON.stringify({ ...stored(), ...patch }));
    return own();
  },
};

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function useUpdates() {
  const [updater, setUpdater] = useState<Updater>(desktop ?? web);
  const [info, setInfo] = useState<Info | null>(null);
  /** `undefined`: not asked yet. */
  const [offer, setOffer] = useState<Offer | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void updater.info().then((i) => {
      // A desktop build that cannot update itself still shows the server's news.
      if (i) setInfo(i);
      else setUpdater(web);
    }, () => setUpdater(web));
    return updater.onProgress?.(setProgress);
  }, [updater]);

  const check = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      setOffer(await updater.check());
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }, [updater]);

  const set = useCallback(
    async (patch: Patch) => {
      const next = await updater.set(patch);
      if (next) setInfo(next);
      // What was on offer came from the old channel.
      if (patch.channel) setOffer(undefined);
    },
    [updater],
  );

  const install = updater.install && (async () => setError((await updater.install?.()) ?? ''));

  return { info, offer, busy: busy || progress !== null, progress, error, check, set, install };
}
