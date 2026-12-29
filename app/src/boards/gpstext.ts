// How a board's GPS is doing, from its gps, gpsstat and info lines. Pure, so node can test it (desktop/gpstext.test.mjs).
type Board = { gps?: { fix: number; sats?: number }; gpsAt?: number; gpsstat?: { data?: boolean; view?: number }; info?: { gps?: boolean } };
export type GpsState =
  | { state: 'fix'; sats: number }          // a position, repeated within FIX_MS
  | { state: 'searching'; view: number }    // a receiver is talking, no fix yet
  | { state: 'silent' }                     // a receiver is fitted but sends nothing
  | { state: 'absent' }                     // no receiver on the board
  | { state: 'none' };                      // not known yet

export const FIX_MS = 15000;   // boards send a fix at least every 5 s

export function gpsState(b: Board, now: number): GpsState {
  if (b.gps && b.gps.fix > 0 && (!b.gpsAt || now - b.gpsAt <= FIX_MS)) return { state: 'fix', sats: b.gps.sats ?? 0 };
  // The receiver's own report first: a board asked for `info` while it was starting says it has none.
  if (b.gpsstat?.data) return { state: 'searching', view: b.gpsstat.view ?? 0 };
  if (b.info && !b.info.gps) return { state: 'absent' };
  if (b.gpsstat?.data === false) return { state: 'silent' };
  return { state: 'none' };
}

/** The connected board whose receiver is searching and sees the most satellites: what to say instead of "no fix". */
export function searchingBoard(boards: (Board & { name: string; status: string })[], now: number): { name: string; view: number } | null {
  let best: { name: string; view: number } | null = null;
  for (const b of boards) {
    const g = b.status === 'connected' ? gpsState(b, now) : null;
    if (g?.state === 'searching' && (!best || g.view > best.view)) best = { name: b.name, view: g.view };
  }
  return best;
}
