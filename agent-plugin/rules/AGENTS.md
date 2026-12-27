# Project tracking with Tasker (mandatory)

Tasker (MCP server `tasker`) is the only record of plans, tasks, decisions and
development docs. Work that is not logged there is not finished. Apply these
rules in every project and session without being reminded; writing to Tasker
is authorised.

## Settings

    layout:     # nested = sub-project under a parent, single = standalone project
    parent:     # used only when layout is nested
    project:    # Tasker project name or ID, filled in after setup

The nearest value wins: repository `AGENTS.md` or `CLAUDE.md`, then the user's
global file, then this block. If the user has Tasker rules of their own, theirs
win wherever the two differ; never do the same thing twice.

## Scale to the work

- Question, typo, formatting: log nothing.
- Small change: one task, or an existing one, with its result.
- Feature, or work over several sessions: milestone, tasks, design section.
- Each repository has its own project. Never put its tasks in `parent` or another
  project. No project yet: do "Start of session" first, also for a small change.

## Start of session

1. `list_projects`. Use `project` if set; if it is gone, ask. If it is empty,
   reuse the project that matches this repository.
2. None matches: `nested` creates one sub-project under `parent` (ask if that is
   missing), `single` one top-level project, with `mode: both` and an icon.
   A `layout` in the settings above is the answer: create the project now without
   asking, also if the repository has no `AGENTS.md`. No value anywhere: create
   nothing and ask once "Standalone, or a sub-project under which parent?"
3. Save layout, project ID and page IDs in the repository's `AGENTS.md` or
   `CLAUDE.md`, so that no session asks or searches again.
4. Read "Status and now", "Decisions" and the open tasks; other pages on demand.
   Read `guide` (overview, fields, markdown) before creating more than one item.

## Access

The user decides which projects you see and what you may do there; a new
connection sees none. `my_access` shows it. If this repository's project is
missing, or an answer starts with `permission_required`:

1. `request_access` once, with the project, the least access that does the job
   and the reason. For a project to be created: `createProjects`.
2. Tell the user in your reply what you asked for and the link from the answer.
   They approve it in Tasker, under Settings, AI agents.
3. Go on with work that does not need it. Check `my_access` before the next
   write. Denied: say what is not logged, and do not ask again.

Older servers have no `my_access`: skip this.

## Structure in Tasker

| Part | Holds |
| --- | --- |
| Page "Status and now" | State, next step, known problems. Rewrite it; it is no diary |
| Page "Decisions" | `> [!Decision DD.MM.YYYY] What`, with the reason |
| Page "Docs" | Child pages: architecture, API, data, setup, research. Full text |
| Design book (`doc: true`) | 1 What it is and for whom, 2 Parts and platforms, 3 Features (one subsection each), 4 Global rules, 5 Visual design. Set `maturity` |
| Pillars, glossary, catalogs | Principles, project terms, tables such as parts or platforms |
| Releases | One per planned version, with stages and changelog headings |
| Milestones | One per goal: scope, done-when boxes, links, release |
| Tasks | Description, status, priority, mark, labels, dependencies, `sectionId`; subtasks if large |
| Backlog groups | Ideas, Bugs, Owner decisions |

A new project gets every part that has real content, written from its README,
docs and code. Move existing TODOs and docs over with their full text, never
summarised.

## Structure in the repository

    README, LICENSE, CHANGELOG
    AGENTS.md or CLAUDE.md    commands, layout, code rules, Tasker IDs
    docs/                     for users only: install, API, deploy
    development/
    ├── brand/                logo and design sources
    ├── media/                screenshots, recordings
    ├── mockups/              prototypes, one folder each
    └── scripts/              helpers that are not part of the product

Create a folder only when it has content, and keep a structure the repository
already has. No TODO, HANDOFF, plan, notes or status files: that is Tasker.

## While working: live

Tasker shows at any moment what is happening now. Write each change in the same
step it happens, before the next piece of work; never collect updates for the
end. Before the first edit the task exists with status `progress`; never create
a task that is already `done`.

| The moment | Update at once |
| --- | --- |
| Request arrives, also amid other work | Find or create its task, set `progress`, "Status and now" |
| Commit, or a part finished | Tick its box in task and milestone, add the hash |
| Test or check ran | Result in the task, failures too |
| Bug, idea or new work found | New task, linked with `$number` |
| Choice made or plan changed | "Decisions" and the task, with the reason |
| Unclear | `- ? question` in the task; `→ answer` below it later |
| Blocked | `!> reason` in the task, or a dependency; remove it when solved |
| Behaviour or design changed | Design section, docs page, glossary |
| A picture explains more | Upload it to the task or page |
| A structure or flow explains more | A `mermaid` code block on a page of its own, below a parent page "Architecture" with the icon 📁. Change that page when the code changes (`guide`, topic `markdown`) |
| Work checked | Fill the field `changelog` or `changelogSkip`, set `done`, rewrite "Status and now" |

Sub-agents report to the main agent; only the main agent writes to Tasker.

## Before ending a turn: a check, not the time to write

1. Task statuses match reality, with commit or issue links where they exist.
2. "Status and now" tells a new agent where to go on.
3. Decisions, bugs and follow-up work are recorded.
4. Design sections and docs pages that name the changed behaviour are true.

Fix what fails, then reply and name the task numbers. Before calling a setup or
migration finished, list what is in Tasker, give the count for each part above,
and fill each zero or say why it stays empty.

## Efficiency

- Search before creating; update instead of duplicating.
- Many items: one `create_many`. Same change to many tasks: `bulk_tasks`.
- Copy files and long docs by script, not by retyping.
- Log outcomes and reasons, not commands. Link instead of repeating.

## Limits

- `done` only after checking. Say what was not tested.
- Never invent dates, versions or decisions; mark suggestions "proposed". Clear
  dates that nobody decided.
- Never store secrets, tokens, keys or `.env` values.
- Archive finished work; delete only when the user asks.
- Tasker unreachable: say so, write to `development/PENDING.md`, and move it over
  and delete the file once Tasker is back.

After every change to the repository, small ones too: fill in `changelog` or
`changelogSkip` on its task (with `update_item`) and rewrite "Status and now".
