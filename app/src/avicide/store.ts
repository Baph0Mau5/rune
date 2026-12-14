// Avicide: drive to every suspected Flock / ALPR camera in past wardrives, one at a time, and settle
// each one: a photo from a phone (confirmed) or "no camera here" (false flag).
//
// Targets come from SIGINT > Suspicious (types flock and alpr). Where a camera is: the signal-weighted
// middle of its strongest sightings, a rough spot good for "drive here and look". The run orders them
// nearest-first from where you are, routes to each over the street tiles (Drive > Streets; a straight
// line where tiles are missing) and notices when you are close.
//
// Records (Documents/Rune/avicide/cameras.json, photos beside it): a confirmed camera is left out of
// later runs; a false flag too, unless the camera is heard again after it was flagged (in the master
// log, or live during a drive: noteCapture calls avicideSighting, one Map lookup per sighting).
import { bestFix } from '../boards/link';
import type { OsintData } from '../osint/store';
import { SusDevice, suspicious } from '../osint/suspicious';
import type { Step } from '../nav/directions';

export type CamRecord = {
  key: string; kind: 'wifi' | 'ble'; id: string; name: string; type: string; vendor: string;
  status: 'confirmed' | 'flagged';
  at: number;                       // when it was settled
  lat: number | null; lon: number | null;   // where the camera is (confirmed: GPS at the photo, or placed by hand)
  estLat: number; estLon: number;   // where the logs put it
  photos: string[]; note: string;
  seenAfter?: number;               // heard again after a false flag (live)
};
export type Target = { key: string; kind: 'wifi' | 'ble'; id: string; name: string; type: string; vendor: string; lat: number; lon: number; last: number; seen: number; dev: SusDevice; back?: boolean };
export type Portal = { on: boolean; via: 'dongle' | 'laptop' | null; ssid: string; pass: string; sta: number; url: string; error: string | null; dongles?: number };
export type Leg = { line: number[]; km: number; minutes: number | null; straight: boolean; note: string | null; steps?: Step[] };
export type Upload = { kind: 'photo' | 'flag'; note: string; file: string | null; bytes: number; at: number; target: string | null };
export type AvicideState = {
  records: Record<string, CamRecord>;
  loaded: boolean;
  running: boolean;
  queue: string[];                  // target keys still to visit, in order
  current: string | null;
  leg: Leg | null; routing: boolean;
  arrived: boolean;
  distM: number | null;             // to the current target
  portal: Portal;
  progress: { got: number; size: number } | null;
  lastUpload: Upload | null;
  placing: boolean;                 // next map click places the camera
  pin: [number, number] | null;     // where the camera is, for the record (set by GPS or by hand)
  done: string[];                   // settled during this run
  settled: CamRecord['status'] | null; // what became of the current camera
  error: string | null;
};

const ARRIVE_M = 70;
const RESTART_M = 150;              // left the leg's line by this much: route again
const api = (): any => (typeof window !== 'undefined' && (window as any).runeDesktop?.avicideLoad ? (window as any).runeDesktop : undefined);
export const avicideSupported = () => !!api();

let state: AvicideState = {
  records: {}, loaded: false, running: false, queue: [], current: null, leg: null, routing: false, arrived: false, distM: null,
  portal: { on: false, via: null, ssid: '', pass: '', sta: 0, url: '', error: null }, progress: null, lastUpload: null, placing: false, pin: null, done: [], settled: null, error: null,
};
let targets = new Map<string, Target>();
const listeners = new Set<(s: AvicideState) => void>();
const set = (p: Partial<AvicideState>) => { state = { ...state, ...p }; listeners.forEach((l) => l(state)); };
export const getAvicide = () => state;
export function subscribeAvicide(cb: (s: AvicideState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }
export const targetOf = (key: string | null) => (key ? targets.get(key) ?? null : null);

const D2R = Math.PI / 180;
export const metres = (a: number, b: number, c: number, d: number) => { const x = (d - b) * Math.cos(((a + c) / 2) * D2R), y = c - a; return Math.hypot(x, y) * 111320; };

// ---------- records ----------

let flagged = new Map<string, number>(); // key -> flagged at (for the live check)
function indexFlags() { flagged = new Map(Object.values(state.records).filter((r) => r.status === 'flagged' && !((r.seenAfter ?? 0) > r.at)).map((r) => [r.key.toUpperCase(), r.at])); }
export async function loadAvicide() {
  const a = api(); if (!a || state.loaded) return;
  try { const j = await a.avicideLoad(); set({ records: j && typeof j === 'object' ? j : {}, loaded: true }); indexFlags(); } catch (e: any) { set({ loaded: true, error: e?.message ?? String(e) }); }
}
let saveTimer: any = null;
function saveSoon() {
  indexFlags();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { api()?.avicideSave(state.records).catch((e: any) => set({ error: `Could not save the camera records: ${e?.message ?? e}` })); }, 300);
}
function settle(t: Target, status: CamRecord['status'], p: Partial<CamRecord>) {
  const old = state.records[t.key];
  const rec: CamRecord = {
    key: t.key, kind: t.kind, id: t.id, name: t.name, type: t.type, vendor: t.vendor, status, at: Date.now(),
    lat: status === 'confirmed' ? (p.lat ?? null) : null, lon: status === 'confirmed' ? (p.lon ?? null) : null,
    estLat: t.lat, estLon: t.lon, photos: [...(old?.photos ?? []), ...(p.photos ?? [])], note: p.note ?? old?.note ?? '',
  };
  set({ records: { ...state.records, [t.key]: rec }, settled: t.key === state.current ? status : state.settled });
  saveSoon();
}
export function forgetRecord(key: string) { const r = { ...state.records }; delete r[key]; set({ records: r }); saveSoon(); }

/** From noteCapture: a flagged camera heard again goes back into later runs. */
export function avicideSighting(kind: string, id: string) {
  if (!flagged.size) return;
  const up = `${kind}|${id}`.toUpperCase();
  if (!flagged.has(up)) return;
  flagged.delete(up);
  const r = Object.values(state.records).find((x) => x.key.toUpperCase() === up);
  if (r && r.status === 'flagged') { set({ records: { ...state.records, [r.key]: { ...r, seenAfter: Date.now() } } }); saveSoon(); }
}

// ---------- targets ----------

/** Every suspected Flock / ALPR camera with a position, and whether a run would visit it. */
export function avicideTargets(d: OsintData | null): { all: Target[]; todo: Target[] } {
  const all: Target[] = [];
  targets = new Map();
  for (const x of suspicious(d)) {
    if (x.hit.type !== 'flock' && x.hit.type !== 'alpr') continue;
    // Strongest five sightings, weighted by signal: where the camera most likely is.
    const best = x.idx.filter((i) => d!.lat[i] || d!.lon[i]).sort((a, b) => d!.rssi[b] - d!.rssi[a]).slice(0, 5);
    if (!best.length) continue;
    let sw = 0, la = 0, lo = 0;
    for (const i of best) { const w = Math.pow(10, (d!.rssi[i] + 100) / 20); sw += w; la += d!.lat[i] * w; lo += d!.lon[i] * w; }
    const t: Target = { key: x.key, kind: x.kind, id: x.id, name: x.name, type: x.hit.type, vendor: x.hit.vendor, lat: la / sw, lon: lo / sw, last: x.last, seen: x.idx.length, dev: x };
    all.push(t); targets.set(t.key, t);
  }
  const todo = all.filter((t) => {
    const r = state.records[t.key];
    if (!r) return true;
    if (r.status === 'confirmed') return false;
    const back = (r.seenAfter ?? 0) > r.at || t.last > r.at; // heard after the false flag
    t.back = back;
    return back;
  });
  return { all, todo };
}

// ---------- the run ----------

const here = (): [number, number] | null => { const f = bestFix(); return f ? [f.lat, f.lon] : null; };

function order(list: Target[], from: [number, number] | null) {
  if (!from || list.length < 2) return list.map((t) => t.key);
  const left = [...list], out: string[] = [];
  let p = from;
  while (left.length) {
    let bi = 0, bd = Infinity;
    left.forEach((t, i) => { const d = metres(p[0], p[1], t.lat, t.lon); if (d < bd) { bd = d; bi = i; } });
    const t = left.splice(bi, 1)[0]; out.push(t.key); p = [t.lat, t.lon];
  }
  return out;
}

export function startRun(todo: Target[], keys?: string[]) {
  const list = keys ? todo.filter((t) => keys.includes(t.key)) : todo;
  if (!list.length) { set({ error: 'No cameras left to check.' }); return; }
  const q = order(list, here());
  set({ running: true, queue: q.slice(1), current: q[0], done: [], settled: null, error: null, arrived: false, leg: null, pin: null, placing: false, lastUpload: null });
  routeToCurrent();
  startWatch();
}
export async function stopRun() {
  set({ running: false, queue: [], current: null, leg: null, arrived: false, placing: false, pin: null });
  stopWatch();
  await stopPortal();
}
/** On to the next camera (after settling one, or skipping it). */
export function next() {
  const [n, ...rest] = state.queue;
  const done = state.current ? [...state.done, state.current] : state.done;
  if (!n) { set({ current: null, queue: [], done, leg: null, arrived: false, pin: null, placing: false }); stopPortal(); return; }
  // Re-order what is left from here: you may have wandered.
  const left = [n, ...rest].map((k) => targets.get(k)).filter(Boolean) as Target[];
  const q = order(left, here());
  set({ current: q[0], queue: q.slice(1), done, leg: null, arrived: false, pin: null, placing: false, lastUpload: null, progress: null, settled: null });
  routeToCurrent();
  if (state.portal.on) startPortal(); // the phone page shows the new camera
}
export function skip() { if (state.current) next(); }

let routeSeq = 0;
let routedAt = 0;                   // last route attempt: a straight-line leg tries again after STRAIGHT_RETRY_MS
const STRAIGHT_RETRY_MS = 120000;
async function routeToCurrent() {
  const t = targetOf(state.current), from = here();
  if (!t) return;
  if (!from) { set({ leg: { line: [], km: 0, minutes: null, straight: true, note: 'Waiting for a GPS fix (a board, or a USB GPS) to route.' } }); return; }
  const seq = ++routeSeq;
  routedAt = Date.now();
  const straight = (note: string): Leg => ({ line: [from[0], from[1], t.lat, t.lon], km: metres(from[0], from[1], t.lat, t.lon) / 1000, minutes: null, straight: true, note });
  // Street tiles may need downloading first (a few seconds each): a straight line until then.
  set({ routing: true, leg: state.leg && !state.leg.straight ? state.leg : straight('Loading the streets on the way…') });
  try {
    const r = await api()?.streetsRoute?.(from, [t.lat, t.lon]);
    if (seq !== routeSeq) return;
    if (!r || r.far) set({ leg: straight('Far away: a straight line. Get closer and it routes over streets.') });
    else if (!r.line) set({ leg: straight(r.fetchError ? `${r.fetchError} Straight line for now.` : r.missing?.length ? 'No street data here yet: load it in Drive > Streets for a real route. Straight line for now.' : (r.error || 'No route: straight line.')) });
    else set({ leg: { line: r.line, km: r.km, minutes: r.minutes, straight: false, steps: r.steps ?? [], note: r.fetchError ? `${r.fetchError} The route may detour.` : r.missing?.length ? 'Some street tiles on the way are missing: the route may detour.' : null } });
  } catch (e: any) { if (seq === routeSeq) set({ leg: straight(`Routing failed (${e?.message ?? e}): straight line.`) }); }
  finally { if (seq === routeSeq) set({ routing: false }); }
}
export const reroute = () => routeToCurrent();

// Once every 2 s: distance to the camera, arrival, off route.
let watch: any = null;
function offLine(p: [number, number], line: number[]) {
  let best = Infinity;
  for (let i = 0; i < line.length; i += 2) best = Math.min(best, metres(p[0], p[1], line[i], line[i + 1]));
  return best;
}
function startWatch() {
  if (watch) return;
  watch = setInterval(() => {
    if (!state.running) return;
    const t = targetOf(state.current), p = here();
    if (!t || !p) return;
    const d = metres(p[0], p[1], t.lat, t.lon);
    const p2: Partial<AvicideState> = { distM: d };
    if (!state.arrived && d <= ARRIVE_M) { p2.arrived = true; if (!state.pin) p2.pin = [t.lat, t.lon]; }
    set(p2);
    if (!state.arrived && !state.routing && state.leg && (state.leg.straight ? !state.leg.line.length || Date.now() - routedAt > STRAIGHT_RETRY_MS : offLine(p, state.leg.line) > RESTART_M)) routeToCurrent();
  }, 2000);
}
function stopWatch() { clearInterval(watch); watch = null; }
/** "I'm here" by hand (GPS off, or parked further away). */
export function arriveNow() { const t = targetOf(state.current); if (t) set({ arrived: true, pin: state.pin ?? [t.lat, t.lon] }); }

// ---------- settling a camera ----------

export function setPlacing(on: boolean) { set({ placing: on }); }
export function placePin(lat: number, lon: number) { set({ pin: [lat, lon], placing: false }); }
export function pinHere() { const p = here(); if (p) set({ pin: p }); }

export function confirmCamera(photos: string[], note: string) {
  const t = targetOf(state.current); if (!t) return;
  const pin = state.pin ?? here() ?? [t.lat, t.lon];
  settle(t, 'confirmed', { lat: pin[0], lon: pin[1], photos, note });
}
export function flagCamera(note: string) { const t = targetOf(state.current); if (t) settle(t, 'flagged', { note }); }

// ---------- the phone ----------

let unsubPortal: (() => void) | null = null;
function listenPortal() {
  if (unsubPortal || !api()) return;
  unsubPortal = api().onPortalEvent((m: any) => {
    if (m.t === 'status') set({ portal: { on: !!m.on, via: m.via, ssid: m.ssid, pass: m.pass, sta: m.sta || 0, url: m.url, error: m.error ?? null } });
    else if (m.t === 'progress') set({ progress: { got: m.got, size: m.size } });
    else if (m.t === 'upload') {
      const u: Upload = { kind: m.kind, note: m.note, file: m.file, bytes: m.bytes, at: m.at, target: m.target };
      set({ lastUpload: u, progress: null });
      // The phone settles the camera it was sent for (the page shows its name).
      const t = targetOf(u.target) ?? targetOf(state.current);
      if (!t) return;
      if (u.kind === 'photo' && u.file) {
        const pin = state.pin ?? here() ?? [t.lat, t.lon];
        settle(t, 'confirmed', { lat: pin[0], lon: pin[1], photos: [u.file], note: u.note });
      } else if (u.kind === 'flag') settle(t, 'flagged', { note: u.note });
    }
  });
}
export async function startPortal() {
  const a = api(); if (!a) return;
  listenPortal();
  const t = targetOf(state.current);
  try {
    const s = await a.portalStart({ title: t ? `${t.vendor}: ${t.name || t.id}` : 'Camera check', sub: t ? `${t.type === 'flock' ? 'Flock / ALPR' : 'ALPR'} · ${t.id} · heard ${t.seen}x` : '', target: t ? { key: t.key, name: t.name, id: t.id } : null });
    set({ portal: { ...state.portal, ...s }, error: null });
  } catch (e: any) { set({ portal: { ...state.portal, on: false, error: String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') } }); }
}
export async function stopPortal() { const a = api(); if (!a || !state.portal.on) return; try { const s = await a.portalStop(); set({ portal: { ...state.portal, ...s } }); } catch { /* gone */ } }
export async function portalStatus() { const a = api(); if (!a) return; listenPortal(); try { const s = await a.portalStatus(); set({ portal: { ...state.portal, ...s } }); } catch { /* none */ } }
export const photoUrl = (file: string): Promise<string> => api()?.avicidePhoto(file);

// ---------- export ----------

export async function exportGeoJson() {
  const features = Object.values(state.records).map((r) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: r.lat != null && r.lon != null ? [r.lon, r.lat] : [r.estLon, r.estLat] },
    properties: { status: r.status, name: r.name, id: r.id, kind: r.kind, type: r.type, vendor: r.vendor, settled: new Date(r.at).toISOString(), placed: r.lat != null, photos: r.photos, note: r.note },
  }));
  return api()?.avicideExport(JSON.stringify({ type: 'FeatureCollection', features }, null, 1));
}
