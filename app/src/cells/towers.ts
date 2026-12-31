// Cell towers: where each cell's tower is, on every map (map/towers.web.ts), each map with its own switch.
// From the sightings with a position: the cell logs of past drives (desktop/osint.js) and this session's
// (cells/store.ts). In order of trust:
//   known: OpenCelliD's position for the cell (desktop/celldb.js), when an OpenCelliD key is set and the
//     cell's full identity was read.
//   fit: a path-loss fit. The signal falls off with distance as A - 10 n log10(d), so the spot that best
//     explains every sighting's strength can be off to the side of the roads it was heard from. Only
//     kept when one spot clearly fits best (a straight road fits both sides equally: that is no answer).
//   centre: otherwise a signal-weighted centre of the places it was heard, which stays on those roads.
// Never shown: a cell heard from fewer than 3 places or over less than 300 m of road (the "tower"
// would be wherever you were), or, without a fit, over less than 1 km, and any estimate within 300 m of a place you stay (home, work: where Rune sat
// for a long time or where most drives pass). Sightings at those places are left out of every estimate.
//
// A cell's ID: <MCC><MNC>_<TAC>_<cell id> when its SIB1 was read (the same as its WiGLE row), else its
// frequency and PCI. PCIs repeat every few km, so the sightings of one ID are split into groups this far
// apart: each group is its own tower.
import { useEffect, useState } from 'react';
import { operatorName } from './store';

export type TowerSample = { id: string; name: string; detail: string; lat: number; lon: number; sig: number; t: number; src?: string };
export type Quality = 'known' | 'good' | 'fair' | 'rough';
export type Method = 'known' | 'fit' | 'centre';
export type Tower = {
  key: string; id: string; name: string; detail: string; lat: number; lon: number;
  radiusM: number; spots: number; spreadM: number; best: number; quality: Quality; method: Method; first: number; last: number;
};
export type Known = { lat: number; lon: number; range: number };

const SPLIT_M = 10_000;   // sightings of one ID this far apart: another tower
const BIN_M = 30;         // one spot per 30 m square, the strongest sighting in it (an hour parked counts once)
const MIN_SPOTS = 3, MIN_SPREAD_M = 300;
const CENTRE_SPREAD_M = 1000;   // the centre alone says little until a cell was heard over this much road
const STAY_M = 300;       // nothing within this of a place you stay
const FIT_SPOTS = 5;      // a fit needs this many spots
const FIT_MAX = 150;      // and uses at most the strongest this many

export function metres(aLat: number, aLon: number, bLat: number, bLon: number) {
  const k = Math.PI / 180, x = (bLon - aLon) * k * Math.cos(((aLat + bLat) / 2) * k), y = (bLat - aLat) * k;
  return Math.sqrt(x * x + y * y) * 6371000;
}

type Spot = { lat: number; lon: number; sig: number; src: string };
type Group = { id: string; name: string; detail: string; seedLat: number; seedLon: number; spots: Map<string, Spot>; first: number; last: number };

const srcOf = (s: TowerSample) => s.src ?? (/\bby (.+)$/.exec(s.detail)?.[1] ?? '');

function addTo(groups: Map<string, Group[]>, s: TowerSample) {
  let list = groups.get(s.id);
  if (!list) groups.set(s.id, (list = []));
  let g = list.find((x) => metres(x.seedLat, x.seedLon, s.lat, s.lon) < SPLIT_M);
  if (!g) { g = { id: s.id, name: s.name, detail: s.detail, seedLat: s.lat, seedLon: s.lon, spots: new Map(), first: s.t || Infinity, last: s.t || 0 }; list.push(g); }
  if (s.name.length > g.name.length) g.name = s.name;   // the one with the operator in it
  if (s.detail.length > g.detail.length) g.detail = s.detail;
  if (s.t) { g.first = Math.min(g.first, s.t); g.last = Math.max(g.last, s.t); }
  const dLat = BIN_M / 111_320, dLon = dLat / Math.max(0.05, Math.cos((s.lat * Math.PI) / 180));
  const src = srcOf(s);
  // Per device: two devices' signal scales differ (dBm against sigil-scope's relative level).
  const bin = `${src}|${Math.round(s.lat / dLat)}:${Math.round(s.lon / dLon)}`;
  const ex = g.spots.get(bin);
  if (!ex || s.sig > ex.sig) g.spots.set(bin, { lat: s.lat, lon: s.lon, sig: s.sig, src });
}

// ---- The path-loss fit ----
// For a candidate tower spot, each device's sightings are fitted as sig = A_dev + b log10(d) (b is
// -10 n: n between 1.5 and 5 outdoors); the spot with the least squared error wins. A grid search,
// refined twice: no starting guess to get stuck on.
type Fit = { lat: number; lon: number; radiusM: number };
function fitTower(spots: Spot[]): Fit | null {
  const use = spots.length > FIT_MAX ? [...spots].sort((a, b) => b.sig - a.sig).slice(0, FIT_MAX) : spots;
  const srcs = [...new Set(use.map((p) => p.src))];
  const n = use.length;
  if (n - srcs.length - 2 < 2) return null;
  const lat0 = use.reduce((a, p) => a + p.lat, 0) / n, lon0 = use.reduce((a, p) => a + p.lon, 0) / n;
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180), ky = 110_540;
  const X = use.map((p) => (p.lon - lon0) * kx), Y = use.map((p) => (p.lat - lat0) * ky), S = use.map((p) => p.sig);
  const G = use.map((p) => srcs.indexOf(p.src));
  let far = 0; for (let i = 0; i < n; i++) far = Math.max(far, Math.hypot(X[i], Y[i]));
  const R = Math.min(6000, Math.max(1500, far * 2.5));
  const m = srcs.length, lx = new Float64Array(n), sx = new Float64Array(m), sy = new Float64Array(m), cnt = new Float64Array(m);
  const sse = (x: number, y: number) => {
    sx.fill(0); sy.fill(0); cnt.fill(0);
    for (let i = 0; i < n; i++) { lx[i] = Math.log10(Math.max(30, Math.hypot(X[i] - x, Y[i] - y))); sx[G[i]] += lx[i]; sy[G[i]] += S[i]; cnt[G[i]]++; }
    let sxy = 0, sxx = 0;
    for (let i = 0; i < n; i++) { const g = G[i], dx = lx[i] - sx[g] / cnt[g]; sxy += dx * (S[i] - sy[g] / cnt[g]); sxx += dx * dx; }
    if (sxx < 1e-6) return Infinity;
    const b = Math.max(-50, Math.min(-15, sxy / sxx));
    let e = 0;
    for (let i = 0; i < n; i++) { const g = G[i], r = S[i] - sy[g] / cnt[g] - b * (lx[i] - sx[g] / cnt[g]); e += r * r; }
    return e;
  };
  const STEPS = 30, step0 = R / STEPS;
  const coarse: [number, number, number][] = [];
  let bx = 0, by = 0, be = Infinity;
  for (let i = -STEPS; i <= STEPS; i++) for (let j = -STEPS; j <= STEPS; j++) {
    const x = i * step0, y = j * step0;
    if (x * x + y * y > R * R) continue;
    const e = sse(x, y);
    coarse.push([x, y, e]);
    if (e < be) { be = e; bx = x; by = y; }
  }
  if (!Number.isFinite(be)) return null;
  const refine = (x0: number, y0: number, e0: number) => {
    let x = x0, y = y0, e = e0;
    for (const step of [step0 / 5, step0 / 25]) {
      const cx = x, cy = y;
      for (let i = -5; i <= 5; i++) for (let j = -5; j <= 5; j++) { const xx = cx + i * step, yy = cy + j * step, ee = sse(xx, yy); if (ee < e) { e = ee; x = xx; y = yy; } }
    }
    return [x, y, e] as const;
  };
  [bx, by, be] = refine(bx, by, be);
  // How sure: the 90% region (two unknowns: + 4.6 sigma²) around the best spot, walked out in 16 directions.
  const dof = n - m - 3;
  const lim = be + 4.6 * Math.max(be / Math.max(1, dof), 1);   // at least 1 dB² of noise
  let radius = 0;
  for (let k = 0; k < 16; k++) {
    const ax = Math.cos((k * Math.PI) / 8), ay = Math.sin((k * Math.PI) / 8);
    let r = 10;
    while (r < R && sse(bx + ax * r, by + ay * r) <= lim) r *= 1.25;
    radius = Math.max(radius, r);
  }
  // Another place that fits as well (a straight road fits both sides of it): no answer.
  const away = Math.max(2 * radius, 300);
  let ox = 0, oy = 0, oe = Infinity;
  for (const [x, y, e] of coarse) if (e < oe && Math.hypot(x - bx, y - by) > away) { oe = e; ox = x; oy = y; }
  if (Number.isFinite(oe) && refine(ox, oy, oe)[2] <= lim) return null;
  // The answer touches the edge of the search, or is too loose to be worth a mark: no answer.
  if (Math.hypot(bx, by) > R * 0.9 || radius > Math.min(1500, R * 0.6)) return null;
  // Heard along a stretch shorter than its distance from it: the strengths cannot tell near and weak from
  // far and strong well enough. No answer.
  let span = 0, gap = Infinity;
  for (let i = 0; i < n; i++) { gap = Math.min(gap, Math.hypot(X[i] - bx, Y[i] - by)); for (let j = i + 1; j < n; j += 3) span = Math.max(span, Math.hypot(X[i] - X[j], Y[i] - Y[j])); }
  if (span < 600 || gap > span / 1.5) return null;
  radius = Math.max(150, radius * 1.6);
  return { lat: lat0 + by / ky, lon: lon0 + bx / kx, radiusM: Math.round(radius) };
}

function centre(spots: Spot[]) {
  const top = Math.max(...spots.map((p) => p.sig));
  // Amplitude weights: 6 dB weaker counts half.
  let sw = 0, lat = 0, lon = 0;
  for (const p of spots) { const w = Math.pow(10, (p.sig - top) / 20); sw += w; lat += w * p.lat; lon += w * p.lon; }
  lat /= sw; lon /= sw;
  let d2 = 0, far = 0;
  for (const p of spots) { const d = metres(lat, lon, p.lat, p.lon); d2 += Math.pow(10, (p.sig - top) / 20) * d * d; far = Math.max(far, d); }
  return { lat, lon, rms: Math.sqrt(d2 / sw), spread: 2 * far, top };
}

const fitCache = new Map<string, { v: string; fit: Fit | null }>();

function estimate(g: Group, n: number, near: (lat: number, lon: number) => boolean, known?: Known | null): Tower | null {
  const key = `${g.id}#${n}`;
  const spots = [...g.spots.values()].filter((p) => !near(p.lat, p.lon));
  const base = { key, id: g.id, name: g.name, detail: g.detail, first: Number.isFinite(g.first) ? g.first : 0, last: g.last };
  if (known) {
    const top = spots.length ? Math.max(...spots.map((p) => p.sig)) : Math.max(...[...g.spots.values()].map((p) => p.sig));
    return { ...base, lat: known.lat, lon: known.lon, radiusM: Math.round(Math.max(100, Math.min(3000, known.range || 300))), spots: g.spots.size,
      spreadM: spots.length ? Math.round(centre(spots).spread) : 0, best: top, quality: 'known', method: 'known' };
  }
  if (spots.length < MIN_SPOTS) return null;
  const c = centre(spots);
  if (c.spread < MIN_SPREAD_M) return null;
  let fit: Fit | null = null;
  if (spots.length >= FIT_SPOTS) {
    const v = `${spots.length}|${c.top}|${c.lat.toFixed(5)}|${c.lon.toFixed(5)}`;
    const ex = fitCache.get(key);
    if (ex && ex.v === v) fit = ex.fit;
    else { fit = fitTower(spots); fitCache.set(key, { v, fit }); }
  }
  if (!fit && c.spread < CENTRE_SPREAD_M) return null;
  const t: Tower = fit
    ? { ...base, lat: fit.lat, lon: fit.lon, radiusM: fit.radiusM, spots: spots.length, spreadM: Math.round(c.spread), best: c.top,
      quality: fit.radiusM < 400 ? 'good' : 'fair', method: 'fit' }
    : { ...base, lat: c.lat, lon: c.lon, radiusM: Math.round(Math.max(c.rms, c.spread * 0.6, 800)),
      spots: spots.length, spreadM: Math.round(c.spread), best: c.top, quality: 'rough', method: 'centre' };
  return near(t.lat, t.lon) ? null : t;
}

// ---- Places you stay ----
// A 250 m square where Rune sat for 20 minutes in all (gaps under 15 minutes between sightings there),
// or one that at least 3 drives, and a third of them, passed through (a drive: a gap of 30 minutes
// starts the next). desktop/osint.js finds the same from every log; this finds them in this session too.
const STAY_GRID_M = 250, DWELL_MS = 20 * 60_000, DWELL_GAP_MS = 15 * 60_000, DRIVE_GAP_MS = 30 * 60_000;
export function stayPlaces(pts: { lat: number; lon: number; t: number }[]): [number, number][] {
  const ord = pts.filter((p) => p.t > 0).sort((a, b) => a.t - b.t);
  const dLat = STAY_GRID_M / 111_320;
  const cellOf = (p: { lat: number; lon: number }) => `${Math.floor(p.lat / dLat)}:${Math.floor(p.lon / (dLat / Math.max(0.05, Math.cos((p.lat * Math.PI) / 180))))}`;
  const acc = new Map<string, { dwell: number; drives: Set<number>; lat: number; lon: number; n: number }>();
  let drive = 0, prev: { t: number; c: string } | null = null;
  for (const p of ord) {
    const c = cellOf(p);
    if (prev && p.t - prev.t > DRIVE_GAP_MS) drive++;
    let a = acc.get(c);
    if (!a) acc.set(c, (a = { dwell: 0, drives: new Set(), lat: 0, lon: 0, n: 0 }));
    a.drives.add(drive); a.lat += p.lat; a.lon += p.lon; a.n++;
    if (prev && prev.c === c && p.t - prev.t < DWELL_GAP_MS) a.dwell += p.t - prev.t;
    prev = { t: p.t, c };
  }
  const drives = drive + 1, out: [number, number][] = [];
  for (const a of acc.values()) if (a.dwell >= DWELL_MS || (a.drives.size >= 3 && a.drives.size >= drives / 3)) out.push([a.lat / a.n, a.lon / a.n]);
  return out;
}

/** Every tower worth showing in these sightings; hidden: cells left off (too few places, or a place you stay). */
export function estimateTowers(samples: Iterable<TowerSample>, stays: [number, number][] = [], known: Record<string, Known | null> = {},
  unplaced: Map<string, { name: string; detail: string; sig: number; t: number }> = new Map()): { towers: Tower[]; hidden: number } {
  const near = (lat: number, lon: number) => stays.some(([a, b]) => Math.abs(a - lat) < 0.01 && metres(a, b, lat, lon) < STAY_M);
  const groups = new Map<string, Group[]>();
  for (const s of samples) addTo(groups, s);
  const towers: Tower[] = [];
  let hidden = 0;
  for (const list of groups.values()) list.forEach((g, n) => {
    const t = estimate(g, n, near, n === 0 ? known[g.id] : null);
    if (t) towers.push(t); else hidden++;
  });
  // Heard only without a position, but OpenCelliD knows where its tower is.
  for (const [id, u] of unplaced) {
    const k = known[id];
    if (groups.has(id) || !k) continue;
    towers.push({ key: `${id}#0`, id, name: u.name, detail: u.detail, lat: k.lat, lon: k.lon, radiusM: Math.round(Math.max(100, Math.min(3000, k.range || 300))),
      spots: 0, spreadM: 0, best: u.sig, quality: 'known', method: 'known', first: u.t, last: u.t });
  }
  return { towers, hidden };
}

/** "T-Mobile (310/260) PCI 57": the operator's name where Rune knows it. */
export const towerTitle = (t: Tower) => t.name.replace(/\b(\d{3}\/\d{2,3})\b/, (op) => operatorName(op));

// ---- The towers every map shows: past drives' cell logs once, then this session's sightings. ----

export type TowerState = { towers: Tower[]; hidden: number; version: number; loaded: boolean; lookup: { enabled: boolean; pending: number; error?: string } };
let state: TowerState = { towers: [], hidden: 0, version: 0, loaded: false, lookup: { enabled: false, pending: 0 } };
const samples: TowerSample[] = [];
// Cells with a full identity heard without a position: nothing to estimate from, but OpenCelliD can place them.
const unplaced = new Map<string, { name: string; detail: string; sig: number; t: number }>();
const seen = new Set<string>();   // id|second: a row read from the logs and the same sighting live count once
const listeners = new Set<(s: TowerState) => void>();
let queued = false, loading = false;
let logStays: [number, number][] = [];
const known: Record<string, Known | null> = {};
const asked = new Set<string>();
let lookingUp = false;

const FULL_ID = /^\d{5,6}_\d+_\d+$/;
function recompute() {
  queued = false;
  const stays = [...logStays, ...stayPlaces(samples)];
  const r = estimateTowers(samples, stays, known, unplaced);
  state = { ...state, towers: r.towers, hidden: r.hidden, version: state.version + 1 };
  listeners.forEach((l) => l(state));
  lookUp();
}
const schedule = (ms = 1500) => { if (!queued) { queued = true; setTimeout(recompute, ms); } };

// OpenCelliD (desktop/celldb.js): the cells with a full identity not asked about yet this session.
async function lookUp() {
  const f = desktop();
  if (!f?.celldbLookup || lookingUp) return;
  const ids = [...new Set([...samples.map((s) => s.id), ...unplaced.keys()])].filter((id) => FULL_ID.test(id) && !asked.has(id));
  if (!ids.length) return;
  lookingUp = true;
  try {
    const r = await f.celldbLookup(ids);
    for (const id of ids) if (id in r.towers || !r.enabled) asked.add(id);
    let changed = false;
    for (const [id, t] of Object.entries(r.towers)) { if (t && !known[id]) changed = true; known[id] = t; }
    state = { ...state, lookup: { enabled: r.enabled, pending: r.pending, error: r.error || undefined } };
    if (changed) schedule(0);
    else listeners.forEach((l) => l(state));
    if (r.enabled && r.pending && !r.error) setTimeout(() => { lookingUp = false; lookUp(); }, 2000);
  } catch { /* no desktop */ }
  finally { if (!state.lookup.pending || state.lookup.error) lookingUp = false; }
}

function push(s: TowerSample) {
  if (!Number.isFinite(s.lat) || !Number.isFinite(s.lon) || (s.lat === 0 && s.lon === 0)) {
    if (FULL_ID.test(s.id)) {
      const u = unplaced.get(s.id);
      unplaced.set(s.id, { name: s.name, detail: s.detail, sig: Math.max(s.sig, u?.sig ?? -999), t: s.t });
    }
    return;
  }
  const k = `${s.id}|${Math.floor(s.t / 1000)}`;
  if (seen.has(k)) return;
  seen.add(k);
  samples.push(s);
}

/** A cell sighting this session (cells/store.ts); one without a position only counts for OpenCelliD. */
export function noteTowerSample(s: TowerSample) { push(s); schedule(); }

type History = { id: string[]; name: string[]; extra: string[]; lat: number[]; lon: number[]; t: number[]; rssi: number[]; stays?: [number, number][];
  unplaced?: { id: string; name: string; extra: string; t: number }[] };
type Lookup = { towers: Record<string, Known | null>; enabled: boolean; pending: number; error?: string };
const desktop = (): { cellsHistory?(): Promise<History>; celldbLookup?(ids: string[]): Promise<Lookup> } | undefined =>
  (typeof window !== 'undefined' ? (window as any).runeDesktop : undefined);

async function loadHistory() {
  const f = desktop();
  if (loading || state.loaded) return;
  loading = true;
  try {
    const h = f?.cellsHistory ? await f.cellsHistory() : null;
    if (h) {
      for (let i = 0; i < h.id.length; i++) push({ id: h.id[i], name: h.name[i], detail: h.extra[i], lat: h.lat[i], lon: h.lon[i], sig: h.rssi[i], t: h.t[i] });
      logStays = Array.isArray(h.stays) ? h.stays : [];
      for (const u of h.unplaced ?? []) if (!unplaced.has(u.id)) unplaced.set(u.id, { name: u.name, detail: u.extra, sig: -999, t: u.t });
    }
  } catch { /* no logs: this session's sightings only */ }
  loading = false;
  state = { ...state, loaded: true };
  recompute();
}

/** Read the logs again (a new OpenCelliD key: ask about every cell again). */
export function refreshTowers() { asked.clear(); schedule(0); }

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
export function useTowersShown(mapId: string): [boolean, () => void, number, number] {
  const [on, setOn] = useState(towersShown(mapId));
  const [n, setN] = useState<[number, number]>([getTowers().towers.length, getTowers().hidden]);
  useEffect(() => subscribeTowersShown(() => setOn(towersShown(mapId))), [mapId]);
  useEffect(() => subscribeTowers((s) => setN([s.towers.length, s.hidden])), []);
  return [on, () => setTowersShown(mapId, !towersShown(mapId)), n[0], n[1]];
}
