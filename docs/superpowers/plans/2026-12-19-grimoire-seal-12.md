# Grimoire Seal 12 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rune's Grimoire Seal wakes with a connected UMBRAVOX core's live nodes as the T-Display coordinator does (12 staggered slots, power, flicker, final form, embers, sparks), and looks exactly as today when no core is connected.

**Architecture:** All numbers and decisions live in a new pure module `app/src/rites/power.ts` (no imports, `node --test`ed against the coordinator's values). `seal.tsx` turns its output into SVG and CSS keyframes (nothing redrawn per frame; one timer toggles the flicker opacity). `BackCircle` and the UMBRAVOX tab pick the core's nodes through `power.ts`; the rites sampler gets a 0..12 node control for the renders.

**Tech Stack:** React Native Web (Expo), TypeScript, SVG + CSS animations, `node --test` (Node 24 strips TS types).

**Spec:** `docs/superpowers/specs/2026-12-19-grimoire-seal-12-design.md`. Coordinator source of truth: `.coord-ref/seal_present.h`, `.coord-ref/seal_render.h`, `.coord-ref/test_seal_present.cpp`, mockups `.coord-ref/seal-*.html` (gitignored copies; "UMBRAVOX repo ..." in the spec means these).

## Global Constraints

- Colours only from the theme: ember = `t.acc`, blood = `mix(t.violet, t.bg, 0.3)`, bone = `t.fg`, ash = `mix(t.fg, t.bg, 0.72)` (as `seal.tsx` today). No new theme fields.
- No core connected: today's look and behaviour, unchanged (no flicker, no final form, no sparks, today's ember count `round(act*10)` and ring rates). Only the sigil positions move to the 12 slots.
- Live = heard within 75 s (`LIVE_MS = 75_000`), for the seal only. The tab's "LAST 60 S" contacts keep `WINDOW_MS = 60_000`.
- Power stepped to 8 steps (`Math.round(p * 8) / 8`) so CSS animations are not restarted on every change.
- Flicker: one opacity toggled by a timer. Motion: CSS keyframes in `RITE_CSS` (`app/src/rites/motion.ts`), all paused by the existing `html[data-rite-hold]` gate.
- `calm` (and system reduced motion): no flicker (steady level), no trace, no embers, no sparks; rings turn at base speed in core mode only. `off`: still. Non-web: `<Circle>` as today.
- `.ts` modules tested by node must not import React or React Native.
- Tests: `node --test app/src/rites/*.test.mjs app/src/theme/*.test.mjs` (64 pass at the start). Types: `cd app && npx tsc --noEmit -p .`.
- Logic tests are run and shown failing before the code is written.
- Commits: message, blank line, exactly `Co-Authored-By: Claude <noreply@anthropic.com>`. No other trailer. No push.

## Decisions settled here (the spec left them open)

- **One layout everywhere.** The 12 slots replace both today's columns (backdrop) and the star points (tab): 12 nodes do not fit 7 star points. The `columns` prop goes.
- **Slot units.** Slots are the coordinator's `kSigX/kSigY` minus its centre (160, 85), in seal units (outer ring r 80). `EXTENT` stays 142 so the rings keep today's size; the outer columns (x ±143, sigil r 11) overflow the box by 12 units (the SVG already has `overflow: visible`). The tab shrinks its seal by 0.92 to keep that clear of the tiles.
- **Which board is the core.** `status === 'connected'`, `cluster.role === 'core'`, and UMBRAVOX by the tab's own test (`kind !== 'biscuit'` and `info.fw` starts `umbravox/` or name matches `/^UMBRAVOX-/`). Several: lowest address. A core with no nodes counts (0 live: nearly dead seal, as the coordinator).
- **The background seal never "seeks"** (ash) for a core that is not driving; only the tab does (`seeking={!b.run}`, as today). Seeking: no flicker, no final form, no embers, no sparks.
- **Final-form outer ring:** colour fades bone to ember by a 1.5 s CSS `transition`; the 3x turn is applied as a playback rate at once (it keeps its place).
- **Sampler `?rites=1&seal=N`:** N nodes present, all live (sigils appear as they join), default 6.

## Review Focus

1. A core connected, then its nodes all go quiet past 75 s → the seal drops to nearly dead (flicker at 86 %) without a reload; and a core unplugged → back to the device seal at the next 1 s tick. (Task 1 `coreOf` tests on the 75 s boundary and status; Task 3 wires the 1 s tick.)
2. More than 12 nodes or more than 12 Rune devices → first 12 by id / slot order, never a 13th sigil off the layout. (Task 1 tests.)
3. Rune hidden or idle while flickering → the flicker timer does not keep re-rendering. (Task 2 Step 4 checks `data-rite-hold`.)
4. 12 live → 11 → 12 inside 5 s keeps the final form without a restart; a drop held 5 s ends it even if nothing else re-renders the seal. (Task 1 hold tests; Task 2 hold timer.)
5. `activity` NaN / negative / >1 and `liveN` beyond 0..12 → power clamped to 0..1. (Task 1 `power` tests.)

---

### Task 1: The seal model (`power.ts`), and twelve device slots

**Files:**
- Create: `app/src/rites/power.ts`
- Test: `app/src/rites/power.test.mjs`
- Modify: `app/src/rites/devices.ts` (`MAX = 7` → `12`), `app/src/rites/devices.test.mjs` (the "at most seven" test)

**Interfaces:**
- Produces (all exported from `power.ts`):
  - consts `LIVE_MS = 75_000`, `MAX_NODES = 12`, `FINAL_HOLD_MS = 5000`, `FIN_RAMP_MS = 1500`, `TRACE_MS = 3500`, `FLICKER_SPAN_MIN_MS = 60`, `FLICKER_SPAN_VAR_MS = 140`, `DIM = 0.25` (opacity of the inner works when dim), `SPARK_PERIOD_MS = 1000`, `SPARK_MS = 500`, `SPARK_FLASH_MS = 90`, `EMBER_N = 48`
  - `SLOTS: [number, number][]` (12) and `sigilGlyph(k: number): number`
  - `power(liveN: number, activity: number): number` (0..1), `stepPower(p: number): number`
  - `flickerOdds(liveN: number): number`, `flickerRoll(liveN: number, r1: number, r2: number): { dim: boolean; ms: number }`, `calmLevel(liveN: number): number`
  - `type FinalState = { on: boolean; belowSince: number | null }`, `FINAL0: FinalState`, `finalStep(prev: FinalState, liveN: number, now: number): FinalState`
  - `ringRates(core: boolean, p: number, final: boolean): { outer: number; inner: number }` (playback-rate multipliers on today's 180 s / 240 s)
  - `type Spark = { slot: number; delayMs: number }`, `sparkPlan(p: number, liveSlots: number[]): Spark[]`
  - `type EmberSpec = { x: number; y: number; size: 1 | 2 | 3; lifeMs: number; rise: number; delayMs: number }`, `emberPlan(p: number, rand: () => number): EmberSpec[]`
  - `type CoreNode = { key: string; live: boolean; flareAt: number; rx: number }`, `coreNodes(cnodes: Record<string, { id: string; rx: number; lastAt: number }> | undefined, now: number): CoreNode[]`
  - `type CoreBoard = { address: string; status: string; name?: string; kind?: string; info?: { fw?: string }; cluster?: { role: string }; cnodes?: Record<string, { id: string; rx: number; lastAt: number }>; rate?: { wifi: number; ble: number }; run?: boolean }`, `coreOf<B extends CoreBoard>(boards: B[], now: number): { board: B; nodes: CoreNode[]; liveN: number } | null`
  - `sealCountParam(search: string): number`

- [ ] **Step 1: Write the failing tests** in `app/src/rites/power.test.mjs` (`import { ... } from './power.ts'`). One `test()` per bullet; values come from `seal_present.h` / `test_seal_present.cpp`:
  - `power`: `power(0,0) === 0`; `power(12,0) ≈ 2/3`; `power(6,0) ≈ 1/3`; `power(12,1) === 1`; `power(20,1) === 1`; `power(-3, NaN) === 0`; `power(5, 2) === power(5, 1)`; for liveN 0..12 and a in {0,128,255}: `|power(n, a/255) - min(255, floor(n*170/12) + floor(a*85/255)) / 255| < 2/255` (the coordinator's integer `seal::power`).
  - `stepPower`: `stepPower(0) === 0`, `stepPower(1/3) === 0.375`, `stepPower(2/3) === 0.625`, `stepPower(1) === 1`; over 0..1 in 0.001 steps at most 9 distinct values.
  - `flickerOdds`: `(0) === 0.86`, `(1) ≈ 0.55`, `(11) ≈ 0.05`, `(12) === 0`, `(13) === 0`.
  - `flickerRoll`: `(1, 0.54, 0)` → `{ dim: true, ms: 60 }`; `(1, 0.55, 0.9999)` → `{ dim: false, ms: 199 }`; `(0, 0.859, 0).dim === true`; `(0, 0.86, 0).dim === false`; `(12, 0, 0).dim === false`; with `Math.random` over 10 000 rolls at 0 live, the dim fraction is in 0.78..0.95 (the coordinator's `dimSteps` bound), and every `ms` is in 60..199.
  - `calmLevel`: `(12) === 1`; `(0) ≈ 1 - 0.75*0.86`; strictly rising from 0 to 12 for 1..12 (it still reads the count).
  - `finalStep` (mirror `final_form_hold`, t = 1000): 11 live → off; 12 at t+100 → on; 11 at t+200 → on with `belowSince === t+200`; t+200+4999 → on; t+200+5000 → `{ on: false, belowSince: null }`; 12 at t+6000, 11 at t+6100, 12 at t+9000 → on, `belowSince === null`; 11 at t+9100, then t+9100+4999 → on (re-armed from the new drop).
  - `SLOTS`/`sigilGlyph`: 12 slots; `SLOTS[0]` = `[-143,-63]`, `SLOTS[1]` = `[143,-63]`, `SLOTS[8]` = `[-112,0]`, `SLOTS[11]` = `[100,47]`; each odd slot mirrors the one before (`[-x, y]`); every sigil (r 11) sits outside the outer ring (`hypot ≥ 80 + 11`); `sigilGlyph(k) === 2k` for k < 7; the 12 glyphs are distinct and in 0..15.
  - `ringRates`: `(false, 0.4, false)` → `{ outer: 180/(180-0.4*90), inner: 240/(240-0.4*120) }` (today's formula, with p = activity); `(true, 0, false)` → `{1, 1}`; `(true, 1, false)` → `{5, 5}`; `(true, 1, true)` → `{ outer: 15, inner: 5 }`.
  - `sparkPlan`: `(1, [0,1,2]).length === 10` with slots `0,1,2,0,…`; `(0.5, [3])` → 5 sparks all slot 3; `(1, []) → []`; `(0, [1]) → []`; delays distinct, each in (-1000, 0].
  - `emberPlan` (seeded LCG `rand`): `(1, rand).length === 48`, `(0.5, rand).length === 24`, `(0, rand).length === 0`; over 100 plans at p = 1 the share of `size > 1` is 0.20..0.30; small: `lifeMs 2000, rise 24`; big: `lifeMs 3000, rise 21`; every `x` in -60..60, `y` in 25..45, `delayMs` in (-lifeMs, 0].
  - `coreNodes`: `undefined → []`; sorted by id; 14 nodes → the first 12 ids; `now - lastAt === 74_999` live, `=== 75_000` not; `flareAt === lastAt`, `rx` copied.
  - `coreOf`: `[] → null`; a connected `{ cluster: { role: 'core' }, info: { fw: 'umbravox/1.4' } }` is picked with its nodes and `liveN`; same with `status: 'lost'` → null; `role: 'node'` → null; `info.fw: 'sigil/2'` and name `RUNE-1` → null; name `UMBRAVOX-7C2A` without info → picked; `kind: 'biscuit'` → null; two cores → the lower address; a core with no `cnodes` → `{ nodes: [], liveN: 0 }`.
  - `sealCountParam`: `'?rites=1&seal=12' → 12`, `'?seal=13' → 12`, `'?seal=-1' → 0`, `'?rites=1' → 6`, `'?seal=x' → 6`.
  - In `devices.test.mjs`, rename "at most seven" to "at most twelve": `assignSlots([], ['1'..'14']).length === 12`.

- [ ] **Step 2: Run them and see them fail**

Run: `node --test app/src/rites/power.test.mjs app/src/rites/devices.test.mjs`
Expected: FAIL — `Cannot find module '.../power.ts'`, and the twelve-slot test fails with `7 !== 12`.

- [ ] **Step 3: Implement `power.ts`** (pure: no imports), and set `MAX = 12` in `devices.ts` (update its header comment: "up to twelve").

Formulas the tests do not fully determine:
- `power = clamp01(min(12, max(0, liveN))/12 * 2/3 + clamp01(activity)/3)`, with non-finite inputs as 0.
- `flickerRoll`: `dim = r1 < flickerOdds(liveN)`, `ms = 60 + floor(r2 * 140)`. `calmLevel = 1 - (1 - DIM) * flickerOdds(liveN)`.
- `finalStep` is `seal_present.h` lines 88-92 with `belowArmed` as `belowSince !== null`.
- `ringRates(false, p, _)` is today's `180/(180-p*90)`, `240/(240-p*120)`; core: `inner = 1 + 4p`, `outer = inner * (final ? 3 : 1)`.
- `sparkPlan`: `count = liveSlots.length ? round(p * 10) : 0`; spark i on `liveSlots[i % n]`, `delayMs = -round(i * 1000 / count)`.
- `emberPlan`: `count = round(p * 48)`; per ember, in this order: `x = -60 + rand()*120`, `y = 25 + rand()*20`, big if `rand() < 0.25` (size 2 or 3 by `rand() < 0.5`), `delayMs = -floor(rand() * lifeMs)`. (Coordinator spawn box 100..220 × 110..130 about centre 160, 85.)
- `SLOTS` = `kSigX[k]-160, kSigY[k]-85` from `.coord-ref/seal_render.h:65-66`; `sigilGlyph` from line 68.

- [ ] **Step 4: Run all node tests**

Run: `node --test app/src/rites/*.test.mjs app/src/theme/*.test.mjs`
Expected: all pass (64 + the new ones), 0 fail.

- [ ] **Step 5: Commit**

```bash
git add app/src/rites/power.ts app/src/rites/power.test.mjs app/src/rites/devices.ts app/src/rites/devices.test.mjs
git commit -m "feat(rites): seal model -- power, flicker, final form, 12 slots, core pick"
```

---

### Task 2: The Seal draws twelve slots and wakes with power

**Files:**
- Modify: `app/src/rites/seal.tsx` (whole component), `app/src/rites/motion.ts` (`RITE_CSS`)

**Interfaces:**
- Consumes: everything in Task 1's Produces list.
- Produces: `Seal({ size, activity?, seeking?, nodes?, contacts?, core? }: { ...; core?: boolean })` — `columns` removed; `SealNode` unchanged. `core` true: power, flicker, final form, sparks, core embers. `core` false/absent: today's behaviour.

- [ ] **Step 1: Baseline render of today's background seal** (for the no-core check in Task 5): export the web build, serve it, and screenshot `?rites=home` with the GRIMOIRE theme as in Task 5 Steps 1-3, saved to `.coord-ref/renders/before-home.png`.

- [ ] **Step 2: Layout and power.** Sigils at `SLOTS[k]` for `k < 12` (`nodes.slice(0, 12)`), rune `sigilGlyph(k)`; drop `COLUMN_AT`, `SIG_R` and the star-point placement. Core mode: `liveN = nodes.filter(n => n.live).length`, `p = stepPower(power(liveN, act))`; every place that reads `act` today (glow, star colour, inner runes, core radius) reads `p`. Non-core: `p = act`, everything as today. Rings: `Turning` rates from `ringRates(core, p, finalOn)`; in core mode the rings turn in `calm` too (at `ringRates(true, 0, false)`), never in `off`. All hooks sit before the `if (!WEB)` return. Remove `columns` from the one caller, `<Seal … columns />` in `backdrop.tsx`, in this task.

- [ ] **Step 3: Embers and sparks (core mode, `motion === 'full'`, not seeking).** Embers: `useMemo(() => emberPlan(p, Math.random), [p])`, each a rect of side `size` at (x, y) (big ones with a 1-unit halo rect at opacity 0.4), animated by a new `rite-ember-c` keyframe (translateY to `-var(--rise)` and fade, duration `lifeMs`, `animationDelay: delayMs`). Sparks: `sparkPlan(p, liveSlotIndexes)`, each on its slot's line (sigil edge to r 80, as `Sigil` draws it) with a new `rite-spark` keyframe over `SPARK_PERIOD_MS`: head travels 0-50 %, flash at the ring end 50-59 %, hidden after. Non-core keeps today's `<Embers n={round(act*10)}>`.

- [ ] **Step 4: Flicker.** `useFlicker(on: boolean, liveN: number): boolean` in `seal.tsx`: while `on` (core, not seeking, `liveN < 12`, final form off, `motion === 'full'`), a `setTimeout` chain rolls `flickerRoll(liveRef.current, Math.random(), Math.random())` and sets `dim` only when it changed and `document.documentElement.dataset.riteHold` is unset; cleared on unmount or when `on` goes false (then `dim = false`). The inner works (both stars, the r 26 ring, the 12 inner runes, the core and its ring) take `opacity: var(--seal-works)`, set once on the root: `DIM` when dim, `calmLevel(liveN)` in calm/off with a core (below 12), else 1.

- [ ] **Step 5: Final form.** `useRef<FinalState>(FINAL0)`, advanced by `finalStep` on each render with `Date.now()` (core and not seeking; otherwise reset to `FINAL0`); while `belowSince` is set, a `setTimeout` to `belowSince + FINAL_HOLD_MS` forces one re-render. When on: the outer ring, its 24 runes take `color` ember (they draw in `currentColor`, with `transition: color 1.5s linear` so they fade back the same way), the r 26 ring `mix(blood, ember, 0.86)`, the inner runes ember; in `full` only, a trace on `heptagram(54, 0, 0)` with `pathLength={7}`, dash `0.12 6.88`, keyframe `rite-trace7` (dashoffset 0 → -7, `TRACE_MS` linear infinite, stroke `mix(ember, bone, 0.67)`), and a 3×3 hot spot at (0, -26) inside a `rite-spin` group with `--rite-d: 1.2s`.

- [ ] **Step 6: Type check and tests**

Run: `cd app && npx tsc --noEmit -p .` → no errors.
Run: `node --test app/src/rites/*.test.mjs app/src/theme/*.test.mjs` → all pass.

- [ ] **Step 7: Commit**

```bash
git add app/src/rites/seal.tsx app/src/rites/motion.ts app/src/theme/backdrop.tsx
git commit -m "feat(rites): the seal's twelve slots, power, flicker, embers, sparks and final form"
```

---

### Task 3: Wire the core into the background seal and the UMBRAVOX tab

**Files:**
- Modify: `app/src/theme/backdrop.tsx` (`BackCircle`), `app/src/umbravox/views.tsx` (`CoreRite`, about lines 214-250)

**Interfaces:**
- Consumes: `coreOf`, `coreNodes`, `LIVE_MS` (Task 1); `Seal` with `core` (Task 2).

- [ ] **Step 1: `BackCircle`.** Each 1 s tick, `const c = coreOf(Object.values(getLink().boards), now)`. With a core: nodes are `c.nodes` with heat from `heatTick` readings `{ key: n.key, count: n.rx }` at full 20 (as the tab), `activity = activityOf(c.board.rate?.wifi ?? 0)`, `<Seal core …>`, never `seeking`. Without: today's code path exactly (Rune's devices via `sealNodesOf`, heat at 250, `Math.max(0.05, activityOf(perMin))`). The opacity "fire" rule stays as is over whichever nodes are shown. Update the comment above `<Seal>` (sigils in the coordinator's 12 slots).

- [ ] **Step 2: The tab.** In `CoreRite`, `const cn = coreNodes(b.cnodes, now)`; nodes `{ key, live, flareAt, heat: h.heats[key] }` with heat from `count: rx` as today; `<Seal core={b.cluster?.role === 'core'} …>`; `size` = today's value × 0.92, rounded. `WINDOW_MS` stays for `mine` and the label.

- [ ] **Step 3: Type check and tests**

Run: `cd app && npx tsc --noEmit -p .` → no errors. Run the node tests → all pass.

- [ ] **Step 4: Commit**

```bash
git add app/src/theme/backdrop.tsx app/src/umbravox/views.tsx
git commit -m "feat(rites): the background seal and the UMBRAVOX tab count the core's live nodes"
```

---

### Task 4: Sampler node count, and the docs

**Files:**
- Modify: `app/src/rites/sampler.tsx`, `docs/theming.md` (UMBRAVOX rites section, and the dev-pages line near 126), `app/src/rites/seal.tsx` header comment

**Interfaces:**
- Consumes: `sealCountParam`, `MAX_NODES` (Task 1); `Seal` `core` (Task 2).

- [ ] **Step 1: Sampler.** `const [cnt, setCnt] = useState(() => sealCountParam(location.search))`; a row of 13 pressable chips `0`…`12` above the big seal (current one highlighted with `t.acc`); the big seal becomes `<Seal core size={460} activity={0.8} contacts={contacts} nodes={cnt nodes, keys n0.., all live, the rotating flareAt as today}>`. Expose `window.__sealN = setCnt` next to `__ritePlay`. The two small seals stay as they are.

- [ ] **Step 2: Docs.** In `docs/theming.md`: the seal paragraph gains how it wakes with a core (power from live nodes and activity; flicker while nodes are missing; final form at 12: heptagram trace, inner ring burning, outer ring to ember and 3x, held 5 s; live = heard in 75 s); the "seal behind every page" bullet says it shows a connected UMBRAVOX core's nodes when there is one, else Rune's devices, in the coordinator's 12 slots, "Up to twelve"; the tab paragraph says nodes sit in the 12 slots (not points of the star); motion: calm keeps a steady level that reads the count; the dev-pages line adds `?rites=1&seal=N` (0..12). Refresh the `seal.tsx` header comment to match (12 slots, core mode).

- [ ] **Step 3: Type check and tests** — `cd app && npx tsc --noEmit -p .` clean; node tests pass.

- [ ] **Step 4: Commit**

```bash
git add app/src/rites/sampler.tsx app/src/rites/seal.tsx docs/theming.md
git commit -m "feat(rites): sampler node count for the seal; docs for the twelve-node seal"
```

---

### Task 5: Visual check (renders for the owner)

**Files:**
- Create (gitignored, not committed): `.coord-ref/shot-seal.mjs`, `.coord-ref/grimoire.json`, `.coord-ref/renders/*.png`

- [ ] **Step 1: Build and serve.** `cd app && npx expo export --platform web --output-dir ../.coord-ref/web` (the brief's `.coord-ref/web` is relative to the repo root), then `python3 -m http.server 8799 -d .coord-ref/web` in the background.

- [ ] **Step 2: Theme and script.** `node -e "import('./app/src/theme/palette.ts').then(m => process.stdout.write(JSON.stringify(m.PRESETS.find(p => p.name === 'GRIMOIRE'))))" > .coord-ref/grimoire.json`. Copy `.coord-ref/shot.mjs` to `.coord-ref/shot-seal.mjs` and change it: drop the `prefers-reduced-motion` emulation unless a 4th argument `calm` is given; wait 4000 ms after the theme reload (so a 12-node final form has finished its 1.5 s ramp); print any `Runtime.exceptionThrown`.

- [ ] **Step 3: Shots.** For N in 0, 1, 6, 11, 12: `node .coord-ref/shot-seal.mjs "http://127.0.0.1:8799/?rites=1&seal=N" .coord-ref/renders/seal-N.png .coord-ref/grimoire.json`; plus `seal-6-calm.png` (calm), and `after-home.png` from `?rites=home` (no core).
Expected: 7 PNGs, no exceptions printed. Look at each: 0 = near-dead (dim inner works most shots), 1/6/11 = more sigils and embers as N rises, 12 = ember outer ring and inner ring with the trace head visible, calm = steady dim level. `after-home.png` against `before-home.png`: same rings, colours, glow and embers; only the sigil positions differ.

- [ ] **Step 4: Stop the server and report** the render paths and anything that looked off against `.coord-ref/seal-awakening.html` / `seal-embers.html`. Nothing to commit.
