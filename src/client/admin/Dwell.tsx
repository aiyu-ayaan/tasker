import { useEffect, useState } from 'react';
import type { DwellAdmin } from '@shared/dwell.js';
import { api } from '../api.js';
import { message, Row } from '../ui/setParts.js';
import { tx } from '../../shared/i18n/index.js';
import type { Say } from './Admin.js';

/** Where usage data and feedback of this server go: a Dwell server of the administrator's own. */
export function Dwell({ say }: { say: Say }) {
  const [now, setNow] = useState<DwellAdmin | null>(null);
  useEffect(() => void api.dwellAdmin().then(setNow, (e: unknown) => say(message(e, tx('settings.loadFailed')))), [say]);
  if (!now) return null;
  const save = (patch: Parameters<typeof api.setDwell>[0]): void =>
    void api.setDwell(patch).then(
      (d) => {
        setNow(d);
        say(tx('settings.saved'));
      },
      (e: unknown) => say(message(e, tx('dialogs.savingFailed'))),
    );
  const ready = !!now.url && !!now.appKey;
  return (
    <>
      <p className="pf-hint">
        {tx('admin.dwellAbout')}{' '}
        <a href="https://github.com/aiyu-ayaan/Dwell" target="_blank" rel="noreferrer">
          {tx('admin.dwellWhat')}
        </a>
      </p>
      <form
        className="set-provider"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const signKey = String(f.get('sign'));
          save({ url: String(f.get('url')), appKey: String(f.get('app')), ...(signKey ? { signKey } : {}) });
          (e.currentTarget.elements.namedItem('sign') as HTMLInputElement).value = '';
        }}
      >
        <label className="field">
          <span>{tx('admin.dwellAddress')}</span>
          <input key={now.url} name="url" type="url" autoComplete="off" placeholder="https://dwell.example.com" defaultValue={now.url} />
        </label>
        <label className="field">
          <span>{tx('admin.dwellAppKey')}</span>
          <input key={now.appKey} name="app" autoComplete="off" placeholder="app_…" defaultValue={now.appKey} />
        </label>
        <label className="field">
          <span>{tx('admin.dwellSignKey')}</span>
          <input name="sign" type="password" autoComplete="new-password" placeholder={now.hasSignKey ? tx('settings.secretKept') : ''} />
        </label>
        <p className="pf-hint">{tx('admin.dwellSignKeyHint')}</p>
        <button className="btn primary">{tx('settings.save')}</button>{' '}
        {now.hasSignKey && (
          <button type="button" className="btn ghost" onClick={() => save({ signKey: null })}>
            {tx('admin.dwellForgetKey')}
          </button>
        )}
      </form>
      {(['analytics', 'feedback'] as const).map((what) => (
        <Row key={what} label={tx(`admin.dwell.${what}`)} hint={tx(`admin.dwell.${what}Hint`)}>
          <input type="checkbox" role="switch" className="set-switch" aria-label={tx(`admin.dwell.${what}`)} disabled={!ready} checked={ready && now[what]} onChange={(e) => save({ [what]: e.target.checked })} />
        </Row>
      ))}
    </>
  );
}
