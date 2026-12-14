#!/usr/bin/env bash
# Install or update Rune on Linux, in one go:
#
#   curl -fsSLO https://github.com/Baph0Mau5/rune/releases/latest/download/install.sh && bash install.sh
#
# No GitHub account needed. It works out which Rune package fits this computer, downloads it from
# the latest release, checks it against the release checksums, installs it with your system's
# package manager, then offers the optional radio tools.
#
#   Ubuntu, Debian, Pop!_OS, Mint, Kali, Parrot  -> .deb (amd64)
#   Fedora (and other dnf systems)              -> .rpm (x86_64)
#   Arch, Manjaro, EndeavourOS, Omarchy         -> pacman package (x86_64)
#   uConsole / any ARM64 (arm64)                -> .deb on apt systems, pacman package on Arch ARM,
#                                                  AppImage anywhere else
#   anything else (x86_64)                      -> AppImage in ~/Applications
#
# Options: --appimage (use the AppImage even where a package exists), --yes (no questions: install
# the extras), --no-extras.
set -euo pipefail

REPO=Baph0Mau5/rune
YES=0; EXTRAS=ask; FORCE_APPIMAGE=0
for a in "$@"; do
  case "$a" in
    --yes|-y) YES=1 ;;
    --no-extras) EXTRAS=no ;;
    --appimage) FORCE_APPIMAGE=1 ;;
    *) echo "unknown option $a" >&2; exit 2 ;;
  esac
done

say() { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!!\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mxx\033[0m %s\n' "$*" >&2; exit 1; }
ask() { # ask "question" -> 0 for yes (default yes)
  [ "$YES" = 1 ] && return 0
  local r; read -r -p "$1 [Y/n] " r </dev/tty || r=
  [[ -z "$r" || "$r" =~ ^[Yy] ]]
}
[ "$(id -u)" = 0 ] && die "Run this as yourself, not root: it asks for sudo when it needs it."
SUDO=sudo

# ---------- what is this computer ----------
. /etc/os-release 2>/dev/null || true
ID=${ID:-unknown}; LIKE=${ID_LIKE:-}
ARCH=$(uname -m)
case "$ARCH" in x86_64|amd64) ARCH=x86_64 ;; aarch64|arm64) ARCH=arm64 ;; *) die "Rune is built for x86_64 and arm64; this is $ARCH." ;; esac
has() { command -v "$1" >/dev/null 2>&1; }
PM=none
if has apt-get; then PM=apt; elif has dnf; then PM=dnf; elif has pacman; then PM=pacman; fi
UCONSOLE=0
grep -qiE "clockwork|uconsole" /proc/device-tree/model 2>/dev/null && UCONSOLE=1

# Steam Deck: SteamOS has pacman but a read-only system, so it gets its own installer (AppImage in
# your home folder, plus a Steam library entry for Gaming Mode).
if [ "$ID" = steamos ]; then
  say "This is a Steam Deck: handing over to the Steam Deck installer"
  D=$(mktemp -d); B="https://github.com/$REPO/releases/latest/download"
  if curl -fsSL -o "$D/install-steamdeck.sh" "$B/install-steamdeck.sh" && curl -fsSL -o "$D/SHA256SUMS.txt" "$B/SHA256SUMS.txt" \
     && (cd "$D" && grep " install-steamdeck.sh\$" SHA256SUMS.txt | sha256sum -c --quiet -); then
    exec bash "$D/install-steamdeck.sh" $([ "$YES" = 1 ] && echo --yes)
  fi
  die "On the Steam Deck, download Rune-SteamDeck.zip from https://github.com/$REPO/releases/latest (in Desktop Mode, with the browser), open it and double-click \"Install Rune\"."
fi

if [ "$FORCE_APPIMAGE" = 1 ]; then KIND=appimage
elif [ "$ARCH" = arm64 ]; then
  case "$PM" in apt) KIND=deb ;; pacman) KIND=pacman ;; *) KIND=appimage ;; esac
else
  case "$PM" in apt) KIND=deb ;; dnf) KIND=rpm ;; pacman) KIND=pacman ;; *) KIND=appimage ;; esac
fi
if [ "$ARCH" = arm64 ]; then
  case "$KIND" in deb) ASSET=Rune-uconsole-arm64.deb ;; pacman) ASSET=Rune-uconsole-arm64.pkg.tar.zst ;; *) ASSET=Rune-uconsole-arm64.AppImage ;; esac
else
  case "$ID" in kali|parrot) DEB=$ID ;; *) DEB=ubuntu ;; esac
  case "$KIND" in deb) ASSET=Rune-$DEB-amd64.deb ;; rpm) ASSET=Rune-fedora-x86_64.rpm ;; pacman) ASSET=Rune-arch-x86_64.pkg.tar.zst ;; *) ASSET=Rune-linux-x86_64.AppImage ;; esac
fi
say "This is ${PRETTY_NAME:-$ID} on $ARCH$([ "$UCONSOLE" = 1 ] && echo ' (uConsole)'): installing $ASSET"

# ---------- GitHub CLI and login ----------
pm_install() { # pm_install pkg... (quietly skips names this system does not have)
  local p
  for p in "$@"; do
    case "$PM" in
      apt) $SUDO apt-get install -y -qq "$p" >/dev/null 2>&1 || warn "not available here: $p" ;;
      dnf) $SUDO dnf install -y -q "$p" >/dev/null 2>&1 || warn "not available here: $p" ;;
      pacman) $SUDO pacman -S --needed --noconfirm "$p" >/dev/null 2>&1 || warn "not available here: $p" ;;
    esac
  done
}
has curl || die "This needs curl: install it with your package manager, then run this again."

# ---------- download and check ----------
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
# The latest release's tag: where github.com/<repo>/releases/latest redirects to (no API, no limit).
TAG=$(curl -fsSIL -o /dev/null -w '%{url_effective}' "https://github.com/$REPO/releases/latest" | sed -n 's#.*/releases/tag/##p')
[ -n "$TAG" ] || die "Could not reach GitHub. Check this computer is online, then run this again."
fetch() { curl -fsSL --retry 3 -o "$TMP/$1" "https://github.com/$REPO/releases/download/$TAG/$1"; }
say "Downloading Rune $TAG"
{ fetch "$ASSET" && fetch SHA256SUMS.txt; } || die "Could not download $ASSET from Rune $TAG. Check this computer is online, then run this again."
(cd "$TMP" && grep " $ASSET\$" SHA256SUMS.txt | sha256sum -c --quiet -) || die "The download does not match the release checksum."
say "Checksum OK"

# ---------- install ----------
case "$KIND" in
  deb)    $SUDO apt-get install -y "$TMP/$ASSET" ;;
  rpm)    $SUDO dnf install -y "$TMP/$ASSET" ;;
  pacman) $SUDO pacman -U --noconfirm "$TMP/$ASSET" ;;
  appimage)
    mkdir -p "$HOME/Applications" "$HOME/.local/share/applications" "$HOME/.local/bin"
    install -m 0755 "$TMP/$ASSET" "$HOME/Applications/Rune.AppImage"
    ln -sf "$HOME/Applications/Rune.AppImage" "$HOME/.local/bin/rune"
    cat > "$HOME/.local/share/applications/rune.desktop" <<EOF
[Desktop Entry]
Name=Rune
Comment=Wardriving with Sigil boards, Flippers, SDRs and LoRa
Exec=$HOME/Applications/Rune.AppImage %U
Icon=rune
Terminal=false
Type=Application
Categories=Network;
StartupWMClass=Rune
EOF
    # An AppImage cannot install system files: the USB serial rule goes in here.
    fetch 70-rune-serial.rules 2>/dev/null \
      && $SUDO install -m 0644 "$TMP/70-rune-serial.rules" /etc/udev/rules.d/70-rune-serial.rules \
      && $SUDO udevadm control --reload && $SUDO udevadm trigger --subsystem-match=tty --action=change || true
    has fusermount || has fusermount3 || warn "AppImages need FUSE: install fuse2 / libfuse2 if Rune does not start."
    ;;
esac
say "Rune $TAG installed"

# ---------- optional tools ----------
if [ "$EXTRAS" = ask ] && ask "Install the optional radio tools (Bluetooth, RTL-SDR rtl_433, gpsd, iw, keyring tool, street-map importer)?"; then EXTRAS=yes; fi
if [ "$EXTRAS" = yes ]; then
  say "Installing the optional tools"
  case "$PM" in
    apt)    pm_install bluez libsecret-tools rtl-433 gpsd iw python3-pyosmium dnsmasq-base ;;
    dnf)    pm_install bluez libsecret rtl_433 gpsd iw python3-osmium dnsmasq ;;
    pacman) pm_install bluez bluez-utils libsecret rtl_433 gpsd iw python-osmium dnsmasq ;;
  esac
  has systemctl && $SUDO systemctl enable --now bluetooth >/dev/null 2>&1 || true
fi

# ---------- ADS-B (prebuilt dump1090-fa, the same on every distro) ----------
if [ "$EXTRAS" != no ] && ask "Set up ADS-B (aircraft on 1090 MHz with an RTL-SDR or HackRF; a prebuilt dump1090-fa, about 10 MB)?"; then
  if fetch install-adsb.sh 2>/dev/null; then
    (cd "$TMP" && grep " install-adsb.sh\$" SHA256SUMS.txt | sha256sum -c --quiet -) || die "install-adsb.sh does not match the release checksum."
    bash "$TMP/install-adsb.sh" $([ "$YES" = 1 ] && echo --yes) || warn "ADS-B was not set up. Inside Rune, War Rig > ADS-B shows the command to try again."
  else
    warn "Release $TAG has no ADS-B decoder yet: War Rig > ADS-B inside Rune shows how to add it later."
  fi
fi

# Updates: Settings > Updates inside Rune, no account needed.

# ---------- uConsole ----------
if [ "$UCONSOLE" = 1 ]; then
  R=/opt/Rune/resources/setup/uconsole
  [ -d "$R" ] || R=""
  if [ -n "$R" ] && ask "uConsole: install Rune's Wi-Fi capture helper (monitor mode on a USB adapter)?"; then $SUDO bash "$R/install-wifi.sh"; fi
  if [ -n "$R" ]; then echo "LoRa on the AIO v2 needs a LoRa Tunnel checkout: sudo bash $R/install-lora.sh --user $USER"; fi
fi

echo
say "All set. Start Rune from the app menu, or run: rune"
