// Sub-GHz finds from Flippers running the Sigil app (sigil-sense/flipper/sigil). The Flipper decodes
// with its CC1101 (TPMS, weather stations, sensors, remotes), stamps each find with its Sigil board's
// GPS, applies its own repeat rule, and sends {"t":"subghz",...} over the Bluetooth bridge; every few
// seconds it also sends {"t":"subghzstat",...}. Rune keeps the recent finds on screen and appends
// every one to ~/Documents/Rune/subghz/rune_subghz_<date>.csv. Receive only: no keys are ever sent,
// so none are stored here either. Nothing here uploads anything (WiGLE has no sub-GHz).

export type SubGhzFind = {
  at: number; from: string; kind: string; proto: string; id: string;
  mhz: number; mod: string; rssi: number; lat: number; lon: number; alt: number; info: string;
};
export type SubGhzSource = {
  address: string; name: string; at: number;
  run: boolean; radio: string; band: number; mhz: number; mod: string; rssi: number;
  // Dual (radio "dual", band 3): the Flipper's own CC1101 on the 900 band, beside the board's on 433.
  mhz2: number; mod2: string; rssi2: number;
  finds: number; logged: number; nofix: number; err: string; note: string;
};
export type SubGhzState = {
  sources: Record<string, SubGhzSource>;
  recent: SubGhzFind[];        // newest first, capped
  counts: Record<string, number>;
  total: number;
  file: string | null;
  writeError?: string;
};

import { addCapturePoint } from '../drive/track';
import { noteCapture } from '../map/captures';
import { noteSubGhz } from '../devices/runs';

const MAX_RECENT = 200;
const HEADER = 'time_utc,lat,lon,alt_m,kind,protocol,id,mhz,mod,rssi,info,source\n';

const files = (): { subghzAppend(n: string, t: string): Promise<string>; openSubghz(): Promise<void> } | undefined =>
  (typeof window !== 'undefined' ? (window as any).runeDesktop : undefined);

let state: SubGhzState = { sources: {}, recent: [], counts: {}, total: 0, file: null };
const listeners = new Set<(s: SubGhzState) => void>();
const notify = () => listeners.forEach((l) => l(state));
export const getSubGhz = () => state;
export function subscribeSubGhz(cb: (s: SubGhzState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }
export const openSubGhzFolder = () => files()?.openSubghz();

const pad = (n: number) => String(n).padStart(2, '0');
const utc = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
const csv = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown, max = 80) => (typeof v === 'string' ? v.slice(0, max) : '');

// One file per Rune run, started with the first find.
let pending = '';
let writing = false;
function append(text: string) {
  if (!state.file) {
    const d = new Date();
    state = { ...state, file: `rune_subghz_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}.csv` };
    pending = HEADER;
  }
  pending += text;
  flush();
}
async function flush() {
  const f = files();
  if (!f || writing || !pending || !state.file) return;
  writing = true;
  const chunk = pending; pending = '';
  try { await f.subghzAppend(state.file, chunk); if (state.writeError) { state = { ...state, writeError: undefined }; notify(); } }
  catch (e: any) { pending = chunk + pending; state = { ...state, writeError: String(e?.message ?? e) }; notify(); }
  finally { writing = false; if (pending) setTimeout(flush, 1000); }
}

/** A {"t":"subghz"} line from a board link. Activity rows (strong signal, no decode) count but are not listed. */
export function addSubGhzFind(address: string, from: string, j: any) {
  const f: SubGhzFind = {
    at: Date.now(), from, kind: str(j.kind, 10) || 'unknown', proto: str(j.proto, 30), id: str(j.id, 30),
    mhz: num(j.mhz), mod: str(j.mod, 4), rssi: num(j.rssi, -130), lat: num(j.lat), lon: num(j.lon), alt: num(j.alt), info: str(j.info, 80),
  };
  const counts = { ...state.counts, [f.kind]: (state.counts[f.kind] ?? 0) + 1 };
  const recent = f.kind === 'activity' ? state.recent : [f, ...state.recent].slice(0, MAX_RECENT);
  state = { ...state, counts, recent, total: state.total + 1 };
  notify();
  if (f.kind !== 'activity') addCapturePoint({ lat: f.lat, lon: f.lon, kind: 'subghz', label: `${f.proto} ${f.id}`.trim() });
  if (f.kind !== 'activity') noteCapture({ src: address, srcName: from, kind: 'subghz', id: `${f.proto}:${f.id}:${Math.round(f.mhz * 10)}`, label: `${f.proto} ${f.id}`.trim() || f.kind, detail: `${f.kind} · ${f.mhz.toFixed(2)} MHz ${f.mod}${f.info ? ` · ${f.info}` : ''}`, rssi: f.rssi, lat: f.lat, lon: f.lon });
  append([utc(new Date(f.at)), f.lat.toFixed(6), f.lon.toFixed(6), f.alt.toFixed(1), f.kind, csv(f.proto), csv(f.id),
    f.mhz.toFixed(3), f.mod, f.rssi.toFixed(0), csv(f.info), csv(from)].join(',') + '\n');
  noteSubGhz(address, f.kind);
}

/** A {"t":"subghzstat"} line: the Flipper's radio state. */
export function setSubGhzStatus(address: string, name: string, j: any) {
  const s: SubGhzSource = {
    address, name, at: Date.now(), run: !!j.run, radio: str(j.radio, 4), band: num(j.band), mhz: num(j.mhz), mod: str(j.mod, 4),
    rssi: num(j.rssi, -130), mhz2: num(j.mhz2), mod2: str(j.mod2, 4), rssi2: num(j.rssi2, -130),
    finds: num(j.finds), logged: num(j.logged), nofix: num(j.nofix), err: str(j.err, 40), note: str(j.note, 40),
  };
  state = { ...state, sources: { ...state.sources, [address]: s } };
  notify();
}

/** The link went away: keep the source listed but mark it stopped. */
export function dropSubGhzSource(address: string) {
  const s = state.sources[address];
  if (!s) return;
  state = { ...state, sources: { ...state.sources, [address]: { ...s, run: false } } };
  notify();
}
