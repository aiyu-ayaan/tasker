import { useEffect, useState } from 'react';
import { api, type Settings } from '../api.js';
import { message } from '../ui/setParts.js';
import { tx } from '../../shared/i18n/index.js';
import type { Say } from './Admin.js';

/** Limits and folders for the pictures of everybody. */
export function Images({ say }: { say: Say }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  useEffect(() => {
    void api.settings().then(setSettings, (e: unknown) => say(message(e, tx('settings.loadFailed'))));
  }, [say]);
  if (!settings) return null;

  const setImageLimits = (patch: Partial<Settings>): Promise<void> =>
    api.putSettings(patch).then(
      (next) => {
        setSettings(next);
        say(tx('settings.saved'));
      },
      (e: unknown) => say(message(e, tx('dialogs.savingFailed'))),
    );
  return (
    <div className="admin-grid">
      <section className="admin-card">
        <label className="field pf-vel">
          <span>{tx('dialogs.sizePerImage')}</span>
          <input
            type="number"
            min={50}
            max={5000}
            step={50}
            defaultValue={settings.imageMaxKb}
            key={`kb${settings.imageMaxKb}`}
            onBlur={(e) => Number(e.target.value) !== settings.imageMaxKb && void setImageLimits({ imageMaxKb: Number(e.target.value) })}
          />
        </label>
        <label className="field pf-vel">
          <span>{tx('dialogs.longerEdge')}</span>
          <input
            type="number"
            min={400}
            max={8000}
            step={160}
            defaultValue={settings.imageMaxEdge}
            key={`px${settings.imageMaxEdge}`}
            onBlur={(e) => Number(e.target.value) !== settings.imageMaxEdge && void setImageLimits({ imageMaxEdge: Number(e.target.value) })}
          />
        </label>
        <p className="pf-hint">
          {tx('dialogs.kilobytesAndPixelsUploadedImages')}
        </p>
      </section>
      <section className="admin-card">
        <label className="field pf-folder">
          <span>{tx('dialogs.folderForTheDesignBook')}</span>
          <input
            type="text"
            maxLength={120}
            defaultValue={settings.designImageFolder}
            key={`gdd${settings.designImageFolder}`}
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (!name) e.target.value = settings.designImageFolder;
              else if (name !== settings.designImageFolder) void setImageLimits({ designImageFolder: name });
            }}
          />
        </label>
        <p className="pf-hint">
          {tx('dialogs.imagesUploadedInTheDesign')}
        </p>
      </section>
      <section className="admin-card">
        <label className="field pf-folder">
          <span>{tx('dialogs.folderForCoverImages')}</span>
          <input
            type="text"
            maxLength={120}
            defaultValue={settings.coverImageFolder}
            key={`cover${settings.coverImageFolder}`}
            onBlur={(e) => {
              const name = e.target.value.trim();
              if (!name) e.target.value = settings.coverImageFolder;
              else if (name !== settings.coverImageFolder) void setImageLimits({ coverImageFolder: name });
            }}
          />
        </label>
        <p className="pf-hint">{tx('dialogs.coverImagesDraggedOrPasted')}</p>
      </section>
    </div>
  );
}
