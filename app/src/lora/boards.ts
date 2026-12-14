// LoRa from Sigil boards with an SX1262 (Heltec V4, T-Deck, Wio Tracker): the Meshtastic, MeshCore and
// LoRaWAN nodes each board hears, its radio settings, and a log of sightings.
//
// A board sends one {"t":"lora"} line per packet it decodes (always, also over Bluetooth). Each one
// carries the sender's name, hops and, when the node has told the mesh where it is, its own position.
// Rune keeps one entry per node, stamps it with Rune's GPS fix (where we heard it), and appends the
// sighting to ~/Documents/Rune/lora/lora_<date>.csv. Settings: "lora" returns {"t":"lorastat"}, and
// "lora lock <preset>|dual|survey" / "lora dual <meshcore> <meshtastic>" change what the radio listens to.
import { bestFix, sendTo } from '../boards/link';
import { noteCapture } from '../map/captures';

export type LoraNet = 'mt' | 'mc' | 'lw';
export const NET_LABEL: Record<LoraNet, string> = { mt: 'Meshtastic', mc: 'MeshCore', lw: 'LoRaWAN' };
export const MT_PRESETS = ['LONGFAST', 'MEDFAST', 'MEDSLOW', 'SHORTFAST', 'LONGMOD'];
export const MC_PRESETS = ['NARROW', 'SOCAL'];
export const LOCK_PRESETS = [...MT_PRESETS, ...MC_PRESETS, 'LORAWAN'];

export type BoardLoraNode = {
  key: string; net: LoraNet; id: string; name: string;
  rssi: number; snr: number; best: number; hops: number; pkts: number;
  lat?: number; lon?: number;            // where the node says it is
  heardLat?: number; heardLon?: number;  // where we were when we last heard it
  first: number; last: number; from: string; preset: string; what: string; text?: string;
};
export type BoardLoraStat = {
  address: string; name: string; at: number; chip: string; on: string; freq: number; sf: number;
  lock: string; dual: [string, string] | null; pkts: number; crc: number; nodes: number; lastRssi: number;
};
export type BoardLoraPkt = { at: number; key: string; net: LoraNet; name: string; what: string; info: string; rssi: number; snr: number; preset: string; from: string };
export type BoardLoraState = { nodes: BoardLoraNode[]; stats: Record<string, BoardLoraStat>; recent: BoardLoraPkt[]; total: number; file: string | null; writeError?: string; version: number };

const MAX_RECENT = 150;
const nodes = new Map<string, BoardLoraNode>();
let state: BoardLoraState = { nodes: [], stats: {}, recent: [], total: 0, file: null, version: 0 };
const listeners = new Set<(s: BoardLoraState) => void>();
let queued = false;
function publish() {
  if (queued) return;
  queued = true;
  setTimeout(() => {
    queued = false;
    state = { ...state, nodes: [...nodes.values()].sort((a, b) => b.last - a.last), version: state.version + 1 };
    listeners.forEach((l) => l(state));
  }, 250);
}
export const getBoardLora = () => state;
export function subscribeBoardLora(cb: (s: BoardLoraState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }
/** Boards that have reported a LoRa radio. */
export const loraBoards = (s: BoardLoraState) => Object.values(s.stats);

// ---- the log file ----
const HEADER = 'time_utc,net,id,name,node_lat,node_lon,heard_lat,heard_lon,rssi,snr,hops,preset,what,info,source\n';
const files = (): { loraAppend(n: string, t: string): Promise<string>; openLora(): Promise<void> } | undefined =>
  (typeof window !== 'undefined' ? (window as any).runeDesktop : undefined);
export const openLoraFolder = () => files()?.openLora();
const pad = (n: number) => String(n).padStart(2, '0');
const utc = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
const csv = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const fx = (n?: number) => (n == null ? '' : n.toFixed(6));
let pending = '', writing = false;
function logRow(n: BoardLoraNode, p: BoardLoraPkt) {
  const d = new Date(p.at);
  const name = `lora_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.csv`;
  if (state.file !== name) { state = { ...state, file: name }; pending += HEADER; }   // a new day: a new file (header repeats harmlessly on restart)
  pending += [utc(d), n.net, n.id, csv(n.name), fx(n.lat), fx(n.lon), fx(n.heardLat), fx(n.heardLon), p.rssi, p.snr.toFixed(2), n.hops, p.preset, csv(p.what), csv(p.info), csv(p.from)].join(',') + '\n';
}
async function flush() {
  const f = files();
  if (!f || writing || !pending || !state.file) return;
  writing = true;
  const chunk = pending; pending = '';
  try { await f.loraAppend(state.file, chunk); if (state.writeError) { state = { ...state, writeError: undefined }; publish(); } }
  catch (e: any) { pending = chunk + pending; state = { ...state, writeError: String(e?.message ?? e) }; publish(); }
  finally { writing = false; }
}
setInterval(() => { flush(); }, 3000);

const num = (v: any, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: any, max = 60) => (typeof v === 'string' ? v.slice(0, max) : '');
const pos = (lat: any, lon: any) => (typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180);
const netOf = (v: any): LoraNet | null => (v === 'mt' || v === 0 ? 'mt' : v === 'mc' || v === 1 ? 'mc' : v === 'lw' || v === 2 ? 'lw' : null);

/** A LoRa line from a board link (boards/link.web.ts). Returns true when it was one. */
export function onBoardLoraLine(address: string, from: string, j: any): boolean {
  const now = Date.now();
  if (j.t === 'lorastat') {
    state = { ...state, stats: { ...state.stats, [address]: {
      address, name: from, at: now, chip: str(j.chip, 24), on: str(j.on, 16), freq: num(j.freq), sf: num(j.sf), lock: str(j.lock, 16),
      dual: Array.isArray(j.dual) && j.dual.length === 2 ? [str(j.dual[0], 16), str(j.dual[1], 16)] : null,
      pkts: num(j.pkts), crc: num(j.crc_err), nodes: num(j.nodes), lastRssi: num(j.last_rssi),
    } } };
    publish();
    return true;
  }
  if (j.t === 'loranode' || (j.t === 'lora' && typeof j.from === 'string')) {
    const net = netOf(j.net);
    const id = str(j.t === 'loranode' ? j.id : j.from, 12).toLowerCase();
    if (!net || !id || id === '00000000') return true;
    const key = `${net}:${id}`;
    const prev = nodes.get(key);
    const fix = bestFix();
    const heardNow = j.t === 'lora';
    const n: BoardLoraNode = {
      key, net, id, name: str(j.name, 40) || prev?.name || '',
      rssi: num(j.rssi, prev?.rssi ?? -130), snr: num(j.snr, prev?.snr ?? 0), best: Math.max(prev?.best ?? -200, num(j.rssi, -200)),
      hops: num(j.hops, prev?.hops ?? 0), pkts: heardNow ? (prev?.pkts ?? 0) + 1 : Math.max(prev?.pkts ?? 0, num(j.pkts)),
      lat: pos(j.lat, j.lon) ? j.lat : prev?.lat, lon: pos(j.lat, j.lon) ? j.lon : prev?.lon,
      heardLat: heardNow && fix ? fix.lat : prev?.heardLat, heardLon: heardNow && fix ? fix.lon : prev?.heardLon,
      first: prev?.first ?? now, last: heardNow ? now : prev?.last ?? now - num(j.age) * 1000,
      from, preset: str(j.preset, 16) || prev?.preset || '', what: str(j.what, 14) || prev?.what || '',
      text: str(j.what, 14) === 'TEXT' ? str(j.info, 100) : prev?.text,
    };
    nodes.set(key, n);
    if (!prev) state = { ...state, total: state.total + 1 };
    if (heardNow) {
      const p: BoardLoraPkt = { at: now, key, net, name: n.name || id, what: n.what, info: str(j.info, 100), rssi: n.rssi, snr: n.snr, preset: n.preset, from };
      state = { ...state, recent: [p, ...state.recent].slice(0, MAX_RECENT) };
      logRow(n, p);
      // On the map at the node's own position when it reported one, else where we heard it.
      noteCapture({ src: address, srcName: from, kind: 'lora', id: key, label: n.name || id, detail: `${NET_LABEL[net]} · ${n.preset} · ${n.hops} hops${n.lat == null ? ' · no position: where heard' : ''}`, rssi: n.rssi, lat: n.lat, lon: n.lon });
    }
    publish();
    return true;
  }
  // Replies to a settings change: ask for the new settings.
  if (j.t === 'lora' && (j.lock !== undefined || j.dual !== undefined)) { sendTo(address, 'lora').catch?.(() => {}); return false; }
  if (j.t === 'lora' && j.present === false) return true;
  return false;
}

/** A board's link went down: keep its nodes, drop its live settings. */
export function dropLoraBoard(address: string) {
  if (!state.stats[address]) return;
  const { [address]: _gone, ...rest } = state.stats;
  state = { ...state, stats: rest };
  publish();
}

// ---- settings ----
/** Listen to both networks at once (MeshCore home, Meshtastic checks): the default. */
export const loraDual = (address: string, mc: string, mt: string) => sendTo(address, `lora dual ${mc} ${mt}`).then(() => sendTo(address, 'lora lock dual'));
/** Stay on one preset. */
export const loraLock = (address: string, preset: string) => sendTo(address, `lora lock ${preset}`);
/** Go through every preset in turn. */
export const loraSurvey = (address: string) => sendTo(address, 'lora lock survey');
export const loraRefresh = (address: string) => sendTo(address, 'lora');
export const loraNodes = (address: string) => sendTo(address, 'lora nodes');

export function clearBoardLora() { nodes.clear(); state = { ...state, recent: [], total: 0 }; publish(); }
