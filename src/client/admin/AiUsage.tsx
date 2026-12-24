import { Face } from '../Face.js';
import { Fragment, useEffect, useState } from 'react';
import { AI_USAGE_DAYS, type AiUsage as Usage } from '@shared/ai.js';
import { api } from '../api.js';
import { message } from '../ui/setParts.js';
import { tx } from '../../shared/i18n/index.js';

type Sum = { answers: number; input: number; output: number; unknown: number };
const sum = (all: Sum[]): Sum =>
  all.reduce((a, b) => ({ answers: a.answers + b.answers, input: a.input + b.input, output: a.output + b.output, unknown: a.unknown + b.unknown }), { answers: 0, input: 0, output: 0, unknown: 0 });

const Cells = ({ s }: { s: Sum }) => (
  <>
    <td>{s.answers.toLocaleString()}</td>
    <td>{s.input.toLocaleString()}</td>
    <td>{s.output.toLocaleString()}</td>
    <td>
      <b>{(s.input + s.output).toLocaleString()}</b>
    </td>
  </>
);

/** The tokens of everybody, and with a click on a person those for each model. `stamp` changes when it should be read again. */
export function AiUsage({ stamp }: { stamp: unknown }) {
  const [days, setDays] = useState<number>(30);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    api.aiUsage(days).then(
      (r) => !gone && (setUsage(r.people), setFailed(null)),
      (e: unknown) => !gone && setFailed(message(e, tx('settings.loadFailed'))),
    );
    return () => {
      gone = true;
    };
  }, [days, stamp]);
  const all = sum((usage ?? []).flatMap((p) => p.models));

  return (
    <section className="ai-card">
      <header>
        <div>
          <h3>{tx('admin.aiUsage')}</h3>
          <p>{tx('admin.aiUsageHint')}</p>
        </div>
        <select value={days} aria-label={tx('admin.aiPeriod')} onChange={(e) => setDays(Number(e.target.value))}>
          {AI_USAGE_DAYS.map((d) => (
            <option key={d} value={d}>
              {d === 1 ? tx('admin.aiToday') : tx('admin.aiDays', d)}
            </option>
          ))}
        </select>
      </header>
      {failed && <p className="ai-none">{failed}</p>}
      {usage && (
        <div className="ai-table">
          <table>
            <thead>
              <tr>
                <th scope="col">{tx('admin.aiPerson')}</th>
                <th scope="col">{tx('admin.aiAnswers')}</th>
                <th scope="col">{tx('admin.aiIn')}</th>
                <th scope="col">{tx('admin.aiOut')}</th>
                <th scope="col">{tx('admin.aiTotal')}</th>
              </tr>
            </thead>
            <tbody>
              {usage.map((p) => (
                <Fragment key={p.id}>
                  <tr>
                    <th scope="row">
                      <button type="button" disabled={!p.models.length} aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
                        <Face avatar={p.avatar} /> {p.name}
                        <small>{p.email}</small>
                      </button>
                    </th>
                    <Cells s={sum(p.models)} />
                  </tr>
                  {open === p.id &&
                    p.models.map((m) => (
                      <tr key={`${m.provider} ${m.model}`} className="part">
                        <th scope="row">
                          {m.model} <small>({m.provider})</small>
                        </th>
                        <Cells s={m} />
                      </tr>
                    ))}
                </Fragment>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">{tx('admin.aiEverybody')}</th>
                <Cells s={all} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {all.unknown > 0 && <p className="ai-none">{tx('admin.aiUnknown', all.unknown)}</p>}
    </section>
  );
}
