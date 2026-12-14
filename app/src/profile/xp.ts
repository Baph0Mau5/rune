// Profile > Levels: XP, the level curve, and the board-art unlocks (the vault's Rune/Profile).
// XP comes from everything ever logged (desktop/profile.js counts it), each thing once:
//   new Wi-Fi network with GPS 4, new Bluetooth device with GPS 1, new aircraft 3, km driven 10,
//   accepted upload 2, and Avicide on top: a camera confirmed with a photo 2500, a false flag
//   checked on the spot 750. Avicide is weighted to reward going out and checking cameras: one
//   confirmed camera is worth 625 new Wi-Fi networks.
export type Stats = {
  wifi: number; ble: number; aircraft: number; km: number;
  uploads: Record<string, number>; avicide: { confirmed: number; flagged: number; photos: number };
  sources?: { masterLog: string | null; runs: number }; at?: number;
};

export const XP = { wifi: 4, ble: 1, aircraft: 3, km: 10, upload: 2, camera: 2500, falseFlag: 750 };
export const MAX_LEVEL = 60;

export type XpLine = { id: string; label: string; count: number; each: number; xp: number; unit?: string };
export function xpLines(s: Stats): XpLine[] {
  const uploads = Object.values(s.uploads || {}).reduce((a, b) => a + b, 0);
  const line = (id: string, label: string, count: number, each: number, unit?: string): XpLine => ({ id, label, count, each, xp: Math.round(count * each), unit });
  return [
    line('camera', 'Avicide: cameras confirmed', s.avicide.confirmed, XP.camera),
    line('falseFlag', 'Avicide: false flags checked', s.avicide.flagged, XP.falseFlag),
    line('wifi', 'Wi-Fi networks with GPS', s.wifi, XP.wifi),
    line('ble', 'Bluetooth devices with GPS', s.ble, XP.ble),
    line('aircraft', 'Aircraft', s.aircraft, XP.aircraft),
    line('km', 'Distance driven', s.km, XP.km, 'km'),
    line('upload', 'Uploads accepted', uploads, XP.upload),
  ];
}
export const totalXp = (s: Stats) => xpLines(s).reduce((a, l) => a + l.xp, 0);

/** XP to go from level L to L+1: grows a little faster than linear. */
export const stepXp = (L: number) => Math.round(400 * Math.pow(L, 1.25));
/** Total XP needed to reach level L (level 1 needs 0). */
export function xpForLevel(L: number) { let t = 0; for (let i = 1; i < L; i++) t += stepXp(i); return t; }

export type Level = { level: number; xp: number; into: number; need: number; frac: number; max: boolean };
export function levelOf(xp: number): Level {
  let L = 1, base = 0;
  while (L < MAX_LEVEL && xp >= base + stepXp(L)) { base += stepXp(L); L++; }
  const max = L >= MAX_LEVEL;
  const need = max ? 0 : stepXp(L);
  const into = xp - base;
  return { level: L, xp, into, need, frac: max ? 1 : Math.min(1, into / need), max };
}

// ---------- unlocks: how each board looks in Rune ----------
export type Tier = { id: string; label: string; level: number; text: string };
export const TIERS: Tier[] = [
  { id: 'stock', label: 'Stock', level: 1, text: 'The board as it ships.' },
  { id: 'night', label: 'Night shell', level: 5, text: 'A blacked-out shell with a lime trim.' },
  { id: 'stickers', label: 'Stickers', level: 15, text: 'Your shell, covered in stickers.' },
  { id: 'chrome', label: 'Chrome', level: 25, text: 'A polished chrome shell.' },
  { id: 'gold', label: 'Gold', level: 40, text: 'Solid gold.' },
  { id: 'special', label: 'Special edition', level: 50, text: 'A special version of the board.' },
];
/** The special edition per board: a real collab or event board where there is one. */
export const SPECIAL: Record<string, string> = {
  'awok-dual-c5-touch': 'AWOK DEF CON 34',
  'awok-dual-c5-touch-f0': 'AWOK DEF CON 34',
  'awok-dual-c5-mini': 'JCMK × AWOK DEF CON 32',
  'awok-dual-c5-mini-b': 'JCMK × AWOK DEF CON 32',
};
export const specialName = (board: string) => SPECIAL[board] ?? 'Rune edition';

// Devices with real pictures (app/assets/devices, art.tsx): Baphy's own builds, in a camo shell
// with stickers, take the Stickers step; the uConsole has one more look.
const BAPHY: Tier = { id: 'baphy', label: 'Baphy custom', level: 15, text: 'Baphy\'s own build: camo shell and stickers.' };
const EXTRA: Record<string, Tier[]> = {
  uconsole: [{ id: 'alt', label: 'Baphy, alternate screen', level: 30, text: 'Baphy\'s uConsole with its other wallpaper.' }],
  'biscuit-pro': [{ id: 'alt', label: 'Bonehead Biscuit Pro', level: 30, text: 'Textured black top with the Biscuit cookie, on a grey base.' }],
  'biscuit-ultra': [{ id: 'alt', label: 'Bonehead Ultra', level: 30, text: 'Black shell printed all over with Biscuit cookies.' }],
  'marauder-v8': [{ id: 'alt', label: 'Cvlt Maravder', level: 30, text: 'Violet shell, UV-green frame, camo-wrapped GPS and antenna.' }],
};
/** A board's own name and words for its Baphy custom look, where the default ones do not fit. */
const BAPHY_AS: Record<string, Partial<Tier>> = {
  'marauder-v8': { label: 'Godfather', text: 'Clear teal shell over the green ESP32 Marauder board.' },
  'biscuit-pro': { label: 'Cvlt Classic', text: 'Violet puck with the UV-green Baphomet sigil.' },
  'biscuit-ultra': { label: 'Cvlt Vltra', text: 'UV-green sigil monogram on violet, camo antennas.' },
};
/** The looks Rune has real pictures of (art.tsx). A board with pictures shows only those; the
 * drawn finishes are for boards without any yet. A listed 'stock' with no picture is drawn. */
export const PICTURED: Record<string, string[]> = {
  'awok-dual-c5-touch': ['stock', 'special'],
  'awok-dual-c5-mini': ['stock', 'baphy'],
  'bffb-v2': ['stock', 'baphy'],
  'marauder-mini-v3': ['stock', 'baphy'],
  'flipper-zero': ['stock', 'baphy'],
  uconsole: ['stock', 'baphy', 'alt'],
  'steam-deck': ['stock'],
  'marauder-v8': ['stock', 'baphy', 'alt'],
  'biscuit-pro': ['stock', 'baphy', 'alt'],
  'biscuit-ultra': ['stock', 'baphy', 'alt'],
};
/** The looks a board has, in level order. */
export function tiersFor(board: string): Tier[] {
  const all = [...TIERS, { ...BAPHY, ...BAPHY_AS[board] }, ...(EXTRA[board] ?? [])];
  const pics = PICTURED[board];
  const list = pics ? all.filter((t) => pics.includes(t.id)) : TIERS;
  return [...list].sort((a, b) => a.level - b.level);
}
export const unlocked = (tier: Tier, level: number) => level >= tier.level;
/** The next unlock above this level (for this board's looks), or null at the top. */
export const nextUnlock = (level: number, board?: string) => (board ? tiersFor(board) : TIERS).find((t) => t.level > level) ?? null;
