# shellcheck shell=bash
# Shared helpers for SIGIL boot scripts.
SIGIL_CONF=/etc/sigil/sigil.conf
# shellcheck disable=SC1090
[ -r "$SIGIL_CONF" ] && . "$SIGIL_CONF"
DATA_DIR=${DATA_DIR:-/var/lib/sigil}
RUN_DIR=/run/sigil
mkdir -p "$RUN_DIR"

is_usb_iface() { readlink -f "/sys/class/net/$1/device" 2>/dev/null | grep -q '/usb'; }

wifi_ifaces() {
  local p
  for p in /sys/class/net/*/phy80211; do
    [ -e "$p" ] && basename "$(dirname "$p")"
  done
}

iface_by_mac() {
  local i want=${1,,}
  for i in $(wifi_ifaces); do
    [ "$(cat "/sys/class/net/$i/address")" = "$want" ] && { echo "$i"; return 0; }
  done
  return 1
}

# Prints the interface reserved for the control AP (never used for capture).
control_iface() {
  if [ -s "$RUN_DIR/control_iface" ]; then cat "$RUN_DIR/control_iface"; return 0; fi
  [ "${AP_ENABLE:-yes}" = yes ] || return 1
  case "${CONTROL_IFACE:-auto}" in
    auto) local i; for i in $(wifi_ifaces); do is_usb_iface "$i" || { echo "$i"; return 0; }; done; return 1 ;;
    *:*:*:*:*:*) iface_by_mac "$CONTROL_IFACE" ;;
    *) echo "$CONTROL_IFACE" ;;
  esac
}
