<div align="center">

<img src=".claude-plugin/icon.png" alt="Tasker logo" width="96" />

# Tasker agent plugin

### Your AI agent keeps your project plan up to date, without being reminded

Plans, tasks, decisions and docs go into [Tasker](https://github.com/aiyu-ayaan/tasker) from the start of every session.

[![Version](https://img.shields.io/github/v/release/aiyu-ayaan/tasker-agent-plugin?label=version&logo=github)](https://github.com/aiyu-ayaan/tasker-agent-plugin/releases)
[![License: MIT](https://img.shields.io/github/license/aiyu-ayaan/tasker-agent-plugin)](LICENSE)
![Claude Code](https://img.shields.io/badge/Claude%20Code-tried-2ea44f)
![Codex](https://img.shields.io/badge/Codex-tried-2ea44f)
![Antigravity](https://img.shields.io/badge/Antigravity-tried-2ea44f)
![OpenCode](https://img.shields.io/badge/OpenCode-tried-2ea44f)
![Copilot CLI](https://img.shields.io/badge/Copilot%20CLI-untried-lightgrey)

[**Quick start**](#quick-start) · [**Install**](#install) · [**In Tasker**](#what-it-looks-like-in-tasker) · [**Settings**](#settings) · [**Help**](#when-something-is-wrong)

</div>

<p align="center">
  <img src="docs/images/workflow.svg" alt="What happens in a session: the rules arrive, the agent finds the project and reads where it stopped; for every request it opens a task, works, checks and closes it, and Tasker is updated at each step" />
</p>

## Why

| Without the plugin | With the plugin |
| --- | --- |
| You remind the agent to write things down | The rules arrive by themselves at every session start |
| A new session starts from nothing | It reads "Status and now" and goes on |
| Decisions are lost in the chat | They are recorded with their reasons |
| Long rules in your own `CLAUDE.md` | One install, updated in one place |

## Quick start

Claude Code, with a running [Tasker server](https://github.com/aiyu-ayaan/tasker#quick-start). Create a token in Tasker
under **Settings, AI agents**, then:

```sh
claude mcp add --transport http --scope user tasker https://tasker.example.com/mcp --header "Authorization: Bearer <token>"
claude plugin marketplace add aiyu-ayaan/tasker-agent-plugin
claude plugin install tasker-agent@tasker-agent
```

Start a new session. That is all. Other agents: see [Install](#install).

## Install

You need a running Tasker server and an account on it. The hook needs `sh` and `awk`; on Windows, Git Bash has both.

### 1. Connect Tasker to your agent

In Tasker, open **Settings, AI agents**, and create a token. The page then shows the finished command for your agent;
copy it from there. They look like this, with your own address and token:

| Agent | Command |
| --- | --- |
| Claude Code | `claude mcp add --transport http --scope user tasker https://tasker.example.com/mcp --header "Authorization: Bearer <token>"` |
| Codex | `export TASKER_TOKEN=<token>`, then `codex mcp add tasker --url https://tasker.example.com/mcp --bearer-token-env-var TASKER_TOKEN` |
| GitHub Copilot CLI | `copilot mcp add --transport http --header "Authorization: Bearer <token>" tasker https://tasker.example.com/mcp` |
| Antigravity | `agy mcp add --type http --header "Authorization: Bearer <token>" tasker https://tasker.example.com/mcp` |
| OpenCode | `opencode mcp add --url https://tasker.example.com/mcp --header Authorization="Bearer <token>" --global tasker` |
| Others | The JSON under "Other clients" on the same page |

The server must be called `tasker`, because the rules use that name. Whoever has the token can read and change your
projects: never commit it. For encrypted projects, use the program that the same page offers.

### 2. Add the plugin

Use **one** way per agent, or the rules are loaded twice.

**Claude Code**

```sh
claude plugin marketplace add aiyu-ayaan/tasker-agent-plugin
claude plugin install tasker-agent@tasker-agent --config layout=nested --config "parent=My projects"
```

**Codex**

```sh
codex plugin marketplace add aiyu-ayaan/tasker-agent-plugin
codex plugin add tasker-agent@tasker-agent
```

Then open `/hooks` in Codex and trust the hook. Until then it does not run.

**GitHub Copilot CLI**

```sh
copilot plugin marketplace add aiyu-ayaan/tasker-agent-plugin
copilot plugin install tasker-agent@tasker-agent
```

**Antigravity**, from a local copy:

```sh
git clone https://github.com/aiyu-ayaan/tasker-agent-plugin
agy plugin install tasker-agent-plugin
```

**OpenCode, Cursor and any other agent that reads `AGENTS.md`**: copy [`rules/AGENTS.md`](rules/AGENTS.md) into your
repository. If it has an `AGENTS.md` already, add the text to that file.

### 3. Choose where projects go

| `layout` | A new repository becomes |
| --- | --- |
| `nested` | a sub-project under the project named in `parent` |
| `single` | a project of its own at the top |
| not set | the agent asks once and saves your answer in the repository |

Claude Code takes both from the command above. In every other agent, write them into your global `AGENTS.md`, or into
the one of the repository:

    layout: nested
    parent: My projects

The parent project must exist in Tasker.

### If you already have rules of your own

Rules about Tasker in your `CLAUDE.md` or `AGENTS.md` win over the plugin's where the two differ. Better remove them,
so that the agent does not read two sets.

## Check that it works

1. Start a **new** session in a repository; a running one does not have the rules yet.
2. Ask for something small: "Add a line to the README that says how to run the tests."
3. Look into Tasker. There is a project for the repository, with a task for your request and a page "Status and now".

A plain question ("What does this function do?") logs nothing. That is intended.

## What it looks like in Tasker

![Two trees. In Tasker: a project per repository with pages, a plan and a design book. In the repository: code, docs for users and an AGENTS.md with the Tasker IDs](docs/images/structure.svg)

A small repository starts with little: the project, a task and "Status and now". The other parts come when there is
something to put in them. This is an example project after some work.

**Overview.** "Status and now" says where to go on. The next session reads it first.

![The page Status and now of an example project, with what works, what comes next and known problems](docs/images/status.webp)

**Plan.** Releases, milestones and tasks. The open task holds its commits, test results and answered questions.

![The plan of the example project, with one task open beside it](docs/images/plan.webp)

**Design.** What the product is, its parts, features and rules. Tasks link to the section that they carry out.

![The design book of the example project](docs/images/design.webp)

## How it works

![The one text rules/AGENTS.md reaches Claude Code, Codex and Copilot through a hook, Antigravity through a plugin rule and other agents through a copy; all of them write to Tasker](docs/images/how-it-arrives.svg)

There is one text, [`rules/AGENTS.md`](rules/AGENTS.md); to change what agents do, change that file. The hook prints it
when a session starts, with your settings filled in, and again after the context was cleared or compacted. It sends
nothing anywhere: only the agent talks to Tasker.

| Path | Holds |
| --- | --- |
| `rules/AGENTS.md` | The rules |
| `hooks/` | The session start hook |
| `.claude-plugin/`, `.codex-plugin/`, `plugin.json` | What each agent needs to find the plugin |
| `docs/images/` | The pictures on this page |
| `tests/session-start.sh` | Checks the hook. Run `sh tests/session-start.sh`; it needs Python 3 |

## Settings

| Setting | Values | Where |
| --- | --- | --- |
| `layout` | `nested`, `single` | Plugin settings (Claude Code), or `AGENTS.md` / `CLAUDE.md` |
| `parent` | Name of a project in Tasker, only for `nested` | the same |
| `project` | Name or ID of this repository's project | `AGENTS.md` / `CLAUDE.md` of the repository; the agent fills it in |

The nearest value wins: the repository's file, then your global file, then the plugin.

## Update and remove

The current version is **0.1.0**; [CHANGELOG.md](CHANGELOG.md) says what each one changed.

| Agent | Update | Remove |
| --- | --- | --- |
| Claude Code | `claude plugin marketplace update tasker-agent`, then `claude plugin update tasker-agent@tasker-agent` | `claude plugin uninstall tasker-agent@tasker-agent` |
| Codex | `codex plugin marketplace upgrade`, then `codex plugin add tasker-agent@tasker-agent` | `codex plugin remove tasker-agent@tasker-agent` |
| Antigravity | install the new copy again | `agy plugin uninstall tasker-agent` |
| A copied file | copy it again | delete the text |

Start a new session afterwards. Removing the plugin deletes nothing in Tasker.

## When something is wrong

| What you see | Why, and what to do |
| --- | --- |
| The agent never mentions Tasker | The session is older than the plugin: start a new one. In Codex, trust the hook in `/hooks` |
| It says that it has no tool named `tasker` | Step 1 is missing, or the server has another name |
| "Not signed in" or status 401 | The token is wrong or deleted: create a new one |
| It asks for the layout in each repository | `layout` is not set, or `parent` is missing with `nested` |
| It writes `development/PENDING.md` | Tasker was unreachable. The next session moves the notes over and deletes the file |
| Everything is logged twice | The rules are loaded twice: keep the plugin or the copied text, not both |

## What was tried

The plugin was tried on Linux with Claude Code, Codex, Antigravity CLI and OpenCode. Copilot CLI and Cursor follow their
documentation and have not been tried, nor has Windows. Installing from GitHub was tried with Claude Code.

The rules were tried in small example repositories with two Claude models, one to three runs for each case:

- **Sonnet** did everything the rules ask in the last round, in a new repository and in a second session.
- **Haiku** creates the right project and the task before it edits. It often leaves out the changelog line, sometimes
  the saved IDs, and it did not bring "Status and now" up to date in a second session. Ask for it, or use a larger model.

## Contributing

Issues and pull requests are welcome. To change what agents do, change [`rules/AGENTS.md`](rules/AGENTS.md) and run
`sh tests/session-start.sh`.

<details>
<summary><b>Releasing a new version</b></summary>

1. Change the number in `plugin.json`, `.claude-plugin/plugin.json` and `.codex-plugin/plugin.json`.
2. Add a section with that number at the top of `CHANGELOG.md`.
3. Run `sh tests/session-start.sh`; it fails if the four differ.
4. Commit, push, then `gh release create v<number> --title v<number> --notes "..."`.

</details>

## Licence

[MIT](LICENSE)
