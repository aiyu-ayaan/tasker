export type Item = { ref: string; title: string }

/** What the tool `project_state` answers. */
export type ProjectState = {
  project: string
  projectId: string
  open: number
  milestones: (Item & { done: number; total: number })[]
  inProgress: Item[]
  upNext: Item[]
  questions: Item[]
  blocked: Item[]
}

/** What the tool `my_access` answers. */
export type Access = {
  projects: { id: string; name: string; access: string }[]
  hiddenProjects: number
  mayCreateProjects: boolean
  requests: {
    id: string
    project: string
    access: string
    createProjects: boolean
    state: 'pending' | 'approved' | 'denied' | 'expired'
  }[]
  settings: string
}

/** `access` is null while Tasker does not answer, or is older than these tools. */
export type Seen = { access: Access | null; state: ProjectState | null }

declare module 'claude-code' {
  interface PluginState {
    'tasker-agent': { seen: Shaped<Seen> }
  }
}
