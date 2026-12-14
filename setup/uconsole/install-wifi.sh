#!/bin/bash
# Install Rune's own Wi-Fi capture helper (monitor mode, no Kismet needed) on the uConsole.
#
#   sudo bash install-wifi.sh [--user NAME]
#
#   /opt/rune-wifi/rune_wifi.py              the helper (Python standard library only)
#   /etc/systemd/system/rune-wifi@.service    runs it as root with only the network capabilities;
#                                             Conflicts with sigil-kismet (one owner per adapter);
#                                             not started at boot: Rune starts it with a drive
#   /etc/polkit-1/rules.d/51-rune-wifi.rules  the active local user may start/stop their unit
#   /etc/udev/rules.d/80-rune-capture-nm.rules  USB Wi-Fi adapters start unmanaged by NetworkManager
#                                             (so it never auto-connects them); Rune's no-root scan
#                                             mode may still manage one for the length of a drive.
#                                             Replaces /etc/NetworkManager/conf.d/90-sigil-capture.conf
#                                             from install-kismet.sh, which nothing could override.
set -euo pipefail
USER_NAME=${SUDO_USER:-}
while [ $# -gt 0 ]; do
  case "$1" in
    --user) USER_NAME=$2; shift 2 ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
[ -n "$USER_NAME" ] && id "$USER_NAME" >/dev/null || { echo "give --user NAME" >&2; exit 1; }
HERE=$(cd "$(dirname "$0")" && pwd)
command -v iw >/dev/null || { if command -v apt-get >/dev/null; then apt-get install -y iw; elif command -v dnf >/dev/null; then dnf install -y iw; else pacman -S --needed --noconfirm iw; fi; }

echo "== helper -> /opt/rune-wifi"
install -d -m 0755 /opt/rune-wifi
install -m 0755 "$HERE/wifi/rune_wifi.py" /opt/rune-wifi/rune_wifi.py

echo "== rune-wifi@.service"
cat > /etc/systemd/system/rune-wifi@.service <<'EOF'
[Unit]
Description=Rune Wi-Fi capture for %i (monitor mode on the USB adapter, receive-only)
Conflicts=sigil-kismet.service
After=NetworkManager.service
# Resets come in bursts; never give up restarting.
StartLimitIntervalSec=0

[Service]
ExecStart=/usr/bin/python3 -I /opt/rune-wifi/rune_wifi.py --socket /run/rune-wifi/wifi.sock --owner %i
RuntimeDirectory=rune-wifi
RuntimeDirectoryMode=0755
Restart=on-failure
RestartSec=1
CapabilityBoundingSet=CAP_NET_ADMIN CAP_NET_RAW CAP_CHOWN CAP_FOWNER CAP_DAC_OVERRIDE
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=/run/rune-wifi
EOF

echo "== polkit"
cat > /etc/polkit-1/rules.d/51-rune-wifi.rules <<'EOF'
// Rune: the active local user may start/stop their own Wi-Fi capture helper.
polkit.addRule(function (action, subject) {
  if (action.id !== "org.freedesktop.systemd1.manage-units" || !subject.local || !subject.active) return;
  var unit = action.lookup("unit"), verb = action.lookup("verb");
  if (unit === "rune-wifi@" + subject.user + ".service" && (verb === "start" || verb === "stop" || verb === "restart"))
    return polkit.Result.YES;
});
EOF

echo "== NetworkManager: USB Wi-Fi unmanaged by udev (overridable), not by settings"
rm -f /etc/NetworkManager/conf.d/90-sigil-capture.conf
cat > /etc/udev/rules.d/80-rune-capture-nm.rules <<'EOF'
# Rune / Sigil: USB Wi-Fi adapters are for capture. NetworkManager leaves them alone (no
# auto-connect) unless something asks for one explicitly (Rune's scan mode, for a drive).
SUBSYSTEM=="net", ACTION=="add|change", ENV{DEVTYPE}=="wlan", KERNEL=="wlu*|wlx*", ENV{NM_UNMANAGED}="1"
EOF
udevadm control --reload
udevadm trigger --subsystem-match=net --action=change
systemctl reload NetworkManager 2>/dev/null || true

systemctl daemon-reload
echo
echo "Installed. Rune starts it with a drive (Wi-Fi > This PC, or Drive > Live)."
echo "By hand: systemctl start rune-wifi@$USER_NAME   (stops Kismet if it is running)"
