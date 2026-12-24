import { useState } from 'react';
import { copy } from '../copy.js';
import { tx } from '../../shared/i18n/index.js';
import './settings.css';

/** What the settings and the admin panel are built from. */

export const message = (e: unknown, otherwise: string): string => (e instanceof Error ? e.message : otherwise);
/** One setting: what it is on the left, the control on the right. */
export function Row({ icon, label, hint, children }: { icon?: React.ReactNode; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <div>
        <b>
          {icon}
          {label}
        </b>
        {hint && <p>{hint}</p>}
      </div>
      <div className="set-ctl">{children}</div>
    </div>
  );
}

/** Something to copy, such as a command or a link. */
export function Code({ lang, code }: { lang: string; code: string }) {
  const [said, setSaid] = useState<string | null>(null);
  const press = (): void => {
    void copy(code)
      .then(() => tx('dialogs.copied'), () => tx('code.copyFailed'))
      .then((s) => {
        setSaid(s);
        setTimeout(() => setSaid(null), 1500);
      });
  };
  return (
    <figure className="set-code">
      <figcaption>
        <span>{lang}</span>
        <button type="button" className="btn tiny" aria-live="polite" onClick={press}>
          {said ?? tx('settings.copy')}
        </button>
      </figcaption>
      <pre>{code}</pre>
    </figure>
  );
}
