#!/usr/bin/env python3
"""Build UmbravoxPixel.ttf: UMBRAVOX's 5x7 pixel font plus its 16 runes, for Rune's themes and rites.

The letters come from UMBRAVOX's ui/font5x7.cpp (ASCII 32..95, authored by Em3ritus). Lowercase maps to the
capitals, as on the device. The runes come from Rune's app/src/rites/geometry.ts (RUNES, the same 16 marks as
UMBRAVOX's ui/runes.h) and sit at U+E000..U+E00F, where RuneText draws them.

The generated TTF is committed, so building Rune never needs the UMBRAVOX repository. Run again only when
the glyphs change:

    python3 tools/make-pixel-font.py <umbravox>/ui/font5x7.cpp app/src/rites/geometry.ts app/assets/fonts/UmbravoxPixel.ttf

Needs fontTools (pip install fonttools).
"""
import re
import sys

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

PX = 125          # one pixel in font units
UPM = 1000
ADVANCE = 6 * PX  # 5 pixels and a gap


def read_letters(path):
    """{codepoint: [7 row masks]} from the /* NN c */ {0b.., ...} lines."""
    out = {}
    for m in re.finditer(r"/\*\s*(\d+).*?\*/\s*\{([^}]*)\}", open(path, encoding="utf-8").read()):
        rows = [int(b, 2) for b in re.findall(r"0b([01]{5})", m.group(2))]
        if len(rows) == 7:
            out[int(m.group(1))] = rows
    if len(out) != 64:
        sys.exit(f"expected 64 glyphs (ASCII 32..95) in {path}, found {len(out)}")
    return out


def read_runes(path):
    body = open(path, encoding="utf-8").read().split("export const RUNES", 1)[1].split("];", 1)[0]
    runes = [[int(b, 2) for b in re.findall(r"0b([01]{5})", line)] for line in body.splitlines() if "0b" in line]
    if len(runes) != 16 or any(len(r) != 5 for r in runes):
        sys.exit(f"expected 16 runes of 5 rows in {path}")
    return runes


def draw(rows, top):
    """A glyph from row masks (bit 4 = left column); `top` is the row index of the first mask in a 7-row cell."""
    pen = TTGlyphPen(None)
    for r, mask in enumerate(rows):
        y = (6 - (top + r)) * PX  # row 6 sits on the baseline
        for c in range(5):
            if mask & (0b10000 >> c):
                x = c * PX
                pen.moveTo((x, y)); pen.lineTo((x, y + PX)); pen.lineTo((x + PX, y + PX)); pen.lineTo((x + PX, y)); pen.closePath()
    return pen.glyph()


def main(font5x7, geometry, out):
    letters, runes = read_letters(font5x7), read_runes(geometry)
    names, glyphs, cmap = [".notdef"], {}, {}
    empty = TTGlyphPen(None).glyph()
    glyphs[".notdef"] = draw([0b11111, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b11111], 0)
    for cp, rows in sorted(letters.items()):
        name = f"uni{cp:04X}"
        names.append(name)
        glyphs[name] = draw(rows, 0) if any(rows) else empty
        cmap[cp] = name
        if 65 <= cp <= 90:
            cmap[cp + 32] = name  # lowercase reads as the capital
    for i, rows in enumerate(runes):
        name = f"rune{i:02d}"
        names.append(name)
        glyphs[name] = draw(rows, 1)
        cmap[0xE000 + i] = name

    fb = FontBuilder(UPM, isTTF=True)
    fb.setupGlyphOrder(names)
    fb.setupCharacterMap(cmap)
    fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics({n: (ADVANCE, 0) for n in names})
    fb.setupHorizontalHeader(ascent=1000, descent=-250)
    fb.setupOS2(sTypoAscender=1000, sTypoDescender=-250, sTypoLineGap=0, usWinAscent=1000, usWinDescent=250,
                sxHeight=5 * PX, sCapHeight=7 * PX)
    fb.setupNameTable({"familyName": "UmbravoxPixel", "styleName": "Regular",
                       "copyright": "UMBRAVOX pixel font and runes by Em3ritus",
                       "uniqueFontIdentifier": "UmbravoxPixel-Regular", "fullName": "UmbravoxPixel Regular",
                       "psName": "UmbravoxPixel-Regular", "version": "Version 1.000"})
    fb.setupPost(isFixedPitch=1)
    fb.save(out)
    print(f"{out}: {len(names)} glyphs, {len(cmap)} characters")


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
