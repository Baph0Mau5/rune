#!/usr/bin/env bash
# Rename electron-builder's output (desktop/dist) to the per-distro download names, checking each
# package's real architecture, and write SHA256SUMS.txt. The names have no version in them, so
# releases/latest/download/<name> links stay the same from release to release.
#   scripts/collect-release.sh desktop/dist release
# The prebuilt ADS-B decoders (scripts/build-adsb.sh) must already be in the out dir:
#   Rune-adsb-linux-x86_64.tar.gz, Rune-adsb-linux-arm64.tar.gz, and Rune-adsb-source.tar.gz (the
#   GPL source of what those bundle; every release must carry it).
set -euo pipefail
SRC=${1:?dist dir}; OUT=${2:?out dir}
mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd)
one() { local f; f=$(ls $1 2>/dev/null | head -1); [ -n "$f" ] || { echo "missing: $1" >&2; exit 1; }; echo "$f"; }
debarch() { dpkg-deb -f "$1" Architecture; }
rpmarch() { rpm -qp --qf '%{ARCH}' "$1" 2>/dev/null; }
pacarch() { bsdtar -xOf "$1" .PKGINFO | sed -n 's/^arch = //p'; }

D64=$(one "$SRC/*-amd64.deb"); [ "$(debarch "$D64")" = amd64 ]
DARM=$(one "$SRC/*-arm64.deb"); [ "$(debarch "$DARM")" = arm64 ]
R64=$(one "$SRC/*x86_64.rpm"); [ "$(rpmarch "$R64")" = x86_64 ]
P64=$(one "$SRC/*-x64.pacman"); [ "$(pacarch "$P64")" = x86_64 ]
PARM=$(one "$SRC/*-aarch64.pacman"); [ "$(pacarch "$PARM")" = aarch64 ]
A64=$(one "$SRC/*-x86_64.AppImage"); AARM=$(one "$SRC/*-arm64.AppImage")
for a in x86_64 arm64; do [ -f "$OUT/Rune-adsb-linux-$a.tar.gz" ] || { echo "missing: $OUT/Rune-adsb-linux-$a.tar.gz (scripts/build-adsb.sh $a $OUT)" >&2; exit 1; }; done
[ -f "$OUT/Rune-adsb-source.tar.gz" ] || { echo "missing: $OUT/Rune-adsb-source.tar.gz (scripts/build-adsb.sh x86_64 $OUT)" >&2; exit 1; }

# Ubuntu, Kali and Parrot take the same .deb: one download each, so everyone finds theirs.
for d in ubuntu kali parrot; do cp "$D64" "$OUT/Rune-$d-amd64.deb"; done
cp "$R64" "$OUT/Rune-fedora-x86_64.rpm"
cp "$P64" "$OUT/Rune-arch-x86_64.pkg.tar.zst"
cp "$A64" "$OUT/Rune-linux-x86_64.AppImage"
cp "$DARM" "$OUT/Rune-uconsole-arm64.deb"
cp "$PARM" "$OUT/Rune-uconsole-arm64.pkg.tar.zst"
cp "$AARM" "$OUT/Rune-uconsole-arm64.AppImage"
# Windows (x64), when it was built: the installer and the portable exe.
WSET=$(ls "$SRC"/*-setup-x64.exe 2>/dev/null | head -1 || true)
WPORT=$(ls "$SRC"/*-portable-x64.exe 2>/dev/null | head -1 || true)
[ -n "$WSET" ] && cp "$WSET" "$OUT/Rune-windows-x64-setup.exe"
[ -n "$WPORT" ] && cp "$WPORT" "$OUT/Rune-windows-x64-portable.exe"
chmod +x "$OUT"/*.AppImage
cp setup/install.sh setup/install-adsb.sh setup/linux/70-rune-serial.rules setup/steamdeck/install-steamdeck.sh "$OUT/"
(cd "$OUT" && sha256sum Rune-* install.sh install-adsb.sh install-steamdeck.sh 70-rune-serial.rules $(ls rune-link-firmware.zip 2>/dev/null) > SHA256SUMS.txt)

# Steam Deck: one zip with everything, so nobody needs a terminal or a GitHub login on the Deck.
# Unzip, double-click "Install Rune". Its own SHA256SUMS.txt checks the AppImage inside.
SD=$(mktemp -d); trap 'rm -rf "$SD"' EXIT
mkdir -p "$SD/Rune-SteamDeck"
cp "$OUT/Rune-linux-x86_64.AppImage" setup/steamdeck/install-steamdeck.sh setup/steamdeck/README.txt \
   setup/linux/70-rune-serial.rules setup/install-adsb.sh "$OUT/Rune-adsb-linux-x86_64.tar.gz" "$SD/Rune-SteamDeck/"
cp "setup/steamdeck/Install Rune.desktop" "$SD/Rune-SteamDeck/"
cp -r setup/steamdeck/art "$SD/Rune-SteamDeck/"
chmod +x "$SD/Rune-SteamDeck/"{Rune-linux-x86_64.AppImage,install-steamdeck.sh,install-adsb.sh,"Install Rune.desktop"}
(cd "$SD/Rune-SteamDeck" && sha256sum Rune-linux-x86_64.AppImage Rune-adsb-linux-x86_64.tar.gz > SHA256SUMS.txt)
rm -f "$OUT/Rune-SteamDeck.zip"
(cd "$SD" && zip -qr -X "$OUT/Rune-SteamDeck.zip" Rune-SteamDeck)
(cd "$OUT" && sha256sum Rune-SteamDeck.zip >> SHA256SUMS.txt)
ls -la "$OUT"
