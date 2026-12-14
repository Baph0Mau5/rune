#!/usr/bin/env bash
# Make the Steam library artwork for the Steam Deck install (setup/steamdeck/art) from Rune's icon.
# Needs ImageMagick 7. Run again only when the icon changes:  scripts/steamdeck-art.sh
set -euo pipefail
cd "$(dirname "$0")/.."
ICON=desktop/icons/rune-1024.png
OUT=setup/steamdeck/art
FONT=$(fc-match -f '%{file}' 'JetBrainsMono Nerd Font:bold' 2>/dev/null || true)
[ -f "$FONT" ] || FONT=$(fc-match -f '%{file}' 'monospace:bold')
GREEN='#00f900'
mkdir -p "$OUT"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

# Navy background with a faint scan-line grid, like the icon's face.
bg() { # bg W H out
  magick -size "$1x$2" radial-gradient:'#0a1680'-'#02051f' \
    \( -size "$1x$2" xc:none -fill '#1d3dff22' \
       -draw "$(awk -v w="$1" -v h="$2" 'BEGIN{for(y=0;y<h;y+=14)printf "line 0,%d %d,%d ",y,w,y}')" \) \
    -composite "$3"
}
glowtext() { # glowtext pointsize text out (transparent, green with a glow)
  magick -background none -fill "$GREEN" -font "$FONT" -pointsize "$1" -kerning "$(( $1 / 5 ))" label:"$2" \
    -bordercolor none -border "$(( $1 / 3 ))" \
    \( +clone -blur 0x"$(( $1 / 10 ))" \) +swap -compose screen -composite -trim +repage "$3"
}
icon() { magick "$ICON" -resize "$1x$1" "$2"; }

# Portrait capsule (library grid) 600x900
bg 600 900 "$TMP/p.png"; icon 460 "$TMP/i460.png"; glowtext 96 RUNE "$TMP/t96.png"; glowtext 30 WARDRIVING "$TMP/t30.png"
magick "$TMP/p.png" "$TMP/i460.png" -gravity north -geometry +0+120 -composite \
  "$TMP/t96.png" -gravity north -geometry +0+640 -composite \
  "$TMP/t30.png" -gravity north -geometry +0+780 -composite "$OUT/portrait.png"
# Wide capsule (recent games, top of the library) 920x430
bg 920 430 "$TMP/w.png"; icon 330 "$TMP/i330.png"; glowtext 120 RUNE "$TMP/t120.png"
magick "$TMP/w.png" "$TMP/i330.png" -gravity west -geometry +60+0 -composite \
  "$TMP/t120.png" -gravity west -geometry +440-20 -composite \
  "$TMP/t30.png" -gravity west -geometry +450+75 -composite "$OUT/wide.png"
# Hero (banner behind the game page) 1920x620: background and a dim icon at the right
bg 1920 620 "$TMP/h.png"; icon 540 "$TMP/i760.png"
magick "$TMP/i760.png" -channel A -evaluate multiply 0.35 +channel "$TMP/i760d.png"
magick "$TMP/h.png" "$TMP/i760d.png" -gravity east -geometry +200+0 -composite "$OUT/hero.png"
# Logo (drawn over the hero)
glowtext 200 RUNE "$OUT/logo.png"
# Icon (the small square Steam shows in lists)
icon 256 "$OUT/icon.png"
for f in "$OUT"/*.png; do magick "$f" -strip -depth 8 -define png:compression-level=9 "$f"; done
magick identify "$OUT"/*.png
