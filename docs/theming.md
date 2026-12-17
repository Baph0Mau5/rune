# Themes

**Settings › Theme** makes Rune yours: its colours, what is behind the pages, and a little flare.
Every change shows across the whole app at once (Rune is its own preview) and is kept for next time.

## What you can change

| | |
|---|---|
| **Colours** | Six of them: **Accent** (buttons, the active tab, the logo block), **Identity** (level, profile, node manager), **Alert**, **Error**, **Text** and **Ink** (the page). Each opens into quick picks, the system colour picker, a hex box, Darker / Lighter and a hue turn. |
| **Background** | Rune's art, the art as drawn, a solid colour, a gradient (two colours and a direction) or **your own picture**, with a tint washed over it and a veil that steps it back behind a section's pages. |
| **Flare** | How solid the panels are (glass), scanlines, a vignette and film grain. |
| **Font** | Rune's own, **UMBRAVOX pixel** (titles, labels, numbers and the menu in UMBRAVOX's lettering; body text stays IBM Plex Mono so it reads), or **your own font file** (TTF, OTF, WOFF or WOFF2, up to 1 MB) for everything. Desktop app only. |
| **Rites** | UMBRAVOX's rites, anywhere in Rune (below). |
| **Frame** | **Rune**, or **Grimoire**: UMBRAVOX-style windows (below). |
| **Motion** | **Full**, **Calm** (reveals play once, nothing loops) or **Still**. A system "reduce motion" setting makes Full calm. |

Start from a preset (Rune, Cryo, Ember, Bone, Blacklight, Biohazard, Signal Red, UMBRAVOX), change what you like,
then **name it** and **Save to My themes**. **Undo** steps back; **Back to stock Rune** is always there.

## UMBRAVOX rites

UMBRAVOX's look and motion, redone for Rune. **War Rig › UMBRAVOX** always has them: the core's numbers as
tiles with band stripes, the circle (a faint {7/3} heptagram, runes walking the band, the sweep) with the
access points the core and its nodes heard in the last 60 seconds placed by signal strength, its nodes as
marks on the outer bound, and the channels seen. The angle of a contact is a stable hash of its BSSID, not a
bearing: RSSI alone has no direction. A node joining, going quiet or coming back, and a drive beginning or
ending, arrive as a **ward**: the card strikes, its border traces itself and closes with a seal, and the words
surface out of runes. Joins in the first 10 seconds after a core connects are rolled into one ("8 NODES
ATTUNED").

A theme can carry them anywhere:

- **The circle behind every page**, large and faint.
- **Titles surface out of runes** when a page opens.
- **Alerts and node news arrive as wards** (alert pop-ups too).

**Grimoire** frame: window titles lose the solid band and wear a rune and spaced capitals over a rule, the
windows get corner marks and an inner border and arrive by a ward when their page opens, and every menu entry
wears its page's rune. The **UMBRAVOX** preset is all of it at once, in UMBRAVOX's own colours and pixel font.

Motion is cheap (CSS, nothing redrawn per frame) and pauses while Rune is hidden, not focused, or untouched for
5 minutes.

The runes, the heptagram and the pixel font are UMBRAVOX's, by Em3ritus (UMBRAVOX's `ui/runes.h`,
`ui/hepta_geometry.h`, `ui/font5x7.cpp`): invented marks, not any real script.

## What stays Rune

The layout, the sigil and the logo, and dark. Out of the box (and on every theme that leaves the frame and
font alone) also the type and the hairline panels with solid title bands.
A theme sets six colours; every other shade (hairlines, muted text, chips, hover, the violet and orange
panel bands, the level chip, the text on a lime button) is worked out from them, so a theme thrown
together in a minute still looks like Rune.

- **Rune stays dark.** A light Ink is pulled dark.
- **Readable.** Text must read on the panels, and Accent, Identity, Alert and Error on the page. A
  colour that does not is flagged **HARD TO READ**; **Fix it for me** brightens it (same hue). A theme
  opened from a file is fixed the same way.
- **Text on a fill** (a button, a band) turns white on a dark fill and black on a light one by itself.

## Sharing

- **Save file…** writes `name.runetheme.json`, picture included. **Open file…** reads one.
- **Copy as text** puts the theme on the clipboard to paste into someone else's Rune (in the box under
  it). A picture is too big for that: share a file instead.

A picture you choose is shrunk to at most 1920×1080 and stored inside the theme, never linked. A theme
file is checked when opened: unknown fields are dropped, bad colours replaced, and only an embedded
picture (a `data:` image) is kept, never a web address.

## The file

```json
{
  "rune-theme": 1,
  "name": "Cryo", "author": "you",
  "colors": { "bg": "#06090D", "text": "#E3EEF2", "accent": "#3DF2FF", "identity": "#6C8CFF", "alert": "#FFB020", "error": "#FF3D5A" },
  "background": { "kind": "gradient", "from": "#06090D", "to": "#0B1F2A", "angle": 170, "dim": 0.6, "tint": "#000000", "tintAmt": 0 },
  "glass": 0.86,
  "effects": { "scanlines": true, "vignette": false, "grain": false }
}
```

`background.kind` is `stock`, `art`, `solid`, `gradient` or `image` (then `image` holds a `data:` URL).
Optional, all absent on stock: `"rites": { "circle": true, "runeText": true, "wards": true }`,
`"frame": "grimoire"`, `"motion": "calm"` (or `"full"`, `"off"`), `"font": { "kind": "pixel" }` or
`{ "kind": "file", "name": "…", "data": "data:font/woff2;base64,…" }` (a font file travels in a saved file;
**Copy as text** leaves it out, as it does a picture).
`angle` is in degrees as in CSS (180 = top to bottom). `dim`, `tintAmt` and `glass` are 0..1.

## For developers

- `app/src/theme/palette.ts`: the pure part (colour maths, `derive()` seeds → palette, presets, checks,
  `fixTheme`, `parseTheme`). No imports; tested with `node --test app/src/theme/palette.test.mjs`.
  `STOCK` pins Rune's shipped palette to the hex, so the stock theme looks exactly as before.
- `app/src/theme/store.ts`: the theme in use and My themes, in browser storage. `useTheme()` (ui.tsx)
  reads it directly; App.tsx re-renders the tree on a change.
- `app/src/theme/backdrop.tsx`: the background and the flare overlays.
- `app/src/settings/theme.tsx`: the page.

When adding UI, take colours from `useTheme()`: `t.acc`, `t.ink` for text on an accent fill,
`t.hover`, `t.accHover`, `accA(alpha)` for a faint accent outline, `t.tones.*` for panel bands. A
hex in a component will not follow the theme. Colours that mean something in data (the map's
Wi-Fi/Bluetooth/LoRa markers, the device art) stay fixed on purpose.
- `app/src/rites/`: the rites. `geometry.ts` (pure: runes, heptagram, dial placement, spectrum), `events.ts`
  (pure: when a rite plays), `kit.tsx` (Circle, Ward, RuneText, Candle, Glyph), `motion.ts` (Full/Calm/Still,
  the CSS keyframes and the pause gate), `toasts.tsx` (the ward pop-ups), `sections.ts` (a rune per page).
  Tests: `node --test app/src/rites/*.test.mjs`. Dev pages in the web build: `?rites=1` (every rite) and
  `?rites=tab` (a made-up core on War Rig › UMBRAVOX); `tools/shot.mjs` screenshots them.
- `app/assets/fonts/UmbravoxPixel.ttf` is generated by `tools/make-pixel-font.py` from UMBRAVOX's 5×7 font
  and the runes (U+E000..U+E00F). `theme/fontcss.ts` + `theme/fonts.ts` re-point Rune's font families with
  `@font-face` rules added after expo-font's (web and desktop).
