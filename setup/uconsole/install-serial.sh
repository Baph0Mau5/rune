#!/bin/bash
# Let the person at the computer open ESP32 boards and Rune Link on USB serial (no uucp group,
# no logout): a udev rule tags the usual USB serial chips with uaccess, so logind gives the
# active session an ACL on the port, the way the RTL-SDR already works.
#
#   sudo bash install-serial.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
cat > /etc/udev/rules.d/70-rune-serial.rules <<'EOF'
# Rune / Sigil: ESP32 boards, Rune Link dongles and common USB-serial bridges, for the logged-in user.
SUBSYSTEM=="tty", ATTRS{idVendor}=="303a", TAG+="uaccess"
# Silicon Labs CP210x, WCH CH340/CH9102, FTDI
SUBSYSTEM=="tty", ATTRS{idVendor}=="10c4", ATTRS{idProduct}=="ea60", TAG+="uaccess"
SUBSYSTEM=="tty", ATTRS{idVendor}=="1a86", ATTRS{idProduct}=="7523|55d4|55d3", TAG+="uaccess"
SUBSYSTEM=="tty", ATTRS{idVendor}=="0403", TAG+="uaccess"
EOF
# The uConsole's GPS is on its UART: keep gpsd off Sigil boards' CP210x ports (it grabbed them as GPS).
HERE="$(cd "$(dirname "$0")" && pwd)"
if [ -e /etc/systemd/system/uconsole-gpsd.service ] && [ -f "$HERE/udev/26-rune-no-gpsd-cp210x.rules" ]; then
  install -m 0644 "$HERE/udev/26-rune-no-gpsd-cp210x.rules" /etc/udev/rules.d/26-rune-no-gpsd-cp210x.rules
fi
udevadm control --reload
udevadm trigger --subsystem-match=tty --action=change
udevadm settle
echo "Installed. USB serial ports of those chips now open without root:"
ls -l /dev/ttyACM* /dev/ttyUSB* 2>/dev/null || true
