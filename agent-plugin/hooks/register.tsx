import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Access, Item, ProjectState, Seen } from '../types'

const PANE = 'tasker'
/** How late a change made elsewhere (web, phone, another session) may show. */
const EVERY = 10_000
const seen = atom(
  { plugin: 'tasker-agent', key: 'seen' } as const,
  { access: null, state: null } as Seen,
  { shape: 'seen-1' },
)

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** `null`: no server named tasker, no connection, no right, or a server from before these tools. */
async function ask<T>(
  $: EngineInterface,
  tool: string,
  args: Record<string, unknown> = {},
): Promise<T | null> {
  try {
    const { content, isError } = await $.mcp.call('tasker', tool, args)
    const [block] = content
    if (isError || block?.type !== 'text') return null
    return JSON.parse(String(block.text)) as T
  } catch {
    return null
  }
}

/** The project of this folder: chosen with /tasker, or named by its ID in the rules of the repository, or called like the folder. */
async function projectOf($: EngineInterface, cwd: string, open: Access['projects']) {
  const chosen = await $.store.get(`project ${cwd}`)
  const own = open.find(p => p.id === chosen)
  if (own) return own
  for (const file of ['AGENTS.md', 'CLAUDE.md']) {
    const text = await $.fs.read(`${cwd}/${file}`).catch(() => '')
    const named = open.filter(p => text.includes(p.id))
    if (named[0]) return named.sort((a, b) => text.indexOf(a.id) - text.indexOf(b.id))[0]
  }
  const folder = plain(cwd.split(/[\\/]/).at(-1) ?? '')
  return open.find(p => plain(p.name) === folder)
}

const waiting = (a: Access | null) => a?.requests.filter(r => r.state === 'pending') ?? []

function line({ access, state }: Seen): string | undefined {
  if (!access) return undefined
  const asks = waiting(access).length
  const parts = [
    state?.project ?? (access.projects.length ? 'no project chosen, /tasker' : 'no project open'),
    state && `${state.inProgress.length} in progress`,
    state?.questions.length && `${state.questions.length} unclear`,
    state?.blocked.length && `${state.blocked.length} blocked`,
    asks && `${asks} access request${asks > 1 ? 's' : ''} waiting`,
  ]
  return `Tasker: ${parts.filter(Boolean).join(' · ')}`
}

let looks = 0

async function refresh($: EngineInterface, cwd: string): Promise<Seen> {
  const look = ++looks
  const access = await ask<Access>($, 'my_access')
  const project = access && (await projectOf($, cwd, access.projects))
  const state = project ? await ask<ProjectState>($, 'project_state', { projectId: project.id }) : null
  // A later look is under way or done: its answer is the newer one.
  if (look !== looks) return read($, seen)
  const now: Seen = { access, state }
  let before: Seen = now
  await update($, seen, old => {
    before = old
    return now
  })
  for (const r of access?.requests ?? []) {
    const old = before.access?.requests.find(x => x.id === r.id)
    const what = r.project || 'creating projects'
    // Without a look before there is nothing new to tell, except what still waits.
    if (r.state === 'pending' && !old) $.ui.toast(`An agent asks for access: ${what}. Answer it in Tasker: ${access?.settings}`, { timeoutMs: 10_000 })
    if (old?.state === 'pending' && r.state !== 'pending') $.ui.toast(`Access to ${what}: ${r.state}`)
  }
  $.ui.status(line(now))
  return now
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    if (!e.isInteractive) return started
    await $.command.register({
      name: 'tasker',
      description: 'Show the Tasker project of this folder; with a name, choose it',
    })
    void refresh($, e.cwd)
    $.clock.every(EVERY, () => void refresh($, e.cwd))
    return started
  })

  on('command.run', { command: 'tasker' }, async ($, e) => {
    const cwd = await $.session.cwd()
    const name = e.args.trim()
    const { access } = await refresh($, cwd)
    if (!access) return { text: 'Tasker does not answer. Is the MCP server "tasker" connected, and is the Tasker server up to date?' }
    if (name) {
      const found = access.projects.find(p => p.id === name || plain(p.name) === plain(name))
      if (!found) return { text: `No project "${name}" is open to this connection. Open: ${access.projects.map(p => p.name).join(', ') || 'none'}. Allow more at ${access.settings}` }
      await $.store.set(`project ${cwd}`, found.id)
      await refresh($, cwd)
    }
    await $.ui.open({ id: PANE, title: 'Tasker' })
    return { text: line(await read($, seen)) ?? '' }
  })

  on('tool.call', { tool: /^mcp__tasker__/ }, async ($, e, next) => {
    const ran = await next(e)
    // Reading changes nothing; what the agent wrote or asked for shows at once.
    if (!/__(get|list|guide|my_access|project_state|people|section_history)/.test(e.tool)) void refresh($, await $.session.cwd())
    return ran
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const { access, state } = await read($, seen)
    if (!access) return <Text dimColor>Tasker does not answer.</Text>
    const asks = waiting(access)
    const list = (title: string, items: Item[]) =>
      items.length > 0 && (
        <Box flexDirection="column">
          <Text bold>{title}</Text>
          {items.slice(0, 8).map(t => (
            <Text>
              {t.ref} {t.title}
            </Text>
          ))}
          {items.length > 8 && <Text dimColor>and {String(items.length - 8)} more</Text>}
        </Box>
      )
    return (
      <Box flexDirection="column" gap={1}>
        {asks.length > 0 && (
          <Box flexDirection="column">
            <Text bold color="warning">
              Waiting for your answer
            </Text>
            {asks.map(r => (
              <Text>{r.project ? `${r.project} (${r.access})` : 'Creating projects'}</Text>
            ))}
            <Text dimColor>{access.settings}</Text>
          </Box>
        )}
        {state && (
          <Text bold>
            {state.project}: {String(state.open)} open
          </Text>
        )}
        {state?.milestones.map(m => (
          <Text>
            {m.ref} {m.title}: {String(m.done)} of {String(m.total)}
          </Text>
        ))}
        {state && list('In progress', state.inProgress)}
        {state && list('Unclear', state.questions)}
        {state && list('Blocked', state.blocked)}
        {state && list('Up next', state.upNext)}
        {!state && access.projects.length === 0 && <Text>No project is open to this connection. Allow one at {access.settings}</Text>}
        {!state && access.projects.length > 0 && (
          <Box flexDirection="column">
            <Text>Which project belongs to this folder?</Text>
            {access.projects.slice(0, 20).map(p => (
              <Button
                key={p.id}
                label={p.name}
                onPress={async () => {
                  const cwd = await $.session.cwd()
                  await $.store.set(`project ${cwd}`, p.id)
                  await refresh($, cwd)
                }}
              />
            ))}
          </Box>
        )}
      </Box>
    )
  })
}
