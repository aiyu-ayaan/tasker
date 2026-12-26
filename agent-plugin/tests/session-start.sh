#!/bin/sh
# Checks what the hook prints for each agent. Run: sh tests/session-start.sh
set -eu
cd "$(dirname "$0")/.."

context() { python3 -c 'import json,sys
d = json.load(sys.stdin)
for key in sys.argv[1].split("."): d = d[key]
sys.stdout.write(d)' "$1"; }
fail() { echo "FAIL: $1"; exit 1; }

run() { env -u COPILOT_CLI -u CLAUDE_PLUGIN_OPTION_LAYOUT -u CLAUDE_PLUGIN_OPTION_PARENT "$@" sh hooks/session-start.sh; }
nested=hookSpecificOutput.additionalContext

run | context $nested | cmp - rules/AGENTS.md || fail "rules changed on the way (Claude Code, Codex)"
run COPILOT_CLI=1 | context additionalContext | cmp - rules/AGENTS.md || fail "rules changed on the way (Copilot)"

out=$(run CLAUDE_PLUGIN_OPTION_LAYOUT=nested 'CLAUDE_PLUGIN_OPTION_PARENT=A & "B" \n C' | context $nested)
echo "$out" | grep -qxF '    layout: nested' || fail "layout is not filled in"
printf '%s\n' "$out" | grep -qxF '    parent: A & "B" \n C' || fail "parent is not filled in as written"
printf '%s\n' "$out" | grep -qF 'as a sub-project under "A & "B" \n C"' || fail "the answer is not spelled out"
run CLAUDE_PLUGIN_OPTION_LAYOUT=single | context $nested | grep -qF 'as a top-level project' || fail "the answer is not spelled out (single)"
run CLAUDE_PLUGIN_OPTION_LAYOUT=nested | context $nested | grep -qF 'has answered' && fail "nested without a parent is no answer"

# Claude Code cuts hook text above 10,000 characters, Codex above about 2,500 tokens.
[ "$(wc -m < rules/AGENTS.md)" -lt 9000 ] || fail "rules are too long for a hook"
# One version everywhere, and the changelog names it: without a new number nobody gets an update.
python3 - <<'PY' || fail "the versions differ"
import json, re
found = {json.load(open(f))["version"] for f in ("plugin.json", ".claude-plugin/plugin.json", ".codex-plugin/plugin.json")}
found.add(re.search(r"^## (\S+)", open("CHANGELOG.md").read(), re.M).group(1))
assert len(found) == 1, found
PY
echo ok
