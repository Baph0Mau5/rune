// The Grimoire frame's marks: one rune per page, fixed (UMBRAVOX's Grimoire gives each screen its own mark).
// Rune indexes are geometry.ts RUNES: 0 eye, 1 chi, 2 gate, 3 diamond, 4 serpent, 5 trident, 6 anchor, 7 arrow,
// 8 double bar, 9 fork, 10 vessel, 11 crown, 12 loop, 13 corner, 14 steps, 15 star.
export const GLYPH: Record<string, number> = {
  overview: 0, live: 7, devices: 10, history: 13, streets: 14,
  link: 8, wifi: 5, subghz: 4, adsb: 9, biscuit: 3, umbravox: 15, mochinet: 12, lora: 1, channels: 2,
  trends: 14, suspicious: 0, avicide: 9, alerts: 3, sources: 10, uploads: 7, mesh: 6, spectrum: 4,
  stats: 11, levels: 14, unlocks: 2,
  flash: 15, ota: 1, backups: 10, releases: 11, other: 12,
  updates: 7, keys: 2, units: 13, theme: 15, sound: 5, privacy: 0, storage: 10, exit: 13,
};
/** A rune for any text (headings): stable, so the same title always wears the same mark. */
export function glyphFor(text: string): number {
  if (GLYPH[text] !== undefined) return GLYPH[text];
  let h = 7;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 16;
}
