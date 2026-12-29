import { useEffect, useState } from 'react';
import file from '../../shared/licences/licences.json?url';
import { tx } from '../../shared/i18n/index.js';
import { useBackClose } from '../back.js';

type Library = { name: string; version: string; licence: string; url: string; texts: number[] };
/** Written by `scripts/licences.mjs`. */
type Licences = { tasker: string; app: Library[]; live: Library[]; android: Library[]; texts: string[] };

/** What Tasker is made of. The list is large, so it is only fetched here. */
export function Licences({ onBack }: { onBack: () => void }) {
  const [all, setAll] = useState<Licences | null>(null);
  const [failed, setFailed] = useState(false);
  useBackClose(onBack);
  useEffect(() => {
    void fetch(file)
      .then((r) => (r.ok ? (r.json() as Promise<Licences>) : Promise.reject(new Error(String(r.status)))))
      .then(setAll, () => setFailed(true));
  }, []);

  return (
    <div className="set-lic">
      <button className="btn ghost tiny" autoFocus onClick={onBack}>
        <span className="flip-rtl" aria-hidden="true">←</span> {tx('settings.about')}
      </button>
      <h3>{tx('about.libraries')}</h3>
      <p className="muted">{tx('about.librariesLead')}</p>
      {failed && <p role="alert">{tx('app.partMissing')}</p>}
      {!all && !failed && <p role="status">{tx('app.loading')}</p>}
      {all && (
        <>
          <Entry name="Tasker" note={tx('about.originalHint')} licence="MIT" url="https://github.com/tomate-salat" texts={[all.tasker]} />
          {(['app', 'live', 'android'] as const).map((part) => (
            <section key={part}>
              <h4>{tx(`about.libraries.${part}`)}</h4>
              {all[part].map((l) => (
                <Entry key={`${l.name} ${l.version}`} name={l.name} note={l.version} licence={l.licence} url={l.url} texts={l.texts.map((i) => all.texts[i]!)} />
              ))}
            </section>
          ))}
        </>
      )}
    </div>
  );
}

function Entry({ name, note, licence, url, texts }: { name: string; note: string; licence: string; url: string; texts: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <b>{name}</b> <span className="muted">{note}</span> <span className="muted">{licence}</span>
      </summary>
      {open && (
        <>
          <a href={url} target="_blank" rel="noreferrer">
            {url}
          </a>
          {texts.length ? texts.map((t) => <pre key={t}>{t}</pre>) : <p className="muted">{tx('about.noLicenceText')}</p>}
        </>
      )}
    </details>
  );
}
