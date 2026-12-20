// The track writer's save decision, pure so node can test it (desktop/track.test.mjs).
// track.ts saves a point on every 2 s tick while a fix exists: the nofix import (desktop/nofix.js) places a scan on
// the nearest point within 4 s, so a parked stretch must have points too. Under 5 m from the last saved point the
// fix is GPS jitter, so the last saved position is written again with the new time: the distance in profile.js
// does not grow while parked.
export type SavedPoint = { lat: number; lon: number; at: number };

export const MOVE_M = 5;

export function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const k = 111320, dx = (a.lon - b.lon) * k * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180), dy = (a.lat - b.lat) * k;
  return Math.sqrt(dx * dx + dy * dy);
}

/** The point to save for fix `p`, given the last saved point (null before the first). */
export function pointToSave(last: SavedPoint | null, p: SavedPoint): SavedPoint {
  if (!last || metres(last, p) >= MOVE_M) return p;
  return { lat: last.lat, lon: last.lon, at: p.at };
}
