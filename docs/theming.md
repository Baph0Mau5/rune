# Themes

**Settings › Theme** makes Rune yours: its colours, what is behind the pages, and a little flare.
Every change shows across the whole app at once (Rune is its own preview) and is kept for next time.

## What you can change

| | |
|---|---|
| **Colours** | Six of them: **Accent** (buttons, the active tab, the logo block), **Identity** (level, profile, node manager), **Alert**, **Error**, **Text** and **Ink** (the page). Each opens into quick picks, the system colour picker, a hex box, Darker / Lighter and a hue turn. |
| **Background** | Rune's art, the art as drawn, a solid colour, a gradient (two colours and a direction) or **your own picture**, with a tint washed over it and a veil that steps it back behind a section's pages. |
| **Flare** | How solid the panels are (glass), scanlines, a vignette and film grain. |

Start from a preset (Rune, Cryo, Ember, Bone, Blacklight, Biohazard, Signal Red), change what you like,
then **name it** and **Save to My themes**. **Undo** steps back; **Back to stock Rune** is always there.

## What stays Rune

The layout, the type, the sigil and the logo, the hairline panels with solid title bands, and dark.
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
