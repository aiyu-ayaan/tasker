import { useState } from 'react';
import { withSubProjects } from '@shared/projectMode.js';
import { readableCopy } from '../encryption.js';
import { FILE } from '../file.js';
import { useStore } from '../store.js';
import { Modal } from './dialogs.js';
import { tx } from '../../shared/i18n/index.js';

const message = (e: unknown): string => (e instanceof Error ? e.message : tx('sealing.failed'));

/** Encryption of a project and those in it. Only its owner gets here. */
export function EncryptionDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const projects = useStore((s) => s.boot?.projects) ?? [];
  const project = projects.find((p) => p.id === id);
  const setEncryption = useStore((s) => s.setEncryption);
  const filesLeft = useStore((s) => s.filesLeft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!project) return null;
  const on = project.sealed;
  const all = withSubProjects(projects, id);

  const turn = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await setEncryption(id, !on);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const download = async (): Promise<void> => {
    setError(null);
    try {
      const href = URL.createObjectURL(await readableCopy(all));
      Object.assign(document.createElement('a'), { href, download: `${project.name.replace(/[^\p{L}\p{N} _-]/gu, '') || 'tasker'}.json` }).click();
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
    } catch (e) {
      setError(message(e));
    }
  };

  return (
    <Modal title={tx('sealing.title', project.name)} sub={tx(on ? 'sealing.isOn' : 'sealing.isOff')} onClose={onClose}>
      <ul className="enc-facts">
        {(on ? (['sealing.factOff', 'sealing.factOffline'] as const) : (['sealing.factServer', 'sealing.factOpens', 'sealing.factVisible', 'sealing.factOffline'] as const)).map((k) => (
          <li key={k}>{tx(k)}</li>
        ))}
        {all.length > 1 && <li>{tx('sealing.factSubProjects')}</li>}
      </ul>
      {filesLeft > 0 && <p role="status">{tx(on ? 'sealing.filesClosing' : 'sealing.filesOpening', filesLeft)}</p>}
      {!window.isSecureContext && <p>{tx('sealing.needsHttps')}</p>}
      {error && (
        <p className="login-err" role="alert">
          {error}
        </p>
      )}
      <p className="pf-hint">{tx('sealing.downloadHint')}</p>
      <p className="enc-row">
        <button className="btn" disabled={busy} onClick={() => void download()}>
          {tx('sealing.download')}
        </button>
        <button className={on ? 'btn' : 'btn primary'} disabled={busy || !window.isSecureContext} onClick={() => void turn()}>
          {tx(busy ? 'sealing.working' : on ? 'sealing.turnOff' : 'sealing.turnOn')}
        </button>
      </p>
    </Modal>
  );
}

/** Where a project does not open: over plain http, or because the server has lost its key. */
export function LockedNote() {
  const { locked, scope, boot } = useStore();
  const here = FILE ? withSubProjects(boot?.projects ?? [], scope) : [scope];
  if (!locked.some((p) => here.includes(p))) return null;
  return (
    <section className="enc-locked" aria-label={tx('sealing.locked')}>
      <p>{tx(window.isSecureContext ? 'sealing.lockedHint' : 'sealing.needsHttps')}</p>
    </section>
  );
}
