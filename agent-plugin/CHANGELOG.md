# Changelog

The version stands in `plugin.json`, `.claude-plugin/plugin.json` and `.codex-plugin/plugin.json`. An agent fetches an
update only when it changes.

## 0.2.1 (2026-12-29)

- Claude Code: status line and `/tasker` follow changes made elsewhere within 10 seconds, instead of five minutes

## 0.2.0 (2026-12-26)

- The plugin now comes from `aiyu-ayaan/tasker`. From 0.1.0: remove the marketplace `tasker-agent` and add it again
- The rules say how an agent asks for access to a project and what it tells you
- Claude Code: status line, toasts and the pane `/tasker` with the state of the project

## 0.1.0 (2026-12-25)

First public version.

- The rules for working with Tasker, handed to the agent by a session start hook (Claude Code, Codex, Copilot CLI)
- For Antigravity as a plugin, for other agents as a copy of `rules/AGENTS.md`
- Settings `layout` and `parent`
- MIT licence
