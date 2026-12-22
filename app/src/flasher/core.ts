// Sigil flasher logic shared by every platform: the public manifest, board ranking, checksums.
// Ported from sigil-sense/flasher/flasher.js (the public browser flasher), same rules.

export const FLASHER_SITE = 'https://baph0mau5.github.io/sigil-flasher/';
export const MANIFEST_URL = FLASHER_SITE + 'firmware/manifest.json';
export const fileUrl = (path: string) => FLASHER_SITE + 'firmware/' + path;

export type FwFile = { address: number; path: string; sha256: string };
/** What a manifest entry flashes: sigil-sense (entries without `firmware`) or Rune Link. */
export type Firmware = 'sigil-sense' | 'rune-link';
export type Board = {
  id: string; name: string; chip: string; console: 'uart' | 'usbjtag' | string; untested?: boolean;
  screen?: boolean; sd?: boolean; gps?: boolean; band?: string; role?: string; notes?: string; files: FwFile[];
  // Rune Link entries (scripts/package-runelink.py in the Rune repo): the board name the firmware
  // reports in its hello, the sigil-sense board IDs of the same hardware, the T-Dongle bundle
  // (Rune Link + sigil-sense, switchable), the flash it needs and its own version.
  firmware?: Firmware; link?: string; hardware?: string[]; bundle?: boolean; minFlash?: number; version?: string;
};
export const fwOf = (b: Board): Firmware => b.firmware ?? 'sigil-sense';
export const FIRMWARE_NAME: Record<Firmware, string> = { 'sigil-sense': 'Sigil', 'rune-link': 'Rune Link' };
/** The firmware the manifest has for this chip, Sigil first. */
export const firmwaresFor = (boards: Board[], chip?: string): Firmware[] =>
  (['sigil-sense', 'rune-link'] as Firmware[]).filter((f) => boards.some((b) => b.chip === chip && fwOf(b) === f));
/** Flash the image needs: 16 MB for the T-Dongle bundle, 4 MB otherwise. */
export const needFlash = (b: Board) => b.minFlash ?? 4 * 1024 * 1024;
export type Manifest = { version: string; built?: string; boards: Board[] };

export async function fetchManifest(): Promise<Manifest> {
  const r = await fetch(MANIFEST_URL, { cache: 'no-store' });
  if (!r.ok) throw new Error(`The flasher site answered ${r.status}.`);
  const m = await r.json();
  if (!m || !Array.isArray(m.boards)) throw new Error('The firmware list on the flasher site is not readable.');
  return m as Manifest;
}

export const CHIP: Record<string, string> = { 'ESP32': 'esp32', 'ESP32-S3': 'esp32s3', 'ESP32-C5': 'esp32c5' };
export const USB_FILTERS = [{ usbVendorId: 0x303a }, { usbVendorId: 0x10c4 }, { usbVendorId: 0x1a86 }, { usbVendorId: 0x0403 }];
export const BRIDGE: Record<number, string> = {
  0x303a: 'native USB (Espressif)', 0x10c4: 'CP210x USB-serial', 0x1a86: 'CH34x USB-serial', 0x0403: 'FTDI USB-serial',
};
export const SETTINGS = { address: 0x9000, size: 0x6000 }; // sigil-sense NVS; stock firmware keeps its own data here

// Clues in what a board prints while running its current firmware. Only matches are shown,
// never the raw output (stock firmware can print saved Wi-Fi names).
export type Hint = { re: RegExp; boards: string[]; why: string; weight?: number };
export const HINTS: Hint[] = [
  { re: /SquachWatch/i, boards: ['lilygo-t-deck-plus'], why: 'It is running SquachWatch (a T-Deck firmware)' },
  { re: /T-?Deck/i, boards: ['lilygo-t-deck-plus'], why: 'Its firmware mentions the T-Deck' },
  { re: /Scanning Satellite|Searching for Core/i, boards: ['awok-dual-c5-touch-f0'], why: 'It is running the Biscuit node firmware AWOK ships on the second chip' },
  { re: /Biscuit|Crumb/i, boards: ['biscuit-crumb'], why: 'It is running Biscuit firmware' },
  { re: /Locos/i, boards: ['marauder-v8'], why: 'It is running Locos (seen on the Marauder v8)' },
  { re: /WardriveESP|wardrive_bridge/i, boards: ['awok-dual-c5-touch', 'awok-dual-c5-touch-f0', 'lilygo-t-dongle-c5', 'jcmk-c5-wardriver'], why: 'It is running WardriveESP' },
  { re: /T-?Dongle/i, boards: ['lilygo-t-dongle-c5'], why: 'Its firmware mentions the T-Dongle' },
  { re: /Umbravox|Waveshare/i, boards: ['waveshare-c5-touch-35'], why: 'Its firmware mentions Waveshare' },
  { re: /JCMK.{0,12}Wardriver|ESP32DualBandWardriver/i, boards: ['jcmk-c5-wardriver'], why: 'It is running the JCMK Wardriver firmware' },
  { re: /AWOK/i, boards: ['awok-dual-c5-touch', 'awok-dual-c5-touch-f0', 'awok-dual-c5-mini', 'awok-dual-c5-mini-b'], why: 'Its firmware mentions AWOK' },
  { re: /Marauder/i, boards: ['marauder-mini-v3', 'marauder-v8', 'marauder-v6', 'marauder-v4', 'awok-dual-c5-touch', 'awok-dual-c5-mini', 'awok-dual-c5-mini-b'], why: 'It is running ESP32 Marauder', weight: 15 },
];

export type SigilInfo = { t: 'info'; board: string; id?: string; fw?: string };
/** A Rune Link's answer to {"c":"hello"}: `@L {"t":"hello","fw":"rune-link","board":...}`. */
export type LinkHello = { t: 'hello'; fw: 'rune-link'; board: string; ver?: string; bundle?: boolean; mac?: string };
export type Detected = {
  usbVendorId?: number; usbProductId?: number;
  sigil: SigilInfo | null; hints: Hint[]; link?: LinkHello | null;
  chipName?: string; chip?: string; desc?: string; mac?: string; flashSize?: string; flashBytes?: number;
};

/** Pull `@SIGIL {"t":"info",...}` out of what the board printed. */
export function findSigilInfo(text: string): SigilInfo | null {
  let found: SigilInfo | null = null;
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/@SIGIL (\{.*\})/);
    if (!m) continue;
    try { const j = JSON.parse(m[1]); if (j.t === 'info' && j.board) found = j; } catch { /* partial line */ }
  }
  return found;
}

/** Pull a Rune Link's hello out of what the board printed. */
export function findLinkHello(text: string): LinkHello | null {
  let found: LinkHello | null = null;
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/@L (\{.*\})/);
    if (!m) continue;
    try { const j = JSON.parse(m[1]); if (j.t === 'hello' && j.fw === 'rune-link' && j.board) found = j; } catch { /* partial line */ }
  }
  return found;
}

/** What the board runs now, in a few words. */
export function runningNow(det: Detected): string {
  if (det.link) return `Rune Link ${det.link.ver ?? ''}${det.link.bundle ? ' (bundle with Sigil)' : ''}`.replace(/ +/g, ' ').trim();
  if (det.sigil) return `Sigil (${det.sigil.board})`;
  return det.hints[0] ? det.hints[0].why.replace(/^It is running /, '').replace(/^Its firmware mentions /, '') : 'unknown';
}
/** Its saved settings (nvs) stay when it already runs Sigil or Rune Link: they share that area. */
export const keepsSettings = (det: Detected) => !!(det.sigil || det.link);
/** Which firmware to offer first: Rune Link for a board that already runs it. */
export const defaultFirmware = (det: Detected, have: Firmware[]): Firmware =>
  det.link && have.includes('rune-link') ? 'rune-link' : have[0] ?? 'sigil-sense';

export type Ranked = { b: Board; score: number; why: string[] };
export function rank(boards: Board[], det: Detected, fw: Firmware = 'sigil-sense'): Ranked[] {
  const usb = det.usbVendorId === 0x303a ? 'usbjtag' : 'uart';
  return boards.filter((b) => b.chip === det.chip && fwOf(b) === fw).map((b) => {
    let score = 0;
    const why: string[] = [];
    const same = [b.id, ...(b.hardware ?? [])];
    if (det.sigil && det.sigil.board === b.id) { score += 100; why.push('Its Sigil firmware says it is this board'); }
    else if (det.sigil && same.includes(det.sigil.board)) { score += 80; why.push(`Its Sigil firmware says it is "${det.sigil.board}"`); }
    if (det.link && b.link && det.link.board === b.link) {
      score += 100; why.push('Its Rune Link firmware says it is this board');
      if (!!det.link.bundle === !!b.bundle) { score += 20; why.push(b.bundle ? 'It runs the bundle now' : 'It runs Rune Link alone now'); }
    }
    for (const h of det.hints) if (h.boards.some((x) => same.includes(x))) { score += h.weight || 30; why.push(h.why); }
    if (b.console === usb) score += 10;
    else { score -= 20; why.push(usb === 'usbjtag' ? 'It is on native USB; this board usually has a USB-serial chip' : 'It has a USB-serial chip; this board usually uses native USB'); }
    if (/generic|devkit/.test(b.id)) score -= 5;
    if (det.flashBytes && det.flashBytes < needFlash(b)) { score -= 50; why.push(`Too little flash (${det.flashSize}) for it`); }
    return { b, score, why };
  }).sort((x, y) => y.score - x.score || x.b.name.localeCompare(y.b.name));
}
export const bestMatch = (list: Ranked[]) => (list[0] && list[0].score >= 30 ? list[0].b.id : null);

export function warnings(det: Detected, b: Board): string[] {
  const w: string[] = [];
  if (det.sigil && ![b.id, ...(b.hardware ?? [])].includes(det.sigil.board)) w.push(`Its current Sigil firmware says it is "${det.sigil.board}", not this board.`);
  if (det.link && b.link && det.link.board !== b.link) w.push(`Its current Rune Link firmware says it is "${det.link.board}", not this board.`);
  if (b.untested) w.push('This board profile has not been tested on real hardware yet. Please report what works and what does not.');
  if (/awok-dual/.test(b.id)) w.push('This board has two chips on two USB ports. Flash this one, then plug into the other port and run the flasher again.');
  if (det.flashBytes && det.flashBytes < needFlash(b)) w.push(`This chip has only ${det.flashSize} of flash; ${b.bundle ? 'the bundle' : FIRMWARE_NAME[fwOf(b)]} needs ${needFlash(b) / 1048576} MB.`);
  if (det.link?.bundle && !b.bundle) w.push(`It runs the T-Dongle bundle now. ${fwOf(b) === 'rune-link' ? 'Rune Link alone' : 'Sigil alone'} replaces it, so it can no longer switch between Rune Link and Sigil. Its pairings stay.`);
  if (det.sigil && fwOf(b) === 'rune-link') w.push(b.bundle ? 'It starts as a Rune Link; Rune switches it back to Sigil from the Rune Link page.' : 'Sigil is replaced: it becomes a Rune Link and stops wardriving on its own.');
  return w;
}

/** Whether this board can take this image at all (flash size). */
export const tooSmall = (det: Detected | null, b: Board | null) =>
  !!(det?.flashBytes && det.flashBytes < (b ? needFlash(b) : 4 * 1024 * 1024));

export function boardTraits(b: Board): string {
  if (fwOf(b) === 'rune-link') return [`Rune Link ${b.version ?? ''}`.trim(), b.bundle ? 'switchable to Sigil' : 'Rune Link only', b.screen ? 'screen' : null].filter(Boolean).join(' · ');
  return [b.screen ? 'screen' : 'no screen', b.sd ? 'SD card' : null, b.gps ? 'GPS' : null,
    `starts as ${b.role === 'off' || !b.role ? 'standalone' : b.role}`].filter(Boolean).join(' · ');
}

export function parseSize(s?: string) {
  const m = /^(\d+)\s*([KM])B$/i.exec(s || '');
  return m ? Number(m[1]) * (m[2].toUpperCase() === 'M' ? 1048576 : 1024) : 0;
}
export const hex4 = (n?: number) => (n === undefined ? '????' : n.toString(16).padStart(4, '0'));

export async function sha256hex(data: Uint8Array) {
  const h = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return Array.from(new Uint8Array(h), (x) => x.toString(16).padStart(2, '0')).join('');
}

// MD5 of a Uint8Array as lowercase hex. esptool-js uses it to verify each file after writing
// (the chip computes MD5 of what landed in flash and the two must match).
const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
const K = Array.from({ length: 64 }, (_, i) => (Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
export function md5hex(data: Uint8Array) {
  const n = data.length;
  const total = (((n + 8) >> 6) + 1) * 64;
  const buf = new Uint8Array(total);
  buf.set(data);
  buf[n] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total - 8, (n * 8) >>> 0, true);
  dv.setUint32(total - 4, Math.floor(n / 2 ** 29), true);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const M = new Uint32Array(16);
  for (let off = 0; off < total; off += 64) {
    for (let j = 0; j < 16; j++) M[j] = dv.getUint32(off + 4 * j, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number, g: number;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[g]) >>> 0;
      A = D; D = C; C = B;
      B = (B + ((F << S[i]) | (F >>> (32 - S[i])))) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((v, i) => ov.setUint32(4 * i, v, true));
  return Array.from(out, (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- other firmware: their own flashers ----------
// Checked reachable 2026-11-23 (Biscuit, Umbravox and WardriveESP again 2026-12-04).
export const BISCUIT_FLASHER = 'https://flasher.biscuitshop.us/';
export type OtherFw = { name: string; by: string; boards: string; url?: string; urlLabel?: string; note: string; links?: { label: string; url: string }[] };
export const OTHER_FIRMWARE: OtherFw[] = [
  { name: 'Umbravox', by: 'em3ritus', boards: 'Waveshare ESP32-C5 Touch LCD 3.5" and 2.8", NM-CYD-C5 2.8", XIAO ESP32-C5 (scanning node)', url: 'https://em3ritus.github.io/umbravox/', note: 'Web flasher (public beta). The first install changes the partition table.',
    links: [{ label: 'Instagram', url: 'https://www.instagram.com/em3r.itus/' }] },
  { name: 'Biscuit', by: 'Biscuit Shop', boards: 'DIY Biscuit and Biscuit Node (ESP32-C5)', url: BISCUIT_FLASHER, note: 'Web flasher.',
    links: [
      { label: 'Official Store', url: 'https://biscuitshop.us/' },
      { label: 'Patreon', url: 'https://www.patreon.com/cw/TheRealHedge' },
      { label: 'Discord', url: 'https://discord.gg/RfhPtvUAKA' },
      { label: 'Instagram', url: 'https://www.instagram.com/biscuitshop_us/' },
    ] },
  { name: 'Piglet', by: 'Hamspiced / Midwest Gadgets', boards: 'XIAO ESP32-S3, C5, C6, C3, T-Dongle C5', url: 'https://pigflasher.midwestgadgets.com/', note: 'Web flasher.',
    links: [
      { label: 'Official Store', url: 'https://www.midwestgadgets.org/product-page/piglet' },
      { label: 'Discord', url: 'https://discord.gg/7AHtCp7sDw' },
      { label: 'Instagram', url: 'https://www.instagram.com/midwestgadgets/' },
    ] },
  { name: 'ValleyTech Solutions', by: 'ValleyTech Solutions', boards: 'Quartermaster, Dash-Chan, Dragon Detector, Flock Noir, LoRa Tunnel and more', url: 'https://valleytechsolutions.tech/pages/firmware-flashers', urlLabel: 'Flashers', note: 'Every ValleyTech firmware, each with its own web flasher, on their site.',
    links: [
      { label: 'Patreon', url: 'https://www.patreon.com/cw/ValleytechSolutions' },
      { label: 'Discord', url: 'https://discord.gg/Uk7tmwrv7j' },
      { label: 'YouTube', url: 'https://www.youtube.com/channel/UCTEwUEqrf_OQ0lV4rbO_Beg' },
      { label: 'Instagram', url: 'https://www.instagram.com/valleytechsolutions/' },
    ] },
  { name: 'WardriveESP (WardriveGo)', by: 'RocketGod', boards: 'Any ESP32-C3, C5, C6 or S3: AWOK Dual C5, Marauders, Biscuit Crumb / Pro / Ultra, Rabbit Labs, Waveshare and more', url: 'https://rocketgod.dev/WardriveESP/', note: 'Web flasher; it detects the chip. Boards on 1.2 or newer then update from Wardrive Go over Bluetooth.',
    links: [
      { label: 'Website', url: 'https://rocketgod.dev/' },
      { label: 'Instagram', url: 'https://www.instagram.com/rocketgod.tpp/' },
    ] },
  { name: 'ESP32 Marauder', by: 'Just Call Me Koko', boards: 'Marauder hardware and other ESP32 boards', url: 'https://justcallmekoko.github.io/MarauderInstaller/', note: 'Web flasher.',
    links: [
      { label: 'Website', url: 'https://justcallmekokollc.com/' },
      { label: 'Instagram', url: 'https://www.instagram.com/justcallmekokollc/' },
    ] },
];

// ---------- Restoring backups ----------

/** Chip IDs in an ESP image header (byte 12 of the bootloader image). */
const IMAGE_CHIP: Record<number, string> = {
  0: 'ESP32', 2: 'ESP32-S2', 5: 'ESP32-C3', 9: 'ESP32-S3', 12: 'ESP32-C2', 13: 'ESP32-C6',
  16: 'ESP32-H2', 18: 'ESP32-P4', 20: 'ESP32-C61', 23: 'ESP32-C5',
};

/** What a backup's file name says (Rune names them <board>-<MAC>-backup-<date>.bin). */
export function backupMeta(name: string): { board?: string; mac?: string } {
  const m = name.match(/^(.+?)-([0-9A-Fa-f]{12}|unknown)-backup-/);
  if (!m) return {};
  const mac = /^[0-9A-Fa-f]{12}$/.test(m[2]) ? m[2].toUpperCase().match(/../g)!.join(':') : undefined;
  return { board: m[1], mac };
}

/** Why this image can't go on this board, or null if it can. */
export function imageProblem(image: Uint8Array, chip: { name: string; id: number; bootOffset: number }, flashBytes?: number): string | null {
  const size = (n: number) => `${Math.round(n / 1048576)}MB`;
  if (flashBytes && image.length > flashBytes) return `The backup is ${size(image.length)} but this board's flash is only ${size(flashBytes)}.`;
  const o = chip.bootOffset;
  if (image.length < o + 16 || image[o] !== 0xe9) return `The backup has no bootloader where an ${chip.name} keeps it, so it was not made on this kind of chip.`;
  const id = image[o + 12] | (image[o + 13] << 8);
  if (id !== chip.id) return `This backup was made on an ${IMAGE_CHIP[id] ?? `unknown chip (ID ${id})`}, but this board is an ${chip.name}.`;
  return null;
}
