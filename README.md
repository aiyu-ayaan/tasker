# Tasker agent plugin

Makes AI agents record plans, tasks, decisions and docs in [Tasker](https://github.com/aiyu-ayaan/tasker), from the
start of every session, without being reminded.

There is one text, [`rules/AGENTS.md`](rules/AGENTS.md). Every agent gets that same file; only the way it arrives
differs.

## You need

- A Tasker server, connected to your agent as the MCP server `tasker`
- `sh` and `awk` for the hook (on Windows: Git Bash)

## Install

`<repo>` is the address of this repository, or the path of a local copy.

| Agent | How | The rules arrive through |
| --- | --- | --- |
| Claude Code | `claude plugin marketplace add <repo>`, then `claude plugin install tasker-agent@tasker-agent` | `SessionStart` hook |
| Codex | `codex plugin marketplace add <repo>`, then `codex plugin add tasker-agent@tasker-agent`, then trust the hook in `/hooks` | `SessionStart` hook |
| GitHub Copilot CLI | `copilot plugin marketplace add <repo>`, then `copilot plugin install tasker-agent@tasker-agent` | `SessionStart` hook |
| Antigravity | `agy plugin install <path of a local copy>` | plugin rule, always on |
| OpenCode, Cursor and any other agent that reads `AGENTS.md` | copy `rules/AGENTS.md` into the repository, or add its text to the `AGENTS.md` there | the agent itself |

Use one way per agent, or the rules are loaded twice.

Tried with Claude Code, Codex, Antigravity CLI and OpenCode on Linux. Copilot CLI and Cursor follow their
documentation and have not been tried.

## Settings

`layout` and `parent` say where a new project goes in Tasker: `nested` under a parent project, or `single`. Claude Code
takes them from the plugin's settings. In every other agent, write them into your global or the repository's `AGENTS.md`:

    layout: nested
    parent: My projects

Without them the agent asks once and saves the answer in the repository.

## Test

    sh tests/session-start.sh

It needs Python 3.
