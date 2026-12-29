import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'tasker-agent',
  component: 'Pane',
  requestId: 'tasker',
  surface: 'terminal',
  props: { title: 'Tasker', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

const request = { id: 'q1', project: 'Shop', access: 'write', createProjects: false, state: 'pending' }
const shop = { id: 'pSHOP', name: 'Shop', access: 'write' }
const state = { project: 'Shop', projectId: 'pSHOP', open: 3, milestones: [{ ref: '$1', title: 'Launch', done: 1, total: 4 }], inProgress: [{ ref: '$7', title: 'Pay by card' }], upNext: [], questions: [{ ref: '$8', title: 'Which bank' }], blocked: [] }

/** Stands for the engine and the Tasker server; `answers` may change on the way. */
function world(on: any, answers: Record<string, unknown>, files: Record<string, string> = {}, cwd = '/work/shop') {
  const said: { status?: string; toasts: string[] } = { toasts: [] }
  mock.store(on)
  const clock = mock.clock(on)
  on('command.register', () => ({ value: { command: 'tasker' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: cwd }))
  on('tool.call', () => ({ result: {} }))
  on('fs.read', (_: any, e: any) => (files[e.path] === undefined ? { deny: 'missing' } : { value: files[e.path] }))
  on('ui.status', (_: any, e: any) => ((said.status = e.text), { value: undefined }))
  on('ui.toast', (_: any, e: any) => (said.toasts.push(e.text), { value: undefined }))
  on('mcp.call', (_: any, e: any) => {
    const answer = answers[e.tool]
    return answer === undefined ? { deny: 'no such tool' } : { value: { content: [{ type: 'text', text: JSON.stringify(answer) }], isError: false } }
  })
  return { said, clock }
}
const access = (more: object = {}) => ({ projects: [], hiddenProjects: 0, mayCreateProjects: false, requests: [], settings: 'https://t.example/#agents', ...more })
const start = { cwd: '/work/shop', surface: 'terminal', isInteractive: true } as const

test('a request is told, and so is its answer', async ($, on) => {
  const answers: Record<string, unknown> = { my_access: access({ requests: [request] }) }
  const { said, clock } = world(on, answers)
  await $.session.start(start)
  await clock.settle()
  expect(said.status).toBe('Tasker: no project open · 1 access request waiting')
  // The state before the first look is empty, so what waits already is told once.
  expect(said.toasts.length).toBe(1)

  answers['my_access'] = access({ projects: [shop], requests: [{ ...request, state: 'approved' }] })
  answers['project_state'] = state
  await clock.advance(60_000)
  expect(said.toasts[1]).toBe('Access to Shop: approved')
  expect(said.status).toBe('Tasker: Shop · 1 in progress · 1 unclear')

  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /Pay by card/ }))?.text).toBe('$7 Pay by card')
  await ui.unmount()
})

test('the ID in the rules of the repository wins over the name of the folder', async ($, on) => {
  const answers = { my_access: access({ projects: [shop, { ...shop, id: 'pOTHER', name: 'Other' }] }), project_state: { ...state, project: 'Other' } }
  const { said, clock } = world(on, answers, { '/work/shop/CLAUDE.md': 'project Other (`pOTHER`)' })
  await $.session.start(start)
  await clock.settle()
  expect(said.status?.startsWith('Tasker: Other')).toBe(true)
})

test('without a match the person chooses', async ($, on) => {
  const answers: Record<string, unknown> = { my_access: access({ projects: [{ ...shop, name: 'Store' }] }), project_state: state }
  const { said, clock } = world(on, answers)
  await $.session.start(start)
  await clock.settle()
  expect(said.status).toBe('Tasker: no project chosen, /tasker')
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'pSHOP' })
  expect(said.status).toBe('Tasker: Shop · 1 in progress · 1 unclear')
  await ui.unmount()
})

test('a server that does not know the tools shows nothing', async ($, on) => {
  const { said, clock } = world(on, {})
  await $.session.start(start)
  await clock.settle()
  expect(said.status).toBe(undefined)
  expect(said.toasts.length).toBe(0)
})

test('a change made elsewhere shows within seconds', async ($, on) => {
  const answers: Record<string, unknown> = { my_access: access({ projects: [shop] }), project_state: state }
  const { said, clock } = world(on, answers)
  await $.session.start(start)
  await clock.settle()
  answers['project_state'] = { ...state, inProgress: [] }
  await clock.advance(10_000)
  expect(said.status).toBe('Tasker: Shop · 0 in progress · 1 unclear')
})
