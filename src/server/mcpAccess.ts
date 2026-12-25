import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { agentAskBody } from '../shared/agents.js';
import { ownBlocked } from '../shared/blockNotes.js';
import { tx } from '../shared/i18n/index.js';
import type { Task } from '../shared/model.js';
import { openQuestions } from '../shared/questions.js';
import { opt, projectOf, safely, type Api, type Load } from './mcpBasics.js';

/** What an agent may do, asking for more, and a project at a glance. */
export function registerAccess(server: McpServer, load: Load, api: Api): void {
  const about = <N extends 'my_access' | 'request_access' | 'project_state'>(name: N) => ({ title: tx(`mcp.tool.${name}`), description: tx(`mcp.tool.${name}.d`) });

  server.registerTool('my_access', { ...about('my_access'), annotations: { readOnlyHint: true } }, () => safely(() => api('GET', '/agent/access')));

  const { project, access, createProjects, reason } = agentAskBody.shape;
  server.registerTool(
    'request_access',
    { ...about('request_access'), inputSchema: { project: opt(project), access: opt(access), createProjects: opt(createProjects), reason } },
    (a) => safely(() => api('POST', '/agent/requests', a)),
  );

  server.registerTool('project_state', { ...about('project_state'), inputSchema: { projectId: z.string() }, annotations: { readOnlyHint: true } }, (a) =>
    safely(async () => {
      const boot = await load();
      const id = projectOf(boot, a.projectId);
      const byId = new Map(boot.tasks.map((t) => [t.id, t]));
      const milestoneOf = (t: Task): string | null => {
        for (let x: Task | undefined = t; x; x = x.parentId ? byId.get(x.parentId) : undefined) if (x.milestoneId) return x.milestoneId;
        return null;
      };
      const tasks = boot.tasks.filter((t) => t.projectId === id && !t.doc);
      const open = tasks.filter((t) => t.status !== 'done');
      const line = (t: Task) => ({ ref: `$${t.ref}`, title: t.title });
      const some = (list: Task[]) => list.slice(0, 20).map(line);
      return {
        project: boot.projects.find((p) => p.id === id)?.name,
        projectId: id,
        open: open.length,
        milestones: boot.milestones
          .filter((m) => m.projectId === id && m.status === 'progress')
          .map((m) => {
            const of = tasks.filter((t) => milestoneOf(t) === m.id);
            return { ref: `$${m.ref}`, title: m.title, done: of.filter((t) => t.status === 'done').length, total: of.length };
          }),
        inProgress: some(open.filter((t) => t.status === 'progress')),
        upNext: some(open.filter((t) => t.upNext && t.status !== 'progress')),
        questions: some(open.filter((t) => openQuestions(t.desc).length)),
        blocked: some(open.filter((t) => ownBlocked(t))),
      };
    }),
  );
}
