import { z } from 'zod';

/** What an AI agent, or any other tool with a token, may do in a project. */
export const CAPS = ['read', 'create', 'edit', 'delete'] as const;
export type Cap = (typeof CAPS)[number];

export const PRESETS = {
  none: [],
  read: ['read'],
  add: ['read', 'create'],
  write: ['read', 'create', 'edit'],
  all: ['read', 'create', 'edit', 'delete'],
} as const satisfies Record<string, readonly Cap[]>;
export type Preset = keyof typeof PRESETS;
export const PRESET_NAMES = Object.keys(PRESETS) as [Preset, ...Preset[]];

/** In a fixed order, and with `read` as soon as there is anything: nobody can change what they cannot see. */
export const tidy = (caps: readonly string[]): Cap[] => {
  const known = CAPS.filter((c) => caps.includes(c));
  return known.length && !known.includes('read') ? ['read', ...known] : known;
};

/** The preset with exactly these, or `null` for a mix of one's own. */
export const presetOf = (caps: readonly Cap[]): Preset | null =>
  PRESET_NAMES.find((p) => PRESETS[p].length === caps.length && PRESETS[p].every((c) => caps.includes(c))) ?? null;

export type AgentConnection = {
  id: string;
  name: string;
  hint: string;
  createdAt: string;
  lastUsedAt: string | null;
  /** For projects without an entry of their own; `null` follows the person's default. */
  access: Cap[] | null;
  mayCreateProjects: boolean;
  /** Per project. Sub-projects follow the project above them. */
  grants: Record<string, Cap[]>;
};

export const REQUEST_STATES = ['pending', 'approved', 'denied', 'expired'] as const;
export type AgentRequest = {
  id: string;
  tokenId: string;
  /** As the agent wrote it. Whether there is such a project is for the person to see. */
  project: string;
  caps: Cap[];
  /** It wants to make a project of its own. */
  createProjects: boolean;
  reason: string;
  state: (typeof REQUEST_STATES)[number];
  createdAt: string;
  decidedAt: string | null;
};

export type AgentSettings = { default: Cap[]; connections: AgentConnection[]; requests: AgentRequest[] };

export const capsBody = z.array(z.enum(CAPS)).max(CAPS.length).transform(tidy);

export const agentDefaultBody = z.object({ default: capsBody });
export const agentPatchBody = z.object({
  access: capsBody.nullable().optional(),
  mayCreateProjects: z.boolean().optional(),
  /** `null` takes the entry away, so that the project follows again. */
  grants: z.record(z.string().min(1).max(64), capsBody.nullable()).optional(),
});
export const agentDecisionBody = z.object({
  approve: z.boolean(),
  projectId: z.string().min(1).max(64).optional(),
  caps: capsBody.optional(),
});
export const agentAskBody = z.object({
  project: z.string().trim().max(200).default(''),
  access: z.enum(PRESET_NAMES).exclude(['none']).default('read'),
  createProjects: z.boolean().default(false),
  reason: z.string().trim().min(1).max(500),
});

type Placed = { id: string; parentId: string | null; order: number };

/** What applies to a project without an entry of its own: that of the nearest one above, else `otherwise`. */
export function inherited(projects: Placed[], grants: Record<string, Cap[]>, otherwise: Cap[], project: Placed): Cap[] {
  for (let p = projects.find((x) => x.id === project.parentId), left = 200; p && left; p = projects.find((x) => x.id === p?.parentId), left--) {
    const own = grants[p.id];
    if (own) return own;
  }
  return otherwise;
}

/** In the order of the tree, with how deep each one lies. One whose parent is not open to the person stands at the top. */
export function asTree<P extends Placed>(projects: P[]): { project: P; depth: number }[] {
  const known = new Set(projects.map((p) => p.id));
  const under = (parent: string | null, depth: number): { project: P; depth: number }[] =>
    projects
      .filter((p) => (p.parentId && known.has(p.parentId) ? p.parentId : null) === parent)
      .sort((a, b) => a.order - b.order)
      .flatMap((project) => [{ project, depth }, ...under(project.id, depth + 1)]);
  return under(null, 0);
}
