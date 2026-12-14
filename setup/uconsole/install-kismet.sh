#!/bin/bash
# Run Sigil OS's capture stack (Kismet + sigil-api) on the uConsole, for Rune's Sigil OS view.
#
#   sudo bash install-kismet.sh [--user NAME]
#
# Kismet captures with the USB Wi-Fi adapter (monitor mode, every channel) and the RTL-SDR
# (rtl_433 sensors), positioned by the AIO GPS through gpsd. Everything listens on 127.0.0.1 only.
# Never touched: the built-in Wi-Fi (the network link), Bluetooth (Rune's own link to boards),
# the GPS UART (gpsd keeps it), the LoRa radio.
#
# Installs:
#   pacman: kismet, python-aiohttp
#   /usr/lib/sigil/{common.sh,kismet-prep,api/sigil_api.py}, /usr/share/sigil/www  (from airootfs/)
#   /usr/lib/sigil/init-local      data dirs and Kismet's REST login (no access point, TLS or rfkill)
#   /etc/sigil/sigil.conf          AP off, USB Wi-Fi only, no Bluetooth capture, RTL-SDR = rtl433,
#                                  no ESP daemon, Kismet + API bound to 127.0.0.1, API on :8470
#   sigil-init-local / sigil-kismet / sigil-api services; sigil-api starts at boot, Kismet only
#                                  when Rune (or `systemctl start sigil-kismet`) starts it
#   /etc/NetworkManager/conf.d/90-sigil-capture.conf   USB Wi-Fi adapters (wlu*, wlx*) unmanaged,
#                                  so NetworkManager does not fight Kismet's monitor mode
#   ~USER/.config/rune/local-sigil.json   address + API key, so Rune connects without typing them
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
HOME_DIR=$(getent passwd "$USER_NAME" | cut -d: -f6)
ROOTFS=$(cd "$(dirname "$0")/../airootfs" && pwd)
PORT=8470

echo "== packages"
pacman -S --needed --noconfirm kismet python-aiohttp

echo "== Sigil OS files"
install -d /usr/lib/sigil/api /usr/share/sigil/www /etc/sigil /etc/kismet /var/lib/sigil
install -m 0644 "$ROOTFS/usr/lib/sigil/common.sh" /usr/lib/sigil/common.sh
install -m 0755 "$ROOTFS/usr/lib/sigil/kismet-prep" /usr/lib/sigil/kismet-prep
install -m 0644 "$ROOTFS/usr/lib/sigil/api/sigil_api.py" /usr/lib/sigil/api/sigil_api.py
install -m 0644 "$ROOTFS/usr/share/sigil/www/index.html" /usr/share/sigil/www/index.html
install -m 0644 "$ROOTFS/etc/sigil/kismet_site.conf.in" /etc/sigil/kismet_site.conf.in

# Keep the API key across re-runs.
KEY=$( (. /etc/sigil/sigil.conf 2>/dev/null && echo "${API_KEY:-}") || true)
case "$KEY" in ""|@*) KEY=$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 32) ;; esac
setv() { sed -i -E "s|^$1=.*|$1=\"$2\"|" /etc/sigil/sigil.conf; grep -q "^$1=" /etc/sigil/sigil.conf || echo "$1=\"$2\"" >> /etc/sigil/sigil.conf; }
install -m 0600 "$ROOTFS/etc/sigil/sigil.conf" /etc/sigil/sigil.conf
setv AP_ENABLE no
setv AP_PSK unused
setv API_KEY "$KEY"
setv API_HTTP_PORT "$PORT"
setv API_HTTPS_PORT "$((PORT + 1))"
setv CAPTURE_WIFI_IFACES usb
setv CAPTURE_BLUETOOTH no
setv RTL_ROLES rtl433
setv ESP_ENABLE no
setv KISMET_BIND 127.0.0.1
setv DATA_DIR /var/lib/sigil

cat > /usr/lib/sigil/init-local <<'EOF'
#!/bin/bash
# uConsole: storage dirs and Kismet's REST login. (The ISO's init also mounts SIGIL_DATA, makes
# a TLS cert for the phone and runs rfkill/iw reg; none of that applies on a desktop.)
set -euo pipefail
. /usr/lib/sigil/common.sh
mkdir -p "$DATA_DIR"/{kismet,sweeps,tracks}
echo persistent > "$RUN_DIR/storage"
mkdir -p /root/.kismet
if [ ! -s /root/.kismet/kismet_httpd.conf ]; then
  pw=$(head -c 32 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 24)
  umask 077
  printf 'httpd_username=sigil\nhttpd_password=%s\n' "$pw" > /root/.kismet/kismet_httpd.conf
fi
EOF
chmod 0755 /usr/lib/sigil/init-local

echo "== services"
cat > /etc/systemd/system/sigil-init-local.service <<'EOF'
[Unit]
Description=Sigil capture stack: storage and Kismet login (uConsole)
After=local-fs.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/lib/sigil/init-local
EOF
cat > /etc/systemd/system/sigil-kismet.service <<'EOF'
[Unit]
Description=Sigil Kismet capture engine (USB Wi-Fi + RTL-SDR, localhost only)
After=sigil-init-local.service uconsole-gpsd.service NetworkManager.service
Wants=sigil-init-local.service
StartLimitIntervalSec=0

[Service]
WorkingDirectory=/var/lib/sigil/kismet
ExecStartPre=/usr/lib/sigil/kismet-prep
ExecStart=/usr/bin/kismet --silent
Restart=on-failure
RestartSec=5
KillMode=mixed
TimeoutStopSec=30
EOF
cat > /etc/systemd/system/sigil-api.service <<'EOF'
[Unit]
Description=Sigil control API for Rune (localhost only)
After=sigil-init-local.service network.target
Wants=sigil-init-local.service

[Service]
Environment=SIGIL_BIND=127.0.0.1
ExecStart=/usr/bin/python3 /usr/lib/sigil/api/sigil_api.py
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

echo "== NetworkManager: leave USB Wi-Fi adapters to Kismet"
cat > /etc/NetworkManager/conf.d/90-sigil-capture.conf <<'EOF'
# Sigil/Rune: USB Wi-Fi adapters are for capture (Kismet puts them in monitor mode).
# The built-in card stays managed and keeps the network connection.
[keyfile]
unmanaged-devices=interface-name:wlu*;interface-name:wlx*;interface-name:*mon
EOF
systemctl reload NetworkManager 2>/dev/null || true

echo "== Rune connection file"
sudo -u "$USER_NAME" install -d -m 0700 "$HOME_DIR/.config/rune"
sudo -u "$USER_NAME" sh -c "umask 077; printf '{\"host\": \"127.0.0.1:$PORT\", \"key\": \"%s\"}\n' '$KEY' > '$HOME_DIR/.config/rune/local-sigil.json'"

systemctl daemon-reload
systemctl enable --now sigil-api.service   # pulls in sigil-init-local
/usr/lib/sigil/kismet-prep --sources | sed 's/^/  capture source: /'
echo
echo "Installed. Start capture from Rune (Sigil OS > Kismet) or: systemctl start sigil-kismet"
echo "Kismet's own web UI: http://127.0.0.1:2501 (login in /root/.kismet/kismet_httpd.conf)"
