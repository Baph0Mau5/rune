#!/usr/bin/env bash
# ADS-B for Rune, on any Linux (Steam Deck, Arch, Ubuntu, Fedora, Kali, uConsole...): installs the
# prebuilt dump1090-fa (RTL-SDR and HackRF; a PortaPack in HackRF mode is a HackRF) and its offline
# aircraft database. Nothing to compile, no package manager, works on SteamOS's read-only system.
#
#   bash install-adsb.sh                 Rune-adsb-linux-<arch>.tar.gz beside this script, or the
#                                        latest Rune release (no GitHub account needed)
#   bash install-adsb.sh FILE.tar.gz     that file
#
# Goes into ~/.local/share/rune/adsb (Rune finds it as ~/.local/bin/dump1090-fa) and
# ~/.local/share/rune/adsb-db. Then, once per computer, with your sudo password: a udev rule so the
# SDRs work without root, and the DVB-T TV driver kept off RTL-SDR dongles (both in /etc, which
# SteamOS keeps across updates).
#
# Options: --yes (no questions), --no-root (skip the /etc part), --remove.
set -euo pipefail

REPO=Baph0Mau5/rune
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
DEST="$HOME/.local/share/rune/adsb"      # where desktop/adsb.js looks, whatever $XDG_DATA_HOME says
DB="$HOME/.local/share/rune/adsb-db"
LINK="$HOME/.local/bin/dump1090-fa"
RULE=/etc/udev/rules.d/70-rune-sdr.rules
BLACKLIST=/etc/modprobe.d/rune-rtl-sdr.conf
YES=0; ROOT=1; REMOVE=0; FILE=""
for a in "$@"; do
  case "$a" in
    --yes|-y) YES=1 ;;
    --no-root) ROOT=0 ;;
    --remove|--uninstall) REMOVE=1 ;;
    -*) echo "unknown option $a" >&2; exit 2 ;;
    *) FILE=$a ;;
  esac
done

say() { printf '\n\033[1;32m==>\033[0m \033[1m%s\033[0m\n' "$*"; }
info() { printf '    %s\n' "$*"; }
warn() { printf '\033[1;33m !!\033[0m %s\n' "$*"; }
die() { printf '\n\033[1;31m xx\033[0m %s\n\n' "$*" >&2; exit 1; }
ask() { # Enter means yes
  [ "$YES" = 1 ] && return 0
  local r; read -r -p "    $1 [Y/n] " r </dev/tty || r=
  [[ -z "$r" || "$r" =~ ^[Yy] ]]
}
[ "$(id -u)" = 0 ] && die "Run this as yourself, not with sudo: it asks for the password itself when it needs it."

if [ "$REMOVE" = 1 ]; then
  say "Removing Rune's ADS-B decoder"
  [ -L "$LINK" ] && rm -f "$LINK"
  rm -rf "$DEST" "$DB"
  if { [ -f "$RULE" ] || [ -f "$BLACKLIST" ]; } && [ "$ROOT" = 1 ] && ask "Also remove the SDR rule and driver blacklist (needs your password)?"; then
    sudo rm -f "$RULE" "$BLACKLIST" && sudo udevadm control --reload || warn "Could not remove them"
  fi
  info "Done"
  exit 0
fi

case "$(uname -m)" in
  x86_64) ARCH=x86_64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  *) die "There is no prebuilt ADS-B decoder for $(uname -m)." ;;
esac
ASSET="Rune-adsb-linux-$ARCH.tar.gz"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

# ---------- find the tarball ----------
if [ -z "$FILE" ] && [ -f "$HERE/$ASSET" ]; then FILE="$HERE/$ASSET"; fi
if [ -n "$FILE" ]; then
  [ -f "$FILE" ] || die "$FILE does not exist."
  sums="$(dirname "$FILE")/SHA256SUMS.txt"
  if [ -f "$sums" ] && grep -q " $(basename "$FILE")\$" "$sums"; then
    (cd "$(dirname "$FILE")" && grep " $(basename "$FILE")\$" SHA256SUMS.txt | sha256sum -c --quiet -) \
      || die "$(basename "$FILE") is damaged (it does not match SHA256SUMS.txt). Download it again."
  fi
else
  say "Downloading the ADS-B decoder"
  B="https://github.com/$REPO/releases/latest/download"
  curl -fsSL --retry 3 -o "$TMP/$ASSET" "$B/$ASSET" && curl -fsSL --retry 3 -o "$TMP/SHA256SUMS.txt" "$B/SHA256SUMS.txt" \
    || die "Could not download $ASSET from the latest Rune release. Check this computer is online, then run this again."
  (cd "$TMP" && grep " $ASSET\$" SHA256SUMS.txt | sha256sum -c --quiet -) || die "The download does not match the release checksum. Run this again."
  FILE="$TMP/$ASSET"
fi

# ---------- install (no root) ----------
say "Installing dump1090-fa"
mkdir -p "$TMP/x" "$(dirname "$DEST")" "$HOME/.local/bin"
tar -xzf "$FILE" -C "$TMP/x"
P="$TMP/x/rune-adsb"
[ -x "$P/bin/dump1090-fa" ] || die "$(basename "$FILE") is not a Rune ADS-B package."
"$P/bin/dump1090-fa" --help 2>&1 | grep -q device-type \
  || die "The prebuilt dump1090-fa does not run here: $("$P/bin/dump1090-fa" --help 2>&1 | head -1)"
rm -rf "$DEST.new"; mkdir -p "$DEST.new"
cp -r "$P/bin" "$P/lib" "$DEST.new/"
cp "$P"/VERSION "$P"/*.rules "$P"/*.conf "$DEST.new/" 2>/dev/null || true
rm -rf "$DEST"; mv "$DEST.new" "$DEST"
rm -rf "$DB"; cp -r "$P/db" "$DB"
# An older from-source build left a real file here: the link replaces it.
rm -f "$LINK"; ln -s "$DEST/bin/dump1090-fa" "$LINK"
info "$(cat "$DEST/VERSION" 2>/dev/null || echo dump1090-fa)"
info "Aircraft database: $(ls "$DB" | wc -l) files"

# ---------- SDR access (root, once) ----------
need=0
cmp -s "$DEST/70-rune-sdr.rules" "$RULE" 2>/dev/null || need=1
cmp -s "$DEST/rune-rtl-sdr.conf" "$BLACKLIST" 2>/dev/null || need=1
if [ "$ROOT" = 0 ]; then :
elif [ "$need" = 0 ]; then info "SDR access already set up"
else
  say "SDR access"
  info "So Rune can open RTL-SDR and HackRF without root, and the TV driver leaves RTL-SDRs alone."
  info "Two small files in /etc; this needs your admin (sudo) password."
  if ask "Set it up now?"; then
    if sudo install -m 0644 "$DEST/70-rune-sdr.rules" "$RULE" && sudo install -m 0644 "$DEST/rune-rtl-sdr.conf" "$BLACKLIST"; then
      sudo udevadm control --reload && sudo udevadm trigger --subsystem-match=usb --action=change || true
      sudo modprobe -r dvb_usb_rtl28xxu rtl2832_sdr rtl2832 rtl2830 2>/dev/null || true
      info "Done: unplug and replug any SDR that is already connected"
    else
      warn "Not set up (wrong password, or none set: on a Steam Deck make one with passwd). Run this again to retry."
    fi
  else info "Skipped: run this again any time to set it up"
  fi
fi

say "ADS-B is ready: open Rune > War Rig > ADS-B and press Start."
