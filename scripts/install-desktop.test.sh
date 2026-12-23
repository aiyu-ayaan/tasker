#!/bin/sh
# Which release the installer picks. Run: sh scripts/install-desktop.test.sh
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
pick() { # expected, channel, versions...
  want="$1" channel="$2"; shift 2
  : >"$tmp/r.json"
  for v in "$@"; do echo "\"https://x/v$v/Tasker-$v.AppImage\"" >>"$tmp/r.json"; done
  got="$(HOME="$tmp" XDG_DATA_HOME="$tmp" TASKER_RELEASES_URL="file://$tmp/r.json" sh "$here/install-desktop.sh" --channel "$channel" --check 2>&1 | sed 's/.*: //')"
  case "$got" in *"$want"*) ;; *) echo "FAIL $channel [$*]: want $want, got $got"; exit 1 ;; esac
}
pick 0.0.1 auto 0.0.1 0.0.2-beta.1 0.0.3-alpha.1
pick 0.0.2-beta.1 auto 0.0.2-beta.1 0.0.3-alpha.1
pick 0.0.1-alpha.10 auto 0.0.1-alpha.2 0.0.1-alpha.10
pick 0.0.2-beta.1 beta 0.0.1 0.0.2-beta.1 0.0.3-alpha.1
pick 0.0.3-alpha.1 alpha 0.0.1 0.0.3-alpha.1
pick 'no Linux build' stable 0.0.1-alpha.1
pick 'no Linux build' auto
echo "install-desktop: ok"
