/**
 * Fills an empty demo database, so that there is something to show: five projects with about
 * 5000 tasks, releases, milestones, a design book and notes. Run by `pnpm demo`.
 * The same data every time, apart from the dates, which lie around today.
 */
import { claim } from './access.js';
import { createUser } from './auth.js';
import { appDb as ctx } from './db.js';
import { DATABASE_PATH } from './env.js';
import { runMigrations } from './migrate.js';
import { archive, create } from './repo.js';

const EMAIL = 'demo@example.com';
const PASSWORD = 'demo-password-1234';

if (!DATABASE_PATH.endsWith('demo.db')) throw new Error(`Only for a demo database, not ${DATABASE_PATH}`);
runMigrations();
if (ctx.sqlite.prepare('SELECT 1 FROM user').get()) {
  console.log(`Demo data is already there. Sign in: ${EMAIL} / ${PASSWORD}`);
  process.exit(0);
}

let seed = 7;
const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
const int = (from: number, to: number): number => from + Math.floor(random() * (to - from + 1));
const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
const chance = (p: number): boolean => random() < p;
const day = (offset: number): string => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const stamp = (offset: number): string => `${day(offset)}T12:00:00.000Z`;
const set = (table: string, id: string, values: Record<string, unknown>): void => {
  const cols = Object.keys(values);
  ctx.sqlite.prepare(`UPDATE "${table}" SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => values[c]), id);
};
const make = (kind: Parameters<typeof create>[1], input: Record<string, unknown>): string =>
  (create(ctx, kind, input) as { id: string }).id;

type Spec = { name: string; icon: string; parent?: string; tasks: number; things: string[]; areas: string[] };
const PROJECTS: Spec[] = [
  {
    name: 'Harbour', icon: '⚓', tasks: 1400,
    things: ['berth booking', 'tide table', 'crew roster', 'mooring fee', 'arrival alert', 'fuel dock', 'weather panel', 'gate code', 'invoice', 'chart view'],
    areas: ['Booking', 'Payments', 'Notifications', 'Map', 'Admin'],
  },
  {
    name: 'Harbour mobile', icon: '📱', parent: 'Harbour', tasks: 700,
    things: ['login screen', 'offline cache', 'push message', 'QR check-in', 'dark theme', 'photo upload', 'home widget', 'deep link'],
    areas: ['Android', 'iOS', 'Sync', 'Design'],
  },
  {
    name: 'Lantern (game)', icon: '🏮', tasks: 1500,
    things: ['lighthouse level', 'fog shader', 'boat physics', 'inventory', 'dialogue box', 'save slot', 'sound mix', 'seagull AI', 'lamp puzzle', 'storm event'],
    areas: ['Gameplay', 'Art', 'Audio', 'Story', 'Engine'],
  },
  {
    name: 'Website', icon: '🌐', tasks: 600,
    things: ['pricing page', 'blog index', 'sign-up form', 'changelog', 'press kit', 'docs search', 'footer', 'status page'],
    areas: ['Content', 'SEO', 'Design', 'Infra'],
  },
  {
    name: 'Home lab', icon: '🧪', tasks: 800,
    things: ['backup job', 'reverse proxy', 'metrics board', 'DNS record', 'container update', 'UPS monitor', 'photo library', 'VPN peer'],
    areas: ['Network', 'Storage', 'Monitoring', 'Security'],
  },
];

const VERBS = ['Add', 'Fix', 'Redesign', 'Test', 'Document', 'Speed up', 'Simplify', 'Translate', 'Refactor', 'Review', 'Ship', 'Investigate'];
const DETAILS = ['on small screens', 'after a restart', 'for new users', 'with empty data', 'in slow networks', 'for admins', 'when offline', '', '', '', ''];
const TAGS = ['bug', 'feature', 'ui', 'backend', 'performance', 'docs', 'research', 'quick-win'];

const user = await createUser(ctx, { email: EMAIL, name: 'Demo', password: PASSWORD });
const ids = new Map<string, string>();
let total = 0;

function project(spec: Spec): void {
  const projectId = make('project', { name: spec.name, icon: spec.icon, ...(spec.parent ? { parentId: ids.get(spec.parent) } : {}) });
  ids.set(spec.name, projectId);
  claim(ctx, projectId, user.id);
  const thing = (): string => pick(spec.things);
  const title = (): string => `${pick(VERBS)} ${thing()} ${pick(DETAILS)}`.trim();
  const marks = ctx.sqlite.prepare('SELECT id FROM mark WHERE project_id = ?').pluck().all(projectId) as string[];
  const desc = (): string =>
    chance(0.25)
      ? `The ${thing()} does not behave as expected ${pick(DETAILS)}.\n\n- [x] Reproduce\n- [ ] Fix\n- [ ] Check on a second machine\n\n> Reported by the ${pick(spec.areas)} team.`
      : chance(0.3) ? `Small change around the ${thing()}.` : '';

  /* ------------------------------------------------------------------ Design book */
  const pillars = ['Calm', 'Reliable', 'Fast to learn'].map((name) => make('pillar', { projectId, name, desc: `Every part of ${spec.name} should feel ${name.toLowerCase()}.` }));
  const sections: string[] = [];
  for (const area of spec.areas) {
    const top = make('task', { projectId, title: area, doc: true, desc: `## Goal\n\nWhat ${area.toLowerCase()} means for ${spec.name}.` });
    sections.push(top);
    for (let i = 0; i < 3; i++) {
      sections.push(make('task', {
        projectId, parentId: top, title: `${area}: ${spec.things[(i * 3 + sections.length) % spec.things.length]}`,
        desc: `How the ${thing()} works.\n\n- It opens in one step\n- It keeps what was typed\n\n| Case | Expected |\n| --- | --- |\n| Online | saved at once |\n| Offline | saved later |`,
        pillars: [pick(pillars)],
      }));
    }
  }
  for (const t of spec.things) make('term', { projectId, term: t[0]!.toUpperCase() + t.slice(1), desc: `The ${t} of ${spec.name}.` });
  make('catalog', {
    projectId, name: 'Parts',
    columns: [{ id: 'c1', name: 'Name', type: 'text' }, { id: 'c2', name: 'Effort', type: 'number' }],
    rows: spec.things.map((t, i) => ({ id: `r${i}`, cells: { c1: t, c2: int(1, 8) } })),
  });

  /* ------------------------------------------------------ Releases, milestones, tasks */
  const task = (input: Record<string, unknown>, done: number, at: number): string => {
    const status = chance(done) ? 'done' : done > 0.9 ? 'done' : chance(0.15) ? 'progress' : chance(0.25) ? 'ready' : 'open';
    const id = make('task', {
      projectId, title: title(), desc: desc(), status,
      prio: chance(0.45) ? int(1, 3) : 0,
      tags: chance(0.5) ? [pick(TAGS)] : [],
      ...(chance(0.08) ? { markId: pick(marks) } : {}),
      ...(chance(0.12) ? { sectionId: pick(sections) } : {}),
      ...input,
    });
    if (status === 'done') set('task', id, { done_at: stamp(at - int(0, 20)), done_by: user.id, changelog: chance(0.4) ? title() : '' });
    total++;
    return id;
  };

  // Seven releases of six milestones: four long past, one just out, one running, one planned.
  const MILESTONES = 6;
  const perMilestone = Math.floor((spec.tasks * 0.9) / (7 * MILESTONES));
  let last = '';
  for (let r = 0; r < 7; r++) {
    // The finished ones end before today, the running one lies around it.
    const at = -200 + r * 35;
    const releaseId = make('release', { projectId, name: `0.${r + 1}.0`, title: `${pick(spec.areas)} release` });
    if (r === 0) for (const name of ['Web', 'Store']) make('stage', { releaseId, name });
    const past = r < 5;
    const done = past ? 1 : r === 5 ? 0.45 : 0.05;
    const milestones: string[] = [];
    for (let m = 0; m < MILESTONES; m++) {
      const id = make('milestone', { projectId, releaseId, title: `${spec.areas[m % spec.areas.length]} ${['basics', 'polish', 'round two'][m % 3]} 0.${r + 1}`, desc: `Everything about the ${thing()}.` });
      set('milestone', id, {
        status: past ? 'done' : r === 5 && m < 3 ? 'progress' : 'open',
        start_date: day(at + m * 3),
        // The running one still has time.
        end_date: day(at + m * 3 + (r === 5 ? 60 : 14)),
        done_at: past ? stamp(at + m * 3 + 14) : null,
        done_by: past ? user.id : null,
      });
      milestones.push(id);
      for (let n = 0; n < perMilestone; ) {
        const parent = task({ milestoneId: id }, done, at + 20);
        n++;
        if (chance(0.35)) for (let k = int(1, 4); k > 0 && n < perMilestone; k--, n++) task({ parentId: parent }, done, at + 20);
      }
    }
    if (past) {
      ctx.sqlite.prepare('UPDATE release_stage SET done_at = ? WHERE release_id = ?').run(stamp(at + 30), releaseId);
      if (r < 4) {
        for (const id of milestones) archive(ctx, 'milestone', id);
        set('release', releaseId, { archived_at: stamp(at + 32) });
      }
    }
    if (r === 5) last = milestones[0] as string;
  }

  // Loose tasks: grouped, and some not sorted at all.
  const groups = ['Bugs', 'Ideas', 'Later'].map((t) => make('group', { projectId, title: t }));
  for (let i = 0; i < spec.tasks * 0.08; i++) task({ groupId: pick(groups) }, 0.2, -5);
  for (let i = 0; i < spec.tasks * 0.02; i++) task({}, 0, 0);

  // A few dependencies inside the running milestone.
  const open = ctx.sqlite.prepare(`SELECT id FROM task WHERE milestone_id = ? AND status <> 'done'`).pluck().all(last) as string[];
  for (let i = 1; i < Math.min(open.length, 6); i++) {
    ctx.sqlite.prepare(`INSERT OR IGNORE INTO dependency (kind, from_id, to_id) VALUES ('task', ?, ?)`).run(open[i], open[i - 1]);
  }

  /* ----------------------------------------------------------------------- Notes */
  const note = (icon: string, name: string, text: string, parentId?: string): string => {
    const id = make('note', { projectId, icon, title: name, desc: text, ...(parentId ? { parentId } : {}) });
    set('note', id, { created_by: user.id });
    return id;
  };
  const home = note('🏠', `${spec.name} handbook`, `# Welcome\n\nEverything about **${spec.name}** in one place.\n\n- [x] Set up the project\n- [x] Invite the team\n- [ ] Plan the next release\n\n| Area | State |\n| --- | --- |\n${spec.areas.map((a, i) => `| ${a} | ${['on track', 'at risk', 'done'][i % 3]} |`).join('\n')}`);
  const meetings = note('🗓️', 'Meeting notes', 'One page per week.', home);
  for (let w = 1; w <= 8; w++) {
    note('📝', `Week of ${day(-7 * w).slice(5)}`, `## Decisions\n\n- The ${thing()} comes first\n- We drop the old ${thing()}\n\n## To do\n\n- [${w > 1 ? 'x' : ' '}] ${title()}\n- [ ] ${title()}\n\n> Keep it small.`, meetings);
  }
  for (const [icon, name] of [['💡', 'Ideas'], ['📌', 'Decisions'], ['📚', 'Research'], ['🎯', 'Goals']] as const) {
    const page = note(icon, name, `## ${name}\n\n${spec.things.slice(0, 4).map((t) => `- About the **${t}**: ${title()}`).join('\n')}`, home);
    note('📄', `${name}: ${thing()}`, `Notes on the ${thing()}.\n\n\`\`\`js\nconst ready = true;\n\`\`\``, page);
  }
}

ctx.sqlite.transaction(() => PROJECTS.forEach(project))();
console.log(`Demo data is ready: ${PROJECTS.length} projects, ${total} tasks.\nSign in: ${EMAIL} / ${PASSWORD}`);
process.exit(0);
