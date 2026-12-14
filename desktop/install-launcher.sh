#!/usr/bin/env bash
# Adds Rune to the app launcher for this user: icons, a .desktop entry and a `rune` command.
# Runs Rune from this checkout (electron + the web build in ./web). Rebuild the UI with `npm run web`.
# Undo: bash install-launcher.sh --remove
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
BIN="$HOME/.local/bin"
SIZES="16 24 32 48 64 128 256 512"
INSTALL_SIZE=512  # one size only: the Omarchy launcher keeps the first PNG it finds, which could be the 16 px one

if [[ "${1:-}" == "--remove" ]]; then
  rm -f "$DATA/applications/rune.desktop" "$BIN/rune" "$DATA/icons/hicolor/scalable/apps/rune.svg"
  for s in $SIZES; do rm -f "$DATA/icons/hicolor/${s}x${s}/apps/rune.png"; done
  update-desktop-database "$DATA/applications" 2>/dev/null || true
  echo "Rune launcher removed."; exit 0
fi

[[ -x "$HERE/node_modules/.bin/electron" ]] || { echo "Run 'npm install' in $HERE first."; exit 1; }
[[ -f "$HERE/web/index.html" ]] || echo "Note: no web build yet. Run 'npm run web' in $HERE before launching."

for s in $SIZES; do rm -f "$DATA/icons/hicolor/${s}x${s}/apps/rune.png"; done
install -Dm644 "$HERE/icons/rune-$INSTALL_SIZE.png" "$DATA/icons/hicolor/${INSTALL_SIZE}x${INSTALL_SIZE}/apps/rune.png"
# No SVG: the Omarchy launcher prefers an SVG when one exists, and Qt's SVG renderer drops
# the icon's glow filter and clipping, so it would look different from the rendered PNGs.
rm -f "$DATA/icons/hicolor/scalable/apps/rune.svg"

# The serial ports need the uucp group. A session started before joining it doesn't have it yet,
# so fall back to `sg uucp` (no password needed once you are a member).
mkdir -p "$BIN"
cat > "$BIN/rune" <<EOF
#!/usr/bin/env bash
cd "$HERE"
if id -nG | grep -qw uucp || ! getent group uucp | grep -qw "\$USER"; then
  exec ./node_modules/.bin/electron . "\$@"
fi
exec sg uucp -c "./node_modules/.bin/electron . \$*"
EOF
chmod +x "$BIN/rune"

cat > "$DATA/applications/rune.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Rune
GenericName=Wardriving
Comment=Sigil wardriving app: boards, Rune Link, Sub-GHz, LoRa, GPS
Exec=$BIN/rune
Icon=rune
Terminal=false
Categories=Network;Utility;
Keywords=sigil;wardrive;wifi;bluetooth;lora;flipper;
StartupWMClass=rune
EOF
update-desktop-database "$DATA/applications" 2>/dev/null || true
gtk-update-icon-cache -q "$DATA/icons/hicolor" 2>/dev/null || true
echo "Rune is in the app launcher. Command: $BIN/rune"
