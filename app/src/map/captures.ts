// Everything captured this session, per device, with where it was captured: what the Map tab draws.
//
// One entry per (device, kind, thing): an access point, a Bluetooth device, a Sub-GHz transmitter
// or a LoRa node as seen by one board, Flipper, SDR or this computer. The position kept is where
// that device heard it strongest (the best guess of where it is), from the capturing board's own
// GPS when its line carries one, else Rune's fix. Sightings without any position are counted per
// device but not drawn. Kept in memory for the session; the logs on disk keep everything.
import { bestFix } from '../boards/link';
import { alertSighting } from '../alerts/store';
import { avicideSighting } from '../avicide/store';

export type CapKind = 'wifi' | 'ble' | 'subghz' | 'lora' | 'cell';
export const KIND_LABEL: Record<CapKind, string> = { wifi: 'Wi-Fi', ble: 'Bluetooth', subghz: 'Sub-GHz', lora: 'LoRa', cell: 'Cells' };
export const KIND_COLOR: Record<CapKind, string> = { wifi: '#C8FF2E', ble: '#00e5ff', subghz: '#ff246e', lora: '#ffb020', cell: '#b388ff' };

export type MapCapture = {
  key: string; kind: CapKind; id: string; label: string; detail: string;
  lat: number; lon: number; rssi: number; first: number; last: number; hits: number;
  src: string; srcName: string;
};
export type CapSource = { src: string; name: string; counts: Record<CapKind, number>; noFix: number; last: number };
export type CaptureState = { caps: MapCapture[]; sources: Record<string, CapSource>; version: number };

export const LOCAL_SRC = 'local-pc';
const MAX = 30000;
const caps = new Map<string, MapCapture>();
const sources: Record<string, CapSource> = {};
let state: CaptureState = { caps: [], sources: {}, version: 0 };
const listeners = new Set<(s: CaptureState) => void>();
let queued = false;
// Bursts of captures (a busy street): rebuild the list at most twice a second.
function publish() {
  if (queued) return;
  queued = true;
  setTimeout(() => {
    queued = false;
    // caps is kept oldest-sighting first (noteCapture moves a device to the end), so the oldest go
    // first without sorting 30,000 entries.
    if (caps.size > MAX) { let n = caps.size - MAX; for (const k of caps.keys()) { if (n-- <= 0) break; caps.delete(k); } }
    // The list is copied only when something reads it (the Map tab), not on every publish.
    let list: MapCapture[] | null = null;
    state = { get caps() { return (list ??= [...caps.values()]); }, sources: { ...sources }, version: state.version + 1 };
    listeners.forEach((l) => l(state));
  }, 500);
}
export const getCaptures = () => state;
/** Every capture, without copying the list (devices/runs.ts reads it on each save). */
export const eachCapture = () => caps.values();
export function subscribeCaptures(cb: (s: CaptureState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }

type Sighting = (kind: 'wifi' | 'ble', id: string, label: string) => void;
const sightingHooks = new Set<Sighting>();
/** Every Wi-Fi and Bluetooth sighting as it arrives, with or without a position (devices/threatLive.tsx). Runs per sighting: keep it cheap. */
export function onSighting(f: Sighting) { sightingHooks.add(f); return () => { sightingHooks.delete(f); }; }

const okPos = (lat: any, lon: any) => typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon)
  && !(lat === 0 && lon === 0) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

/** One sighting. lat/lon: the capturing device's own position if it sent one; otherwise Rune's fix is used. */
export function noteCapture(c: { src: string; srcName: string; kind: CapKind; id: string; label?: string; detail?: string; rssi?: number; lat?: number; lon?: number }) {
  if (!c.src || !c.id) return;
  const now = Date.now();
  const s = sources[c.src] ?? (sources[c.src] = { src: c.src, name: c.srcName, counts: { wifi: 0, ble: 0, subghz: 0, lora: 0, cell: 0 }, noFix: 0, last: now });
  s.name = c.srcName || s.name; s.last = now;
  let lat = c.lat, lon = c.lon;
  if (!okPos(lat, lon)) { const f = bestFix(); lat = f?.lat; lon = f?.lon; }
  // Alert list (alerts/store.ts): a Set lookup unless the device is on the list.
  if (c.kind === 'wifi' || c.kind === 'ble') { avicideSighting(c.kind, c.id); for (const f of sightingHooks) f(c.kind, c.id, c.label ?? ''); }
  alertSighting(c.kind, c.id, c.label ?? '', c.src, c.srcName, typeof c.rssi === 'number' && Number.isFinite(c.rssi) ? c.rssi : -130, okPos(lat, lon) ? lat : undefined, okPos(lat, lon) ? lon : undefined);
  if (!okPos(lat, lon)) { s.noFix++; publish(); return; }
  const key = `${c.src}|${c.kind}|${c.id}`;
  const prev = caps.get(key);
  const rssi = typeof c.rssi === 'number' && Number.isFinite(c.rssi) ? c.rssi : -130;
  const stronger = !prev || rssi >= prev.rssi;
  if (!prev) s.counts[c.kind]++;
  caps.delete(key);   // re-inserted at the end: the Map stays ordered by last sighting (publish evicts from the front)
  caps.set(key, {
    key, kind: c.kind, id: c.id, label: (c.label || prev?.label || c.id).slice(0, 48), detail: (c.detail ?? prev?.detail ?? '').slice(0, 80),
    lat: stronger ? lat! : prev!.lat, lon: stronger ? lon! : prev!.lon, rssi: Math.max(rssi, prev?.rssi ?? -200),
    first: prev?.first ?? now, last: now, hits: (prev?.hits ?? 0) + 1, src: c.src, srcName: c.srcName || prev?.srcName || c.src,
  });
  publish();
}

/** Start the map over (the logs on disk are not touched). */
export function clearCaptures() {
  caps.clear();
  for (const k of Object.keys(sources)) delete sources[k];
  publish();
}
