// Boards reachable two ways: directly over their own Bluetooth, and through a Flipper running the
// Sigil app (e.g. the BFFB v2) or a USB cable. Rune shows only the Flipper/USB path while it is up.
import type { BoardLive, LinkState } from './types';

/** A Sigil board's ID is the end of its Wi-Fi MAC; its Bluetooth address is that MAC + 2. */
export const idFromBle = (a: string) =>
  ((parseInt(a.replace(/:/g, '').slice(-4), 16) - 2 + 0x10000) % 0x10000).toString(16).toUpperCase().padStart(4, '0');

/** IDs of Sigil boards that are connected through a Flipper or over USB right now. */
export function bridgedIds(s: LinkState): Set<string> {
  const ids = new Set<string>();
  for (const b of Object.values(s.boards)) if ((b.kind === 'flipper' || b.kind === 'usb') && b.status === 'connected' && b.info?.id) ids.add(String(b.info.id).toUpperCase());
  return ids;
}

/** True for a board's own (direct) card while the same board is up through a Flipper. */
export function hiddenDirect(b: { address: string; kind?: string; status?: string }, ids: Set<string>): boolean {
  if (b.kind === 'flipper' || b.kind === 'usb' || b.kind === 'dragon' || b.kind === 'biscuit' || b.status === 'connected' || b.address.startsWith('usb:')) return false;
  return ids.has(idFromBle(b.address));
}
export type { BoardLive };

// Which Sigil board sits on each Flipper's GPIO header (Flipper address -> board ID), from the
// board's info line through the Flipper. Kept between runs so the two stay grouped on the Boards
// page while the Flipper is away or its Sigil app is closed.
const FLIPPER_BOARDS = 'rune.flipperBoards';
const store = () => (typeof localStorage !== 'undefined' ? localStorage : null);
export function flipperBoards(): Record<string, string> {
  try { return JSON.parse(store()?.getItem(FLIPPER_BOARDS) ?? '{}') ?? {}; } catch { return {}; }
}
export function noteFlipperBoard(flipper: string, id: string) {
  const m = flipperBoards();
  if (m[flipper] === id.toUpperCase()) return;
  m[flipper] = id.toUpperCase();
  try { store()?.setItem(FLIPPER_BOARDS, JSON.stringify(m)); } catch { /* best effort */ }
}

/** For each Flipper Rune keeps: the direct (own Bluetooth) records of the board on its header. */
export function flipperGroups(s: LinkState): Map<string, BoardLive[]> {
  const known = flipperBoards();
  const byId = new Map<string, string>();
  for (const f of Object.values(s.boards)) {
    if (f.kind !== 'flipper') continue;
    const id = (f.info?.id ? String(f.info.id) : known[f.address])?.toUpperCase();
    if (id) byId.set(id, f.address);
  }
  const groups = new Map<string, BoardLive[]>();
  for (const b of Object.values(s.boards)) {
    if (b.kind === 'flipper' || b.kind === 'usb' || b.kind === 'dragon' || b.kind === 'biscuit' || b.address.startsWith('usb:')) continue;
    const f = byId.get(idFromBle(b.address));
    if (f) groups.set(f, [...(groups.get(f) ?? []), b]);
  }
  return groups;
}
