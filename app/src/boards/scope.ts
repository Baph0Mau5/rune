// sigil-scope: an ESP32-S3 that scans LTE cell towers only (fw "sigil-scope/..."). Told apart from sigil-sense S3s
// by its firmware, never by name alone: it gets its own name (Scope-), tag, cards and controls, and none of the
// Wi-Fi/Bluetooth ones (channels, sigil-sense firmware updates).
import type { BoardLive } from './types';

export const isScopeBoard = (b?: Pick<BoardLive, 'info'>) => String(b?.info?.fw ?? '').startsWith('sigil-scope/');
