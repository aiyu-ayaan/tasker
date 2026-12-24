import { Face } from '../Face.js';
import { useState, type FormEvent } from 'react';
import type { AiAdmin, AiGroup, AiPerson } from '@shared/ai.js';
import { api } from '../api.js';
import { tx } from '../../shared/i18n/index.js';
import { Remove, type Act } from './Ai.js';
import { Modal } from './Modal.js';

const MAX = 100_000;
const limitText = (n: number | null): string => (n === null ? tx('admin.aiUnlimited') : tx('admin.aiADay', n));

/** Who may ask how often. Everybody is in exactly one group. */
export function AiGroups({ ai, act }: { ai: AiAdmin; act: Act }) {
  const [open, setOpen] = useState<AiGroup | 'new' | null>(null);
  return (
    <section className="ai-card">
      <header>
        <div>
          <h3>{tx('admin.aiGroups')}</h3>
          <p>{tx('admin.aiGroupsHint')}</p>
        </div>
        <button type="button" className="btn" onClick={() => setOpen('new')}>
          {tx('admin.aiNewGroup')}
        </button>
      </header>
      <ul>
        {ai.groups.map((g) => {
          const members = ai.people.filter((p) => p.groupId === g.id);
          return (
            <li key={g.id} className="ai-group">
              <div className="ai-what">
                <b>{g.name}</b>
                <small>{g.isDefault ? tx('admin.aiDefault', members.length) : tx('admin.aiMembers', members.length)}</small>
              </div>
              <span className="ai-faces" aria-hidden="true">
                {members.slice(0, 5).map((p) => (
                  <span key={p.id}>
                    <Face avatar={p.avatar} />
                  </span>
                ))}
                {members.length > 5 && <small>+{members.length - 5}</small>}
              </span>
              <span className="ai-limit">{limitText(g.perDay)}</span>
              <button type="button" className="btn tiny" aria-label={tx('admin.aiEditOf', g.name)} onClick={() => setOpen(g)}>
                {tx('admin.aiEdit')}
              </button>
            </li>
          );
        })}
      </ul>
      {open && <GroupForm g={open === 'new' ? null : open} ai={ai} act={act} onClose={() => setOpen(null)} />}
    </section>
  );
}

function GroupForm({ g, ai, act, onClose }: { g: AiGroup | null; ai: AiAdmin; act: Act; onClose: () => void }) {
  const [name, setName] = useState(g?.name ?? '');
  const [unlimited, setUnlimited] = useState(g?.perDay === null);
  const [perDay, setPerDay] = useState(String(g?.perDay ?? 30));
  const [members, setMembers] = useState(() => new Set(ai.people.filter((p) => g && p.groupId === g.id).map((p) => p.id)));
  const [busy, setBusy] = useState(false);

  const save = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    const body = { name: name.trim(), perDay: unlimited ? null : Number(perDay) };
    const before = new Set((await act(api.ai, ''))?.groups.map((x) => x.id));
    let next = await act(() => (g ? api.changeAiGroup(g.id, body) : api.addAiGroup(body)));
    const id = g?.id ?? next?.groups.find((x) => !before.has(x.id))?.id;
    const rest = ai.groups.find((x) => x.isDefault)!.id;
    if (id && !g?.isDefault) {
      for (const p of ai.people) {
        const to = members.has(p.id) ? id : p.groupId === id ? rest : p.groupId;
        if (next && to !== p.groupId) next = await act(() => api.changeAiPerson(p.id, { groupId: to }), '');
      }
    }
    setBusy(false);
    if (next) onClose();
  };

  return (
    <Modal title={g ? g.name : tx('admin.aiNewGroup')} onClose={onClose}>
      <form onSubmit={(e) => void save(e)}>
        <label className="field">
          <span>{tx('admin.aiGroupName')}</span>
          <input autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <fieldset className="ai-choice">
          <legend>{tx('admin.aiPerPerson')}</legend>
          <label>
            <input type="radio" name="limit" checked={!unlimited} onChange={() => setUnlimited(false)} />
            <input type="number" min={0} max={MAX} required={!unlimited} disabled={unlimited} aria-label={tx('admin.aiPerDay')} value={perDay} onChange={(e) => setPerDay(e.target.value)} />
            {tx('admin.aiPerDay')}
          </label>
          <label>
            <input type="radio" name="limit" checked={unlimited} onChange={() => setUnlimited(true)} />
            {tx('admin.aiUnlimited')}
          </label>
        </fieldset>
        {g?.isDefault ? (
          <p className="pf-hint">{tx('admin.aiDefaultHint')}</p>
        ) : (
          <fieldset className="ai-choice ai-members">
            <legend>{tx('admin.aiWho')}</legend>
            {ai.people.map((p) => (
              <label key={p.id}>
                <input
                  type="checkbox"
                  checked={members.has(p.id)}
                  onChange={(e) => {
                    const next = new Set(members);
                    if (e.target.checked) next.add(p.id);
                    else next.delete(p.id);
                    setMembers(next);
                  }}
                />
                <Face avatar={p.avatar} />
                <span>
                  {p.name} <small>{p.email}</small>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <footer>
          {g && !g.isDefault && <Remove onYes={() => void act(() => api.removeAiGroup(g.id)).then((ok) => ok && onClose())} />}
          <button className="btn primary" disabled={busy}>
            {tx(g ? 'settings.save' : 'admin.aiCreateGroup')}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export function AiPeople({ ai, act }: { ai: AiAdmin; act: Act }) {
  return (
    <section className="ai-card">
      <header>
        <div>
          <h3>{tx('admin.aiPeople')}</h3>
          <p>{tx('admin.aiPeopleHint')}</p>
        </div>
      </header>
      <ul>
        {ai.people.map((p) => (
          <PersonRow key={p.id} p={p} groups={ai.groups} act={act} />
        ))}
      </ul>
    </section>
  );
}

function PersonRow({ p, groups, act }: { p: AiPerson; groups: AiGroup[]; act: Act }) {
  const save = (patch: Partial<Pick<AiPerson, 'groupId' | 'perDay' | 'unlimited'>>) => void act(() => api.changeAiPerson(p.id, patch));
  const own = p.unlimited ? 'unlimited' : p.perDay === null ? 'group' : 'own';
  return (
    <li className="ai-person">
      <div className="ai-what">
        <b>
          <Face avatar={p.avatar} /> {p.name}
        </b>
        <small>{p.email}</small>
      </div>
      <div className="ai-used">
        <small>{p.limit === null ? tx('admin.aiUsedFree', p.used) : tx('admin.aiUsed', p.used, p.limit)}</small>
        {p.limit !== null && <meter min={0} max={Math.max(p.limit, 1)} value={Math.min(p.used, p.limit)} aria-hidden="true" />}
      </div>
      <select value={p.groupId} aria-label={tx('admin.aiGroupOf', p.name)} onChange={(e) => save({ groupId: e.target.value })}>
        {groups.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
      <div className="ai-own">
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
            max={MAX}
            key={p.perDay}
            defaultValue={p.perDay ?? 0}
            aria-label={tx('admin.aiPerDay')}
            onBlur={(e) => e.target.value !== '' && Number(e.target.value) !== p.perDay && save({ perDay: Number(e.target.value) })}
          />
        )}
      </div>
    </li>
  );
}
