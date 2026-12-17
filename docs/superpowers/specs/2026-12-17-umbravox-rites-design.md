# UMBRAVOX rites in Rune: design

Date: 2026-12-17. Branch `umbravox-rites` (off `theme-builder`). Status: draft for the owner's approval.

## Intent

The owner wants UMBRAVOX's feel, flare and vibe in Rune: strongest on War Rig > UMBRAVOX, and able to bleed
into the look of the whole app through theming. "Similar but different": UMBRAVOX's language (the inscribed
heptagram, runes, the ward that closes, candlelight, the sweep) redone for Rune, not a copy of the device screen.

Context: another project shown in a video (MochiNet in Rune) mirrors its stick's screen with a mascot. The owner
explicitly does not want to do what MochiNet does. Users may also bring their own fonts (owner, 2026-12-17).

## Goals

1. A **rites kit**: reusable UMBRAVOX motifs as Rune components.
2. The **UMBRAVOX tab** rebuilt around them, driven by real data only.
3. **Theme bleed**: an UMBRAVOX preset, per-rite switches any theme can use, and a **Grimoire frame** (the
   C part): a theme-level skin that changes Rune's chrome, not its layout.
4. **Fonts** in Settings > Theme: stock, UMBRAVOX pixel, or the user's own font file.

## Non-goals

- No device-screen mirror, no mascot, no moods: that is MochiNet's thing.
- No new protocol or firmware changes. The tab shows what Rune already receives.
- No change to navigation, layout grid, pages, the Rune logo, the sigil or the boot art.
- No native (phone) font swapping in this round; fonts are web/desktop (Electron), and native shows stock.

## Anti-goals (a failure even if it works)

- Stock Rune looks or moves any differently. Every rite is off in the stock theme.
- Ritual decoration out-shouts data. UMBRAVOX's own rule: the figure is *inscribed*, faint; the contacts are the
  only lit thing on the dial.
- Animation makes the uConsole (Pi CM4) or Steam Deck stutter, or eats CPU while Rune sits idle.
- Invented data: no fake contacts, battery, or moods. An empty dial is honest.
- Anything copied from Marathon, or from the Rune trademarked art.

## Constraints

- Rune: Expo SDK 58 / RN 0.88 / react-native-web inside Electron. `react-native-svg` 15.16 is present.
  Theme store from `theme-builder` (`app/src/theme/`), whole-tree re-render on theme change, nothing memoised.
- Motion must be cheap: CSS keyframes / SVG transforms on web, no per-frame React re-render. A shared
  `prefers-reduced-motion` check plus a theme setting **Motion: full / calm / off** (calm = no looping motion,
  one-shot reveals only).
- The runes, the heptagram and the 5x7 font are UMBRAVOX's own work (`ui/runes.h` says the 16 marks are
  invented geometry; `ui/font5x7.cpp` glyphs are authored), owned by the owner, so they can come into Rune.
  Rune's code is MIT; the UMBRAVOX art brought in is credited in `docs/theming.md`.
- Theme files stay `'rune-theme': 1`; new fields are optional and sanitized by `parseTheme`, so old files load.

## Approaches considered

- **A. Rites kit, full on the tab, optional per theme.** Reusable, opt-in, stock untouched.
- **B. The tab only.** Smaller; misses the bleed.
- **C. Whole-app skins.** Frame-level change (pixel font, Grimoire chrome, transitions); biggest, and on its own
  it replaces Rune's roots instead of sitting beside them.
- **Chosen by the owner: a mix of A and C.** The kit and the tab (A), plus a Grimoire frame a theme can switch
  on (C), which reskins chrome but keeps Rune's layout and roots. The frame is never the default.

## Design

### 1. The rites kit (`app/src/rites/`)

| Rite | What it does | Source on UMBRAVOX |
|---|---|---|
| `Circle` | Faint {7/3} heptagram inside three rings; 16 runes walk the band slowly, against the sweep; runes near the beam brighten. Size-agnostic SVG. | scan dial (`ui/sweep`, `ui/runes.h`, `ui/hepta_geometry.h`) |
| `Sweep` | Optional beam over a `Circle`; contacts fade by time since the beam crossed them. | scan dial |
| `Ward` | Reveal for a panel or card: strike (heptagram slams oversized and contracts, ~90 ms), border traces from top-centre both ways (~300 ms), seal flares where the ends meet. | alert sequence |
| `RuneText` | Text surfaces out of runes left to right (~55 ms a char), then holds. Numbers that change re-surface only the digits that changed. | alert name |
| `Candle` | Inner border that wanders (noise, not sine). | alert hold |
| `RiteToast` | App-level card that arrives by `Ward` + `RuneText`, for notable events. | alert card |
| `Glyph` | One of the 16 runes as a small icon. | `ui/runes.h` |

Runes and the heptagram geometry are ported once as data (`rites/glyphs.ts`). Colours come from the theme
palette (identity violet for the figure, accent for highlights, alert/error for warnings), so the kit follows
whatever theme is on. Every rite takes `motion` and renders a still final frame when motion is off.

### 2. War Rig > UMBRAVOX

Layout stays Rune's two-column Screen (list | core). The core column becomes:

- **Tiles**: WI-FI, 5 GHZ (if the core reports a 5 GHz count; else omitted), BLE, PER MIN, each with a band
  stripe in the same colour its contacts use on the dial. Numbers via `RuneText`.
- **The circle**: `Circle` + `Sweep`, contacts = APs from this core in the live feed (`drive/feed.ts`, filtered by
  `from` = this board), radius by RSSI (-90 at the outer ring), angle = stable hash of the BSSID (keyed per app
  start, as on the device: not a bearing, and labelled so). Stale contacts decay.
- **Spectrum**: 2.4 GHz channels 1-13 and the 5 GHz channels seen, counted from the same feed rows, with a gap.
- **Nodes** shown as small glyph marks around the outer bound, one per node, lit when heard recently.
- **Rites on events**: a node joining or going quiet, the core starting/stopping a drive, and a watch-list alert
  heard by this core each raise a `RiteToast`.
- Not connected: the circle is drawn still and empty with "No core attuned" (wording to the builder).

The list column keeps its cards; the selected card gets a `Candle` border instead of the plain violet one.

### 3. Theme bleed

New optional theme fields (all off/absent in STOCK and the existing presets):

- `rites`: `{ circle: boolean, runeText: boolean, wards: boolean }`
  - `circle`: a large faint `Circle` behind every page (behind panels, above the background), slowly turning.
  - `runeText`: page headings surface out of runes when a page opens.
  - `wards`: app-wide alerts (`alerts/store.ts` live alerts) and node joins arrive as `RiteToast`.
- `motion`: `'full' | 'calm' | 'off'` (default full; reduced-motion OS setting forces calm).
- `frame`: `'rune' | 'grimoire'` (default rune).
- `font`: `{ kind: 'stock' | 'pixel' | 'file', data?: dataURL, name?: string }`.

**Grimoire frame** changes chrome only:
- Panels: corner tick marks and a 1 px inner border (the Grimoire tile look), `Candle` on the focused panel.
- `Heading`: instead of the solid band, a rune `Glyph` + spaced caps text with a thin rule under it.
- Sidebar menu: each section gets a fixed rune glyph (one mark per section, assigned once in a table).
- Page change: the new page's panels arrive by `Ward` (staggered, under 400 ms total; calm = fade only).
- The logo block, boot art, layout and navigation are untouched.

**UMBRAVOX preset** (new, in PRESETS): seeds from UMBRAVOX's own palette (`ui/palette.cpp`): ink #07040E,
text #F2E8FF, accent #D6C2FF (lavender; builder may pick the violet #9D7BFF if the contrast check prefers),
identity #9D7BFF, alert #F59E0B, error #EF4444; solid/gradient background in the 07040E-180F2C range;
scanlines on; rites all on; frame grimoire; font pixel. It is the showcase, not the default.

### 4. Fonts

Settings > Theme gets a **FONT** section: Stock (Plex Mono + Space Grotesk), UMBRAVOX pixel, or Choose a font
file… (TTF/OTF/WOFF/WOFF2, up to 1 MB, stored as a data URL in the theme like a picture).

- The pixel font is generated at build time from `ui/font5x7.cpp` glyphs into a TTF with fontTools (a script
  committed under `tools/`; the TTF committed under `app/assets/fonts/`). It has ASCII 32-95 only, so lowercase
  maps to uppercase. It is used for headings, labels and numbers; long body text stays Plex Mono for
  readability unless the user picks their own file for everything (builder's call on the split, keep it simple).
- Mechanism (web/desktop): the app's family names (`PlexMono`, `SpaceGrotesk`, ...) are re-pointed with an
  injected `@font-face` for the chosen font, so no component changes. Native ignores the font field.
- A font file in a shared theme travels with it, as pictures do; `parseTheme` accepts only font data URLs of the
  four types and caps the size.

### 5. Where things live

- `app/src/rites/` (kit), `app/src/umbravox/views.tsx` (tab), `app/src/theme/palette.ts` (fields, preset,
  parse), `app/src/theme/frame.tsx` (Grimoire chrome hooks used by `hudkit.tsx`), `app/src/theme/fonts.ts`,
  `app/src/settings/theme.tsx` (FONT, RITES, FRAME, MOTION sections), `tools/make-pixel-font.py`.
- `docs/theming.md` gains the rites, frame and font sections and the UMBRAVOX credit.

## Testing

- Pure logic gets node tests (RED first): rune glyph table, heptagram points, BSSID hash stability, RSSI to
  radius, spectrum binning, `parseTheme` for the new fields (bad fonts dropped, size cap, defaults), motion
  resolution with reduced motion.
- `tsc` clean; web export; headless screenshots: stock unchanged (pixel-compare against the theme-builder
  baseline), UMBRAVOX preset on Home, a page change mid-ward, the tab with simulated feed rows, a toast.
- A CPU check: Rune idle on the UMBRAVOX tab with motion full, Chrome performance trace, no React re-render per
  frame. Not claimed for the uConsole or Deck until run there.

## Left to the builder

Exact rune-to-section mapping, toast wording, timings within the ranges above, the pixel/body font split, how
the simulated feed is fed for screenshots, and whether the circle backdrop parallax-scrolls (default: fixed).

## Settled after the builder check (Claude's calls, for the owner to check)

1. **What the dial shows: the core and its nodes.** Nodes' sightings reach Rune through the core's stream, so
   they arrive with `from` = the core's name, the way the device's own dial shows the whole mesh. The feed
   dedupes by BSSID and keeps the last hearer. For an AP that two cores both hear, accept that approximation
   rather than reworking `feed.ts`. Match on the board's name. If two boards share a name, both dials show the
   union (rare; noted in code).
2. **5 GHz tile: derived from the feed.** Count rows with ch > 14 heard in the last 60 s and label the tile
   "5 GHZ SEEN". The spectrum is labelled as seen in the last 60 s too, not a total. Neither claims to be a
   firmware count.
3. **Rite events: one watcher in the store layer** (`rites/events.ts`) that diffs link state and the alerts store:
   - A node is new when its id first appears, and quiet when it hasn't been heard for 60 s.
   - A drive starts or stops when `b.run` flips.
   - For the first 10 s after a board connects or reconnects, joins are collected into one toast,
     "N nodes attuned", instead of one per node.
   - At most one toast at a time. Later toasts queue, and the queue caps at 3 (the oldest are dropped).
4. **Fonts: Rune already has a pixel face.** `PIXEL` is Silkscreen, used for big headings. Stock keeps it.
   - "UMBRAVOX pixel" swaps the `PIXEL` family and the label and number faces (`MONO_MED`, `MONO_BOLD`). Body
     text (`MONO`) stays Plex.
   - "Own file" repoints every family. If the file has a single weight, the medium and bold families use the
     same face, with no faux bold.
   - Mechanism: an injected `@font-face` that reuses the family names. The first task is a spike proving this
     overrides the faces Expo loads without a flash of the wrong font. If it fails, fall back to resolving the
     family constants through the theme, which touches many files. That case is a stop-and-tell-the-owner point.
5. **Stock baseline: captured first**, from the `theme-builder` head with the existing headless CDP script (it
   lives outside the repo, so copy it to `tools/shot.mjs`). Capture Home, Drive, the Theme page and the UMBRAVOX
   tab. Then pixel-compare stock against it after every task that touches `hudkit` or `ui`.
6. **Idle CPU: motion pauses** when the document is hidden or the window loses focus, and when Rune has been
   idle with no input for 5 minutes. On the next input it resumes. The default stays "full" for themes with
   rites. No GPU detection.
7. **Contrast:** `checkTheme` / `fixTheme` in `theme/palette.ts` already run. The UMBRAVOX preset must pass
   `checkTheme` with no "bad" entries (the existing presets test enforces this).
