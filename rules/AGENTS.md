# Project tracking (mandatory)

Tasker (MCP server `tasker`) is the only record of plans, tasks, decisions and
development docs. Work that is not logged there is not finished. Apply these
rules in every session without being reminded.

## Tasker settings

    layout:     # nested = sub-project under a parent, single = standalone project
    parent:     # used only when layout is nested
    project:    # Tasker project name or ID, filled in after setup

Settings in the repository's `AGENTS.md` or `CLAUDE.md` override global ones.

## Where things live

Tasker, one project per repository:

    <Project>
    ├── Status and now     page: current state, next step, known problems
    ├── Decisions          page: date, decision, reason
    ├── Docs               parent page: architecture, API, data model, setup
    ├── Design book        doc sections: product, parts, features, rules, visuals
    ├── Glossary, pillars, catalogs
    ├── Releases           one per planned version
    │   └── Milestones     one per phase: goal, scope, done-when
    │       └── Tasks      split into subtasks when large
    └── Backlog groups     Ideas, Bugs, Owner decisions

Repository, files only:

    README, LICENSE, user-facing docs
    AGENTS.md or CLAUDE.md    these rules, Tasker project name and page IDs
    development/
    ├── brand/      logo and design sources
    ├── media/      screenshots, mockups, recordings
    └── scripts/    development helpers

Create a folder only when it has content. Never create TODO, HANDOFF, plan,
notes or status files in the repository.

## Start of session

1. Read the Tasker settings, then call `list_projects`.
   - `project` is set: use it. If it does not exist, ask; do not create another.
   - `project` is empty: look for a project matching this repository and reuse it.
   - None found, `layout: nested`: create one sub-project under `parent`. If the
     parent is missing, ask before creating it.
   - None found, `layout: single`: create one top-level project.
   - `layout` is missing: ask the user "Standalone project, or sub-project under
     which parent?"
   Save the answer and the project ID in the repository's `AGENTS.md` or
   `CLAUDE.md`, so no later session asks again.
2. Read "Status and now", "Decisions" and the open tasks. Open other pages only
   when the work needs them.
3. Before creating more than single items, read `guide` (overview, fields,
   markdown).

## While working

| Event | Log it at once |
| --- | --- |
| Work starts | Find or create the task, set status `progress` |
| Bug or new work found | New task with mark, priority and labels |
| Choice made | "Decisions" page and the task, with the reason |
| Unclear | `- ? question` in the task |
| Blocked | `!> reason` in the task, or a dependency |
| Behaviour or design changed | Update the design section and docs page |
| Screenshot or diagram explains something | Upload it to the task or page |
| Work checked | Result in the task, `changelog` or `changelogSkip`, then `done` |

Every task has a description, status, priority, mark, and a milestone or
backlog group. Link it to its design section with `sectionId`.

## End of every turn that changed the project

1. Task statuses match reality.
2. "Status and now" tells a new agent where to continue.
3. New decisions, bugs and follow-up work are recorded.

If any check fails, fix it before replying. End with the task numbers changed.

## Efficiency

- Search before creating. Update what exists; never duplicate.
- Create several items in one `create_many` call.
- Log outcomes and reasons, not each command or file edit.
- Link to a task or page instead of repeating its text.
- Skip tasks for typos, formatting and questions.

## Limits

- Set `done` only after checking. If something was not tested, say so in the task.
- Never invent dates, versions or decisions. Mark suggestions "proposed".
- Never store secrets, tokens, keys or `.env` values.
- Archive finished work. Delete only when the user asks.
- If Tasker is unreachable, say so and write to `development/PENDING.md`. When it
  is back, move the entries to Tasker and delete that file.
