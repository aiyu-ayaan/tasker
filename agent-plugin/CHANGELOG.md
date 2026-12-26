# Changelog

The version stands in `plugin.json`, `.claude-plugin/plugin.json` and `.codex-plugin/plugin.json`. An agent fetches an
update only when it changes.

### Not released yet

- The rules say how an agent asks for access to a project and what it tells you
- Claude Code: status line, toasts and the pane `/tasker` with the state of the project

## 0.1.0 (2026-12-25)

First public version.

- The rules for working with Tasker, handed to the agent by a session start hook (Claude Code, Codex, Copilot CLI)
- For Antigravity as a plugin, for other agents as a copy of `rules/AGENTS.md`
- Settings `layout` and `parent`
- MIT licence
