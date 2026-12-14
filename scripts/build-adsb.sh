#!/usr/bin/env bash
# Build the prebuilt ADS-B decoder Rune installs on every distro and on the Steam Deck: FlightAware's
# dump1090-fa with RTL-SDR and HackRF support (a PortaPack in HackRF mode is a HackRF), its offline
# aircraft database, and the SDR udev rule. Built on Debian bullseye (glibc 2.31) with the SDR
# libraries bundled beside it, so the one build runs on SteamOS, Arch, Ubuntu, Fedora, Kali...
#
#   scripts/build-adsb.sh x86_64 release     -> release/Rune-adsb-linux-x86_64.tar.gz
#   scripts/build-adsb.sh arm64 release      -> release/Rune-adsb-linux-arm64.tar.gz (uConsole)
#
# Runs itself in Docker (arm64 on an x86_64 machine needs qemu binfmt, e.g.
# docker/setup-qemu-action in CI). The tarball holds one folder, rune-adsb/:
#   bin/dump1090-fa   lib/ (librtlsdr, libhackrf, libusb, ncurses)   db/   70-rune-sdr.rules
#   rune-rtl-sdr.conf   VERSION   SOURCES.txt   licenses/
# The x86_64 build also writes Rune-adsb-source.tar.gz: the source of everything in the bundle (GPL).
# setup/install-adsb.sh installs it.
set -euo pipefail
REV="${DUMP1090_REV:-465e0633}"   # the dump1090 version Rune was tried with
IMAGE=debian:bullseye

if [ "${1:-}" != --inside ]; then
  ARCH=${1:?x86_64 or arm64}; OUT=${2:?output dir}
  case "$ARCH" in x86_64) PLAT=linux/amd64 ;; arm64) PLAT=linux/arm64 ;; *) echo "unknown arch $ARCH" >&2; exit 2 ;; esac
  ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd)
  docker run --rm --platform "$PLAT" -e DUMP1090_REV="$REV" -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" \
    -v "$ROOT:/src:ro" -v "$OUT:/out" "$IMAGE" bash /src/scripts/build-adsb.sh --inside "$ARCH"
  ls -la "$OUT/Rune-adsb-linux-$ARCH.tar.gz"
  exit 0
fi

# ---------- inside the container ----------
ARCH=$2
export DEBIAN_FRONTEND=noninteractive
# Bullseye is past its end of life: its packages live on Debian's archive, which never changes.
rm -f /etc/apt/sources.list.d/*
cat > /etc/apt/sources.list <<'EOF'
deb http://archive.debian.org/debian bullseye main
deb http://archive.debian.org/debian bullseye-updates main
deb http://archive.debian.org/debian-security bullseye-security main
deb-src http://archive.debian.org/debian bullseye main
deb-src http://archive.debian.org/debian bullseye-updates main
deb-src http://archive.debian.org/debian-security bullseye-security main
EOF
echo 'Acquire::Check-Valid-Until "false";' > /etc/apt/apt.conf.d/99archive
apt-get update -qq
apt-get install -y -qq --no-install-recommends build-essential git ca-certificates pkg-config \
  librtlsdr-dev libhackrf-dev libusb-1.0-0-dev libncurses-dev patchelf >/dev/null
git clone -q https://github.com/flightaware/dump1090.git /build/dump1090
git -C /build/dump1090 checkout -q "$REV"
# Newer GCC flags a possible truncation in the text display, which -Werror would turn into a failed
# build; Rune never uses that display.
make -C /build/dump1090 -j"$(nproc)" RTLSDR=yes HACKRF=yes BLADERF=no LIMESDR=no SOAPYSDR=no \
  CFLAGS="-O3 -g -Wno-error=format-truncation" dump1090 >/dev/null

P=/build/rune-adsb
mkdir -p "$P/bin" "$P/lib"
install -m 0755 /build/dump1090/dump1090 "$P/bin/dump1090-fa"
strip "$P/bin/dump1090-fa"
# Look in ../lib first. RPATH (not RUNPATH), so the bundled libusb is also found by the bundled
# librtlsdr and libhackrf.
patchelf --force-rpath --set-rpath '$ORIGIN/../lib' "$P/bin/dump1090-fa"
# Bundle every library it needs except glibc itself (every distro has a newer one).
ldd "$P/bin/dump1090-fa" | awk '/=> \//{print $3}' | while read -r lib; do
  case "$(basename "$lib")" in
    libc.so*|libm.so*|libpthread.so*|libdl.so*|librt.so*|libresolv.so*|ld-linux*) ;;
    *) cp -L "$lib" "$P/lib/"; echo "$lib" >> /build/bundled-libs ;;
  esac
done
strip --strip-unneeded "$P"/lib/* 2>/dev/null || true
cp -r /build/dump1090/public_html/db "$P/db"
cp /src/setup/linux/70-rune-sdr.rules /src/setup/linux/rune-rtl-sdr.conf "$P/"
printf 'dump1090-fa %s (%s), built on %s\n' "$(git -C /build/dump1090 describe --tags --always)" "$REV" "$IMAGE" > "$P/VERSION"

# Licenses and source (GPL/LGPL): every bundle carries the license texts and the exact versions;
# the x86_64 build also packs the complete source, which the release attaches as
# Rune-adsb-source.tar.gz. Both architectures come from the same frozen Debian archive and the same
# dump1090 commit, so one source tarball covers both.
L="$P/licenses"; mkdir -p "$L/dump1090-fa"
lic=$(ls /build/dump1090/LICENSE* /build/dump1090/COPYING* 2>/dev/null | head -1)
[ -n "$lic" ] || { echo "dump1090 has no license file" >&2; exit 1; }
cp "$lic" "$L/dump1090-fa/"
cp /usr/share/common-licenses/GPL-2 /usr/share/common-licenses/LGPL-2.1 "$L/"
owner() {  # the Debian package that installed a library file
  local f=$1 g
  for g in "$f" "$(readlink -f "$f")" "${f/#\/lib\//\/usr\/lib\/}" "${f/#\/usr\/lib\//\/lib\/}"; do
    dpkg -S "$g" 2>/dev/null | head -1 | cut -d: -f1 && return 0
  done
  echo "no package owns $f" >&2; return 1
}
{
  echo "Rune ADS-B bundle: what is in it and where its source is"
  echo
  echo "dump1090-fa  $(git -C /build/dump1090 describe --tags --always) (commit $REV)"
  echo "  license: GPL-2.0-or-later, licenses/dump1090-fa/"
  echo "  source:  https://github.com/flightaware/dump1090/tree/$REV"
  echo
  echo "Bundled libraries, from Debian bullseye ($ARCH):"
} > "$P/SOURCES.txt"
: > /build/source-pkgs
pkgs=$(while read -r lib; do owner "$lib" || exit 1; done < /build/bundled-libs | sort -u)
[ -n "$pkgs" ] || { echo "no bundled library packages found" >&2; exit 1; }
for pkg in $pkgs; do
  src=$(dpkg-query -W -f='${source:Package}' "$pkg"); ver=$(dpkg-query -W -f='${source:Version}' "$pkg")
  mkdir -p "$L/$pkg"; cp "/usr/share/doc/$pkg/copyright" "$L/$pkg/"
  printf '  %-20s %s (Debian source package %s %s)\n' "$pkg" "$(dpkg-query -W -f='${Version}' "$pkg")" "$src" "$ver" >> "$P/SOURCES.txt"
  echo "$src=$ver" >> /build/source-pkgs
done
cat >> "$P/SOURCES.txt" <<'EOF'
  licenses: licenses/<package>/copyright, with GPL-2 and LGPL-2.1 in licenses/

The complete corresponding source code for all of the above is attached to the same Rune release
as Rune-adsb-source.tar.gz (https://github.com/Baph0Mau5/rune/releases). Debian sources are also at
https://snapshot.debian.org/ under the package names and versions above.
EOF
if [ "$ARCH" = x86_64 ]; then
  S=/build/rune-adsb-source; mkdir -p "$S/debian"
  git -C /build/dump1090 archive --prefix="dump1090-fa-$REV/" -o "$S/dump1090-fa-$REV.tar.gz" "$REV"
  (cd "$S/debian" && sort -u /build/source-pkgs | xargs apt-get source --download-only -qq)
  cp "$P/SOURCES.txt" "$S/"; cp -r "$L" "$S/licenses"
  ls "$S/debian"/*.dsc >/dev/null
  tar -C /build -czf /out/Rune-adsb-source.tar.gz --owner=0 --group=0 rune-adsb-source
  chown "${HOST_UID:-0}:${HOST_GID:-0}" /out/Rune-adsb-source.tar.gz
fi

# It must start with only the bundled libraries and glibc.
if ldd "$P/bin/dump1090-fa" | grep -q 'not found'; then ldd "$P/bin/dump1090-fa"; exit 1; fi
ldd "$P/bin/dump1090-fa" | awk '/=> \//{print $3}' | grep -v -e '/rune-adsb/' -e '/libc\.so' -e '/libm\.so' \
  -e '/libpthread\.so' -e '/libdl\.so' -e '/librt\.so' -e '/libresolv\.so' -e 'ld-linux' && { echo "a library is not bundled" >&2; exit 1; }
"$P/bin/dump1090-fa" --help 2>&1 | grep -q 'device-type' || { echo "dump1090-fa does not run" >&2; exit 1; }
"$P/bin/dump1090-fa" --help 2>&1 | grep -o 'device-type.*' | head -1
cat "$P/VERSION" "$P/SOURCES.txt"

tar -C /build -czf "/out/Rune-adsb-linux-$ARCH.tar.gz" --owner=0 --group=0 rune-adsb
chown "${HOST_UID:-0}:${HOST_GID:-0}" "/out/Rune-adsb-linux-$ARCH.tar.gz"
