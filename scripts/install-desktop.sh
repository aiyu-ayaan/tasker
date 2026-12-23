#!/bin/sh
# Install, update or remove the Tasker desktop app on Linux (x86_64), for this user, no root.
#
#   curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
#   ... | sh -s -- --channel beta     beta builds and stable ones
#   ... | sh -s -- --channel alpha    every build
#   ... | sh -s -- --version 0.0.1    a specific release
#   ... | sh -s -- --check            show the installed and the newest version, change nothing
#   ... | sh -s -- --force            reinstall even when up to date
#   ... | sh -s -- --uninstall        remove it (settings stay in ~/.config/Tasker)
#
# Without --channel it takes the newest stable release; if there is none, the newest beta; else the newest alpha.
# Running it again updates, and keeps a --channel given before.
#
# POSIX sh: it is piped into whatever `sh` is, which on Debian and Ubuntu is dash.
set -eu

API="${TASKER_RELEASES_URL:-https://api.github.com/repos/aiyu-ayaan/tasker/releases?per_page=100}"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
DIR="$DATA_HOME/tasker-desktop"
APP="$DIR/Tasker.AppImage"
BIN="$HOME/.local/bin/tasker"
DESKTOP_FILE="$DATA_HOME/applications/tasker.desktop"
ICON_FILE="$DATA_HOME/icons/hicolor/512x512/apps/tasker.png"

CHANNEL=auto
CHANNEL_SET=0
VERSION=""
CHECK=0
FORCE=0
UNINSTALL=0

die() { printf 'error: %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --channel) CHANNEL="${2:?--channel needs a value}"; CHANNEL_SET=1; shift 2 ;;
    --version) VERSION="${2:?--version needs a value}"; VERSION="${VERSION#v}"; shift 2 ;;
    --check) CHECK=1; shift ;;
    --force) FORCE=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h | --help) echo "options: --channel auto|stable|beta|alpha, --version X, --check, --force, --uninstall"; exit 0 ;;
    *) die "unknown option: $1" ;;
  esac
done
[ "$(id -u)" -ne 0 ] || die "run this as the user who will use Tasker, not as root."
if [ "$CHANNEL_SET" -eq 0 ] && [ -f "$DIR/channel" ]; then CHANNEL="$(cat "$DIR/channel")"; fi
case "$CHANNEL" in auto | stable | beta | alpha) ;; *) die "--channel must be auto, stable, beta or alpha" ;; esac

refresh_menus() {
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q "$DATA_HOME/applications" 2>/dev/null || true
}

if [ "$UNINSTALL" -eq 1 ]; then
  if [ -L "$BIN" ] && [ "$(readlink "$BIN")" = "$APP" ]; then rm -f "$BIN"; fi
  rm -f "$APP" "$APP.part" "$DIR/VERSION" "$DIR/channel" "$DESKTOP_FILE" "$ICON_FILE"
  rmdir "$DIR" 2>/dev/null || true
  refresh_menus
  echo "Tasker is removed. Its settings are kept in ${XDG_CONFIG_HOME:-$HOME/.config}/Tasker."
  exit 0
fi

case "$(uname -m)" in x86_64 | amd64) ;; *) die "Tasker for Linux is built for x86_64 only; this machine is $(uname -m)." ;; esac

if command -v curl >/dev/null 2>&1; then
  fetch() { curl -fsSL --retry 3 "$1"; }
  fetch_to() { curl -fL --retry 3 --progress-bar -o "$2" "$1"; }
elif command -v wget >/dev/null 2>&1; then
  fetch() { wget -qO- "$1"; }
  fetch_to() { wget -q --show-progress -O "$2" "$1"; }
else
  die "curl or wget is needed."
fi

releases="$(fetch "$API")" || die "could not reach GitHub. Try again in a while."
# One line per AppImage: stage (0 alpha, 1 beta, 2 stable), a sortable version, version, URL.
found="$(printf '%s\n' "$releases" | grep -oE 'https://[^"]*/Tasker-[0-9][^"/]*\.AppImage' | sort -u |
  awk '{
    v = $0; sub(/.*\/Tasker-/, "", v); sub(/\.AppImage$/, "", v)
    if (v !~ /^[0-9]+\.[0-9]+\.[0-9]+(-(alpha|beta)\.[0-9]+)?$/) next
    split(v, p, /[.-]/)
    stage = p[4] == "alpha" ? 0 : p[4] == "beta" ? 1 : 2
    printf "%d %08d.%08d.%08d.%d.%08d %s %s\n", stage, p[1], p[2], p[3], stage, p[5], v, $0
  }')"

if [ -n "$VERSION" ]; then
  newest="$(printf '%s\n' "$found" | awk -v want="$VERSION" '$3 == want')"
else
  case "$CHANNEL" in
    stable) min=2 ;;
    beta) min=1 ;;
    alpha) min=0 ;;
    # auto: the steadiest stage that has a release at all.
    auto) min="$(printf '%s\n' "$found" | cut -d' ' -f1 | sort -n | tail -n 1)" ;;
  esac
  newest="$(printf '%s\n' "$found" | awk -v min="${min:-0}" 'NF && $1 >= min' | sort -k2,2 | tail -n 1)"
fi
[ -n "$newest" ] || die "no Linux build found for ${VERSION:-channel $CHANNEL}. See https://github.com/aiyu-ayaan/tasker/releases"
label="$(printf '%s' "$newest" | cut -d' ' -f3)"
url="$(printf '%s' "$newest" | cut -d' ' -f4)"

INSTALLED=""
[ ! -f "$APP" ] || INSTALLED="$(cat "$DIR/VERSION" 2>/dev/null || true)"
if [ "$CHECK" -eq 1 ]; then
  echo "Installed: ${INSTALLED:-none}    Newest ($CHANNEL): $label"
  exit 0
fi
mkdir -p "$DIR"
[ "$CHANNEL_SET" -eq 0 ] || echo "$CHANNEL" >"$DIR/channel"
if [ "$INSTALLED" = "$label" ] && [ "$FORCE" -eq 0 ]; then
  echo "Tasker $label is already installed. Use --force to reinstall it."
  exit 0
fi

echo "Downloading Tasker $label..."
trap 'rm -f "$APP.part"' EXIT INT TERM
fetch_to "$url" "$APP.part" || die "the download failed. Nothing was changed."
[ "$(head -c 4 "$APP.part" | tail -c 3)" = ELF ] || die "that is not an AppImage. Nothing was changed."
chmod 755 "$APP.part"
mv -f "$APP.part" "$APP"
trap - EXIT INT TERM
echo "$label" >"$DIR/VERSION"

tmp="$(mktemp -d)"
(cd "$tmp" && "$APP" --appimage-extract 'usr/share/icons/*' >/dev/null 2>&1) || true
icon="$(find "$tmp" -name '*.png' | sort -V | tail -n 1)"
if [ -n "$icon" ]; then
  mkdir -p "$(dirname "$ICON_FILE")"
  cp "$icon" "$ICON_FILE"
else
  echo "warning: no icon found in the AppImage; the menu entry gets a generic one." >&2
fi
rm -rf "$tmp"

mkdir -p "$(dirname "$DESKTOP_FILE")" "$(dirname "$BIN")"
cat >"$DESKTOP_FILE" <<ENTRY
[Desktop Entry]
Type=Application
Name=Tasker
Comment=Tasks, milestones, releases and notes
Exec="$APP" --no-sandbox %U
Icon=$ICON_FILE
Terminal=false
Categories=Office;
StartupWMClass=tasker
ENTRY
refresh_menus
# Never overwrite a `tasker` command that is not ours to replace.
if [ ! -e "$BIN" ] || [ -L "$BIN" ]; then ln -sf "$APP" "$BIN"; fi

echo "Tasker $label is installed: find it in your applications menu, or run 'tasker'."
[ -e /dev/fuse ] || echo "warning: FUSE is missing; install fuse3 so Tasker starts faster." >&2
