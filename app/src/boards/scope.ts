// sigil-scope: an ESP32-S3 that scans LTE cell towers only (fw "sigil-scope/..."). Told apart from sigil-sense S3s
// by its firmware, never by name alone: it gets its own name (Scope-), tag, cards and controls, and none of the
// Wi-Fi/Bluetooth ones (channels, sigil-sense firmware updates).
import type { BoardLive } from './types';

export const isScopeBoard = (b?: Pick<BoardLive, 'info'>) => String(b?.info?.fw ?? '').startsWith('sigil-scope/');

// Sigil-Hvnt3r: an Orbic RC400L hotspot running the Rayhunter fork (fw "sigil-hvnt3r/..."), reached over HTTP by
// desktop/hvnt3r.js. Also cells only, but no sweep to start or region to pick: it logs what its modem hears.
export const isHvnt3rBoard = (b?: Pick<BoardLive, 'info'>) => String(b?.info?.fw ?? '').startsWith('sigil-hvnt3r/');
/** Boards that log LTE cells and nothing else: no Wi-Fi/Bluetooth controls, no sigil-sense firmware. */
export const isCellBoard = (b?: Pick<BoardLive, 'info'>) => isScopeBoard(b) || isHvnt3rBoard(b);
