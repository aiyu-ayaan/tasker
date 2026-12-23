import { useEffect, useState, type FormEvent } from 'react';
import { type AiAdmin, type AiGroup, type AiKind, type AiPerson, type AiProvider } from '@shared/ai.js';
import { api } from '../api.js';
import { message, Row } from '../ui/setParts.js';
import { tx } from '../../shared/i18n/index.js';
import type { Say } from './Admin.js';
import { PRESETS, presetOf } from './aiPresets.js';

type Act = (what: () => Promise<AiAdmin>, said?: string) => Promise<boolean>;

/** Where the answers come from, and who may ask how often. Until it is switched on nobody sees any of it. */
export function Ai({ say }: { say: Say }) {
  const [ai, setAi] = useState<AiAdmin | null>(null);
  /** Every change answers with everything as it is then. */
  const act: Act = (what, said = tx('settings.saved')) =>
    what().then(
      (next) => {
        setAi(next);
        if (said) say(said);
        return true;
      },
      (e: unknown) => {
        say(message(e, tx('dialogs.savingFailed')));
        return false;
      },
    );
  useEffect(() => void act(api.ai, ''), []);
  if (!ai) return null;

  return (
    <>
      <Row label={tx('admin.aiOn')} hint={tx(ai.on && !ai.providers.some((p) => p.on) ? 'admin.aiNeedsProvider' : 'admin.aiOnHint')}>
        <input
          type="checkbox"
          role="switch"
          className="set-switch"
          aria-label={tx('admin.aiOn')}
          checked={ai.on}
          onChange={(e) => {
            const on = e.target.checked;
            void act(() => api.setAi(on));
          }}
        />
      </Row>

      <h3>{tx('admin.aiProviders')}</h3>
      <p className="pf-hint">{tx('admin.aiProvidersHint')}</p>
      {ai.providers.map((p) => (
        <Provider key={p.id} p={p} act={act} />
      ))}
      <details className="set-provider" key={`new${ai.providers.length}`}>
        <summary>
          <b>{tx('admin.aiAddProvider')}</b>
        </summary>
        <ProviderForm onSave={(v) => act(() => api.addAiProvider(v))} />
      </details>

      {ai.providers.length > 1 && <Priority all={ai.providers} act={act} />}

      <h3>{tx('admin.aiGroups')}</h3>
      <p className="pf-hint">{tx('admin.aiGroupsHint')}</p>
      {ai.groups.map((g) => (
        <Group key={`${g.id} ${g.name} ${g.perDay}`} g={g} act={act} />
      ))}
      <Group key={`new${ai.groups.length}`} g={null} act={act} />

      <h3>{tx('admin.aiPeople')}</h3>
      <p className="pf-hint">{tx('admin.aiPeopleHint')}</p>
      {ai.people.map((p) => (
        <PersonRow key={p.id} p={p} groups={ai.groups} act={act} />
      ))}
    </>
  );
}

/** Who is asked first, and who if that one does not answer. */
function Priority({ all, act }: { all: AiProvider[]; act: Act }) {
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<number | null>(null);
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
  return (
    <>
      <h3>{tx('admin.aiPriority')}</h3>
      <p className="pf-hint">{tx('admin.aiPriorityHint')}</p>
      <ol className="ai-order">
        {all.map((p, i) => (
          <li
            key={p.id}
            draggable
            className={dragged && over === i ? 'over' : undefined}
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
              ⠿
            </span>
            <span className="muted">{i + 1}.</span>
            <div>
              <b>{p.name}</b>
              {!p.on && <span className="set-chip">{tx('settings.off')}</span>}
              {p.error && <span className="set-chip">{tx('admin.aiError')}</span>}
              <small>
                {p.model} ({presetOf(p)?.name ?? tx('admin.aiOther')})
              </small>
            </div>
            <button type="button" className="btn tiny ghost" disabled={i === 0} aria-label={tx('admin.aiUp', p.name)} onClick={() => move(p.id, i - 1)}>
              ↑
            </button>
            <button type="button" className="btn tiny ghost" disabled={i === all.length - 1} aria-label={tx('admin.aiDown', p.name)} onClick={() => move(p.id, i + 1)}>
              ↓
            </button>
          </li>
        ))}
      </ol>
    </>
  );
}

function Provider({ p, act }: { p: AiProvider; act: Act }) {
  const [test, setTest] = useState<string | null>(null);
  const ask = async (): Promise<void> => {
    setTest(tx('admin.aiTesting'));
    const r = await api.testAiProvider(p.id).catch((e: unknown) => ({ ok: false, text: message(e, '') }));
    setTest(tx(r.ok ? 'admin.aiWorks' : 'admin.aiDoesNot', r.text));
    void act(api.ai, '');
  };
  return (
    <details className="set-provider">
      <summary>
        <b>{p.name}</b>
        <span className="muted">{p.error ? tx('admin.aiError') : p.on ? tx('settings.on') : tx('settings.off')}</span>
      </summary>
      {p.error && (
        <p className="login-err">
          {p.error}
          {p.errorAt && ` (${new Date(p.errorAt).toLocaleString()})`}
        </p>
      )}
      <ProviderForm key={JSON.stringify([p.kind, p.name, p.baseUrl, p.model, p.hasKey])} p={p} onSave={(v) => act(() => api.changeAiProvider(p.id, v))} />
      <p className="ai-row">
        <button className="btn tiny" onClick={() => void act(() => api.changeAiProvider(p.id, { on: !p.on }))}>
          {tx(p.on ? 'settings.turnOff' : 'admin.aiTurnOn')}
        </button>
        <button className="btn tiny" onClick={() => void ask()}>
          {tx('admin.aiTest')}
        </button>
        <Remove onYes={() => void act(() => api.removeAiProvider(p.id))} />
      </p>
      {test && <p role="status">{test}</p>}
    </details>
  );
}

/** Asks again in place: a dialog of the browser would stop the page. */
function Remove({ onYes }: { onYes: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <button type="button" className="btn tiny ghost" onClick={() => (sure ? onYes() : setSure(true))} onBlur={() => setSure(false)}>
      {tx(sure ? 'admin.aiSure' : 'settings.remove')}
    </button>
  );
}

const MODEL: Record<AiKind, string> = { openai: 'gpt-…, llama3.2', anthropic: 'claude-…', google: 'gemini-…', gateway: 'anthropic/claude-…' };

function ProviderForm({ p, onSave }: { p?: AiProvider; onSave: (v: Omit<AiProvider, 'id' | 'hasKey' | 'error' | 'errorAt'> & { key?: string }) => Promise<boolean> }) {
  const [kind, setKind] = useState<AiKind>(p?.kind ?? 'openai');
  const [name, setName] = useState(p?.name ?? '');
  const [baseUrl, setBaseUrl] = useState(p?.baseUrl ?? '');
  const preset = presetOf({ kind, baseUrl });
  const choose = (chosen: string): void => {
    const next = PRESETS.find((x) => x.name === chosen);
    setKind(next?.kind ?? 'openai');
    setBaseUrl(next?.baseUrl ?? '');
    // A name somebody has typed stays.
    if (!name || name === preset?.name) setName(next?.name ?? '');
  };
  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const of = (name: string): string => String(f.get(name)).trim();
    const key = of('key');
    void onSave({ kind, name: name.trim(), baseUrl: baseUrl.trim(), model: of('model'), on: p?.on ?? true, ...(key ? { key } : {}) });
  };
  return (
    <form onSubmit={submit}>
      <label className="field">
        <span>{tx('admin.aiKind')}</span>
        <select value={preset?.name ?? ''} onChange={(e) => choose(e.target.value)}>
          <option value="">{tx('admin.aiOther')}</option>
          {PRESETS.map((x) => (
            <option key={x.name}>{x.name}</option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>{tx('admin.aiName')}</span>
        <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>{tx(kind === 'openai' ? 'admin.aiAddress' : 'admin.aiAddressOptional')}</span>
        <input type="url" required={kind === 'openai'} placeholder={kind === 'openai' ? 'https://…/v1' : ''} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
      </label>
      {kind === 'openai' && /\/\/(localhost|127\.)/.test(baseUrl) && <p className="pf-hint">{tx('admin.aiLocal')}</p>}
      <label className="field">
        <span>{tx('admin.aiModel')}</span>
        <input name="model" required maxLength={200} placeholder={MODEL[kind]} defaultValue={p?.model} />
      </label>
      <label className="field">
        <span>{tx('admin.aiKey')}</span>
        <input name="key" type="password" autoComplete="new-password" placeholder={p?.hasKey ? tx('settings.secretKept') : ''} />
      </label>
      {p?.hasKey && <p className="pf-hint">{tx('admin.aiKeyMoves')}</p>}
      <button className="btn primary">{tx('settings.save')}</button>
    </form>
  );
}

/** An empty number means unlimited. */
const numberOf = (raw: FormDataEntryValue | null): number | null => (String(raw ?? '').trim() === '' ? null : Number(raw));

function Group({ g, act }: { g: AiGroup | null; act: Act }) {
  return (
    <form
      className="set-line ai-group"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const body = { name: String(f.get('name')).trim(), perDay: numberOf(f.get('perDay')) };
        void act(() => (g ? api.changeAiGroup(g.id, body) : api.addAiGroup(body)));
      }}
    >
      <input name="name" required maxLength={80} aria-label={tx('admin.aiGroupName')} placeholder={tx('admin.aiNewGroup')} defaultValue={g?.name} />
      <input name="perDay" type="number" min={0} max={100000} aria-label={tx('admin.aiPerDay')} placeholder={tx('admin.aiUnlimited')} defaultValue={g ? (g.perDay ?? '') : 30} />
      <span className="muted">{tx('admin.aiPerDay')}</span>
      <button className="btn">{tx(g ? 'settings.save' : 'settings.add')}</button>
      {g && (g.isDefault ? <span className="muted">{tx('admin.aiDefault')}</span> : <Remove onYes={() => void act(() => api.removeAiGroup(g.id))} />)}
    </form>
  );
}

function PersonRow({ p, groups, act }: { p: AiPerson; groups: AiGroup[]; act: Act }) {
  const save = (patch: Partial<Pick<AiPerson, 'groupId' | 'perDay' | 'unlimited'>>) => void act(() => api.changeAiPerson(p.id, patch));
  const own = p.unlimited ? 'unlimited' : p.perDay === null ? 'group' : 'own';
  return (
    <Row label={`${p.avatar} ${p.name}`} hint={tx('admin.aiUsed', p.email, p.used, p.limit ?? tx('admin.aiUnlimited'))}>
      <select value={p.groupId} aria-label={tx('admin.aiGroupOf', p.name)} onChange={(e) => save({ groupId: e.target.value })}>
        {groups.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
      <select
        value={own}
        aria-label={tx('admin.aiLimitOf', p.name)}
        onChange={(e) => {
          const to = e.target.value;
          save(to === 'unlimited' ? { unlimited: true } : { unlimited: false, perDay: to === 'group' ? null : (p.limit ?? 30) });
        }}
      >
        <option value="group">{tx('admin.aiAsGroup')}</option>
        <option value="own">{tx('admin.aiOwnNumber')}</option>
        <option value="unlimited">{tx('admin.aiUnlimited')}</option>
      </select>
      {own === 'own' && (
        <input
          type="number"
          min={0}
          max={100000}
          key={p.perDay}
          defaultValue={p.perDay ?? 0}
          aria-label={tx('admin.aiPerDay')}
          onBlur={(e) => e.target.value !== '' && Number(e.target.value) !== p.perDay && save({ perDay: Number(e.target.value) })}
        />
      )}
    </Row>
  );
}
