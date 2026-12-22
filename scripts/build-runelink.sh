#!/usr/bin/env bash
# Build Rune Link for every dongle and the T-Dongle bundles, and package them for the Sigil flasher.
# Runs inside espressif/idf:v5.5.6 (the Release workflow), or here with ESP-IDF v5.5.6 exported:
#   scripts/build-runelink.sh <out dir>
# Writes <out>/rune-link-firmware.zip (rune-link/<id>/*.bin + rune-link-manifest.json), which
# sigil-sense's flasher/publish.sh adds to the public flasher site, where Rune's flasher reads it too.
set -euo pipefail
OUT=${1:?out dir}
mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd)
cd "$(dirname "$0")/.."
git config --global --add safe.directory "$PWD" 2>/dev/null || true
[ -n "${IDF_PATH:-}" ] && ! command -v idf.py >/dev/null && . "$IDF_PATH/export.sh" >/dev/null
(cd firmware/rune-link && ./build.sh all)
(cd firmware/tdongle-bundle && ./build.sh all)
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
python3 scripts/package-runelink.py --out "$work"
(cd "$work" && python3 -c "import os,sys,zipfile
z=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED)
for r,_,fs in os.walk('.'):
  for f in sorted(fs): z.write(os.path.join(r,f), os.path.relpath(os.path.join(r,f)))" "$OUT/rune-link-firmware.zip")
ls -l "$OUT/rune-link-firmware.zip"
