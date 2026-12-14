#!/bin/bash
# Rune package: after removal. An upgrade also runs this on some systems (rpm, pacman), so the
# command and the serial rule go only when the program is really gone.
if [ ! -e /opt/Rune/rune ]; then
  rm -f /usr/bin/rune /etc/udev/rules.d/70-rune-serial.rules
  command -v udevadm >/dev/null && udevadm control --reload 2>/dev/null || true
fi
exit 0
