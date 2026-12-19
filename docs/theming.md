# Themes

**Settings › Theme** makes Rune yours: its colours, what is behind the pages, and a little flare.
Every change shows across the whole app at once (Rune is its own preview) and is kept for next time.

## What you can change

| | |
|---|---|
| **Colours** | Six of them: **Accent** (buttons, the active tab, the logo block), **Identity** (level, profile, node manager), **Alert**, **Error**, **Text** and **Ink** (the page). Each opens into quick picks, the system colour picker, a hex box, Darker / Lighter and a hue turn. |
| **Background** | Rune's art, the art as drawn, a solid colour, a gradient (two colours and a direction) or **your own picture**, with a tint washed over it and a veil that steps it back behind a section's pages. |
| **Flare** | How solid the panels are (glass), scanlines, a vignette and film grain. |
| **Boot screen** | The picture beside the lime panel when Rune starts: **Rune art**, **Same as background** (follows whatever the background is, tint included), or **My picture**. **Framing** slides a picture left or right in that space. **Show the boot screen** shows it now. |
| **Font** | Rune's own, **UMBRAVOX pixel** (titles, labels, numbers and the menu in UMBRAVOX's lettering; body text stays IBM Plex Mono so it reads), or **your own font file** (TTF, OTF, WOFF or WOFF2, up to 1 MB) for everything. Desktop app only. |
| **Rites** | UMBRAVOX's rites, anywhere in Rune (below). |
| **Frame** | **Rune**, or **Grimoire**: UMBRAVOX-style windows (below). |
| **Motion** | **Full**, **Calm** (reveals play once, nothing loops) or **Still**. A system "reduce motion" setting makes Full calm. |

Start from a preset (Rune, Cryo, Ember, Bone, Blacklight, Biohazard, Signal Red, UMBRAVOX, GRIMOIRE), change what you like,
then **name it** and **Save to My themes**. **Undo** steps back; **Back to stock Rune** is always there.

## UMBRAVOX rites

UMBRAVOX's look and motion, redone for Rune. **War Rig › UMBRAVOX** always has them: the core's numbers as
tiles with band stripes, the **Grimoire Seal** from UMBRAVOX's T-Display coordinator, and the channels seen.
The seal: an outer double ring and a ring of runes turning one way, a tick ring and an inner ring of runes
turning the other, a blood {7/3} over a faint bone {7/2}, and an ember core with a blood glow behind it; the
busier the core, the bigger the core, the brighter the star and glow, and the more embers rise. Each node is a
rune in a small ring at one of twelve slots, two columns either side as on the T-Display (not the points of the
star), joined to the seal by a line: it burns ember when it reports and cools to bone, and goes ash with a broken
line after 75 seconds unheard. The access points the core and its nodes
heard in the last 60 seconds are sparks inside the star, placed by signal strength (ember when just heard). The
seal is ash and still while the core is not driving.
With a core the seal wakes with its nodes. Its power comes from how many nodes are live (heard in the last 75
seconds) and how busy the core is: the more of either, the brighter and faster. While nodes are missing the inner
works flicker, more often the fewer there are. With all twelve live it takes its final form: the star traces
itself in the heptagram, the inner ring burns, and the outer ring turns ember and spins three times faster. It
holds that form for 5 seconds after a node drops. Calm motion keeps a steady level that reads the count, with no
flicker, trace, embers or sparks.

The angle of a contact is a stable hash of its BSSID, not a
bearing: RSSI alone has no direction. A node joining, going quiet or coming back, and a drive beginning or
ending, arrive as a **ward**: it burns in with an ember flash and a blood star struck over a bone one, its
border traces itself in ember and cools to blood, it closes with an ember seal and a few rising embers, and the
words surface out of runes. Joins in the first 10 seconds after a core connects are rolled into one ("8 NODES
ATTUNED").

A theme can carry them anywhere:

- **The seal behind every page**, large and faint, with a sigil for each node in the
  coordinator's twelve slots (as on the T-Display). When a UMBRAVOX core is connected it shows that core's nodes
  and wakes as above; otherwise it shows Rune's own devices. A sigil burns when its device is heard, and goes ash
  with a broken line when the device drops; a device keeps its place while it stays. Up to twelve.
  A sigil also builds heat while its device pulls in data (and cools when it stops): it turns from bone toward
  ember, gathers a glow, and sparks run down its line into the seal. Nodes on the UMBRAVOX tab heat the same way
  from how often they report.
- **Titles surface out of runes** when a page opens.
- **Alerts and node news arrive as wards** (alert pop-ups too).

**Grimoire** frame: window titles lose the solid band and wear a rune in a small ring and spaced capitals over
a double rule with inscription ticks, the windows get crosses at their corners and an inner border and arrive by
a ward when their page opens, and every menu entry wears its page's rune in a ring. The seal and the wards take
their colours from the theme (ember is the accent, blood comes from identity, bone is the text colour), so they
suit any theme. The **GRIMOIRE** preset is all of it in the T-Display's own palette (ground, bone, ember, blood,
amber); the **UMBRAVOX** preset is the same in UMBRAVOX's lavender.

Motion is cheap (CSS, nothing redrawn per frame) and pauses while Rune is hidden, not focused, or untouched for
5 minutes.

The runes, the heptagram and the pixel font are UMBRAVOX's, by Em3ritus (UMBRAVOX's `ui/runes.h`,
`ui/hepta_geometry.h`, `ui/font5x7.cpp`, and the seal from `ui/seal_render.h`): invented marks, not any real script.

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
**Copy as text** leaves it out, as it does a picture), `"boot": { "kind": "background", "x": 0.5 }` or
`{ "kind": "image", "image": "data:image/jpeg;base64,…", "x": 0.3 }` (`x` is where the picture sits left to right,
0..1; absent = Rune's art).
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
  (pure: when a rite plays), `kit.tsx` (Circle, Ward, RuneText, Candle, Glyph, Sigil), `seal.tsx` (the Grimoire Seal), `motion.ts` (Full/Calm/Still,
  the CSS keyframes and the pause gate), `toasts.tsx` (the ward pop-ups), `sections.ts` (a rune per page).
  Tests: `node --test app/src/rites/*.test.mjs`. Dev pages in the web build: `?rites=1` (every rite; add `&seal=N`, 0 to 12, for the node count of the big seal, 6 if absent) and
  `?rites=tab` (a made-up core on War Rig › UMBRAVOX); `tools/shot.mjs` screenshots them.
- `app/assets/fonts/UmbravoxPixel.ttf` is generated by `tools/make-pixel-font.py` from UMBRAVOX's 5×7 font
  and the runes (U+E000..U+E00F). `theme/fontcss.ts` + `theme/fonts.ts` re-point Rune's font families with
  `@font-face` rules added after expo-font's (web and desktop).
