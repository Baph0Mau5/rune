#!/bin/bash
# Rune package: after install (deb, rpm, pacman). Replaces electron-builder's default script, so it
# does its two jobs too (the rune command and the Chromium sandbox), then lets the person at the
# computer open ESP32 boards and Rune Link dongles on USB serial without root or a group change.
ln -sf '/opt/Rune/rune' '/usr/bin/rune'
chmod 4755 '/opt/Rune/chrome-sandbox' 2>/dev/null || true
if [ -f /opt/Rune/resources/setup/linux/70-rune-serial.rules ]; then
  install -m 0644 /opt/Rune/resources/setup/linux/70-rune-serial.rules /etc/udev/rules.d/70-rune-serial.rules
  if command -v udevadm >/dev/null; then
    udevadm control --reload 2>/dev/null || true
    udevadm trigger --subsystem-match=tty --action=change 2>/dev/null || true
  fi
fi
R=/opt/Rune/resources/setup
# uConsole: its GPS is on a UART, so gpsd must not take Sigil boards' CP210x USB-serial ports
# as possible GPS (it did, and flashing or Rune's link got "device busy"). Only there: elsewhere a
# CP210x may well be someone's USB GPS.
if [ -e /etc/systemd/system/uconsole-gpsd.service ] && [ -f "$R/uconsole/udev/26-rune-no-gpsd-cp210x.rules" ]; then
  install -m 0644 "$R/uconsole/udev/26-rune-no-gpsd-cp210x.rules" /etc/udev/rules.d/26-rune-no-gpsd-cp210x.rules
  command -v udevadm >/dev/null && udevadm control --reload 2>/dev/null || true
fi
# Helpers the uConsole installers put in place get each update's copy (nothing new is installed here).
if [ -f /opt/rune-wifi/rune_wifi.py ] && [ -f "$R/uconsole/wifi/rune_wifi.py" ]; then
  install -m 0755 "$R/uconsole/wifi/rune_wifi.py" /opt/rune-wifi/rune_wifi.py
  systemctl try-restart 'rune-wifi@*.service' 2>/dev/null || true
fi
if [ -f /usr/lib/sigil/kismet-prep ] && [ -f "$R/airootfs/usr/lib/sigil/kismet-prep" ]; then
  install -m 0755 "$R/airootfs/usr/lib/sigil/kismet-prep" /usr/lib/sigil/kismet-prep
fi
command -v update-desktop-database >/dev/null && update-desktop-database -q /usr/share/applications 2>/dev/null || true
exit 0
