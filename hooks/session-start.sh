#!/bin/sh
# Prints the rules as JSON at session start. Copilot reads another field than Claude Code and Codex.
LC_ALL=C exec awk '
function setting(name, value) {
  if (value != "" && $0 ~ "^    " name ":") $0 = "    " name ": " value
}
# Not gsub: awk versions disagree about backslashes in its replacement.
function escaped(text, out, i, c) {
  for (i = 1; i <= length(text); i++) {
    c = substr(text, i, 1)
    if (c == "\\" || c == "\"") c = "\\" c
    else if (c ~ /[\001-\037]/) c = " "
    out = out c
  }
  return out
}
BEGIN {
  copilot = ENVIRON["COPILOT_CLI"] != ""
  printf "%s", copilot ? "{\"additionalContext\":\"" : "{\"hookSpecificOutput\":{\"hookEventName\":\"SessionStart\",\"additionalContext\":\""
}
{
  sub(/\r$/, "")
  setting("layout", ENVIRON["CLAUDE_PLUGIN_OPTION_LAYOUT"])
  setting("parent", ENVIRON["CLAUDE_PLUGIN_OPTION_PARENT"])
  printf "%s\\n", escaped($0)
}
END { print copilot ? "\"}" : "\"}}" }
' "${0%/*}/../rules/AGENTS.md"
