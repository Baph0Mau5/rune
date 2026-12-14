// The device a board card is: "Marauder v8" next to "Sigil-A318". From the board's own info line
// (its boards.conf name), a Biscuit's model, or the kind of link. Kept per address between runs, so
// a board that is off still shows what it is.
import type { BoardLive } from './types';

const PRETTY: Record<string, string> = {
  'marauder-v8': 'Marauder v8', 'marauder-v6': 'Marauder v6', 'marauder-v4': 'Marauder v4', 'marauder-mini-v3': 'Marauder Mini v3',
  'awok-dual-c5-touch': 'AWOK Dual C5 Touch', 'awok-dual-c5-touch-f0': 'AWOK Dual C5 Touch', 'awok-dual-c5-mini': 'AWOK Dual C5 Mini',
  'awok-dual-c5-mini-b': 'AWOK Dual C5 Mini', 'jcmk-c5-wardriver': 'JCMK C5 Wardriver', 'bffb-v2': 'BFFB v2',
  'lilygo-t-dongle-c5': 'T-Dongle C5', 'lilygo-t-dongle-s3': 'T-Dongle S3', 'lilygo-t-deck-plus': 'T-Deck Plus',
  'biscuit-crumb': 'Biscuit Crumb', 'biscuit-pro': 'Biscuit Pro', 'biscuit-ultra': 'Biscuit Ultra', 'waveshare-c5-touch-35': 'Waveshare C5 Touch 3.5', 'waveshare-amoled-175c': 'Waveshare AMOLED 1.75C',
  'seeed-wio-tracker-l2': 'Wio Tracker L2', 'xiao-c5-node': 'XIAO C5', 'esp32c5-devkit': 'ESP32-C5 DevKit', 'xiao-esp32c5': 'XIAO ESP32-C5', 'xiao-esp32s3': 'XIAO ESP32-S3', 'esp32-generic': 'ESP32',
  'flipper-zero': 'Flipper Zero', 'uconsole': 'uConsole', 'steam-deck': 'Steam Deck',
};
/** Every board Rune knows, once per model: the first boards.conf name of each (Profile > Unlocks).
 * Firmware variants of one model (awok-dual-c5-touch-f0, awok-dual-c5-mini-b) share its entry. */
export const BOARD_IDS = Object.keys(PRETTY).filter((id, i, all) => all.findIndex((x) => PRETTY[x] === PRETTY[id]) === i);
/** The entry a boards.conf name shares with the other variants of its model. */
export const canonicalBoard = (id: string) => BOARD_IDS.find((x) => PRETTY[x] === PRETTY[id]) ?? id;
/** "marauder-v8" -> "Marauder v8"; an unknown name is spaced and capitalised. */
export function prettyBoard(id: string): string {
  if (PRETTY[id]) return PRETTY[id];
  return id.split(/[-_]/).filter(Boolean).map((w) => (/^v?\d/.test(w) ? w : w[0].toUpperCase() + w.slice(1))).join(' ');
}

const KEY = 'rune.deviceNames';
const store = () => (typeof localStorage !== 'undefined' ? localStorage : null);
function saved(): Record<string, string> { try { return JSON.parse(store()?.getItem(KEY) ?? '{}') ?? {}; } catch { return {}; } }

/** The boards.conf names of the boards this computer has met (Profile > Unlocks shows them first). */
export function knownBoardIds(): string[] {
  const names = new Set(Object.values(saved()));
  return BOARD_IDS.filter((id) => names.has(PRETTY[id]));
}

/** The board name its pictures go by: its boards.conf name, or the model a Biscuit or Flipper is. */
export function artBoard(b: BoardLive): string | undefined {
  if (b.info?.board) return b.info.board;
  if (b.kind === 'flipper') return 'flipper-zero';
  if (b.kind === 'biscuit') return /ultra/i.test(b.bmodel ?? '') ? 'biscuit-ultra' : /pro/i.test(b.bmodel ?? '') ? 'biscuit-pro' : undefined;
  return undefined;
}

/** What the board is, or '' when Rune has not heard yet (and never did). */
export function deviceName(b: BoardLive): string {
  const now = b.info?.board ? prettyBoard(b.info.board)
    : b.kind === 'biscuit' ? (b.bmodel || 'Biscuit')
    : b.kind === 'flipper' ? (b.name.startsWith('Flipper') ? '' : 'Flipper Zero')
    : b.kind === 'dragon' ? 'Dragon Detector' : '';
  const m = saved();
  if (now) {
    if (m[b.address] !== now) { m[b.address] = now; try { store()?.setItem(KEY, JSON.stringify(m)); } catch { /* best effort */ } }
    return now;
  }
  return m[b.address] ?? '';
}

/** How many links a dongle's chip can hold, and why. */
export function capacityText(chip: string, max: number): string {
  if (chip === 'esp32c5') {
    const why = 'The ESP32-C5\'s Bluetooth controller can run up to 70 connections. Rune Link keeps 20, with memory set aside for each, because every link shares one 2.4 GHz radio: more links means less airtime per board.';
    return max >= 20 ? `Holds up to 20 Bluetooth links. ${why}` : `Holds ${max} links on this firmware; update it to Rune Link 0.3 for 20. ${why}`;
  }
  if (chip === 'esp32s3') {
    const why = 'That is the most the ESP32-S3\'s Bluetooth controller can run at once; its tenth slot is kept for the scan that finds new boards.';
    return max >= 9 ? `Holds up to 9 Bluetooth links. ${why}` : `Holds ${max} links on this firmware; update it to Rune Link 0.3 for 9. ${why}`;
  }
  return `Holds up to ${max} Bluetooth links.`;
}
