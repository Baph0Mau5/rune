# Grimoire Seal 12: Rune's seal catches up with the coordinator

Date: 2026-12-19. Branch: `grimoire-seal-12` (stacked on `boot-image`).

## Intent

The owner wants the Grimoire Seal in Rune (behind every page in the GRIMOIRE and UMBRAVOX presets, and on the
UMBRAVOX tab) to look and behave like the newer seal on UMBRAVOX's T-Display coordinator. The coordinator's seal
wakes with the number of live nodes: it flickers while nodes are missing, grows hotter as they join, and at 12
live reaches a "final form". Rune's copy (`app/src/rites/seal.tsx`, ported 2026-12-17) predates all of that.

## Source of truth

UMBRAVOX repo, branch `tdisplay-coord` at a7118ea:
`ui/seal_present.h` (state: power, flicker, final form, embers, sparks) and `ui/seal_render.h` (drawing).
Owner decisions: Engram `umbravox/decision/coord-seal-12` and `umbravox/decision/tdisplay-seal-tuning`.
Mockups: UMBRAVOX `private/reference/coord-seal-12/` (seal-awakening.html, seal-embers.html, seal-options.html).

## Approaches

- **A. Count UMBRAVOX nodes, as the coordinator does (owner's pick, 2026-12-19).** When an UMBRAVOX core is
  connected to Rune, the seal shows that core's nodes and its power comes from how many are live; final form at
  12. Matches the T-Display.
- B. Count Rune's own boards; final form when every board is live. Rejected: Rune rarely has 12 boards, and it
  would mean something different from the T-Display.

## What changes

1. **Who wears the sigils.** Background seal: if a connected board is an UMBRAVOX core with a cluster
   (`b.cluster?.role === 'core'`, nodes in `b.cnodes`), its nodes are the sigils (stable order by id, as the
   UMBRAVOX tab does). Otherwise Rune's own devices, as today. The UMBRAVOX tab's seal uses the same node model.
2. **Twelve slots, staggered 3+3 a side**, the coordinator's layout (`seal_render.h` slot positions), replacing
   today's 4+3 columns. Rune's own devices use the same slots (still up to 12 shown).
3. **Power** (0..1) = live nodes (up to 2/3) + activity (up to 1/3), as `seal::power()`. It drives: ring turn
   speed, core pulse, star brightness toward ember, ember count (up to 48, about 1 in 4 big and slower), sparks
   along live sigil lines (up to 10 a second).
4. **Flicker** while a core is present and fewer than 12 nodes are live: the seal drops dim for spans of 60-199 ms.
   Chance of dim per span: (12 - live) x 5 %; at 0 live 86 % (nearly dead, owner's tuning). No flicker at 12.
5. **Final form** at 12 live: light traces the {7/3} heptagram (one lap of the 7 edges in 3.5 s), the inner rune
   ring burns ember, the outer ring and its runes fade bone to ember over 1.5 s and turn up to 3x; all held 5 s
   after dropping below 12, then fade back.
6. **No core connected**: today's look, unchanged (no flicker, no final form).
7. **Live** = heard within 75 s (the coordinator's `meshlive::NODE_TIMEOUT_MS`), for the seal only; the tab's
   other "last 60 s" figures keep their window.
8. **Demo**: the rites sampler (`?rites=1`) gets a node-count control 0..12, like the coordinator's `seal N`.

## Constraints

- Colours stay from the theme (ember = accent, blood = identity, bone = text), so UMBRAVOX's lavender preset
  gets the same behaviour in its colours.
- Motion stays cheap: CSS animations, nothing redrawn per frame. Power is stepped (about 8 levels) so animations
  are not restarted on every change. Flicker is one opacity toggled by a timer. All of it pauses when Rune is
  hidden, unfocused, or idle 5 minutes (existing `useMotion`).
- Motion settings: `calm` and the system's reduced-motion: no flicker (a steady dim level that still reads the
  node count), no trace sweep, rings slow. `off`: still.
- Web/desktop only, as today; elsewhere the still circle.
- Pure logic (power, flicker odds, final-form hold, slot layout, live count) in a plain `.ts` module with
  `node --test` tests, using the coordinator's numbers.

## Non-goals

- No change to UMBRAVOX firmware or to the boot-image work.
- No new theme fields: any theme with the circle rite gets the new seal.
- No heartbeat or faster unplug detection (parked on the UMBRAVOX side).

## Left to the builder

- Exact CSS for embers and sparks, how power steps map to durations, and SVG structure, matched by eye against
  the mockups and the T-Display (renders of 0, 1, 6, 11 and 12 nodes for the owner to look at).
