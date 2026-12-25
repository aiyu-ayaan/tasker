#!/bin/sh
# Prints the rules as JSON at session start. Copilot reads another field than Claude Code and Codex.
LC_ALL=C exec awk '
function setting(name, value) {
  if (value != "" && $0 ~ "^    " name ":") $0 = "    " name ": " value
}
BEGIN {
  copilot = ENVIRON["COPILOT_CLI"] != ""
  printf "%s", copilot ? "{\"additionalContext\":\"" : "{\"hookSpecificOutput\":{\"hookEventName\":\"SessionStart\",\"additionalContext\":\""
}
{
  sub(/\r$/, "")
  setting("layout", ENVIRON["CLAUDE_PLUGIN_OPTION_LAYOUT"])
  setting("parent", ENVIRON["CLAUDE_PLUGIN_OPTION_PARENT"])
  gsub(/\\/, "\\\\")
  gsub(/"/, "\\\"")
  gsub(/\t/, "\\t")
  gsub(/[\001-\037]/, " ")
  printf "%s\\n", $0
}
END { print copilot ? "\"}" : "\"}}" }
' "${0%/*}/../rules/AGENTS.md"
