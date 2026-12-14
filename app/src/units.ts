// Units for distances, speeds and heights (Settings > Units): metric or imperial. Every page that
// shows one formats it here. Aircraft (ADS-B) keep feet and knots either way: that is what aviation uses.
import { useEffect, useState } from 'react';

export type Units = 'metric' | 'imperial';
const KEY = 'rune.units';
const MI = 1.609344; // km per mile
const FT = 0.3048;   // m per foot

function guess(): Units {
  try {
    const lang = (typeof navigator !== 'undefined' && (navigator.language || '')) || '';
    return /-(US|LR|MM)\b/i.test(lang) ? 'imperial' : 'metric';
  } catch { return 'metric'; }
}
let units: Units = (() => { try { const v = localStorage.getItem(KEY); return v === 'metric' || v === 'imperial' ? v : guess(); } catch { return guess(); } })();
const listeners = new Set<(u: Units) => void>();
export const getUnits = () => units;
export function setUnits(u: Units) {
  units = u;
  try { localStorage.setItem(KEY, u); } catch { /* private mode */ }
  listeners.forEach((l) => l(u));
}
export function subscribeUnits(cb: (u: Units) => void) { listeners.add(cb); return () => { listeners.delete(cb); }; }
/** Re-render when the units change. */
export function useUnits(): Units {
  const [u, setU] = useState(units);
  useEffect(() => subscribeUnits(setU), []);
  return u;
}

const imp = () => units === 'imperial';
const num = (x: number) => (x >= 10 ? x.toFixed(0) : x.toFixed(1));

/** The long distance unit: "km" or "mi". */
export const distUnit = () => (imp() ? 'mi' : 'km');
/** Kilometres in the user's long unit, as a number. */
export const fromKm = (km: number) => (imp() ? km / MI : km);
/** The user's long unit back to kilometres. */
export const toKm = (x: number) => (imp() ? x * MI : x);
/** A distance given in km: "12.3 km" / "7.6 mi". */
export const distKm = (km: number) => `${num(fromKm(km))} ${distUnit()}`;
/** A distance given in metres, short ones in m / ft. */
export function distM(m: number) {
  if (imp()) { const mi = m / 1000 / MI; return mi < 0.1 ? `${Math.round(m / FT)} ft` : `${num(mi)} mi`; }
  return m < 1000 ? `${Math.round(m)} m` : `${num(m / 1000)} km`;
}
/** A height in metres: "123 m" / "404 ft". */
export const height = (m: number) => (imp() ? `${Math.round(m / FT)} ft` : `${Math.round(m)} m`);
/** A speed in m/s: "54 km/h" / "34 mph". */
export const speed = (mps: number) => (imp() ? `${(mps * 2.236936).toFixed(0)} mph` : `${(mps * 3.6).toFixed(0)} km/h`);
/** A count per distance driven (metres), once there is enough distance to mean something. */
export const perDist = (count: number, m: number) => (m >= 200 ? `${(count / fromKm(m / 1000)).toFixed(1)}/${distUnit()}` : '');
