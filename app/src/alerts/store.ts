// Alert list: devices the user wants to know about when a drive picks them up again, and the live
// alerts raised for them.
//
// Light by design, so a busy drive never slows down: every sighting that reaches the Map
// (map/captures.ts noteCapture) is checked against the list with one Set lookup (plus a short list
// of MAC prefixes); a hit only appends to a small capped buffer. Positions and directions are worked
// out once a second, and only for alerts heard in the last minutes.
//
// Where is it? Every sighting carries where the capturing board (or Rune's GPS) was and the RSSI.
// RSSI gives a rough distance (log-distance path loss); the sightings of the last two minutes, from
// every board that heard it and from every point along the drive, are combined: a weighted centre,
// then a few least-squares steps to fit those distances. That is a rough guess, worth a direction
// and a "about 100 m", no more; with all sightings from one spot there is no direction yet.
import { bestFix } from '../boards/link';
import { getTrack } from '../drive/track';
import type { CapKind } from '../map/captures';

export type Watch = { key: string; kind: CapKind; id: string; name: string; note: string; on: boolean; addedAt: number; lastAlert?: number; alerts?: number };
type Sample = { src: string; srcName: string; lat: number; lon: number; rssi: number; at: number };
export type LiveAlert = {
  key: string; name: string; kind: CapKind; id: string; startedAt: number; lastAt: number; dismissed: boolean;
  rssi: number;                     // strongest in the last 10 s
  heardBy: string[];                // boards / Flippers / this PC
  est: { lat: number; lon: number; distM: number; bearing: number; heading: number | null; relative: string | null; spreadM: number } | null;
  guessM: number | null;            // distance from RSSI alone (when there is no direction yet)
};
export type AlertsState = { list: Watch[]; live: LiveAlert[] };

const KEY = 'rune.alerts';
const NEW_ENCOUNTER_MS = 10 * 60 * 1000; // a new pop-up when it comes back after this long
const KEEP_MS = 120 * 1000;              // sightings used for the position
const MAX_SAMPLES = 60;
const SHOW_MS = 5 * 60 * 1000;           // a live alert stays listed this long after it was last heard

const load = (): Watch[] => { try { const j = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(j) ? j : []; } catch { return []; } };
let list: Watch[] = load();
let exact = new Map<string, Watch>();
let prefixes: Watch[] = [];
function index() {
  exact = new Map(); prefixes = [];
  for (const w of list) { if (!w.on) continue; if (w.id.endsWith('*')) prefixes.push(w); else exact.set(w.key, w); }
}
index();

const live = new Map<string, LiveAlert & { samples: Sample[] }>();
let state: AlertsState = { list, live: [] };
const listeners = new Set<(s: AlertsState) => void>();
function publish() {
  state = { list, live: [...live.values()].map(({ samples, ...a }) => a).sort((a, b) => b.lastAt - a.lastAt) };
  listeners.forEach((l) => l(state));
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* full */ } index(); publish(); }
export const getAlerts = () => state;
export function subscribeAlerts(cb: (s: AlertsState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }

export const watchKey = (kind: CapKind, id: string) => `${kind}|${id.toUpperCase()}`;
export const isWatched = (kind: CapKind, id: string) => list.some((w) => w.key === watchKey(kind, id));
/** Add a device (an ID ending in * is a prefix, e.g. a MAC prefix "AA:BB:CC*"). */
export function addWatch(kind: CapKind, id: string, name: string, note = '') {
  const key = watchKey(kind, id);
  if (list.some((w) => w.key === key)) return;
  list = [...list, { key, kind, id: id.toUpperCase(), name: name || id, note, on: true, addedAt: Date.now() }];
  save();
}
export function removeWatch(key: string) { list = list.filter((w) => w.key !== key); live.delete(key); save(); }
export function updateWatch(key: string, p: Partial<Pick<Watch, 'name' | 'note' | 'on'>>) { list = list.map((w) => (w.key === key ? { ...w, ...p } : w)); if (p.on === false) live.delete(key); save(); }
export function dismissAlert(key: string) { const a = live.get(key); if (a) { a.dismissed = true; publish(); } }

// ---------- the hot path: called for every sighting ----------

/** From noteCapture. lat/lon: where the sighting was made (the capturing device's position). */
export function alertSighting(kind: CapKind, id: string, label: string, src: string, srcName: string, rssi: number, lat?: number, lon?: number) {
  if (!exact.size && !prefixes.length) return;
  const key = `${kind}|${id.toUpperCase()}`;
  let w = exact.get(key);
  if (!w && prefixes.length) { const up = id.toUpperCase(); w = prefixes.find((p) => p.kind === kind && up.startsWith(p.id.slice(0, -1))); }
  if (!w) return;
  const now = Date.now();
  const k = w.key.endsWith('*') ? `${w.key}|${id.toUpperCase()}` : w.key; // each device under a prefix alerts on its own
  let a = live.get(k);
  if (!a || now - a.lastAt > NEW_ENCOUNTER_MS) {
    a = { key: k, name: w.id.endsWith('*') ? `${w.name} (${label || id})` : w.name, kind, id: id.toUpperCase(), startedAt: now, lastAt: now, dismissed: false,
      rssi, heardBy: [], est: null, guessM: null, samples: [] };
    live.set(k, a);
    w.lastAlert = now; w.alerts = (w.alerts ?? 0) + 1;
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* full */ }
    dirty = true;
  }
  a.lastAt = now;
  if (typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon) && (lat || lon)) {
    a.samples.push({ src, srcName, lat, lon, rssi, at: now });
    if (a.samples.length > MAX_SAMPLES) a.samples.splice(0, a.samples.length - MAX_SAMPLES);
  } else {
    a.samples.push({ src, srcName, lat: NaN, lon: NaN, rssi, at: now });
    if (a.samples.length > MAX_SAMPLES) a.samples.splice(0, a.samples.length - MAX_SAMPLES);
  }
  dirty = true;
}

// ---------- once a second: positions ----------

const R = 6371000, D2R = Math.PI / 180;
// Log-distance path loss: about -45 dBm at 1 m, exponent 2.7 (outdoors, through a car).
const rssiDist = (rssi: number) => Math.min(400, Math.max(3, Math.pow(10, (-45 - rssi) / 27)));
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const compass = (deg: number) => COMPASS[Math.round(((deg % 360) + 360) % 360 / 45) % 8];

function heading(): number | null {
  const tr = getTrack().track;
  if (tr.length < 2) return null;
  const b = tr[tr.length - 1];
  for (let i = tr.length - 2; i >= 0 && i >= tr.length - 15; i--) {
    const a = tr[i];
    if (b.at - a.at > 30000) break;
    const x = (b.lon - a.lon) * Math.cos(((a.lat + b.lat) / 2) * D2R), y = b.lat - a.lat;
    if (Math.hypot(x, y) * 111320 >= 15) return (Math.atan2(x, y) / D2R + 360) % 360;
  }
  return null;
}
function relativeText(rel: number) {
  const r = ((rel % 360) + 540) % 360 - 180; // -180..180, 0 = straight ahead
  const a = Math.abs(r);
  if (a < 25) return 'ahead';
  if (a > 155) return 'behind';
  const side = r < 0 ? 'left' : 'right';
  return a < 70 ? `ahead ${side}` : a < 110 ? `to the ${side}` : `behind ${side}`;
}

function estimate(a: LiveAlert & { samples: Sample[] }, now: number) {
  const recent = a.samples.filter((s) => now - s.at <= KEEP_MS);
  const last10 = recent.filter((s) => now - s.at <= 10000);
  a.rssi = (last10.length ? last10 : recent.slice(-1)).reduce((m, s) => Math.max(m, s.rssi), -200);
  a.heardBy = [...new Set(recent.map((s) => s.srcName))].slice(0, 6);
  a.guessM = Number.isFinite(a.rssi) && a.rssi > -150 ? rssiDist(a.rssi) : null;
  const pos = recent.filter((s) => Number.isFinite(s.lat));
  if (pos.length < 2) { a.est = null; return; }
  // Local flat metres around the first sighting.
  const lat0 = pos[0].lat, lon0 = pos[0].lon, kx = Math.cos(lat0 * D2R) * R * D2R, ky = R * D2R;
  const pts = pos.map((s) => ({ x: (s.lon - lon0) * kx, y: (s.lat - lat0) * ky, d: rssiDist(s.rssi) }));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  const spread = Math.hypot(maxX - minX, maxY - minY);
  if (spread < 20) { a.est = null; return; } // all from one spot: no direction yet
  // Weighted centre (closer = heavier), then a few steps of least squares on the distances.
  let sw = 0, x = 0, y = 0;
  for (const p of pts) { const w = 1 / p.d; sw += w; x += p.x * w; y += p.y * w; }
  x /= sw; y /= sw;
  const cx = x, cy = y;
  for (let it = 0; it < 12; it++) {
    let gx = 0, gy = 0, n = 0;
    for (const p of pts) {
      const dx = x - p.x, dy = y - p.y, r = Math.hypot(dx, dy) || 1, e = r - p.d, w = 1 / p.d;
      gx += w * e * (dx / r); gy += w * e * (dy / r); n += w;
    }
    x -= (gx / n) * 0.6; y -= (gy / n) * 0.6;
  }
  if (!Number.isFinite(x) || Math.hypot(x - cx, y - cy) > 400) { x = cx; y = cy; }
  const lat = lat0 + y / ky, lon = lon0 + x / kx;
  const me = bestFix();
  if (!me) { a.est = { lat, lon, distM: NaN, bearing: NaN, heading: null, relative: null, spreadM: spread }; return; }
  const ex = (lon - me.lon) * Math.cos(((lat + me.lat) / 2) * D2R) * R * D2R, ey = (lat - me.lat) * R * D2R;
  const bearing = (Math.atan2(ex, ey) / D2R + 360) % 360;
  const h = heading();
  a.est = { lat, lon, distM: Math.hypot(ex, ey), bearing, heading: h, relative: h == null ? null : relativeText(bearing - h), spreadM: spread };
}

let dirty = false, started = false;
export function startAlerts() {
  if (started) return;
  started = true;
  setInterval(() => {
    const now = Date.now();
    let changed = dirty;
    for (const [k, a] of live) {
      if (now - a.lastAt > SHOW_MS) { live.delete(k); changed = true; continue; }
      if (now - a.lastAt <= KEEP_MS) { estimate(a, now); changed = true; }
    }
    dirty = false;
    if (changed) publish();
  }, 1000);
}
