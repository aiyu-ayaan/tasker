import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AiProvider } from '@shared/ai.js';
import { api } from '../api.js';
import { tx } from '../../shared/i18n/index.js';
import { Remove, type Act } from './Ai.js';
import { ModelField } from './AiModels.js';
import { FREE_PLAN, hasGap, loadServices, searchServices, serviceOf, type Service } from './aiServices.js';
import { Modal } from './Modal.js';

const OTHER: Service = { id: '', name: '', kind: 'openai', baseUrl: '', models: [] };

/** Adds a provider or changes one: first which service, then the key and the model. */
export function AiService({ p, act, onClose, onSaved }: { p: AiProvider | null; act: Act; onClose: () => void; onSaved: (id: string) => void }) {
  const [all, setAll] = useState<Service[] | null>(null);
  const [service, setService] = useState<Service | null>(p && { ...OTHER, kind: p.kind, baseUrl: p.baseUrl });
  const [picking, setPicking] = useState(!p);
  useEffect(() => {
    void loadServices().then((s) => {
      setAll(s);
      if (p) setService((now) => (now && !now.id ? (serviceOf(s, p) ?? now) : now));
    });
  }, [p]);

  return (
    <Modal title={picking ? tx('admin.aiChoose') : p ? p.name : service?.name || tx('admin.aiOther')} onClose={onClose}>
      {picking ? (
        <Pick
          all={all ?? []}
          onPick={(s) => {
            setService(s);
            setPicking(false);
          }}
        />
      ) : (
        <Details key={service?.id} p={p} service={service ?? OTHER} act={act} onOther={() => setPicking(true)} onSaved={onSaved} onRemoved={onClose} />
      )}
    </Modal>
  );
}

function Pick({ all, onPick }: { all: Service[]; onPick: (s: Service) => void }) {
  const [query, setQuery] = useState('');
  const found = searchServices(all, query);
  return (
    <div className="ai-pick">
      <input autoFocus type="search" value={query} aria-label={tx('admin.aiSearch')} placeholder={tx('admin.aiSearch')} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && query.trim() && found[0] && (e.preventDefault(), onPick(found[0]))} />
      <ul>
        {found.map((s) => (
          <li key={s.id}>
            <button type="button" onClick={() => onPick(s)}>
              <b>
                {s.name} {FREE_PLAN.has(s.id) && <span className="ai-free" title={tx('admin.aiFreePlan')}>{tx('admin.aiHasFreePlan')}</span>}
              </b>
              <small>{s.baseUrl.replace(/^https?:\/\//, '')}</small>
            </button>
          </li>
        ))}
      </ul>
      {!found.length && all.length > 0 && <p className="pf-hint">{tx('admin.aiNotFound')}</p>}
      <button type="button" className="btn" onClick={() => onPick(OTHER)}>
        {tx('admin.aiOther')}
      </button>
    </div>
  );
}

function Details({ p, service, act, onOther, onSaved, onRemoved }: { p: AiProvider | null; service: Service; act: Act; onOther: () => void; onSaved: (id: string) => void; onRemoved: () => void }) {
  // Another service was chosen for a provider there is: its address and model are those of the other one.
  const same = !!p && p.kind === service.kind && (!service.id || p.baseUrl.replace(/\/+$/, '') === service.baseUrl);
  const [name, setName] = useState(p?.name ?? service.name);
  const [baseUrl, setBaseUrl] = useState(same ? p.baseUrl : service.baseUrl);
  const [model, setModel] = useState(same ? p.model : '');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const address = useRef<HTMLInputElement>(null);
  const kept = same && p.hasKey && baseUrl.trim() === p.baseUrl;
  const local = /\/\/(localhost|127\.)/.test(baseUrl);
  useEffect(() => address.current?.setCustomValidity(hasGap(baseUrl) ? tx('admin.aiGap') : ''), [baseUrl]);

  const save = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    const body = { kind: service.kind, name: name.trim(), baseUrl: baseUrl.trim(), model: model.trim(), on: p?.on ?? true, ...(key.trim() ? { key: key.trim() } : {}) };
    const before = new Set((await act(api.ai, ''))?.providers.map((x) => x.id));
    const next = await act(() => (p ? api.changeAiProvider(p.id, body) : api.addAiProvider(body)));
    setBusy(false);
    const id = p?.id ?? next?.providers.find((x) => !before.has(x.id))?.id;
    if (next && id) onSaved(id);
  };

  return (
    <form onSubmit={(e) => void save(e)}>
      <label className="field">
        <span>{tx('admin.aiKey')}</span>
        <input autoFocus required={!!service.id && !local && !kept && baseUrl.trim() === service.baseUrl} type="password" autoComplete="new-password" value={key} placeholder={kept ? tx('settings.secretKept') : ''} onChange={(e) => setKey(e.target.value)} />
        {p?.hasKey && !kept ? <small>{tx('admin.aiKeyMoves')}</small> : local && <small>{tx('admin.aiNoKey')}</small>}
      </label>
      <ModelField
        value={model}
        set={setModel}
        known={service.models}
        from={{ kind: service.kind, baseUrl: baseUrl.trim(), key: key.trim(), ...(p ? { id: p.id } : {}) }}
        // Without a key only what needs none answers.
        ready={!hasGap(baseUrl) && (!!key.trim() || kept || local || service.id === 'openrouter' || service.id === 'nvidia')}
        service={service}
      />
      <label className="field">
        <span>{tx(service.kind === 'openai' ? 'admin.aiAddress' : 'admin.aiAddressOptional')}</span>
        <input ref={address} type={hasGap(baseUrl) ? 'text' : 'url'} required={service.kind === 'openai'} spellCheck={false} placeholder={service.kind === 'openai' ? 'https://example.com/v1' : ''} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
        {hasGap(baseUrl) ? <small>{tx('admin.aiGap')}</small> : local && <small>{tx('admin.aiLocal')}</small>}
      </label>
      <label className="field">
        <span>{tx('admin.aiName')}</span>
        <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <footer>
        {p && <Remove onYes={() => void act(() => api.removeAiProvider(p.id)).then((ok) => ok && onRemoved())} />}
        <button type="button" className="btn" onClick={onOther}>
          {tx('admin.aiOtherService')}
        </button>
        <button className="btn primary" disabled={busy}>
          {tx('admin.aiSaveTest')}
        </button>
      </footer>
    </form>
  );
}
