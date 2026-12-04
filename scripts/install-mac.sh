#!/usr/bin/env bash
# Baut Gitwerk lokal und ersetzt die App in /Applications durch den neuen Build.
#
#   npm run install:mac              baut (npm run dist) und installiert
#   npm run install:mac -- --no-build  installiert den vorhandenen Build aus dist/
#   npm run install:mac -- --no-open   startet Gitwerk danach nicht neu
#
# GITWERK_INSTALL_DIR ändert das Ziel (Standard: /Applications), z. B. zum Testen.
# Lädt nichts hoch: es läuft nur `npm run dist` (--publish never).
set -euo pipefail

cd "$(dirname "$0")/.."

build=1
open_after=1
for a in "$@"; do
  case "$a" in
    --no-build) build=0 ;;
    --no-open) open_after=0 ;;
    -h|--help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unbekannte Option: $a" >&2; exit 2 ;;
  esac
done

if [[ "$(uname)" != "Darwin" ]]; then
  echo "Dieses Skript ist nur für macOS." >&2
  exit 1
fi

dest_dir="${GITWERK_INSTALL_DIR:-/Applications}"
dest="$dest_dir/Gitwerk.app"

if (( build )); then
  echo "▸ Baue Gitwerk (npm run dist)…"
  npm run dist
fi

case "$(uname -m)" in
  arm64) src="dist/mac-arm64/Gitwerk.app" ;;
  *) src="dist/mac/Gitwerk.app" ;;
esac
if [[ ! -d "$src" ]]; then
  echo "Kein Build gefunden unter $src – erst ohne --no-build ausführen." >&2
  exit 1
fi

version="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$src/Contents/Info.plist" 2>/dev/null || echo '?')"

# laufende Instanz (nur die installierte) beenden, damit sie ersetzt werden kann
was_running=0
if pgrep -f "$dest/Contents/MacOS/" >/dev/null 2>&1; then
  was_running=1
  echo "▸ Beende laufendes Gitwerk…"
  osascript -e 'tell application "Gitwerk" to quit' >/dev/null 2>&1 || true
  for _ in $(seq 1 20); do
    pgrep -f "$dest/Contents/MacOS/" >/dev/null 2>&1 || break
    sleep 0.5
  done
  if pgrep -f "$dest/Contents/MacOS/" >/dev/null 2>&1; then
    echo "Gitwerk läuft noch (vielleicht wartet eine Rückfrage, z. B. wegen /ship). Bitte beenden und erneut versuchen." >&2
    exit 1
  fi
fi

echo "▸ Installiere Gitwerk ${version} nach ${dest}…"
mkdir -p "$dest_dir"
tmp="$dest_dir/.Gitwerk.app.new.$$"
rm -rf "$tmp"
# ditto erhält Signatur, Symlinks und erweiterte Attribute
ditto "$src" "$tmp"
if [[ -d "$dest" ]]; then
  old="$dest_dir/.Gitwerk.app.old.$$"
  mv "$dest" "$old"
  mv "$tmp" "$dest"
  rm -rf "$old"
else
  mv "$tmp" "$dest"
fi
# lokal gebaut, nicht heruntergeladen: keine Quarantäne
xattr -dr com.apple.quarantine "$dest" 2>/dev/null || true

echo "✓ Gitwerk $version installiert."
if (( open_after )) && { (( was_running )) || [[ -z "${GITWERK_INSTALL_DIR:-}" ]]; }; then
  open "$dest"
fi
