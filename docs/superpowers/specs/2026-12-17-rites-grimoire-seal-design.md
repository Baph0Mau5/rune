# Rites v2: the T-Display's Grimoire look, more occult: design (short)

Date: 2026-12-17. Builds on `2026-12-17-umbravox-rites-design.md` (branch `umbravox-rites`). Approved by the owner
in conversation ("yes that's it").

## Intent
The owner likes the rites and wants them to use the look built for the T-Display coordinator (the GRIMOIRE palette
and the Grimoire Seal) and to feel more occult.

## Approaches
- **Chosen: re-skin the rites with the T-Display seal and palette** (one sensible path). The kit gets a `Seal` that
  replaces the circle on the tab and behind pages, wards burn in ember and blood, the Grimoire frame gets the seal's
  details, and a GRIMOIRE preset becomes the showcase.
- Rejected: a separate seal page (the owner wants the existing tab and rites to change); copying the device pixels
  (Rune draws vectors at any size).

## Design
- **Seal** (from UMBRAVOX `ui/seal_render.h`, scaled from its radius 80): outer double ring (80 bone, 78 ash);
  24 runes of inscription at 71 turning one way; a tick ring at 64 (120 ticks, every 5th long) and a ring at 56
  turning the other way; a faint bone {7/2} under a blood {7/3} at 54 that brightens toward ember with activity;
  an inner ring at 26 with 12 runes at 21; an ember core whose size grows with activity, with a ring around it when
  busy; embers rising from the core (more with activity); a blood glow behind the seal over a violet haze.
  **Node sigils**: one per node (up to 7, at the heptagram's points) outside the seal, a rune in a small circle on
  violet, joined to the outer ring by a line. A report burns the sigil and its line ember, fading to bone over ~1.2 s;
  a node quiet for 60 s goes ash and its line dashes; it relights when heard. **Seeking** (no core connected or
  driving): all ash, still, no glow, no core.
- **Access points** still sit inside the star by signal (stable BSSID hash, not a bearing) as small sparks: ember
  when just heard, cooling to a faint bone with age. No beam: the seal does not sweep.
- **Activity** = Wi-Fi rows per minute mapped to 0..1 (`activityOf`, sqrt curve, full at 400/min).
- **Colours from the theme roles**: ember = accent, blood = accent toward ground, bone = text, ash = text toward
  ground, violet = identity toward ground. So the seal follows any theme; GRIMOIRE gives the T-Display's exact look.
- **GRIMOIRE preset**: ground #030203, bone #C9B897 text, ember #E0412A accent, blood-red identity (as dark as the
  readability check allows), amber #B5720B alert, error red; a violet-to-ground gradient, vignette and grain; all
  rites, Grimoire frame, pixel font. UMBRAVOX (lavender) stays as a preset.
- **Wards burn in**: the strike is the {7/2}+{7/3} double star, the wash is ember, the border traces in ember and
  cools to blood, the seal flare is ember, and a few embers rise from it. Rune text in pop-ups surfaces from ember
  runes.
- **Grimoire frame, more occult**: under each title a double rule with inscription ticks; menu runes inside small
  circles (the T-Display's node sigils); a tiny cross at each window corner instead of a dot.
- Unchanged rules: stock untouched (all of it is behind theme fields, except the tab, which always wears the rites);
  no invented data; motion is CSS only, delays fixed at mount, paused when hidden or idle.

## Left to the builder
Exact opacities, ember count per activity, the tick strip's spacing.
