import { track } from '../dwell.js';
import { useEffect, useState } from 'react';
import { asTree, CAPS, inherited, PRESETS, PRESET_NAMES, presetOf, tidy, type AgentConnection, type AgentRequest, type AgentSettings, type Cap, type Preset } from '@shared/agents.js';
import type { Project } from '@shared/model.js';
import { api } from '../api.js';
import { useStore } from '../store.js';
import { tx } from '../../shared/i18n/index.js';
import { Code, message, Row } from './setParts.js';

/** What the AI agents of a person may do: their requests, the connections and the access of each, and the default. */

export const pendingIn = (a: AgentSettings | null): AgentRequest[] => a?.requests.filter((r) => r.state === 'pending') ?? [];

const nameOf = (caps: readonly Cap[]): string => {
  const preset = presetOf(caps);
  return preset ? tx(`agents.preset.${preset}`) : caps.map((c) => tx(`agents.cap.${c}`)).join(', ');
};

/** A preset, or any mix. `follows`: what counts without a choice here, which is then one of the choices. */
function Access({ label, caps, follows, disabled, onChange }: { label: string; caps: Cap[] | null; follows?: string; disabled?: boolean; onChange: (caps: Cap[] | null) => void }) {
  const [mixing, setMixing] = useState(false);
  const preset = caps && presetOf(caps);
  const custom = caps !== null && (mixing || !preset);
  return (
    <>
      <select
        aria-label={label}
        disabled={disabled}
        value={caps === null ? 'follow' : custom ? 'custom' : (preset as Preset)}
        onChange={(e) => {
          const v = e.target.value;
          setMixing(v === 'custom');
          if (v === 'follow') onChange(null);
          else if (v === 'custom') onChange(caps ?? ['read']);
          else onChange([...PRESETS[v as Preset]]);
        }}
      >
        {follows !== undefined && <option value="follow">{follows}</option>}
        {PRESET_NAMES.map((p) => (
          <option key={p} value={p}>
            {tx(`agents.preset.${p}`)}
          </option>
        ))}
        <option value="custom">{tx('agents.custom')}</option>
      </select>
      {custom && (
        <span className="ag-caps" role="group" aria-label={label}>
          {CAPS.map((c) => (
            <label key={c}>
              <input
                type="checkbox"
                disabled={disabled || (c === 'read' && caps.length > 1)}
                checked={caps.includes(c)}
                onChange={(e) => onChange(tidy(e.target.checked ? [...caps, c] : caps.filter((x) => x !== c)))}
              />
              {tx(`agents.cap.${c}`)}
            </label>
          ))}
        </span>
      )}
    </>
  );
}

/** Answers one request. The project is only guessed from the name: the person says which one it is. */
function Request({ request: r, connection, projects, busy, onDecide }: { request: AgentRequest; connection: AgentConnection | undefined; projects: Project[]; busy: boolean; onDecide: (d: { approve: boolean; projectId?: string; caps?: Cap[] }) => void }) {
  const wanted = r.project.toLowerCase();
  const [projectId, setProjectId] = useState(() => projects.find((p) => p.id === r.project || p.name.trim().toLowerCase() === wanted)?.id ?? '');
  const needsProject = !!r.project;
  // What it may do there already is not taken away by a yes to something else.
  const has = projectId ? connection?.grants[projectId] : undefined;
  const [chosen, setCaps] = useState<Cap[] | null>(null);
  const caps = chosen ?? tidy([...r.caps, ...(has ?? [])]);
  return (
    <section className="ag-ask" aria-label={tx('agents.requestOf', connection?.name ?? '')}>
      <p>
        <b>{connection?.name}</b>{' '}
        {needsProject ? tx('agents.wants', nameOf(r.caps), r.project) : tx('agents.wantsProjects')}
        {needsProject && r.createProjects && ` ${tx('agents.wantsProjectsToo')}`}
      </p>
      <blockquote>
        <small>{tx('agents.reason')}</small>
        {r.reason}
      </blockquote>
      {needsProject && (
        <div className="set-ctl">
          <select aria-label={tx('agents.whichProject')} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">{tx('agents.whichProject')}</option>
            {asTree(projects).map(({ project, depth }) => (
              <option key={project.id} value={project.id}>
                {'\u2003'.repeat(depth) + project.name}
              </option>
            ))}
          </select>
          <Access label={tx('agents.access')} caps={caps} onChange={(c) => setCaps(c ?? [])} />
        </div>
      )}
      {has && <p className="pf-hint">{tx('agents.hasAlready', nameOf(has))}</p>}
      <div className="ag-act">
        <button className="btn" disabled={busy} onClick={() => onDecide({ approve: false })}>
          {tx('agents.deny')}
        </button>
        <button className="btn primary" disabled={busy || (needsProject && (!projectId || !caps.length))} onClick={() => onDecide({ approve: true, ...(needsProject ? { projectId, caps } : {}) })}>
          {tx('agents.approve')}
        </button>
      </div>
    </section>
  );
}

/** The access of one connection, project by project. */
function Connection({ of: t, settings, projects, busy, onChange, onRevoke }: { of: AgentConnection; settings: AgentSettings; projects: Project[]; busy: boolean; onChange: (patch: { access?: Cap[] | null; mayCreateProjects?: boolean; grants?: Record<string, Cap[] | null> }) => void; onRevoke: () => void }) {
  const day = (iso: string | null): string => (iso ? new Date(iso).toLocaleDateString() : tx('settings.never'));
  const otherwise = t.access ?? settings.default;
  const open = projects.filter((p) => (t.grants[p.id] ?? inherited(projects, t.grants, otherwise, p)).length).length;
  const past = settings.requests.filter((r) => r.tokenId === t.id && r.state !== 'pending').slice(0, 10);
  return (
    <details className="ag-conn">
      <summary>
        <span>
          <b>{t.name}</b>
          <small>
            {t.hint}… {tx('dialogs.lastUsed')} {day(t.lastUsedAt)}
          </small>
        </span>
        <span className="muted">{tx('agents.openProjects', open, projects.length)}</span>
      </summary>
      <Row label={tx('agents.otherwise')} hint={tx('agents.otherwiseHint')}>
        <Access label={tx('agents.otherwise')} caps={t.access} follows={tx('agents.likeDefault', nameOf(settings.default))} disabled={busy} onChange={(access) => onChange({ access })} />
      </Row>
      <Row label={tx('agents.mayCreate')} hint={tx('agents.mayCreateHint')}>
        <input type="checkbox" role="switch" className="set-switch" aria-label={tx('agents.mayCreate')} disabled={busy} checked={t.mayCreateProjects} onChange={(e) => onChange({ mayCreateProjects: e.target.checked })} />
      </Row>
      <h4>{tx('agents.perProject')}</h4>
      {asTree(projects).map(({ project: p, depth }) => (
        <div className="ag-project" key={p.id} style={{ paddingInlineStart: Math.min(depth, 6) * 18 }}>
          <span>{p.name || tx('dialogs.untitled')}</span>
          <div className="set-ctl">
            <Access label={tx('agents.accessTo', p.name)} caps={t.grants[p.id] ?? null} follows={tx('agents.follows', nameOf(inherited(projects, t.grants, otherwise, p)))} disabled={busy} onChange={(caps) => onChange({ grants: { [p.id]: caps } })} />
          </div>
        </div>
      ))}
      {past.length > 0 && (
        <>
          <h4>{tx('agents.past')}</h4>
          <ul className="ag-past">
            {past.map((r) => (
              <li key={r.id}>
                {day(r.decidedAt ?? r.createdAt)}: {r.project ? `${r.project}, ${nameOf(r.caps)}` : tx('agents.mayCreate')} <b>{tx(`agents.state.${r.state as 'approved' | 'denied' | 'expired'}`)}</b>
              </li>
            ))}
          </ul>
        </>
      )}
      <button className="btn danger" disabled={busy} onClick={onRevoke}>
        {tx('dialogs.revoke')}
      </button>
    </details>
  );
}

export function Agents() {
  const say = useStore((s) => s.say);
  const settings = useStore((s) => s.agents);
  const projects = useStore((s) => s.boot?.projects) ?? [];
  const [name, setName] = useState('');
  const [access, setAccess] = useState<Cap[] | null>(null);
  /** Shown once: the server only keeps its hash. */
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `${location.origin}/mcp`;

  useEffect(() => {
    void useStore.getState().loadAgents(true);
  }, []);

  async function run(what: () => Promise<AgentSettings>): Promise<boolean> {
    setBusy(true);
    try {
      useStore.setState({ agents: await what() });
      return true;
    } catch (e) {
      say(message(e, tx('store.changeFailed')));
      // Answered on another device, or run out: show what is there.
      void useStore.getState().loadAgents();
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function create(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    await run(async () => {
      const t = await api.createToken(name.trim(), access);
      setFresh(t.token);
      setName('');
      return api.agents();
    });
  }

  async function revoke(t: AgentConnection): Promise<void> {
    if (!confirm(tx('dialogs.revokeTokenToolsUsingIt', t.name))) return;
    const done = await run(async () => {
      await api.revokeToken(t.id);
      return api.agents();
    });
    if (done) say(tx('dialogs.tokenRevoked'));
  }

  const asks = pendingIn(settings);
  return (
    <>
      {settings && asks.length > 0 && (
        <>
          <h3>{tx('agents.requests')}</h3>
          {asks.map((r) => (
            <Request key={r.id} request={r} connection={settings.connections.find((t) => t.id === r.tokenId)} projects={projects} busy={busy} onDecide={(d) => void run(() => api.decideAgent(r.id, d)).then((ok) => ok && track('agent_request_decided', { approved: d.approve }))} />
          ))}
        </>
      )}

      {settings && (
        <>
          <h3>{tx('agents.permissions')}</h3>
          <Row label={tx('agents.default')} hint={tx('agents.defaultHint')}>
            <Access label={tx('agents.default')} caps={settings.default} disabled={busy} onChange={(caps) => void run(() => api.setAgentDefault(caps ?? []))} />
          </Row>
          {settings.connections.map((t) => (
            <Connection key={t.id} of={t} settings={settings} projects={projects} busy={busy} onChange={(patch) => void run(() => api.changeAgent(t.id, patch))} onRevoke={() => void revoke(t)} />
          ))}
          {!settings.connections.length && <p className="pf-hint">{tx('agents.none')}</p>}
        </>
      )}

      <h3>{tx('settings.endpoint')}</h3>
      <Row label={tx('agents.address')} hint={tx('settings.endpointHint')}>
        <code className="set-chip">{url}</code>
      </Row>
      <h3>{tx('settings.step1')}</h3>
      <form className="set-line ag-new" onSubmit={(e) => void create(e)}>
        <input aria-label={tx('dialogs.tokenName')} value={name} placeholder={tx('dialogs.eGClaudeCodeLaptop')} maxLength={80} onChange={(e) => setName(e.target.value)} />
        <div className="set-ctl">
          <Access label={tx('agents.access')} caps={access} follows={tx('agents.likeDefault', nameOf(settings?.default ?? []))} onChange={setAccess} />
        </div>
        <button className="btn primary" disabled={busy || !name.trim()}>
          {tx('dialogs.createToken')}
        </button>
      </form>
      {fresh && (
        <div role="status">
          <Code lang="token" code={fresh} />
          <p className="pf-hint">{tx('settings.tokenOnce')}</p>
        </div>
      )}

      <h3>{tx('settings.step2')}</h3>
      <p className="pf-hint">{fresh ? tx('settings.step2Hint') : tx('settings.step2Empty')}</p>
      {clients(url, fresh ?? 'YOUR_TOKEN').map((c) => (
        <section key={c.id} className="set-client">
          <h4>{tx(`settings.client.${c.id}`)}</h4>
          {c.hint && <p className="pf-hint">{c.hint}</p>}
          <Code lang={c.lang} code={c.code} />
        </section>
      ))}

      <h3>{tx('settings.bridge')}</h3>
      <p className="pf-hint">{tx('settings.bridgeHint')}</p>
      {bridge(location.origin, fresh ?? 'YOUR_TOKEN').map((c) => (
        <Code key={c.lang} lang={c.lang} code={c.code} />
      ))}
    </>
  );
}

/* ----------------------------------------------------------- Setting it up */

type Client = { id: 'claude' | 'antigravity' | 'codex' | 'copilot' | 'vscode' | 'opencode' | 'other'; lang: string; hint?: string; code: string };

/** How each agent is told about the server. The commands were checked against the tools' own help or documentation. */
export function clients(url: string, token: string): Client[] {
  const headers = { Authorization: `Bearer ${token}` };
  const json = (x: unknown): string => JSON.stringify(x, null, 2);
  return [
    { id: 'claude', lang: 'bash', code: `claude mcp add --transport http --scope user tasker ${url} --header "Authorization: Bearer ${token}"` },
    { id: 'antigravity', lang: 'bash', code: `agy mcp add --type http --header "Authorization: Bearer ${token}" tasker ${url}` },
    {
      id: 'codex',
      lang: 'bash',
      hint: tx('settings.client.codexHint'),
      code: `export TASKER_TOKEN=${token}\ncodex mcp add tasker --url ${url} --bearer-token-env-var TASKER_TOKEN`,
    },
    { id: 'copilot', lang: 'bash', code: `copilot mcp add --transport http --header "Authorization: Bearer ${token}" tasker ${url}` },
    { id: 'vscode', lang: 'json', hint: tx('settings.client.vscodeHint'), code: json({ servers: { tasker: { type: 'http', url, headers } } }) },
    { id: 'opencode', lang: 'bash', code: `opencode mcp add --url ${url} --header Authorization="Bearer ${token}" --global tasker` },
    { id: 'other', lang: 'json', hint: tx('settings.client.otherHint'), code: json({ mcpServers: { tasker: { type: 'http', url, headers } } }) },
  ];
}

/** For encrypted projects: the same tools as a program on one's own computer, which opens and seals the texts. */
export function bridge(origin: string, token: string): { lang: string; code: string }[] {
  const env = { TASKER_URL: origin, TASKER_TOKEN: token };
  const flags = Object.entries(env).map(([k, v]) => `-e ${k}=${v}`).join(' ');
  return [
    { lang: 'bash', code: `curl -fo tasker-mcp.cjs ${origin}/tasker-mcp.cjs\nclaude mcp add tasker --scope user ${flags} -- node "$PWD/tasker-mcp.cjs"` },
    { lang: 'json', code: JSON.stringify({ mcpServers: { tasker: { command: 'node', args: ['/path/to/tasker-mcp.cjs'], env } } }, null, 2) },
  ];
}
