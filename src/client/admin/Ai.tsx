import { useCallback, useEffect, useState } from 'react';
import type { AiAdmin, AiProvider } from '@shared/ai.js';
import { api } from '../api.js';
import { message, Row } from '../ui/setParts.js';
import { tx } from '../../shared/i18n/index.js';
import type { Say } from './Admin.js';
import { AiGroups, AiPeople } from './AiGroups.js';
import { PriceTag } from './AiModels.js';
import { AiUsage } from './AiUsage.js';
import { AiService } from './AiService.js';
import { loadServices, serviceOf, type Service } from './aiServices.js';

/** Carries out a change and answers with everything as it is then, or `null` if it failed. */
export type Act = (what: () => Promise<AiAdmin>, said?: string) => Promise<AiAdmin | null>;

/** Where the answers come from, and who may ask how often. Until it is switched on nobody sees any of it. */
export function Ai({ say, alone = false }: { say: Say; alone?: boolean }) {
  const [ai, setAi] = useState<AiAdmin | null>(null);
  const act = useCallback<Act>(
    (what, said = tx('settings.saved')) =>
      what().then(
        (next) => {
          setAi(next);
          if (said) say(said);
          return next;
        },
        (e: unknown) => {
          say(message(e, tx('dialogs.savingFailed')));
          return null;
        },
      ),
    [say],
  );
  useEffect(() => void act(api.ai, ''), [act]);
  if (!ai) return null;

  return (
    <>
      <Row label={tx(alone ? 'settings.aiAloneOn' : 'admin.aiOn')} hint={tx(ai.on && !ai.providers.some((p) => p.on) ? 'admin.aiNeedsProvider' : 'admin.aiOnHint')}>
        <Switch label={tx(alone ? 'settings.aiAloneOn' : 'admin.aiOn')} on={ai.on} set={(on) => void act(() => api.setAi(on))} />
      </Row>
      <Providers all={ai.providers} act={act} />
      {!alone && <AiGroups ai={ai} act={act} />}
      {!alone && <AiPeople ai={ai} act={act} />}
      <AiUsage stamp={ai} />
    </>
  );
}

export function Switch({ label, on, set }: { label: string; on: boolean; set: (on: boolean) => void }) {
  return <input type="checkbox" role="switch" className="set-switch" aria-label={label} checked={on} onChange={(e) => set(e.target.checked)} />;
}

const OWN = { anthropic: 'Anthropic', google: 'Google', gateway: 'Vercel AI Gateway' };
const whereIs = (p: AiProvider): string => (p.baseUrl ? new URL(p.baseUrl).host : p.kind === 'openai' ? '' : OWN[p.kind]);

/** The providers in the order in which they are asked. */
function Providers({ all, act }: { all: AiProvider[]; act: Act }) {
  const [open, setOpen] = useState<AiProvider | 'new' | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [services, setServices] = useState<Service[]>([]);
  useEffect(() => void loadServices().then(setServices), []);
  const modelOf = (p: AiProvider) => serviceOf(services, p)?.models.find((m) => m.id === p.model);
  const [tests, setTests] = useState<Record<string, { ok: boolean | null; text: string }>>({});

  const move = (id: string, to: number): void => {
    const ids = all.map((p) => p.id);
    const from = ids.indexOf(id);
    if (from < 0 || from === to) return;
    ids.splice(to, 0, ...ids.splice(from, 1));
    void act(() => api.orderAiProviders(ids), '');
  };
  const end = (): void => {
    setDragged(null);
    setOver(null);
  };
  const test = async (id: string): Promise<void> => {
    const say = (ok: boolean | null, text: string): void => setTests((t) => ({ ...t, [id]: { ok, text } }));
    say(null, tx('admin.aiTesting'));
    const r = await api.testAiProvider(id).catch((e: unknown) => ({ ok: false, text: message(e, '') }));
    say(r.ok, tx(r.ok ? 'admin.aiWorks' : /^(429|503|529):/.test(r.text) ? 'admin.aiBusy' : 'admin.aiDoesNot', r.text));
    void act(api.ai, '');
  };

  return (
    <section className="ai-card">
      <header>
        <div>
          <h3>{tx('admin.aiProviders')}</h3>
          <p>{tx(all.length > 1 ? 'admin.aiPriorityHint' : 'admin.aiProvidersHint')}</p>
        </div>
        <button type="button" className="btn primary" onClick={() => setOpen('new')}>
          {tx('admin.aiAddProvider')}
        </button>
      </header>
      {!all.length && <p className="ai-none">{tx('admin.aiNoProvider')}</p>}
      <ol>
        {all.map((p, i) => {
          const said = tests[p.id];
          return (
            <li
              key={p.id}
              draggable={all.length > 1}
              className={`ai-provider${p.on ? '' : ' off'}${dragged && over === i ? ' over' : ''}`}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = 'move';
                // Firefox drags nothing without data.
                e.dataTransfer.setData('text/plain', p.name);
                setDragged(p.id);
              }}
              onDragOver={(e) => {
                if (!dragged) return;
                e.preventDefault();
                setOver(i);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragged) move(dragged, i);
                end();
              }}
              onDragEnd={end}
            >
              <span className="ai-grip" aria-hidden="true">
                {all.length > 1 && '⠿'}
              </span>
              <span className="ai-place">{i + 1}</span>
              <div className="ai-what">
                <b>{p.name}</b> <PriceTag m={modelOf(p) ?? { id: p.model, price: null }} />
                <small>
                  {p.model} ({whereIs(p)})
                </small>
              </div>
              <div className="ai-do">
                {all.length > 1 && (
                  <>
                    <button type="button" className="btn tiny ghost" disabled={i === 0} aria-label={tx('admin.aiUp', p.name)} onClick={() => move(p.id, i - 1)}>
                      ↑
                    </button>
                    <button type="button" className="btn tiny ghost" disabled={i === all.length - 1} aria-label={tx('admin.aiDown', p.name)} onClick={() => move(p.id, i + 1)}>
                      ↓
                    </button>
                  </>
                )}
                <button type="button" className="btn tiny" disabled={said?.ok === null} onClick={() => void test(p.id)}>
                  {tx('admin.aiTest')}
                </button>
                <button type="button" className="btn tiny" aria-label={tx('admin.aiEditOf', p.name)} onClick={() => setOpen(p)}>
                  {tx('admin.aiEdit')}
                </button>
                <Switch label={tx('admin.aiUse', p.name)} on={p.on} set={(on) => void act(() => api.changeAiProvider(p.id, { on }))} />
              </div>
              {said ? (
                <p role="status" className={said.ok === false ? 'bad' : said.ok ? 'ok' : undefined}>
                  {said.text}
                </p>
              ) : (
                p.error && (
                  <p className="bad">
                    {tx('admin.aiError', p.errorAt ? new Date(p.errorAt).toLocaleString() : '', p.error)}
                  </p>
                )
              )}
            </li>
          );
        })}
      </ol>
      {open && (
        <AiService
          p={open === 'new' ? null : open}
          act={act}
          onClose={() => setOpen(null)}
          onSaved={(id) => {
            setOpen(null);
            // Whether the key and the model are right shows at once.
            void test(id);
          }}
        />
      )}
    </section>
  );
}

/** Asks again in place: a dialog of the browser would stop the page. */
export function Remove({ onYes }: { onYes: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <button type="button" className="btn ghost ai-remove" onClick={() => (sure ? onYes() : setSure(true))} onBlur={() => setSure(false)}>
      {tx(sure ? 'admin.aiSure' : 'settings.remove')}
    </button>
  );
}
