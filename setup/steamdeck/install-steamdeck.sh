#!/usr/bin/env bash
# Install or update Rune on a Steam Deck (SteamOS), and add it to the Steam library so it runs in
# Gaming Mode. Run it in Desktop Mode. Nothing here touches SteamOS's read-only system, so OS
# updates never remove Rune.
#
# Easiest: download Rune-SteamDeck.zip from the latest release, open it, double-click "Install Rune".
# Or in Konsole, from the unzipped folder:   bash install-steamdeck.sh
#
# What it does:
#   1. Rune itself: the AppImage beside this script (from the zip), or the latest release from GitHub
#      (no GitHub account needed).
#      Checked against SHA256SUMS.txt, then installed as ~/Applications/Rune.AppImage.
#   2. Desktop Mode: a Rune entry in the app menu.
#   3. Gaming Mode: a Rune entry in the Steam library (Non-Steam), with artwork, started full screen.
#      Steam closes for a few seconds while this is written, then opens again.
#   4. Optional: USB serial access for ESP32 boards and Rune Link dongles (one rule in /etc, which
#      SteamOS keeps across updates; it needs your admin password, and helps you set one).
#   5. Optional: ADS-B (aircraft on 1090 MHz with an RTL-SDR or HackRF): a prebuilt dump1090-fa in
#      ~/.local/share/rune, and a rule in /etc so the SDRs work without root (setup/install-adsb.sh).
#
# Options: --yes (no questions), --remove (take Rune off this Deck; your logs and settings stay),
#          --no-steam (skip the Steam library entry).
set -euo pipefail

REPO=Baph0Mau5/rune
ASSET=Rune-linux-x86_64.AppImage
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPDIR="$HOME/Applications"
APPIMAGE="$APPDIR/Rune.AppImage"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
SHARE="$DATA/rune-steamdeck"           # launcher, artwork and log
TOOLS="$DATA/rune-installer"           # older installers kept a GitHub CLI here: --remove clears it
STEAM="$HOME/.local/share/Steam"
RULE=/etc/udev/rules.d/70-rune-serial.rules
YES=0; REMOVE=0; DOSTEAM=1
for a in "$@"; do
  case "$a" in
    --yes|-y) YES=1 ;;
    --remove|--uninstall) REMOVE=1 ;;
    --no-steam) DOSTEAM=0 ;;
    *) echo "unknown option $a" >&2; exit 2 ;;
  esac
done

say() { printf '\n\033[1;32m==>\033[0m \033[1m%s\033[0m\n' "$*"; }
info() { printf '    %s\n' "$*"; }
warn() { printf '\033[1;33m !!\033[0m %s\n' "$*"; }
die() { printf '\n\033[1;31m xx\033[0m %s\n\n' "$*" >&2; exit 1; }
ask() { # ask "question" -> 0 for yes (Enter means yes)
  [ "$YES" = 1 ] && return 0
  local r; read -r -p "    $1 [Y/n] " r </dev/tty || r=
  [[ -z "$r" || "$r" =~ ^[Yy] ]]
}
has() { command -v "$1" >/dev/null 2>&1; }
[ "$(id -u)" = 0 ] && die "Run this as yourself (deck), not with sudo: it asks for the password itself when it needs it."
[ "$(uname -m)" = x86_64 ] || die "This installer is for the Steam Deck (x86_64). This is $(uname -m)."
. /etc/os-release 2>/dev/null || true
if [ "${ID:-}" != steamos ]; then
  warn "This is ${PRETTY_NAME:-not SteamOS}, not SteamOS. On other Linux systems use install.sh instead."
  ask "Carry on anyway (it installs the AppImage and a Steam shortcut)?" || exit 1
fi
if [ "${XDG_CURRENT_DESKTOP:-}" = gamescope ] || [ -n "${SteamGamepadUI:-}" ]; then
  die "Switch to Desktop Mode first (Steam button > Power > Switch to Desktop), then run this again."
fi

steam_running() { pgrep -x steam >/dev/null 2>&1 || pgrep -f 'ubuntu12_32/steam' >/dev/null 2>&1; }
STEAM_WAS_RUNNING=0
close_steam() { # Steam rewrites its shortcut list when it quits, so it must be closed while we edit it
  steam_running || return 0
  STEAM_WAS_RUNNING=1
  info "Closing Steam for a moment (it opens again by itself)..."
  steam -shutdown >/dev/null 2>&1 || true
  local i
  for i in $(seq 1 60); do steam_running || return 0; sleep 1; done
  die "Steam did not close. Quit it (right-click its icon in the taskbar > Exit Steam), then run this again."
}
reopen_steam() {
  [ "$STEAM_WAS_RUNNING" = 1 ] || return 0
  info "Opening Steam again"
  (setsid steam >/dev/null 2>&1 &) || true
}

# ---------- the Steam library entry (shortcuts.vdf is a binary file; this edits it safely) ----------
steam_shortcut() { # steam_shortcut add|remove
  python3 -I - "$1" "$STEAM" "$SHARE/rune-steam.sh" "$SHARE/art" <<'PY'
import os, sys, struct, zlib, shutil, time
mode, steam, exe, art = sys.argv[1:5]
NAME = 'Rune'

def parse(b, i=0):
    out = {}
    while True:
        t = b[i]; i += 1
        if t == 0x08:
            return out, i
        j = b.index(0, i); key = b[i:j].decode('utf-8', 'replace'); i = j + 1
        if t == 0x00:
            out[key], i = parse(b, i)
        elif t == 0x01:
            j = b.index(0, i); out[key] = b[i:j].decode('utf-8', 'replace'); i = j + 1
        elif t == 0x02:
            out[key] = ('i32', struct.unpack_from('<i', b, i)[0]); i += 4
        elif t == 0x03:
            out[key] = ('f32', struct.unpack_from('<f', b, i)[0]); i += 4
        elif t == 0x07:
            out[key] = ('u64', struct.unpack_from('<Q', b, i)[0]); i += 8
        else:
            raise ValueError('unknown field type %d in shortcuts.vdf' % t)

def dump(d):
    o = bytearray()
    for k, v in d.items():
        kb = k.encode() + b'\0'
        if isinstance(v, dict):
            o += b'\x00' + kb + dump(v)
        elif isinstance(v, str):
            o += b'\x01' + kb + v.encode() + b'\0'
        elif v[0] == 'i32':
            o += b'\x02' + kb + struct.pack('<i', v[1])
        elif v[0] == 'f32':
            o += b'\x03' + kb + struct.pack('<f', v[1])
        elif v[0] == 'u64':
            o += b'\x07' + kb + struct.pack('<Q', v[1])
    return bytes(o) + b'\x08'

quoted = '"%s"' % exe
# The id Steam itself gives a non-Steam shortcut; the artwork files are named after it.
uid = (zlib.crc32((quoted + NAME).encode()) & 0xffffffff) | 0x80000000
signed = uid - (1 << 32)
users = []
ud = os.path.join(steam, 'userdata')
if os.path.isdir(ud):
    users = [u for u in os.listdir(ud) if u.isdigit() and u != '0' and os.path.isdir(os.path.join(ud, u, 'config'))]
if not users:
    print('NOUSER'); sys.exit(0)

for u in users:
    cfg = os.path.join(ud, u, 'config'); f = os.path.join(cfg, 'shortcuts.vdf')
    root = {'shortcuts': {}}
    if os.path.exists(f):
        with open(f, 'rb') as fh:
            raw = fh.read()
        if raw:
            if raw[0] != 0:
                raise SystemExit('shortcuts.vdf of user %s does not look right: left alone' % u)
            root, _ = parse(raw, 0)
            root.setdefault('shortcuts', {})
            shutil.copy2(f, f + '.before-rune')
    sc = root['shortcuts']
    ours = lambda e: isinstance(e, dict) and (e.get('AppName') == NAME or e.get('appname') == NAME) and 'rune-steam.sh' in (e.get('Exe') or e.get('exe') or '')
    kept = [e for e in sc.values() if not ours(e)]
    if mode == 'add':
        kept.append({
            'appid': ('i32', signed), 'AppName': NAME, 'Exe': quoted, 'StartDir': '"%s"' % os.path.dirname(exe),
            'icon': os.path.join(art, 'icon.png'), 'ShortcutPath': '', 'LaunchOptions': '',
            'IsHidden': ('i32', 0), 'AllowDesktopConfig': ('i32', 1), 'AllowOverlay': ('i32', 1),
            'OpenVR': ('i32', 0), 'Devkit': ('i32', 0), 'DevkitGameID': '', 'DevkitOverrideAppID': ('i32', 0),
            'LastPlayTime': ('i32', int(time.time())), 'FlatpakAppID': '', 'tags': {},
        })
    root['shortcuts'] = {str(i): e for i, e in enumerate(kept)}
    tmp = f + '.tmp'
    with open(tmp, 'wb') as fh:
        fh.write(dump(root))
    os.replace(tmp, f)
    grid = os.path.join(cfg, 'grid'); os.makedirs(grid, exist_ok=True)
    pics = {'portrait.png': '%dp.png', 'wide.png': '%d.png', 'hero.png': '%d_hero.png', 'logo.png': '%d_logo.png'}
    for src, dst in pics.items():
        d = os.path.join(grid, dst % uid)
        if mode == 'add' and os.path.exists(os.path.join(art, src)):
            shutil.copyfile(os.path.join(art, src), d)
        elif mode == 'remove' and os.path.exists(d):
            os.remove(d)
print('OK %d %d' % (uid, len(users)))
PY
}

# ---------- remove ----------
if [ "$REMOVE" = 1 ]; then
  say "Removing Rune from this Steam Deck"
  if [ -d "$STEAM/userdata" ]; then
    close_steam
    steam_shortcut remove >/dev/null && info "Taken out of the Steam library"
    reopen_steam
  fi
  rm -f "$APPIMAGE" "$DATA/applications/rune.desktop" "$HOME/.local/bin/rune" "$DATA/icons/hicolor/256x256/apps/rune.png"
  rm -rf "$SHARE" "$TOOLS"
  rm -f "$HOME/Desktop/Rune.desktop"
  if [ -x "$HOME/.local/share/rune/adsb/bin/dump1090-fa" ] && [ -f "$HOME/.local/share/rune/setup/install-adsb.sh" ] \
     && ask "Also remove the ADS-B decoder (dump1090-fa)?"; then
    bash "$HOME/.local/share/rune/setup/install-adsb.sh" --remove $([ "$YES" = 1 ] && echo --yes) || warn "Could not remove the ADS-B decoder"
  fi
  if [ -f "$RULE" ] && ask "Also remove the USB serial rule (needs your password)?"; then
    sudo rm -f "$RULE" && sudo udevadm control --reload || warn "Could not remove $RULE"
  fi
  say "Rune is removed. Your logs (~/Documents/Rune) and settings (~/.config/Rune) were kept."
  exit 0
fi

cat <<'EOF'

  ____  _   _ _   _ _____
 |  _ \| | | | \ | | ____|    Steam Deck installer
 | |_) | | | |  \| |  _|      Takes a few minutes. Press Enter to answer "yes" to any question.
 |  _ <| |_| | |\  | |___
 |_| \_\\___/|_| \_|_____|
EOF

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
mkdir -p "$APPDIR" "$SHARE" "$DATA/applications" "$HOME/.local/bin"

# ---------- 1. Rune ----------
say "Step 1 of 5: Rune"
LOCAL=""
for f in "$HERE/$ASSET" "$HERE/Rune.AppImage"; do [ -f "$f" ] && { LOCAL=$f; break; }; done
if [ -n "$LOCAL" ]; then
  info "Using $(basename "$LOCAL") from this folder"
  if [ -f "$HERE/SHA256SUMS.txt" ] && grep -q " $(basename "$LOCAL")\$" "$HERE/SHA256SUMS.txt"; then
    (cd "$HERE" && grep " $(basename "$LOCAL")\$" SHA256SUMS.txt | sha256sum -c --quiet -) \
      || die "$(basename "$LOCAL") is damaged (it does not match SHA256SUMS.txt). Download the zip again."
    info "Checksum OK"
  fi
  SRC=$LOCAL
else
  B="https://github.com/$REPO/releases/latest/download"
  info "Downloading the latest Rune (about 150 MB)"
  { curl -fsSL --retry 3 -o "$TMP/$ASSET" "$B/$ASSET" && curl -fsSL --retry 3 -o "$TMP/SHA256SUMS.txt" "$B/SHA256SUMS.txt"; } \
    || die "Could not download Rune. Check the Deck is online (Wi-Fi icon in the taskbar), then run this again."
  (cd "$TMP" && grep " $ASSET\$" SHA256SUMS.txt | sha256sum -c --quiet -) || die "The download does not match the release checksum. Run this again."
  info "Checksum OK"
  SRC="$TMP/$ASSET"
fi
install -m 0755 "$SRC" "$APPIMAGE.new" && mv -f "$APPIMAGE.new" "$APPIMAGE"
ln -sf "$APPIMAGE" "$HOME/.local/bin/rune"
info "Installed: $APPIMAGE"

# Artwork: from the zip, else from inside the AppImage (resources/setup/steamdeck/art).
mkdir -p "$SHARE/art"
if [ -d "$HERE/art" ]; then cp -f "$HERE"/art/*.png "$SHARE/art/"
else
  (cd "$TMP" && "$APPIMAGE" --appimage-extract 'resources/setup/steamdeck/art/*' >/dev/null 2>&1) || true
  cp -f "$TMP"/squashfs-root/resources/setup/steamdeck/art/*.png "$SHARE/art/" 2>/dev/null || true
fi

# The Gaming Mode launcher: full screen, X11 (Gaming Mode runs X apps through gamescope), a log
# for when something goes wrong.
cat > "$SHARE/rune-steam.sh" <<EOF
#!/usr/bin/env bash
# Started by the Rune entry in the Steam library. Log: $SHARE/rune.log
LOG="$SHARE/rune.log"
[ -f "\$LOG" ] && [ "\$(stat -c %s "\$LOG")" -gt 2000000 ] && mv -f "\$LOG" "\$LOG.old"
echo "--- \$(date) Rune start (\${XDG_CURRENT_DESKTOP:-?})" >>"\$LOG"
ARGS=()
if [ "\${XDG_CURRENT_DESKTOP:-}" = gamescope ] || [ -n "\${SteamGamepadUI:-}" ]; then
  ARGS+=(--ozone-platform=x11 --fullscreen)
fi
exec "$APPIMAGE" "\${ARGS[@]}" "\$@" >>"\$LOG" 2>&1
EOF
chmod 0755 "$SHARE/rune-steam.sh"
# Keep a copy of this installer, so "run it again" (update) and --remove always have it at hand.
[ "$HERE" = "$SHARE" ] || install -m 0755 "${BASH_SOURCE[0]}" "$SHARE/install-steamdeck.sh"

# ---------- 2. Desktop Mode app menu ----------
say "Step 2 of 5: the app menu (Desktop Mode)"
[ -f "$SHARE/art/icon.png" ] && install -Dm644 "$SHARE/art/icon.png" "$DATA/icons/hicolor/256x256/apps/rune.png"
cat > "$DATA/applications/rune.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Rune
GenericName=Wardriving
Comment=Wardriving with Sigil boards, Flippers, SDRs and LoRa
Exec=$APPIMAGE %U
Icon=rune
Terminal=false
Categories=Network;Utility;
StartupWMClass=Rune
EOF
has update-desktop-database && update-desktop-database -q "$DATA/applications" 2>/dev/null || true
info "Rune is in the app menu under Internet"

# ---------- 3. Gaming Mode (Steam library) ----------
say "Step 3 of 5: the Steam library (Gaming Mode)"
STEAM_OK=0
if [ "$DOSTEAM" = 0 ]; then info "Skipped (--no-steam)"
elif [ ! -d "$STEAM/userdata" ]; then
  warn "Steam has not been set up on this Deck yet. Log in to Steam once, then run this again."
else
  close_steam
  if out=$(steam_shortcut add 2>&1) && [[ "$out" == OK* ]]; then
    STEAM_OK=1; info "Added: Library > Non-Steam > Rune"
  elif [[ "${out:-}" == NOUSER* ]]; then
    warn "No Steam account found on this Deck. Log in to Steam once, then run this again."
  else
    warn "Could not add Rune to Steam: $out"
    info "You can add it by hand: Steam > Games > Add a Non-Steam Game > Browse > $SHARE/rune-steam.sh"
  fi
  reopen_steam
fi

# ---------- 4. USB serial (ESP32 boards, Rune Link dongles) ----------
say "Step 4 of 5: USB boards and dongles"
info "Rune needs a small rule to talk to ESP32 boards and Rune Link dongles over USB."
info "It goes in /etc (SteamOS keeps it across updates) and needs your admin (sudo) password."
if [ -f "$RULE" ]; then info "Already set up"
elif ask "Set up USB access now?"; then
  rulesrc="$TMP/70-rune-serial.rules"
  if [ -f "$HERE/70-rune-serial.rules" ]; then cp "$HERE/70-rune-serial.rules" "$rulesrc"
  else
    (cd "$TMP" && "$APPIMAGE" --appimage-extract 'resources/setup/linux/70-rune-serial.rules' >/dev/null 2>&1) || true
    cp "$TMP/squashfs-root/resources/setup/linux/70-rune-serial.rules" "$rulesrc" 2>/dev/null || true
  fi
  if [ ! -s "$rulesrc" ]; then warn "Could not find the USB rule in this copy of Rune: skipped."
  else
    pw=$(passwd -S "$USER" 2>/dev/null | awk '{print $2}') || pw=
    if [ -z "$pw" ]; then
      if ask "Have you made an admin (sudo) password on this Deck before?"; then pw=P; else pw=NP; fi
    fi
    if [ "$pw" != P ]; then
      info ""
      info "This Deck has no admin password yet. Make one now: type it twice (nothing shows while you type)."
      info "Remember it: SteamOS asks for it whenever something changes the system."
      passwd </dev/tty || warn "No password set: skipped. Run this installer again to try once more."
    fi
    if sudo install -m 0644 "$rulesrc" "$RULE"; then
      sudo udevadm control --reload && sudo udevadm trigger --subsystem-match=tty --action=change || true
      info "Done: unplug and replug any board that is already connected"
    else
      warn "Not set up (wrong password?). Run this installer again any time to try once more."
    fi
  fi
else info "Skipped: run this installer again any time to set it up"
fi

# ---------- 5. ADS-B (optional) ----------
say "Step 5 of 5: ADS-B (aircraft, with an RTL-SDR or HackRF)"
if [ -x "$HOME/.local/share/rune/adsb/bin/dump1090-fa" ] && ! ask "ADS-B is installed. Install it again (updates it)?"; then info "Kept as it is"
elif ask "Set up ADS-B? (about 10 MB; SDR access needs your admin password)"; then
  adsb="$HERE/install-adsb.sh"
  if [ ! -f "$adsb" ]; then
    (cd "$TMP" && "$APPIMAGE" --appimage-extract 'resources/setup/install-adsb.sh' >/dev/null 2>&1) || true
    adsb="$TMP/squashfs-root/resources/setup/install-adsb.sh"
  fi
  if [ ! -f "$adsb" ]; then warn "This copy of Rune has no ADS-B installer: update Rune, then run this again."
  else
    # The zip carries the decoder; otherwise install-adsb.sh downloads it from the release.
    bash "$adsb" $([ "$YES" = 1 ] && echo --yes) || warn "ADS-B was not set up. Inside Rune, War Rig > ADS-B shows the command to try again."
  fi
else info "Skipped: War Rig > ADS-B inside Rune shows the command to set it up later"
fi

echo
say "All set!"
if [ "$STEAM_OK" = 1 ]; then
cat <<EOF
    Gaming Mode: Steam button > Power > Switch to Gaming Mode, then Library > Non-Steam > Rune.
                 Use the touchscreen, or the right trackpad as a mouse (press it to click).
                 Steam + X opens the keyboard. Steam button > Exit Game closes Rune.
EOF
fi
cat <<EOF
    Desktop Mode: app menu > Internet > Rune.
    Update Rune: Settings > Updates inside Rune.
    Update Rune by hand: bash $SHARE/install-steamdeck.sh
    Remove Rune:         bash $SHARE/install-steamdeck.sh --remove
EOF
echo
