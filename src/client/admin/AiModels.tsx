import { useEffect, useRef, useState } from 'react';
import type { AiKind, AiModel } from '@shared/ai.js';
import { api } from '../api.js';
import { message } from '../ui/setParts.js';
import { tx } from '../../shared/i18n/index.js';
import { isFree, withPrices, type Service } from './aiServices.js';

const dollars = (n: number): string => (n >= 100 ? n.toFixed(0) : String(Number(n.toPrecision(3))));

/** "Free" or the price; nothing if nobody says. */
export function PriceTag({ m }: { m: AiModel }) {
  if (isFree(m)) return <span className="ai-free">{tx('admin.aiFree')}</span>;
  if (!m.price) return null;
  return (
    <small className="ai-price" title={tx('admin.aiPriceHint')}>
      {tx('admin.aiPrice', dollars(m.price[0]), dollars(m.price[1]))}
    </small>
  );
}

/** They have a free plan, but do not say for which models. */
const FREE_PLAN = new Set(['google', 'groq']);
const SHOWN = 200;

/** The model, chosen from what the service has right now. One that is not in the list can be typed. */
export function ModelField({ value, set, known, from, ready, service }: { value: string; set: (id: string) => void; known: AiModel[]; from: { kind: AiKind; baseUrl: string; key: string; id?: string }; ready: boolean; service: Service }) {
  const [live, setLive] = useState<AiModel[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  /** What was typed; `null` after choosing, so that the list shows all again. */
  const [query, setQuery] = useState<string | null>(null);
  const [freeOnly, setFreeOnly] = useState(false);
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const { kind, baseUrl, key, id } = from;

  useEffect(() => {
    setLive(null);
    setFailed(null);
    setLoading(ready);
    if (!ready) return;
    let gone = false;
    // Not for every letter of the key.
    const wait = setTimeout(() => {
      void api
        .aiModels({ kind, baseUrl, ...(key ? { key } : {}), ...(id ? { id } : {}) })
        .then(
          (r) => !gone && setLive(r.models),
          (e: unknown) => !gone && setFailed(message(e, tx('ai.noModels'))),
        )
        .finally(() => !gone && setLoading(false));
    }, key ? 700 : 0);
    return () => {
      gone = true;
      clearTimeout(wait);
    };
  }, [ready, kind, baseUrl, key, id]);

  const all = live?.length ? withPrices(live, known) : known;
  const free = all.filter(isFree).length;
  const wanted = query?.trim().toLowerCase() ?? '';
  const found = all.filter((m) => (!freeOnly || isFree(m)) && m.id.toLowerCase().includes(wanted));
  const shown = found.slice(0, SHOWN);
  const pick = (m: AiModel): void => {
    set(m.id);
    setQuery(null);
    setAt(0);
  };
  const go = (to: number): void => {
    const next = Math.max(0, Math.min(shown.length - 1, to));
    setAt(next);
    list.current?.children[next]?.scrollIntoView({ block: 'nearest' });
  };

  return (
    <div className="field ai-models">
      <label htmlFor="ai-model">{tx('admin.aiModel')}</label>
      <input
        id="ai-model"
        required
        maxLength={200}
        spellCheck={false}
        autoComplete="off"
        role="combobox"
        aria-expanded={shown.length > 0}
        aria-controls="ai-model-list"
        aria-activedescendant={query !== null && shown[at] ? `ai-model-${at}` : undefined}
        value={value}
        onChange={(e) => {
          set(e.target.value);
          setQuery(e.target.value);
          setAt(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (query === null) setQuery('');
            go(query === null ? 0 : at + (e.key === 'ArrowDown' ? 1 : -1));
          } else if (e.key === 'Enter' && query !== null && shown[at] && shown[at].id !== value) {
            e.preventDefault();
            pick(shown[at]);
          }
        }}
      />
      <div className="ai-models-top">
        <small role="status">
          {loading ? tx('admin.aiModelsLoading') : failed ? (known.length ? tx('admin.aiModelsFail', failed) : failed) : live?.length ? tx('admin.aiModelsLive', live.length) : tx(known.length ? 'admin.aiModelsKnown' : 'admin.aiModelFree')}
        </small>
        {free > 0 && (
          <label>
            <input type="checkbox" checked={freeOnly} onChange={(e) => setFreeOnly(e.target.checked)} /> {tx('admin.aiFreeOnly', free)}
          </label>
        )}
      </div>
      {all.length > 0 && (
        <ul ref={list} id="ai-model-list" role="listbox" aria-label={tx('admin.aiModel')}>
          {shown.map((m, i) => (
            <li
              key={m.id}
              id={`ai-model-${i}`}
              role="option"
              aria-selected={m.id === value}
              className={query !== null && i === at ? 'at' : undefined}
              // The field keeps the focus.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(m)}
            >
              <span>{m.id}</span>
              <PriceTag m={m} />
            </li>
          ))}
          {!shown.length && <li className="none">{tx('admin.aiNoModel')}</li>}
        </ul>
      )}
      {FREE_PLAN.has(service.id) && <small>{tx('admin.aiFreePlan')}</small>}
    </div>
  );
}
