#!/bin/bash
# Install Rune's LoRa receiver on a uConsole with the HackerGadgets AIO v2.
#
#   sudo bash install-lora.sh [--user NAME] [--region US] [--lora-tunnel DIR]
#
# What it does (nothing else is touched):
#   /opt/rune-lora/               root-owned code: LoRa Tunnel (patched branch uconsole-aiov2),
#                                 rune_lora.py and a Python venv (spidev, gpiod, cryptography)
#   /etc/udev/rules.d/60-rune-lora.rules   gpiochip* -> group gpio, spidev1.0 -> group spi (0660)
#   /etc/systemd/system/rune-lora@.service LoRa capture (and, once turned on in Rune, mesh messages) as that user; stops meshtasticd
#                                 while it runs (one program per radio); not started at boot
#   /etc/systemd/system/meshtasticd.service.d/10-gpiochip.conf
#                                 writes the RP1 GPIO chip number into meshtasticd's config before it
#                                 starts (CM5 numbers it differently between boots; without it
#                                 meshtasticd looks for gpiochip0 and aborts)
#   /etc/polkit-1/rules.d/50-rune-lora.rules  the active local user may start/stop/restart their
#                                 rune-lora@ unit and meshtasticd without a password (Rune's button)
#   ~USER/.config/lora-tunnel/config.json     created only if missing: region + mode "both"
set -euo pipefail

USER_NAME=${SUDO_USER:-}
REGION=US
SRC=""
while [ $# -gt 0 ]; do
  case "$1" in
    --user) USER_NAME=$2; shift 2 ;;
    --region) REGION=$2; shift 2 ;;
    --lora-tunnel) SRC=$2; shift 2 ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
[ -n "$USER_NAME" ] && id "$USER_NAME" >/dev/null || { echo "give --user NAME" >&2; exit 1; }
HOME_DIR=$(getent passwd "$USER_NAME" | cut -d: -f6)
SRC=${SRC:-$HOME_DIR/Work/lora-tunnel}
HERE=$(cd "$(dirname "$0")" && pwd)
DEST=/opt/rune-lora

git -C "$SRC" rev-parse --verify -q uconsole-aiov2 >/dev/null || { echo "$SRC has no uconsole-aiov2 branch" >&2; exit 1; }
for f in /usr/include/gpiod.h; do [ -e "$f" ] || { echo "missing $f (pacman -S libgpiod)" >&2; exit 1; }; done

echo "== code -> $DEST"
install -d -m 0755 "$DEST"
rm -rf "$DEST/lora-tunnel.new"; install -d "$DEST/lora-tunnel.new"
# The committed branch, plus any uncommitted fixes in cap.py from the working tree.
git -C "$SRC" archive uconsole-aiov2 cardputer-zero | tar -x -C "$DEST/lora-tunnel.new"
install -m 0644 "$SRC/cardputer-zero/lora_tunnel_zero/cap.py" "$DEST/lora-tunnel.new/cardputer-zero/lora_tunnel_zero/cap.py"
rm -rf "$DEST/lora-tunnel"; mv "$DEST/lora-tunnel.new" "$DEST/lora-tunnel"
install -m 0755 "$HERE/lora/rune_lora.py" "$DEST/rune_lora.py"
install -m 0755 "$HERE/lora/meshtasticd-gpiochip" "$DEST/meshtasticd-gpiochip"
if [ ! -x "$DEST/venv/bin/python" ]; then python3 -m venv "$DEST/venv"; fi
"$DEST/venv/bin/pip" install -q --disable-pip-version-check spidev 'gpiod>=2.2' cryptography
chown -R root:root "$DEST"; chmod -R go-w "$DEST"

echo "== groups gpio, spi -> udev"
getent group gpio >/dev/null || groupadd -r gpio
getent group spi >/dev/null || groupadd -r spi
cat > /etc/udev/rules.d/60-rune-lora.rules <<'EOF'
# Rune LoRa receiver (rune-lora@.service): GPIO chips and the AIO v2 LoRa SPI device.
SUBSYSTEM=="gpio", KERNEL=="gpiochip*", GROUP="gpio", MODE="0660"
SUBSYSTEM=="spidev", KERNEL=="spidev1.0", GROUP="spi", MODE="0660"
EOF
udevadm control --reload
udevadm trigger --subsystem-match=gpio --subsystem-match=spidev --action=change
udevadm settle

echo "== rune-lora@.service"
cat > /etc/systemd/system/rune-lora@.service <<EOF
[Unit]
Description=Rune LoRa radio for %i (LoRa Tunnel on the AIO v2 SX1262; transmits only when turned on in Rune)
Conflicts=meshtasticd.service
After=uconsole-gpsd.service meshtasticd.service

[Service]
User=%i
SupplementaryGroups=gpio spi
Environment=LORA_TUNNEL_BOARD=uconsole-aiov2
ExecStart=$DEST/venv/bin/python $DEST/rune_lora.py --source $DEST/lora-tunnel/cardputer-zero
Restart=on-failure
RestartSec=10
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/home/%i
PrivateTmp=yes
ProtectKernelTunables=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
EOF

echo "== meshtasticd: GPIO chip by label before start"
install -d /etc/systemd/system/meshtasticd.service.d
cat > /etc/systemd/system/meshtasticd.service.d/10-gpiochip.conf <<EOF
[Service]
ExecStartPre=$DEST/meshtasticd-gpiochip /etc/meshtasticd/config.yaml
EOF

echo "== polkit"
cat > /etc/polkit-1/rules.d/50-rune-lora.rules <<'EOF'
// Rune: the active local user may start/stop their own LoRa receiver and meshtasticd.
polkit.addRule(function (action, subject) {
  if (action.id !== "org.freedesktop.systemd1.manage-units" || !subject.local || !subject.active) return;
  var unit = action.lookup("unit"), verb = action.lookup("verb");
  if ((unit === "rune-lora@" + subject.user + ".service" || unit === "meshtasticd.service") &&
      (verb === "start" || verb === "stop" || verb === "restart")) return polkit.Result.YES;
});
EOF

CFG="$HOME_DIR/.config/lora-tunnel/config.json"
if [ ! -e "$CFG" ]; then
  echo "== $CFG (region $REGION, Meshtastic LONG_FAST + MeshCore)"
  sudo -u "$USER_NAME" install -d -m 0700 "$HOME_DIR/.config/lora-tunnel"
  sudo -u "$USER_NAME" sh -c "umask 077; printf '{\"region\": \"%s\", \"mode\": \"both\"}\n' '$REGION' > '$CFG'"
fi

systemctl daemon-reload
# Already running (an update): restart it so the new code is the one listening.
if systemctl is-active --quiet "rune-lora@$USER_NAME"; then
  systemctl restart "rune-lora@$USER_NAME" && echo "Restarted rune-lora@$USER_NAME with the new version."
fi
echo
echo "Installed. Start:  systemctl start rune-lora@$USER_NAME   (or the button in Rune)"
echo "Status file:      $HOME_DIR/LoRaTunnel/rune-status.json"
echo "Back to Meshtastic: systemctl start meshtasticd   (stops the receiver)"
