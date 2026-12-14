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
command -v update-desktop-database >/dev/null && update-desktop-database -q /usr/share/applications 2>/dev/null || true
exit 0
