#!/bin/bash
# Everything Rune needs on the uConsole (AIO v2), in one go:
#   install-lora.sh   LoRa receiver (LoRa Tunnel engine on the SX1262), re-run to update its code
#   install-wifi.sh   Wi-Fi capture helper (monitor mode) + NetworkManager rule for USB adapters
#   install-serial.sh USB serial access (ESP32 boards, Rune Link) for the logged-in user
# GPS (gpsd) and the SDR (rtl_433) need nothing installed. Kismet stays optional (install-kismet.sh).
#
#   sudo bash install-uconsole.sh
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
bash "$HERE/install-lora.sh" "$@"
echo
bash "$HERE/install-wifi.sh" "$@"
echo
bash "$HERE/install-serial.sh"
# Pick up the new LoRa code if the receiver is running.
U=${SUDO_USER:-}
[ -n "$U" ] && systemctl try-restart "rune-lora@$U.service" || true
echo
echo "All set. Restart Rune."
