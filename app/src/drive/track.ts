// What the live map draws: the track (freshest GPS fix of any connected board, sampled every 2 s),
// and capture points that carry a position (Rune's drive log rows from Biscuits, Sub-GHz finds from
// Flippers). Sigil boards keep their own positioned rows on SD; only their counts reach Rune.
import { bestFix } from '../boards/link';
import { metres, MOVE_M, pointToSave, type SavedPoint } from './tracksave';

export type TrackPoint = { lat: number; lon: number; at: number };
export type CapturePoint = { lat: number; lon: number; at: number; kind: 'wifi' | 'ble' | 'subghz' | 'cell'; label: string };
export type TrackState = { track: TrackPoint[]; points: CapturePoint[]; fix: (TrackPoint & { from: string }) | null; file: string | null };

const MAX_TRACK = 20000, MAX_POINTS = 5000;
let state: TrackState = { track: [], points: [], fix: null, file: null };

// ---- saving: every track point goes to ~/Documents/Rune/tracks/track_<start>.csv ----
// A new file starts at the first fix of a Rune session and after a 30-minute gap (the same
// "new drive" rule the logs use). Points are written every few seconds, so a crash or restart
// keeps everything up to then.
const GAP_MS = 30 * 60 * 1000;
const files = (): { trackAppend(n: string, t: string): Promise<string>; openTracks(): Promise<void> } | undefined =>
  (typeof window !== 'undefined' ? (window as any).runeDesktop : undefined);
const pad = (n: number) => String(n).padStart(2, '0');
const utc = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
// Quoted when it holds a quote, comma or line break (\r too: some readers split rows on it).
const csv = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
let pending = '', lastSaved = 0, writing = false;
let lastPoint: SavedPoint | null = null;   // the last point written to the file (the map trail is separate)
function save(p: TrackPoint, from: string) {
  if (!state.file || p.at - lastSaved > GAP_MS) {
    const d = new Date(p.at);
    state = { ...state, file: `track_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}.csv` };
    pending = 'time_utc,lat,lon,from\n';
  }
  lastSaved = p.at;
  lastPoint = p;
  pending += `${utc(new Date(p.at))},${p.lat.toFixed(6)},${p.lon.toFixed(6)},${csv(from)}\n`;
}
async function flush() {
  const f = files();
  if (!f || writing || !pending || !state.file) return;
  writing = true;
  const name = state.file, text = pending; pending = '';
  try { await f.trackAppend(name, text); } catch { pending = text + pending; }
  finally { writing = false; }
}
export const openTracksFolder = () => files()?.openTracks();
const listeners = new Set<(s: TrackState) => void>();
const notify = () => listeners.forEach((l) => l(state));
export const getTrack = () => state;
export function subscribeTrack(cb: (s: TrackState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }

let started = false;
export function startTrack() {
  if (started) return;
  started = true;
  setInterval(() => {
    const f = bestFix();
    const now = Date.now();
    if (!f) { if (state.fix) { state = { ...state, fix: null }; notify(); } return; }
    const p = { lat: f.lat, lon: f.lon, at: now };
    const last = state.track[state.track.length - 1];
    // The map trail takes a point once we have moved 5 m (GPS jitter while parked stays out).
    const moved = !last || metres(last, p) >= MOVE_M;
    const track = moved ? [...state.track, p].slice(-MAX_TRACK) : state.track;
    // The file takes one on every tick (see tracksave.ts): parked, the last saved position with the new time.
    save(pointToSave(lastPoint, p), f.from);
    state = { ...state, track, fix: { ...p, from: f.from } };
    notify();
  }, 2000);
  setInterval(() => { flush(); }, 5000);
}

export function addCapturePoint(p: Omit<CapturePoint, 'at'>) {
  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon) || (p.lat === 0 && p.lon === 0)) return;
  // Batched: a busy drive logs many sightings a second, and each one used to copy the whole points
  // list and redraw every map listening. Now one copy and one notify per half second.
  pendingPts.push({ ...p, at: Date.now() });
  if (!ptsQueued) { ptsQueued = true; setTimeout(flushPoints, 500); }
}
const pendingPts: CapturePoint[] = [];
let ptsQueued = false;
function flushPoints() {
  ptsQueued = false;
  if (!pendingPts.length) return;
  state = { ...state, points: state.points.concat(pendingPts.splice(0)).slice(-MAX_POINTS) };
  notify();
}

// Clears the map only; the saved file carries on (a new one starts after a 30-minute gap).
export function clearTrack() { pendingPts.length = 0; state = { ...state, track: [], points: [] }; notify(); }
