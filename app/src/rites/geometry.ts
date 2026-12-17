// UMBRAVOX's figures for Rune's rites: the 16 runes, the {7/3} heptagram, and how the dial places contacts.
// Pure (no imports) so node tests it directly. The runes and the heptagram come from UMBRAVOX by Em3ritus
// (ui/runes.h, ui/hepta_geometry.h): invented geometry, not any real script.

/** The 16 runes, 5 rows each; bit 4 is the left column. Same order as UMBRAVOX's kRuneGlyphs. */
export const RUNES: number[][] = [
  [0b00100, 0b01110, 0b11011, 0b01110, 0b00100], // eye
  [0b10001, 0b01010, 0b00100, 0b01010, 0b10001], // chi
  [0b11111, 0b00100, 0b00100, 0b00100, 0b11111], // gate
  [0b00100, 0b01010, 0b10001, 0b01010, 0b00100], // diamond
  [0b01110, 0b10000, 0b01110, 0b00001, 0b01110], // serpent
  [0b10101, 0b10101, 0b11111, 0b00100, 0b00100], // trident
  [0b00100, 0b01110, 0b00100, 0b10101, 0b01110], // anchor
  [0b00100, 0b01110, 0b10101, 0b00100, 0b00100], // arrow
  [0b00100, 0b11111, 0b00100, 0b11111, 0b00100], // double bar
  [0b10001, 0b01010, 0b00100, 0b00100, 0b00100], // fork
  [0b10001, 0b10001, 0b01010, 0b00100, 0b00100], // vessel
  [0b10101, 0b11111, 0b01110, 0b00100, 0b01110], // crown
  [0b01110, 0b10001, 0b01110, 0b00100, 0b01110], // loop
  [0b10000, 0b10000, 0b10000, 0b10000, 0b11111], // corner
  [0b11000, 0b01100, 0b00110, 0b00011, 0b00001], // steps
  [0b00100, 0b10101, 0b01110, 0b10101, 0b00100], // star
];

/** The lit cells [column, row] of rune i (wraps). */
export function runeCells(i: number): [number, number][] {
  const r = RUNES[((Math.trunc(i) % 16) + 16) % 16];
  const out: [number, number][] = [];
  for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) if (r[y] & (0b10000 >> x)) out.push([x, y]);
  return out;
}

/** An SVG path for the {7/step} star on a circle of radius r, first point north: seven points, each joined to the one
 * `step` along. UMBRAVOX's dial is inscribed with {7/3}; the Grimoire Seal lays a faint {7/2} under it. */
export function starPath(r: number, cx: number, cy: number, step: 2 | 3): string {
  const pt = (k: number) => {
    const a = (-90 + (k * 360) / 7) * (Math.PI / 180);
    return `${(cx + r * Math.cos(a)).toFixed(3)} ${(cy + r * Math.sin(a)).toFixed(3)}`;
  };
  let d = '';
  for (let i = 0; i < 7; i++) d += `${i ? 'L' : 'M'}${pt((i * step) % 7)} `;
  return d + 'Z';
}
/** The {7/3} heptagram. */
export const heptagram = (r: number, cx: number, cy: number) => starPath(r, cx, cy, 3);

/** Where node k's sigil sits around the seal: the heptagram's k-th point (degrees clockwise from north). */
export const sigilAngle = (k: number) => (k * 360) / 7;

/** How busy a core is, 0..1, from its Wi-Fi rows per minute (a square-root curve, full at 400 a minute). */
export function activityOf(perMin: number): number {
  return Number.isFinite(perMin) && perMin > 0 ? Math.min(1, Math.sqrt(perMin / 400)) : 0;
}

/** A BSSID as bare lowercase hex digits, so any spelling of the same address agrees. */
export const bssidKey = (b: string) => String(b).toLowerCase().replace(/[^0-9a-f]/g, '');

/** Where an access point sits on the dial, 0..360. A stable hash, not a bearing: RSSI alone has no direction. */
export function bssidAngle(b: string, seed: number): number {
  let h = 0x811c9dc5 ^ (seed >>> 0);
  for (const c of bssidKey(b)) { h ^= c.charCodeAt(0); h = Math.imul(h, 0x01000193); }
  return ((h >>> 0) % 36000) / 100;
}

/** Distance from the centre for a signal: -30 dBm or stronger at 0.15 r, -90 dBm or weaker at the outer ring. */
export function rssiRadius(rssi: number, r: number): number {
  const v = Math.max(-90, Math.min(-30, Number.isFinite(rssi) ? rssi : -90));
  return r * (0.15 + (0.85 * (-30 - v)) / 60);
}

export function bandOf(ch: number): '2.4' | '5' | null {
  if (!Number.isInteger(ch)) return null;
  if (ch >= 1 && ch <= 14) return '2.4';
  if (ch >= 32 && ch <= 177) return '5';
  return null;
}

/** Access points per channel: 13 bars for 2.4 GHz (14 is Japan-only, left out like the device does), and the 5 GHz channels seen. */
export function spectrum(aps: { ch: number }[]): { g24: number[]; g5: { ch: number; n: number }[] } {
  const g24 = new Array(13).fill(0);
  const g5 = new Map<number, number>();
  for (const { ch } of aps) {
    const b = bandOf(ch);
    if (b === '2.4' && ch <= 13) g24[ch - 1]++;
    else if (b === '5') g5.set(ch, (g5.get(ch) ?? 0) + 1);
  }
  return { g24, g5: [...g5].sort((a, b) => a[0] - b[0]).map(([ch, n]) => ({ ch, n })) };
}
