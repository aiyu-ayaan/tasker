import { useEffect, useState, type FormEvent } from 'react';
import { createAccountKey, enterAccountKey, loadKeys, recoveryKey, type KeyState } from '../keyring.js';
import { readableCopy } from '../encryption.js';
import { FILE } from '../file.js';
import { useStore } from '../store.js';
import { Modal } from './dialogs.js';
import { tx } from '../../shared/i18n/index.js';

const message = (e: unknown): string => (e instanceof Error ? e.message : tx('sealing.failed'));

/** The person's own key: made once, entered on every other device, shown again where it is known. */
export function RecoveryKey({ onState }: { onState?: (state: KeyState) => void }) {
  const me = useStore((s) => s.me);
  const [state, setState] = useState<KeyState | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);

  const now = (next: KeyState): void => {
    setState(next);
    onState?.(next);
  };
  const run = async (what: () => Promise<void>): Promise<void> => {
    setError(null);
    try {
      await what();
    } catch (e) {
      setError(message(e));
    }
  };
  useEffect(() => void (me && window.isSecureContext && run(async () => now(await loadKeys(me)))), [me]);
  if (!me) return null;
  if (!window.isSecureContext) return <p className="enc-key">{tx('sealing.needsHttps')}</p>;

  const enter = (e: FormEvent): void => {
    e.preventDefault();
    void run(async () => {
      if (!(await enterAccountKey(me, typed))) return setError(tx('sealing.wrongKey'));
      setTyped('');
      now('ready');
      // Pictures that could not be opened are asked for again only by a new page.
      location.reload();
    });
  };

  return (
    <div className="enc-key">
      {shown ? (
        <>
          <p>{tx('sealing.writeDown')}</p>
          <code>{shown}</code>
          <p className="enc-row">
            <button className="btn" onClick={() => void run(() => navigator.clipboard.writeText(shown))}>
              {tx('sealing.copyKey')}
            </button>
            <button
              className="btn primary"
              onClick={() => {
                setShown(null);
                now('ready');
              }}
            >
              {tx('sealing.storedKey')}
            </button>
          </p>
        </>
      ) : state === 'none' ? (
        <>
          <p>{tx('sealing.noneHint')}</p>
          <button className="btn" onClick={() => void run(async () => setShown(await createAccountKey(me)))}>
            {tx('sealing.createKey')}
          </button>
        </>
      ) : state === 'locked' ? (
        <form onSubmit={enter}>
          <label className="field">
            <span>{tx('sealing.enterKey')}</span>
            <input value={typed} autoComplete="off" spellCheck={false} placeholder="XXXX-XXXX-XXXX-…" onChange={(e) => setTyped(e.target.value)} />
          </label>
          <button className="btn" disabled={!typed.trim()}>
            {tx('sealing.unlock')}
          </button>
        </form>
      ) : (
        state && (
          <button className="btn" onClick={() => void run(async () => setShown(await recoveryKey(me)))}>
            {tx('sealing.showKey')}
          </button>
        )
      )}
      {error && (
        <p className="login-err" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Encryption of one project. Only its owner gets here. */
export function EncryptionDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const project = useStore((s) => s.boot?.projects.find((p) => p.id === id));
  const setEncryption = useStore((s) => s.setEncryption);
  const filesLeft = useStore((s) => s.filesLeft);
  const [keys, setKeys] = useState<KeyState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!project) return null;
  const on = project.sealed;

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
      const href = URL.createObjectURL(await readableCopy(id));
      Object.assign(document.createElement('a'), { href, download: `${project.name.replace(/[^\p{L}\p{N} _-]/gu, '') || 'tasker'}.json` }).click();
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
    } catch (e) {
      setError(message(e));
    }
  };

  return (
    <Modal title={tx('sealing.title', project.name)} sub={tx(on ? 'sealing.isOn' : 'sealing.isOff')} onClose={onClose}>
      <ul className="enc-facts">
        {(on ? (['sealing.factShare', 'sealing.factOff', 'sealing.factOffline'] as const) : (['sealing.factServer', 'sealing.factVisible', 'sealing.factLost', 'sealing.factShare', 'sealing.factOffline'] as const)).map((k) => (
          <li key={k}>{tx(k)}</li>
        ))}
      </ul>
      {filesLeft > 0 && <p role="status">{tx(on ? 'sealing.filesClosing' : 'sealing.filesOpening', filesLeft)}</p>}
      <h3>{tx('sealing.recoveryKey')}</h3>
      <RecoveryKey onState={setKeys} />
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
        <button className={on ? 'btn' : 'btn primary'} disabled={busy || keys !== 'ready'} onClick={() => void turn()}>
          {tx(busy ? 'sealing.working' : on ? 'sealing.turnOff' : 'sealing.turnOn')}
        </button>
      </p>
    </Modal>
  );
}

/** In place of what one cannot read yet: how to get the key. Only where the locked project itself is open, not over a list that merely contains it. */
export function LockedNote() {
  const { locked, scope, me } = useStore();
  if (!locked.some((p) => p === scope || !!FILE)) return null;
  return (
    <section className="enc-locked" aria-label={tx('sealing.locked')}>
      <p>{tx(!window.isSecureContext ? 'sealing.needsHttps' : me ? 'sealing.lockedHint' : 'sealing.lockedGuest')}</p>
      {me && window.isSecureContext && <RecoveryKey />}
    </section>
  );
}
