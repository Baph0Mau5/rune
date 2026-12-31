// Cell towers: where each cell's tower probably is, estimated from every sighting of it that has a
// position (the cell logs of past drives, desktop/osint.js, plus this session's sightings, cells/store.ts).
// No database: the estimate is a signal-weighted centre of the places it was heard, so it sits near the
// roads it was heard from and gets better the more of the area around it was driven. A tower heard from
// one spot only is marked rough. Shown on every map (map/towers.web.ts), each map with its own switch.
//
// A cell's ID: <MCC><MNC>_<TAC>_<cell id> when its SIB1 was read (the same as its WiGLE row), else its
// frequency and PCI. PCIs repeat every few km, so the sightings of one ID are split into groups this far
// apart: each group is its own tower.
import { useEffect, useState } from 'react';
import { operatorName } from './store';

export type TowerSample = { id: string; name: string; detail: string; lat: number; lon: number; sig: number; t: number };
export type Quality = 'rough' | 'fair' | 'good';
export type Tower = {
  key: string; id: string; name: string; detail: string; lat: number; lon: number;
  radiusM: number; spots: number; spreadM: number; best: number; quality: Quality; first: number; last: number;
};

const SPLIT_M = 10_000;   // sightings of one ID this far apart: another tower
const BIN_M = 30;         // one spot per 30 m square, the strongest sighting in it (an hour parked counts once)

function metres(aLat: number, aLon: number, bLat: number, bLon: number) {
  const k = Math.PI / 180, x = (bLon - aLon) * k * Math.cos(((aLat + bLat) / 2) * k), y = (bLat - aLat) * k;
  return Math.sqrt(x * x + y * y) * 6371000;
}

type Spot = { lat: number; lon: number; sig: number };
type Group = { id: string; name: string; detail: string; seedLat: number; seedLon: number; spots: Map<string, Spot>; first: number; last: number };

function addTo(groups: Map<string, Group[]>, s: TowerSample) {
  let list = groups.get(s.id);
  if (!list) groups.set(s.id, (list = []));
  let g = list.find((x) => metres(x.seedLat, x.seedLon, s.lat, s.lon) < SPLIT_M);
  if (!g) { g = { id: s.id, name: s.name, detail: s.detail, seedLat: s.lat, seedLon: s.lon, spots: new Map(), first: s.t || Infinity, last: s.t || 0 }; list.push(g); }
  if (s.name.length > g.name.length) g.name = s.name;   // the one with the operator in it
  if (s.detail.length > g.detail.length) g.detail = s.detail;
  if (s.t) { g.first = Math.min(g.first, s.t); g.last = Math.max(g.last, s.t); }
  const dLat = BIN_M / 111_320, dLon = dLat / Math.max(0.05, Math.cos((s.lat * Math.PI) / 180));
  const bin = `${Math.round(s.lat / dLat)}:${Math.round(s.lon / dLon)}`;
  const ex = g.spots.get(bin);
  if (!ex || s.sig > ex.sig) g.spots.set(bin, { lat: s.lat, lon: s.lon, sig: s.sig });
}

function estimate(g: Group, n: number): Tower {
  const spots = [...g.spots.values()];
  const top = Math.max(...spots.map((p) => p.sig));
  // Amplitude weights: 6 dB weaker counts half. Linear power (10 dB) would follow the single strongest
  // spot and its noise; equal weights would follow wherever you drove most.
  let sw = 0, lat = 0, lon = 0;
  for (const p of spots) { const w = Math.pow(10, (p.sig - top) / 20); sw += w; lat += w * p.lat; lon += w * p.lon; }
  lat /= sw; lon /= sw;
  let d2 = 0, far = 0;
  for (const p of spots) {
    const d = metres(lat, lon, p.lat, p.lon), w = Math.pow(10, (p.sig - top) / 20);
    d2 += w * d * d; far = Math.max(far, d);
  }
  const spread = 2 * far;
  const quality: Quality = spots.length < 3 || spread < 200 ? 'rough' : spots.length < 8 || spread < 1000 ? 'fair' : 'good';
  // Heard from one spot: it could be anywhere a cell reaches, so a wide circle.
  // Heard along a stretch of road: the tower is off to one side of it, so never closer than half that stretch.
  const radiusM = spots.length === 1 ? 1000 : Math.max(Math.sqrt(d2 / sw), spread / 2, quality === 'rough' ? 600 : quality === 'fair' ? 300 : 150);
  return {
    key: `${g.id}#${n}`, id: g.id, name: g.name, detail: g.detail, lat, lon, radiusM: Math.round(radiusM), spots: spots.length,
    spreadM: Math.round(spread), best: top, quality, first: Number.isFinite(g.first) ? g.first : 0, last: g.last,
  };
}

/** Every tower in these sightings. */
export function estimateTowers(samples: Iterable<TowerSample>): Tower[] {
  const groups = new Map<string, Group[]>();
  for (const s of samples) addTo(groups, s);
  const out: Tower[] = [];
  for (const list of groups.values()) list.forEach((g, n) => out.push(estimate(g, n)));
  return out;
}

/** "T-Mobile (310/260) PCI 57": the operator's name where Rune knows it. */
export const towerTitle = (t: Tower) => t.name.replace(/\b(\d{3}\/\d{2,3})\b/, (op) => operatorName(op));

// ---- The towers every map shows: past drives' cell logs once, then this session's sightings. ----

export type TowerState = { towers: Tower[]; version: number; loaded: boolean };
let state: TowerState = { towers: [], version: 0, loaded: false };
const samples: TowerSample[] = [];
const seen = new Set<string>();   // id|second: a row read from the logs and the same sighting live count once
const listeners = new Set<(s: TowerState) => void>();
let queued = false, loading = false;

function recompute() {
  queued = false;
  state = { towers: estimateTowers(samples), version: state.version + 1, loaded: state.loaded };
  listeners.forEach((l) => l(state));
}
const schedule = () => { if (!queued) { queued = true; setTimeout(recompute, 1500); } };

function push(s: TowerSample) {
  if (!Number.isFinite(s.lat) || !Number.isFinite(s.lon) || (s.lat === 0 && s.lon === 0)) return;
  const k = `${s.id}|${Math.floor(s.t / 1000)}`;
  if (seen.has(k)) return;
  seen.add(k);
  samples.push(s);
}

/** A cell sighting with a position, this session (cells/store.ts). */
export function noteTowerSample(s: TowerSample) { push(s); schedule(); }

type History = { id: string[]; name: string[]; extra: string[]; lat: number[]; lon: number[]; t: number[]; rssi: number[] };
const desktop = (): { cellsHistory?(): Promise<History> } | undefined => (typeof window !== 'undefined' ? (window as any).runeDesktop : undefined);

async function loadHistory() {
  const f = desktop();
  if (loading || state.loaded) return;
  loading = true;
  try {
    const h = f?.cellsHistory ? await f.cellsHistory() : null;
    if (h) for (let i = 0; i < h.id.length; i++) push({ id: h.id[i], name: h.name[i], detail: h.extra[i], lat: h.lat[i], lon: h.lon[i], sig: h.rssi[i], t: h.t[i] });
  } catch { /* no logs: this session's sightings only */ }
  loading = false;
  state = { ...state, loaded: true };
  recompute();
}

export const getTowers = () => state;
export function subscribeTowers(cb: (s: TowerState) => void) {
  listeners.add(cb); cb(state);
  loadHistory();
  return () => { listeners.delete(cb); };
}

// ---- Each map's switch for the tower layer, kept between runs. ----

const shownKey = (map: string) => `rune.towers.${map}`;
const shownListeners = new Set<() => void>();
export function towersShown(map: string): boolean {
  try { return localStorage.getItem(shownKey(map)) !== '0'; } catch { return true; }
}
export function setTowersShown(map: string, on: boolean) {
  try { localStorage.setItem(shownKey(map), on ? '1' : '0'); } catch { /* not kept */ }
  shownListeners.forEach((l) => l());
}
export function subscribeTowersShown(cb: () => void) { shownListeners.add(cb); return () => { shownListeners.delete(cb); }; }

/** A map's tower switch and the tower count, for a map that has its own row of layer switches. */
export function useTowersShown(mapId: string): [boolean, () => void, number] {
  const [on, setOn] = useState(towersShown(mapId));
  const [n, setN] = useState(getTowers().towers.length);
  useEffect(() => subscribeTowersShown(() => setOn(towersShown(mapId))), [mapId]);
  useEffect(() => subscribeTowers((s) => setN(s.towers.length)), []);
  return [on, () => setTowersShown(mapId, !towersShown(mapId)), n];
}
