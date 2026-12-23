import { useEffect, useRef, useState } from 'react';
import { CHANNELS, type Offer } from '../../shared/updates.mjs';
import { tx } from '../../shared/i18n/index.js';
import { useBackClose } from '../back.js';
import { useUpdates } from '../updates.js';
import { markdownHtml } from './markdown.js';
import { Code, Row } from './setParts.js';

const COMMAND = 'docker compose pull && docker compose up -d';

type Updates = ReturnType<typeof useUpdates>;

/** What a new version brings and how to get it. */
function News({ offer, progress, error, install }: { offer: Offer } & Pick<Updates, 'progress' | 'error' | 'install'>) {
  return (
    <>
      {offer.notes && <div className="up-notes" dangerouslySetInnerHTML={{ __html: markdownHtml(offer.notes) }} />}
      {progress !== null && <progress className="up-progress" value={progress} aria-label={tx('update.downloading')} />}
      {error && <p role="alert">{error}</p>}
      {!install && (
        <>
          <p className="pf-hint">{tx('update.serverHint')}</p>
          <Code lang="bash" code={COMMAND} />
        </>
      )}
    </>
  );
}

/** The part of the settings about new versions. */
export function UpdateSettings() {
  const u = useUpdates();
  const { info, offer, check } = u;
  // Asked again when the channel changes; with the switch off, only on the button.
  useEffect(() => {
    if (info?.auto) void check();
  }, [info?.auto, info?.channel, check]);
  if (!info) return null;
  return (
    <>
      <h3>{tx('update.title')}</h3>
      <Row label={tx('update.auto')} hint={tx('update.autoHint')}>
        <input type="checkbox" role="switch" className="set-switch" aria-label={tx('update.auto')} checked={info.auto} onChange={(e) => void u.set({ auto: e.target.checked })} />
      </Row>
      <Row label={tx('update.channel')} hint={tx('update.channelHint')}>
        <div className="seg" role="radiogroup" aria-label={tx('update.channel')}>
          {CHANNELS.map((c) => (
            <button key={c} role="radio" aria-checked={info.channel === c} className={info.channel === c ? 'on' : ''} disabled={u.busy} onClick={() => void u.set({ channel: c })}>
              {tx(`update.channel.${c}`)}
            </button>
          ))}
        </div>
      </Row>
      <Row
        label={offer ? tx('update.available', offer.version) : offer === null ? tx('update.upToDate') : tx('update.notChecked')}
        hint={tx(u.install ? 'update.youHaveApp' : 'update.youHaveServer', info.version)}
      >
        {offer && u.install ? (
          <button className="btn primary" disabled={u.busy} onClick={() => void u.install?.()}>
            {tx('update.install')}
          </button>
        ) : (
          <button className="btn" disabled={u.busy} onClick={() => void check()}>
            {tx('update.check')}
          </button>
        )}
      </Row>
      {offer ? <News {...u} offer={offer} /> : u.error && <p role="alert">{u.error}</p>}
    </>
  );
}

/** Offers a new version once at start; "Later" is remembered for that version. A server's only to who can update it. */
export function UpdatePrompt({ admin }: { admin: boolean }) {
  const u = useUpdates();
  const { info, offer, check } = u;
  const [closed, setClosed] = useState(false);
  const asked = useRef(false);
  const wanted = !!info?.auto && (admin || !!u.install);
  useEffect(() => {
    if (!wanted || asked.current) return;
    asked.current = true;
    void check();
  }, [wanted, check]);
  if (closed || !offer || !info || offer.version === info.skipped || !wanted) return null;
  const later = (): void => {
    void u.set({ skipped: offer.version });
    setClosed(true);
  };
  return <Offered later={later} u={u} offer={offer} />;
}

function Offered({ offer, u, later }: { offer: Offer; u: Updates; later: () => void }) {
  useBackClose(later);
  const title = tx('update.available', offer.version);
  return (
    <div className="help">
      <div className="help-card" role="alertdialog" aria-modal="true" aria-label={title} onKeyDown={(e) => e.key === 'Escape' && later()}>
        <h2>{title}</h2>
        <p className="muted">{tx(u.install ? 'update.youHaveApp' : 'update.youHaveServer', u.info?.version)}</p>
        <News {...u} offer={offer} />
        <div className="up-actions">
          <button className="btn ghost" disabled={u.progress !== null} onClick={later}>
            {tx('update.later')}
          </button>
          {u.install && (
            <button className="btn primary" autoFocus disabled={u.busy} onClick={() => void u.install?.()}>
              {tx('update.install')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
