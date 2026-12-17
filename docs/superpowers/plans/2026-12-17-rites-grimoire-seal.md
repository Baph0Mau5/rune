# Rites v2 (Grimoire Seal) Implementation Plan

> Executed inline (superpowers:executing-plans). Spec: `docs/superpowers/specs/2026-12-17-rites-grimoire-seal-design.md`.

**Global constraints:** as in the v1 plan (stock pixel-identical on Home and Drive; CSS motion with delays fixed at
mount; one trailer `Co-Authored-By: Claude <noreply@anthropic.com>`; never push).

### Task 1: geometry (pure, RED first): `app/src/rites/geometry.ts`
- `starPath(r, cx, cy, step: 2 | 3)`: {7/step}; `heptagram` = `starPath(…, 3)`. Test: 7 vertices on the circle;
  step 2 visits 0,2,4,6,1,3,5.
- `sigilAngle(k)`: the k-th heptagram point, `k * 360 / 7` (k < 7). Test: 0 → 0, 7 slots distinct.
- `activityOf(perMin)`: `min(1, sqrt(max(0, perMin) / 400))`, NaN → 0. Test: 0 → 0, 100 → 0.5, 400 and 900 → 1.

### Task 2: GRIMOIRE preset (RED first): `app/src/theme/palette.ts`
- Test: a preset named GRIMOIRE with accent #E0412A, text #C9B897, bg #030203, every rite on, frame grimoire, font
  pixel, passes `checkTheme` with no bad (existing loop).

### Task 3: `Seal` in `app/src/rites/kit.tsx` (+ CSS in `motion.ts`)
- `Seal({ size, activity, seeking, nodes: {key, live, flareAt?}[], contacts })`, web DOM SVG; native draws the old
  still `Circle`. Roles from the theme as the spec says. Burn = a CSS animation of `color` (ember → bone, 1.2 s)
  restarted by keying the sigil on its report time (only when the report was under 1.2 s ago). Embers = CSS rise
  (2 s), count `round(activity * 10)`, delays fixed at mount.
- Check on `?rites=1` (sampler shows Seal busy, quiet, seeking).

### Task 4: the tab and the backdrop
- `umbravox/views.tsx`: `CoreRite` draws `Seal` (activity from `b.rate.wifi`, seeking when not connected or not
  running, nodes from `cnodes` with live = heard in 60 s, flareAt = lastAt); the not-connected panel draws a seeking
  `Seal`. `theme/backdrop.tsx`: the circle rite draws a faint, quiet `Seal`.

### Task 5: wards burn; frame details
- `Ward`: double-star strike, ember wash, trace ember → blood, ember seal flare and 3 rising embers.
- `hudkit` Grimoire: double rule with ticks under titles (web), crosses at corners; `hud.tsx` menu runes in circles.

### Task 6: checks and docs
- Tests, tsc, web export, stock compare Home/Drive, screenshots to `private/renders/rune-rites/` (v2), theming.md.
