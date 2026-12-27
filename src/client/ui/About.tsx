import { useEffect, useRef } from 'react';
import { version, buildNumber } from '../../../package.json';
import { REPO } from '../../shared/updates.mjs';
import { tx } from '../../shared/i18n/index.js';
import { useStore } from '../store.js';
import { Licences } from './Licences.js';
import { Row } from './setParts.js';
import { UpdateSettings } from './Updates.js';

const SOURCE = `https://github.com/${REPO}`;

function Link({ label, hint, href }: { label: string; hint: string; href: string }) {
  return (
    <Row label={label} hint={hint}>
      <a className="btn" href={href} target="_blank" rel="noreferrer">
        {tx('settings.open')}
      </a>
    </Row>
  );
}

/** `licences`: whether their list is open instead. */
export function About({ licences, setLicences }: { licences: boolean; setLicences: (open: boolean) => void }) {
  const opener = useRef<HTMLButtonElement>(null);
  const read = useRef(false);
  const local = useStore((s) => s.local);
  useEffect(() => {
    if (read.current && !licences) opener.current?.focus();
    read.current = licences;
  }, [licences]);
  // About stays mounted behind the list: built anew, what is new would arrive late and push the button out of sight.
  return (
    <>
      {licences && <Licences onBack={() => setLicences(false)} />}
      <div hidden={licences}>
        <Row label={tx('settings.version')}>
          <span className="muted">{tx('about.versionBuild', version, buildNumber)}</span>
        </Row>
        {local && (
          <Row label={tx('about.edition')} hint={tx('about.singleUserHint')}>
            <span className="muted">{tx('about.singleUser')}</span>
          </Row>
        )}

        <UpdateSettings />

        <h3>{tx('about.developer')}</h3>
        <div className="set-dev">
          <img src="/developer.jpg" alt="" width={80} height={80} />
          <b>aiyu-ayaan</b>
          <p className="muted">{tx('about.developerNote')}</p>
        </div>
        <Link label="GitHub" hint="github.com/aiyu-ayaan" href="https://github.com/aiyu-ayaan" />
        <Link label={tx('about.portfolio')} hint="aiyu.co.in" href="https://aiyu.co.in" />

        <h3>{tx('about.openSource')}</h3>
        <Link label={tx('settings.source')} hint={`github.com/${REPO}`} href={SOURCE} />
        <Link label={tx('about.license')} hint={tx('about.licenseHint')} href={`${SOURCE}/blob/master/LICENSE`} />
        <Row label={tx('about.libraries')} hint={tx('about.librariesHint')}>
          <button ref={opener} className="btn" onClick={() => setLicences(true)}>
            {tx('settings.open')}
          </button>
        </Row>
        <Link label={tx('about.original')} hint={tx('about.originalHint')} href="https://github.com/tomate-salat" />
      </div>
    </>
  );
}
