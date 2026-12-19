// Rune themes: the pure part (no React, no storage, no imports), so it runs under `node --test`.
//
// A theme is a handful of seed colours plus a background and a little "flare". Everything else Rune
// paints with (hairlines, muted text, chips, the violet and orange panel bands, the text on a lime
// button) is derived from the seeds, so a theme someone throws together in a minute still looks like
// Rune: ink-dark, hairline panels, one loud accent. What a theme cannot change is the roots: the
// layout, the type, the sigil and the logo, and that Rune is always dark.

// ---------- colour maths ----------

export type RGB = [number, number, number];

/** '#rgb' or '#rrggbb' to [r, g, b]; anything else is null. */
export function hex(s: unknown): RGB | null {
  if (typeof s !== 'string') return null;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
}
const toHex = (c: RGB) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const rgbOf = (s: string): RGB => hex(s) ?? [0, 0, 0];

/** a -> b by t (0..1), as '#rrggbb'. */
export function mix(a: string, b: string, t: number): string {
  const x = rgbOf(a), y = rgbOf(b);
  return toHex([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * t) as RGB);
}
/** 'rgba(r, g, b, a)' of a colour. */
export function rgba(c: string, a: number): string {
  const [r, g, b] = rgbOf(c);
  return `rgba(${r}, ${g}, ${b}, ${+a.toFixed(2)})`;
}
/** WCAG relative luminance, 0 (black) .. 1 (white). */
export function lum(c: string): number {
  const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = rgbOf(c);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
/** WCAG contrast ratio, 1 .. 21. */
export function contrast(a: string, b: string): number {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** c with its hue turned by h degrees and its lightness moved by l (-1..1), in HSL. */
export function nudge(c: string, { h = 0, l = 0 }: { h?: number; l?: number }): string {
  const [r, g, b] = rgbOf(c).map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let H = 0, S = 0;
  const L0 = (max + min) / 2;
  if (d) {
    S = d / (1 - Math.abs(2 * L0 - 1));
    H = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    H *= 60;
  }
  H = (((H + h) % 360) + 360) % 360;
  const L = Math.max(0, Math.min(1, L0 + l));
  const C = (1 - Math.abs(2 * L - 1)) * S, X = C * (1 - Math.abs(((H / 60) % 2) - 1)), m = L - C / 2;
  const [a, bb, cc] = H < 60 ? [C, X, 0] : H < 120 ? [X, C, 0] : H < 180 ? [0, C, X] : H < 240 ? [0, X, C] : H < 300 ? [X, 0, C] : [C, 0, X];
  return toHex([(a + m) * 255, (bb + m) * 255, (cc + m) * 255]).toLowerCase();
}
/** Black or white, whichever reads better on c (the text on a lime button, on a violet band). */
export const inkOn = (c: string) => (contrast('#000', c) >= contrast('#fff', c) ? '#000' : '#fff');

// ---------- the theme ----------

/** The seeds a theme is made of. */
export type Seeds = {
  bg: string;       // ink: the page behind everything (kept dark)
  text: string;     // body text
  accent: string;   // actions, active state, "good"
  identity: string; // level, profile, node manager (violet in stock)
  alert: string;    // alerts, suspicious devices (flame orange in stock)
  error: string;    // errors and warnings (hot pink in stock)
};
export type BgKind = 'stock' | 'art' | 'solid' | 'gradient' | 'image';
export type Background = {
  kind: BgKind;
  /** solid: the colour; gradient: the first colour. */
  from: string;
  /** gradient: the second colour. */
  to: string;
  /** gradient angle in degrees, as in CSS (180 = top to bottom). */
  angle: number;
  /** image: a data: URL (the picture is copied into the theme, never linked). */
  image?: string;
  /** How far the background steps back behind a section's pages (0 = not at all). Stock: 0.78. */
  dim: number;
  /** A colour washed over the art or picture, and how strongly (0 = none). */
  tint: string;
  tintAmt: number;
};
export type Effects = {
  scanlines: boolean; // faint CRT lines over everything
  vignette: boolean;  // darkened corners
  grain: boolean;     // film grain
};
export type Theme = {
  'rune-theme': 1;
  name: string;
  author: string;
  colors: Seeds;
  background: Background;
  /** How solid the panels are over the background, 0.5 (see-through) .. 0.98. Stock: 0.86. */
  glass: number;
  effects: Effects;
  /** Exact values for derived colours (the stock theme pins Rune's shipped palette). Cleared when a seed changes. */
  pins?: Partial<Record<PinKey, string>>;
  // UMBRAVOX rites (all optional; absent = off, so stock and older themes are untouched)
  /** Which rites bleed into the whole app. */
  rites?: Rites;
  /** How much the rites move. */
  motion?: Motion;
  /** Rune's own chrome, or the Grimoire frame (UMBRAVOX-style panels, headings and menu). */
  frame?: Frame;
  /** The typeface: Rune's, UMBRAVOX's pixel font, or the user's own file (web and desktop only). */
  font?: FontPick;
  /** The boot screen's art: Rune's (absent), the theme's background, or the user's own picture. */
  boot?: BootPick;
};

export type Rites = { circle: boolean; runeText: boolean; wards: boolean };
export type Motion = 'full' | 'calm' | 'off';
export type Frame = 'rune' | 'grimoire';
export type FontPick = { kind: 'stock' | 'pixel' | 'file'; data?: string; name?: string };
/** image: a data: URL, as for the background. x: where the picture sits left to right, 0..1 (0.5 = centred). */
export type BootPick = { kind: 'background' | 'image'; image?: string; x: number };
/** Rune's own art is slid so the face, about 62 % across the picture, sits mid-pane. */
export const STOCK_BOOT_X = 0.625;
/** What the boot screen shows. graded/raw: Rune's art (stock framing); image: a picture at x; fill: the solid or
 *  gradient background. own: not Rune's art, so the art credit is left off. */
export type BootArt = { art: 'graded' | 'raw' | 'image' | 'fill'; uri?: string; x: number; own: boolean };
export function bootArt(t: Theme): BootArt {
  const b = t.boot, stock: BootArt = { art: 'graded', x: STOCK_BOOT_X, own: false };
  if (!b) return stock;
  if (b.kind === 'image') return b.image ? { art: 'image', uri: b.image, x: b.x, own: true } : stock;
  const bg = t.background;
  if (bg.kind === 'art') return { art: 'raw', x: STOCK_BOOT_X, own: false };
  if (bg.kind === 'image' && bg.image) return { art: 'image', uri: bg.image, x: b.x, own: true };
  if (bg.kind === 'solid' || bg.kind === 'gradient') return { art: 'fill', x: b.x, own: true };
  return stock;
}
export const NO_RITES: Rites = { circle: false, runeText: false, wards: false };
export const ritesOf = (t: Theme): Rites => t.rites ?? NO_RITES;
/** The motion to use: the theme's (default full), calmed when the system asks for reduced motion. */
export const motionOf = (t: Theme, reduced: boolean): Motion => {
  const m = t.motion ?? 'full';
  return reduced && m === 'full' ? 'calm' : m;
};

/** Everything Rune paints with. The first block keeps the names ui.tsx always had. */
export type Palette = {
  bg: string; card: string; fg: string; sub: string; mute: string; line: string; line2: string;
  acc: string; acc2: string; violet: string; violet2: string; alert: string; bad: string;
  chip: string; hi: string; glass: string;
  /** Text on an accent fill; text on a light (fg) fill is always black. */
  ink: string;
  /** A row or tab under the pointer. */
  hover: string;
  /** A primary button under the pointer. */
  accHover: string;
  /** A thin accent outline. */
  accLine: string;
  /** The level chip: outline, fill and bar track. */
  idBorder: string; idFill: string; idTrack: string;
  /** Panel tones (hudkit Panel tone=...): band, border, body, and the text on the band. */
  tones: Record<'violet' | 'alert' | 'red', { band: string; border: string; body: string; ink: string }>;
  /** The veil over the background inside a section. */
  scrim: string;
};
type PinKey = 'card' | 'sub' | 'mute' | 'line' | 'line2' | 'chip' | 'violet2' | 'hover' | 'accHover'
  | 'idBorder' | 'idFill' | 'idTrack' | 'redBand' | 'violetBody' | 'alertBorder' | 'alertBody';

const MAX_BG_LUM = 0.03; // darker than this or Rune stops looking like Rune

/** The page colour, pulled dark if it is not. */
function darkBg(c: string): string {
  let x = hex(c) ? c : '#0A0A0C';
  for (let i = 0; i < 40 && lum(x) > MAX_BG_LUM; i++) x = mix(x, '#000000', 0.12);
  return x;
}
/** Lighten c until it reads at `min` contrast on bg. */
function lift(c: string, bg: string, min: number): string {
  let x = c;
  for (let i = 0; i < 30 && contrast(x, bg) < min; i++) x = mix(x, '#ffffff', 0.08);
  return x;
}

export function derive(t: Theme): Palette {
  const c = t.colors, pin = t.pins ?? {};
  const bg = darkBg(c.bg);
  const fg = lift(c.text, bg, 7);
  const on = (k: PinKey, v: string) => pin[k] ?? v;
  const tone = (band: string, b: number, body: number, bodyPin?: string, borderPin?: string) => ({
    band, border: borderPin ?? mix(bg, band, b), body: bodyPin ?? rgba(mix(bg, band, body), 0.92), ink: inkOn(band),
  });
  const card = on('card', mix(bg, fg, 0.031));
  return {
    bg, card, fg,
    sub: on('sub', mix(fg, bg, 0.22)),
    mute: on('mute', lift(mix(fg, bg, 0.42), bg, 4.5)),
    line: on('line', mix(bg, fg, 0.112)),
    line2: on('line2', mix(bg, fg, 0.143)),
    acc: c.accent, acc2: c.accent,
    violet: c.identity, violet2: on('violet2', mix(c.identity, '#ffffff', 0.43)),
    alert: c.alert, bad: c.error,
    chip: on('chip', mix(bg, fg, 0.072)),
    hi: fg,
    glass: rgba(bg, clamp(t.glass, 0.5, 0.98)),
    ink: inkOn(c.accent),
    hover: on('hover', mix(bg, fg, 0.081)),
    accHover: on('accHover', mix(c.accent, '#ffffff', 0.47)),
    accLine: rgba(c.accent, 0.3),
    idBorder: on('idBorder', mix(bg, c.identity, 0.31)),
    idFill: on('idFill', mix(bg, c.identity, 0.1)),
    idTrack: on('idTrack', mix(bg, c.identity, 0.23)),
    tones: {
      violet: tone(c.identity, 0.31, 0.05, pin.violetBody, pin.idBorder),
      alert: tone(c.alert, 0.33, 0.07, pin.alertBody, pin.alertBorder),
      red: tone(pin.redBand ?? c.error, 0.33, 0.07),
    },
    scrim: rgba(bg, clamp(t.background.dim, 0, 0.95)),
  };
}

// ---------- presets ----------

const BG0: Background = { kind: 'stock', from: '#0A0A0C', to: '#1A1226', angle: 160, dim: 0.78, tint: '#000000', tintAmt: 0 };
const FX0: Effects = { scanlines: false, vignette: false, grain: false };

/** Rune as it ships (the 2026-12-09 redesign), to the hex. */
export const STOCK: Theme = {
  'rune-theme': 1, name: 'Rune', author: 'Baph0Mau5',
  colors: { bg: '#0A0A0C', text: '#E9E7EF', accent: '#C8FF2E', identity: '#A45CFF', alert: '#FF8A1F', error: '#ff246e' },
  background: BG0, glass: 0.86, effects: FX0,
  pins: {
    card: '#111115', sub: '#B8B6C2', mute: '#8C8A96', line: '#23232A', line2: '#2A2A31', chip: '#1A1A20', violet2: '#C9A6FF',
    hover: '#1C1C22', accHover: '#E4FF8A', idBorder: '#3A2A55', idFill: '#1A1226', idTrack: '#2E2240',
    redBand: '#FF1A3C', violetBody: 'rgba(18, 13, 25, 0.92)', alertBorder: '#5A3A1A', alertBody: 'rgba(26, 17, 8, 0.92)',
  },
};

const preset = (name: string, colors: Seeds, background: Partial<Background>, more: Partial<Theme> = {}): Theme =>
  ({ 'rune-theme': 1, name, author: 'Rune', colors, background: { ...BG0, ...background }, glass: 0.86, effects: FX0, ...more });

/** Starting points. Original colourways on the same graphic language as stock; pick one, then make it yours. */
export const PRESETS: Theme[] = [
  STOCK,
  preset('Cryo', { bg: '#06090D', text: '#E3EEF2', accent: '#3DF2FF', identity: '#6C8CFF', alert: '#FFB020', error: '#FF3D5A' },
    { kind: 'gradient', from: '#06090D', to: '#0B1F2A', angle: 170, dim: 0.6 }, { effects: { ...FX0, scanlines: true } }),
  preset('Ember', { bg: '#0C0806', text: '#F2E6DE', accent: '#FF5A1F', identity: '#FFB347', alert: '#FFE03D', error: '#FF2D55' },
    { kind: 'stock', tint: '#FF5A1F', tintAmt: 0.14 }, { effects: { ...FX0, vignette: true } }),
  preset('Bone', { bg: '#0B0B0A', text: '#EDE8DC', accent: '#EDE8DC', identity: '#B9A27A', alert: '#E0763A', error: '#E0383A' },
    { kind: 'solid', from: '#0B0B0A', dim: 0.4 }, { effects: { ...FX0, grain: true }, glass: 0.94 }),
  preset('Blacklight', { bg: '#07050C', text: '#ECE6FF', accent: '#FF3DF2', identity: '#8B5CFF', alert: '#3DFFB0', error: '#FF4D4D' },
    { kind: 'stock', tint: '#6A00FF', tintAmt: 0.22, dim: 0.82 }, { effects: { ...FX0, scanlines: true, vignette: true } }),
  preset('Biohazard', { bg: '#060A06', text: '#E2F0DC', accent: '#7CFF3D', identity: '#FFD23D', alert: '#FF8A1F', error: '#FF2D2D' },
    { kind: 'gradient', from: '#060A06', to: '#132211', angle: 200, dim: 0.65 }, { effects: { ...FX0, grain: true, scanlines: true } }),
  preset('Signal Red', { bg: '#0A0607', text: '#F0E4E4', accent: '#FF2D3D', identity: '#FF8FA0', alert: '#FFC13D', error: '#FFFFFF' },
    { kind: 'stock', tint: '#FF0022', tintAmt: 0.2, dim: 0.84 }, { effects: { ...FX0, vignette: true } }),
  // UMBRAVOX's own palette (its ui/palette.cpp), its rites, the Grimoire frame and its pixel font.
  preset('UMBRAVOX', { bg: '#07040E', text: '#F2E8FF', accent: '#D6C2FF', identity: '#9D7BFF', alert: '#F59E0B', error: '#EF4444' },
    { kind: 'gradient', from: '#07040E', to: '#180F2C', angle: 180, dim: 0.7 },
    { author: 'UMBRAVOX', effects: { ...FX0, scanlines: true }, rites: { circle: true, runeText: true, wards: true }, motion: 'full', frame: 'grimoire', font: { kind: 'pixel' }, boot: { kind: 'background', x: 0.5 } }),
  // The T-Display coordinator's GRIMOIRE palette: ground, bone, ember, blood (as dark as still reads), amber.
  preset('GRIMOIRE', { bg: '#030203', text: '#C9B897', accent: '#E0412A', identity: '#B8182A', alert: '#B5720B', error: '#FF3B3B' },
    { kind: 'gradient', from: '#0E0716', to: '#030203', angle: 180, dim: 0.75 },
    { author: 'UMBRAVOX', effects: { ...FX0, vignette: true, grain: true }, rites: { circle: true, runeText: true, wards: true }, motion: 'full', frame: 'grimoire', font: { kind: 'pixel' }, boot: { kind: 'background', x: 0.5 } }),
];

// ---------- checks ----------

export type Check = { key: keyof Seeds | 'background'; level: 'ok' | 'warn' | 'bad'; msg: string };

/** What would make this theme hard to read. 'bad' ones stop Save; fixTheme repairs them. */
export function checkTheme(t: Theme): Check[] {
  const p = derive(t);
  const out: Check[] = [];
  const raw = hex(t.colors.bg) ? t.colors.bg : '#000';
  if (lum(raw) > MAX_BG_LUM) out.push({ key: 'bg', level: 'warn', msg: 'Rune is always dark: this background is darkened to ' + p.bg.toUpperCase() + '.' });
  const tx = contrast(t.colors.text, p.card);
  if (tx < 4.5) out.push({ key: 'text', level: 'bad', msg: `Text is hard to read on the panels (${tx.toFixed(1)}:1, needs 4.5).` });
  else if (tx < 7) out.push({ key: 'text', level: 'warn', msg: `Text is a little dim on the panels (${tx.toFixed(1)}:1).` });
  const vis: [keyof Seeds, string][] = [['accent', 'Accent'], ['identity', 'Identity'], ['alert', 'Alert'], ['error', 'Error']];
  for (const [k, label] of vis) {
    const r = contrast(t.colors[k], p.bg);
    if (r < 3) out.push({ key: k, level: 'bad', msg: `${label} disappears into the background (${r.toFixed(1)}:1, needs 3).` });
  }
  if (dist(t.colors.accent, t.colors.error) < 60) out.push({ key: 'error', level: 'warn', msg: 'Error looks like Accent: a failure may read as a success.' });
  if (dist(t.colors.alert, t.colors.error) < 40) out.push({ key: 'alert', level: 'warn', msg: 'Alert and Error look alike.' });
  return out;
}
function dist(a: string, b: string) { const x = rgbOf(a), y = rgbOf(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); }

/** Raise c's lightness, keeping its hue and saturation, until it reads at `min` on bg. */
function brighten(c: string, bg: string, min: number): string {
  let x = c;
  for (let i = 0; i < 25 && contrast(x, bg) < min; i++) x = nudge(x, { l: 0.04 });
  return contrast(x, bg) < min ? lift(x, bg, min) : x;
}
/** The theme with every 'bad' check repaired (colours lightened until they read). Unchanged if none. */
export function fixTheme(t: Theme): Theme {
  const bads = checkTheme(t).filter((c) => c.level === 'bad');
  if (!bads.length) return t;
  const p = derive(t);
  const colors = { ...t.colors };
  for (const b of bads) {
    if (b.key === 'text') colors.text = lift(colors.text, p.card, 7);
    else if (b.key !== 'background' && b.key !== 'bg') colors[b.key] = brighten(colors[b.key], p.bg, 3.2);
  }
  const { pins: _drop, ...rest } = t;
  return { ...rest, colors };
}

// ---------- sharing ----------

/** The theme as text to save or paste somewhere. */
export const serializeTheme = (t: Theme) => JSON.stringify(t);

const clamp = (v: unknown, lo: number, hi: number, dflt = lo) => (typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : dflt);
const str = (v: unknown, max: number, dflt = '') => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').slice(0, max) : dflt);
/** A valid colour as given ('#abc' spelled out to '#aabbcc'), else dflt. */
const col = (v: unknown, dflt: string) => {
  if (!hex(v)) return dflt;
  const x = (v as string).trim();
  return x.length === 4 ? '#' + x.slice(1).split('').map((c) => c + c).join('') : x;
};
const IMG = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_IMAGE = 6_000_000; // characters of data: URL
const FONT = /^data:(font\/(ttf|otf|woff2?)|application\/(x-font-ttf|x-font-otf|font-woff|font-woff2|octet-stream));base64,[A-Za-z0-9+/=]+$/;
const MAX_FONT = 1_400_000; // characters of data: URL (about 1 MB of font)

/** A theme from text someone pasted or a file they opened. Unknown fields are dropped, bad values replaced. */
export function parseTheme(text: string): { ok: true; theme: Theme } | { ok: false; error: string } {
  let j: any;
  try { j = JSON.parse(text); } catch { return { ok: false, error: 'That is not a Rune theme (not JSON).' }; }
  if (!j || typeof j !== 'object' || j['rune-theme'] !== 1) return { ok: false, error: 'That is not a Rune theme, or it is from a newer Rune.' };
  const s = STOCK.colors, c = j.colors ?? {}, b = j.background ?? {}, e = j.effects ?? {};
  const kinds: BgKind[] = ['stock', 'art', 'solid', 'gradient', 'image'];
  let kind: BgKind = kinds.includes(b.kind) ? b.kind : 'stock';
  const image = typeof b.image === 'string' && b.image.length <= MAX_IMAGE && IMG.test(b.image) ? b.image : undefined;
  if (kind === 'image' && !image) kind = 'stock';
  const theme: Theme = {
    'rune-theme': 1,
    name: str(j.name, 40, 'Untitled') || 'Untitled',
    author: str(j.author, 40),
    colors: { bg: col(c.bg, s.bg), text: col(c.text, s.text), accent: col(c.accent, s.accent), identity: col(c.identity, s.identity), alert: col(c.alert, s.alert), error: col(c.error, s.error) },
    background: {
      kind, from: col(b.from, BG0.from), to: col(b.to, BG0.to), angle: clamp(b.angle, 0, 360, BG0.angle),
      ...(image ? { image } : {}),
      dim: clamp(b.dim, 0, 0.95, BG0.dim), tint: col(b.tint, BG0.tint), tintAmt: clamp(b.tintAmt, 0, 0.8, 0),
    },
    glass: clamp(j.glass, 0.5, 0.98, 0.86),
    effects: { scanlines: e.scanlines === true, vignette: e.vignette === true, grain: e.grain === true },
  };
  if (j.pins && typeof j.pins === 'object') {
    const pins: Record<string, string> = {};
    for (const [k, v] of Object.entries(j.pins)) {
      if (!(Object.keys(STOCK.pins!) as string[]).includes(k) || typeof v !== 'string') continue;
      if (hex(v)) pins[k] = col(v, '');
      else if (/^rgba\(\d{1,3}, \d{1,3}, \d{1,3}, (0|1|0?\.\d+)\)$/.test(v)) pins[k] = v;
    }
    if (Object.keys(pins).length) theme.pins = pins;
  }
  if (j.rites && typeof j.rites === 'object') theme.rites = { circle: j.rites.circle === true, runeText: j.rites.runeText === true, wards: j.rites.wards === true };
  if (['full', 'calm', 'off'].includes(j.motion)) theme.motion = j.motion;
  if (['rune', 'grimoire'].includes(j.frame)) theme.frame = j.frame;
  const f = j.font;
  if (f && typeof f === 'object') {
    if (f.kind === 'stock' || f.kind === 'pixel') theme.font = { kind: f.kind };
    else if (f.kind === 'file' && typeof f.data === 'string' && f.data.length <= MAX_FONT && FONT.test(f.data)) theme.font = { kind: 'file', data: f.data, name: str(f.name, 40, 'Font') || 'Font' };
  }
  const bt = j.boot;
  if (bt && typeof bt === 'object') {
    const x = clamp(bt.x, 0, 1, 0.5);
    if (bt.kind === 'background') theme.boot = { kind: 'background', x };
    else if (bt.kind === 'image' && typeof bt.image === 'string' && bt.image.length <= MAX_IMAGE && IMG.test(bt.image)) theme.boot = { kind: 'image', image: bt.image, x };
  }
  return { ok: true, theme };
}
