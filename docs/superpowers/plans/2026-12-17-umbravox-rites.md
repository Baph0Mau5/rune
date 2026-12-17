# UMBRAVOX Rites in Rune Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring UMBRAVOX's look and motion into Rune: a rites kit, a rebuilt War Rig > UMBRAVOX tab, theme bleed
(rites switches, Grimoire frame, UMBRAVOX preset) and a font choice.

**Architecture:** Pure geometry/logic in `app/src/rites/geometry.ts` (node-tested). The motion components in
`app/src/rites/` are SVG + CSS keyframes on web, still frames elsewhere. New optional theme fields live in
`theme/palette.ts` and are read by `hudkit.tsx`, `motion.tsx`, `hud.tsx` and `App.tsx`. Stock leaves every new
field absent, so every new code path is skipped.

**Tech Stack:** Expo SDK 58, RN 0.88, react-native-web, react-native-svg 15.16, Node 24 `node --test` with type
stripping, Python fontTools 4.46 (build-time only).

**Spec:** `docs/superpowers/specs/2026-12-17-umbravox-rites-design.md`

## Global Constraints

- Stock Rune is pixel-identical to the `theme-builder` baseline (Home, Drive, Settings > Theme, UMBRAVOX tab).
- No invented data. Any count drawn from the feed is labelled "SEEN" / "last 60 s".
- Motion: `full | calm | off`. OS reduced-motion forces calm. Motion pauses while hidden, when the window is
  unfocused, or after 5 min without input. No per-frame React re-render.
- Theme files stay `'rune-theme': 1`; new fields are optional and sanitized.
- Font files: TTF/OTF/WOFF/WOFF2 data URLs, up to 1 MB of file (1_400_000 data-URL characters). Web/desktop only.
- Timings: strike ~90 ms, border trace ~300 ms, rune surfacing ~55 ms per char, a page ward under 400 ms in total.
- Rites events: quiet after 60 s; 10 s grace after connect (joins roll into one "N nodes attuned"); one toast
  shown at a time, at most 3 queued.
- Commits: identity Em3ritus noreply; a single trailer `Co-Authored-By: Claude <noreply@anthropic.com>`. Never push.

## Review Focus

1. A theme from the theme-builder era (no new fields) loads unchanged. Test: parse an old STOCK JSON and check
   the new fields are absent (Task 2).
2. A hostile theme file (an `image/svg` font, a 5 MB font, `frame: 'evil'`, `motion: 3`) is sanitized to
   defaults. Test in Task 2.
3. BSSIDs in mixed case or with dashes land at the same angle. Test in Task 1.
4. Reconnecting a core with 8 nodes gives one "8 nodes attuned" toast, not 8 toasts. Test in Task 5.
5. A channel outside 1-13 or the known 5 GHz list (ch 0, 165, 200) is never mis-binned and does not crash.
   Test in Task 1.

---

### Task 0: Baseline and the font spike

**Files:** Create `tools/shot.mjs` (copy of the session's CDP script, with the port and paths taken from args).
Baseline images go to `private/renders/rune-rites/baseline/` in the UMBRAVOX workspace (outside the repo).

- [ ] Web export of the theme-builder head (`npx expo export --platform web`), served on :8765. Shoot stock Home,
      Drive, Settings > Theme and War Rig > Umbravox into the baseline folder.
- [ ] Spike, throwaway, not committed: in the served build, inject
      `@font-face{font-family:'PlexMono';src:url(<Silkscreen ttf>)}` after load and screenshot. Pass when body
      text renders in the new face with no flash on reload when the style is injected before first paint. If it
      fails, stop and tell the owner (spec, settled item 4).
- [ ] Commit `tools/shot.mjs`.

### Task 1: Rite geometry (pure)

**Files:** Create `app/src/rites/geometry.ts`, test `app/src/rites/geometry.test.mjs`.

**Produces:**
- `RUNES: number[][]`: the 16 glyphs, each 5 rows of 5-bit masks copied from UMBRAVOX `ui/runes.h`, in order.
- `runeCells(i: number): [number, number][]`: lit (col,row) cells, wraps i.
- `heptagram(r: number, cx: number, cy: number): string`: an SVG path for {7/3}, first point north.
- `bssidKey(b: string): string`: lowercase hex digits only.
- `bssidAngle(b: string, seed: number): number`: 0..360, FNV-1a of `bssidKey` xor seed.
- `rssiRadius(rssi: number, r: number): number`: -30 maps to 0.15r, -90 to r, clamped.
- `bandOf(ch: number): '2.4' | '5' | null`: 1-14 gives 2.4; 32-177 gives 5; else null.
- `spectrum(aps: {ch: number}[]): { g24: number[] /*13*/, g5: {ch: number, n: number}[] /*sorted, seen only*/ }`.

- [ ] Tests (RED first): 16 runes × 5 rows; `runeCells(16)` equals `runeCells(0)`; the heptagram path has 7
      vertices, the first at (cx, cy-r); `bssidAngle('AA:BB:CC:00:11:22',7) === bssidAngle('aa-bb-cc-00-11-22',7)`
      and it changes with the seed; `rssiRadius(-90,100)===100`, `rssiRadius(-120,100)===100`,
      `rssiRadius(-30,100)===15`; `spectrum([{ch:1},{ch:1},{ch:13},{ch:36},{ch:0},{ch:200},{ch:14}])` gives
      `g24[0]===2`, `g24[12]===1`, g5 `[{ch:36,n:1}]`, and ch 14 is dropped from g24 (no bar for it).
- [ ] Implement. Run `node --test app/src/rites/geometry.test.mjs`, then commit.

### Task 2: Theme fields, UMBRAVOX preset

**Files:** Modify `app/src/theme/palette.ts`, test `app/src/theme/palette.test.mjs`.

**Produces:**
```ts
export type Rites = { circle: boolean; runeText: boolean; wards: boolean };
export type Motion = 'full' | 'calm' | 'off';
export type Frame = 'rune' | 'grimoire';
export type FontPick = { kind: 'stock' | 'pixel' | 'file'; data?: string; name?: string };
// Theme gains optional: rites?: Rites; motion?: Motion; frame?: Frame; font?: FontPick;
export const NO_RITES: Rites;                       // all false
export function ritesOf(t: Theme): Rites;           // t.rites ?? NO_RITES
export function motionOf(t: Theme, reduced: boolean): Motion; // reduced: 'full' becomes 'calm'
```
UMBRAVOX preset (appended to PRESETS): seeds bg `#07040E`, text `#F2E8FF`, accent `#D6C2FF`, identity `#9D7BFF`,
alert `#F59E0B`, error `#EF4444`; background gradient `#07040E` to `#180F2C`, angle 180, dim 0.7; scanlines on;
rites all on; motion full; frame grimoire; font pixel; author 'UMBRAVOX'.

- [ ] Tests (RED): an old STOCK JSON round-trips with no rites/motion/frame/font keys; the UMBRAVOX preset passes
      `checkTheme` with no bad (the existing loop covers it once it's in PRESETS); parse sanitizes
      `{frame:'evil', motion:3, rites:{circle:'yes', wards:true}, font:{kind:'file', data:'data:image/svg+xml;base64,AA'}}`
      to no frame, no motion, `rites {circle:false, runeText:false, wards:true}`, no font; a 1_500_000-char font
      data URL is dropped; a `font/woff2` data URL is kept with its name cut to 40; `motionOf(full, true)==='calm'`.
- [ ] Implement. Fields are emitted only when present. Font regex:
      `^data:(font\/(ttf|otf|woff2?)|application\/(x-font-ttf|font-woff|octet-stream));base64,`.
- [ ] Run the palette tests, then commit.

### Task 3: Motion control and the rites kit

**Files:** Create `app/src/rites/motion.ts`, `app/src/rites/kit.tsx`.

**Produces:**
- `motion.ts`: `useMotion(): Motion` (theme plus the reduced-motion media query, re-rendered on change) and
  `startMotionGate()`. The gate toggles `document.documentElement.dataset.riteHold = '1'` when hidden, blurred or
  idle for 5 min. All rite CSS uses `html[data-rite-hold] .rite { animation-play-state: paused }`.
- `kit.tsx` (each a function component; colours from `useTheme()`):
  - `Glyph({ i, size, color })`: rune as a 5×5 `rect` grid in Svg.
  - `Circle({ size, sweep?: boolean, contacts?: {a: number, r: number, color: string, age: number}[], marks?: {lit: boolean}[] })`:
    three rings, faint heptagram (identity at 0.25 alpha), 16 runes on the band rotating 1 rev / 120 s
    counter-clockwise, beam 1 rev / 4 s clockwise, contacts fading by age (0 to 60 s), `marks` (nodes) on the
    outer bound. calm: no rotation; off: still.
  - `RuneText({ text, style, run?: unknown })`: on mount or when `run` changes, each char shows a rune for
    55 ms × index, then the char. It is one CSS-animated span per char (web) and plain Text elsewhere or with
    motion off. Numbers: only changed digits re-surface.
  - `Ward({ children, run?: unknown, style })`: wraps a View. On `run` change it plays strike (an SVG heptagram
    scaling 1.6 to 1 over 90 ms with an accent wash), then an SVG rect border traced via stroke-dashoffset
    from top-centre over 300 ms, then a seal (Glyph 15) flare at bottom-centre fading over 250 ms. calm: fade
    150 ms.
  - `Candle({ style })`: an absolutely positioned inner 1 px border whose opacity and inset wander via a CSS
    keyframe with 7 irregular stops over 5.3 s.
  - `RITE_CSS`: a style string injected once by `startMotionGate`.
- [ ] Add a dev-only page `?rites=1` (web): `App.tsx` renders a `RitesSampler` when that query is present.
      Screenshot it with motion full, mid-animation (`@wait150`) and settled.
- [ ] `npx tsc --noEmit` clean. Commit.

### Task 4: Fonts

**Files:** Create `tools/make-pixel-font.py`, `app/assets/fonts/UmbravoxPixel.ttf`, `app/src/theme/fonts.ts`.
Modify `app/App.tsx`.

- [ ] The script reads the 64 glyph bitmaps from the UMBRAVOX `ui/font5x7.cpp` (path as an argument; the
      generated TTF is committed so Rune never needs the UMBRAVOX repo) and builds a TTF: UPM 1000, a pixel of
      125 units, advance 6 px, ascent 7 px, descent 1 px. Lowercase maps to the uppercase glyphs. Family
      "UmbravoxPixel". Verify by rendering "UMBRAVOX 1665" on the web build.
- [ ] `fonts.ts`: `applyFont(f: FontPick | undefined): void` (web). It replaces a `<style id="rune-font">` with
      `@font-face` rules:
      - pixel: re-points `Silkscreen`, `PlexMonoMedium` and `PlexMonoSemiBold` to UmbravoxPixel.
      - file: re-points all eight families to the data URL.
      - stock / undefined: removes the style.
- [ ] `App.tsx`: call `applyFont(getTheme().font)` in a layout effect keyed on the font, before the first paint.
- [ ] Screenshot Home with pixel and with a user file (Silkscreen TTF as the stand-in). Stock baseline compare.
      Commit.

### Task 5: Rite events and ritual toasts

**Files:** Create `app/src/rites/events.ts`, test `app/src/rites/events.test.mjs`, `app/src/rites/toasts.tsx`.
Modify `app/src/hud.tsx` (mount the host), `app/src/alerts/views.tsx` (wrap Toast).

**Produces:**
- `type RiteEvent = { key: string; title: string; detail?: string; tone: 'identity' | 'alert' | 'error' }`.
- `diffBoards(prev: Snap, next: Snap, now: number): RiteEvent[]`, pure, with
  `Snap = Record<addr, { name: string; status: string; run: boolean; connectedAt: number; nodes: Record<id, number /*lastAt*/> }>`.
  - A node appears → "NODE <id> JOINED".
  - lastAt older than 60 s → "NODE <id> WENT QUIET", once.
  - `run` flips → "DRIVE BEGUN" / "DRIVE ENDED".
  - During the 10 s after connectedAt, joins are collected → "<n> NODES ATTUNED", emitted once when the grace
    ends.
- `queue`: one shown at a time, max 3 waiting, each shown 4 s.
- `RiteToastHost()`: subscribes to link state and the 1 s tick, runs `diffBoards`, shows the head of the queue
  as a `Ward` + `RuneText` card (top-right, under the existing alert stack). Rendered only when `ritesOf().wards`.
- Alerts: when `wards` is on, the existing `Toast` is wrapped in `<Ward run={a.key}>`, with its name through
  `RuneText`.

- [ ] Tests (RED): one new node → 1 join; 8 nodes inside the grace → nothing until the grace ends, then a single
      "8 NODES ATTUNED"; a node silent 61 s → 1 quiet, and still 1 on the next diff; `run` false→true → "DRIVE BEGUN";
      the queue drops the oldest beyond 3.
- [ ] Implement, tsc, screenshot with the UMBRAVOX preset and a stubbed board (dev query `?rites=1` can push
      events). Commit.

### Task 6: War Rig > UMBRAVOX

**Files:** Modify `app/src/umbravox/views.tsx`.

- [ ] Core column for a connected core, top to bottom:
  - Tiles WI-FI, 5 GHZ SEEN, BLE, PER MIN, each with a band stripe: 2.4 = identity, 5 = accent, BLE =
    alert. Numbers via `RuneText`.
  - `Circle` with sweep. Contacts are feed APs with `from === board.name` and `last` within 60 s: angle
    `bssidAngle(bssid, SEED)` where SEED is random per app start, radius from `rssiRadius`, colour by band.
  - Captioned "Angle is not a bearing · last 60 s".
  - Spectrum bars from `spectrum()`, with "SEEN · LAST 60 S".
  - Node marks: lit when heard within 60 s.
  - The leaders and log stay below.
- [ ] Not connected: a still, empty `Circle` with "No core attuned".
- [ ] The selected list card gets `Candle`, replacing the hardcoded `#5A3E85` / rgba border (use theme
      `idBorder` / `tones.violet.body`).
- [ ] The tab always uses the rites (that is the point of the tab), whatever the theme switches say. Motion still
      follows `useMotion()`.
- [ ] Dev data: `?rites=1` can inject a fake Sigil UMBRAVOX board plus 40 feed rows, for screenshots only
      (guarded by the query, never at runtime otherwise). Screenshot stock and UMBRAVOX themes. Commit.

### Task 7: Theme bleed and the Grimoire frame

**Files:** Modify `app/src/theme/backdrop.tsx`, `app/src/hudkit.tsx`, `app/src/motion.tsx`, `app/src/hud.tsx`.
Create `app/src/rites/sections.ts`.

- [ ] `rites.circle`: in `Backdrop`, a centred `Circle` (size 0.9 × min(viewport w, h), opacity 0.18,
      no contacts, no sweep), between the background and the panels.
- [ ] `rites.runeText`: `Heading` inside a title bar renders its string through `RuneText` with `run` = the page
      key.
- [ ] `frame === 'grimoire'`:
  - `Panel` windows get four 3 px corner ticks (line2) and a 1 px inner border inset 3 px.
  - The title bar has no solid band. It shows a `Glyph` (from the `sections.ts` table, by heading text hash) in
    tone/acc2, then the title in letter-spaced caps, with a 1 px rule in tone colour beneath.
  - Sidebar items get their section's glyph left of the label (`sections.ts`:
    `GLYPH: Record<pageId, number>`, a fixed table, with every page id in SECTIONS assigned).
  - `Resolve` plays a `Ward` (border trace only, staggered under 400 ms) instead of the pixel noise.
- [ ] Screenshot stock (compare to the baseline: must match), and UMBRAVOX on Home, Drive and Settings. Commit.

### Task 8: Settings > Theme, docs, final checks

**Files:** Modify `app/src/settings/theme.tsx`, `docs/theming.md`, `README.md`, `app/src/theme/files.ts`
(`chooseFontFile()`).

- [ ] New sections in the left or middle column: FONT (Stock / UMBRAVOX pixel / Choose a font file… plus the
      file's name), RITES (three checkboxes), FRAME (Rune / Grimoire), MOTION (Full / Calm / Off).
- [ ] Copy-as-text strips a font file like a picture, and says so.
- [ ] Docs: theming.md gets Rites, Frame, Fonts and Motion sections and the credit "Runes, heptagram and pixel
      font from UMBRAVOX by Em3ritus".
- [ ] Final: palette, geometry and events tests; tsc; web export; stock compare against the baseline (all four
      pages); screenshots to `private/renders/rune-rites/`; `git grep -nE "/home/[a-z]+"` empty. Commit.
