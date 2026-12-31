// LTE cells from boards running sigil-scope ({"t":"cell",...}): the frequency, PCI and, when the board read
// the cell's SIB1, its operator, area code and cell id. Rune keeps the recent ones on screen and appends every
// sighting to ~/Documents/Rune/cells/rune_cells_<date>.csv. A board without GPS sends no position: Rune stamps the
// row with its own best fix (this computer's GPS, a phone, or another board), and says which in pos_from.
// The signal is the board's relative level in dB, not dBm. Nothing here uploads anything.
//
// Uploads: sightings with a position and a full cell identity (MCC, MNC, TAC and cell id) are also written as
// WiGLE CSV 1.6 to ~/Documents/Rune/cells/upload/, which SIGINT > Uploads sends to WiGLE, WDGWars and WarDrift. The rows read as WiGLE's own Android app writes them: MAC = <MCC><MNC>_<TAC>_<cell id>, AuthMode =
// LTE;<MCC><MNC>, Channel = EARFCN, Type = LTE. RSSI is the board's relative level, as sigil-scope writes on its SD.
// A cell is written at most once a minute, sooner when it is 5 dB stronger than the last row. Like the drive
// log, the file is written in parts of under 39 MB (boards/logparts.ts).
import type { Fix } from '../boards/drivelog';
import { noteCapture } from '../map/captures';
import { addCapturePoint } from '../drive/track';
import { noteCell } from '../devices/runs';
import { PartedLog } from '../boards/logparts';
import { noteTowerSample } from './towers';

export type CellSighting = {
  at: number; from: string; mhz: number; band: number; earfcn: number; pci: number; duplex: string; prb: number;
  mcc?: number; mnc?: number; mncd?: number; tac?: number; ci?: number;
  sig: number; snr: number; lat?: number; lon?: number; alt?: number; posFrom: string;
};
export type CellState = { recent: CellSighting[]; total: number; unique: number; operators: Record<string, number>; file: string | null; writeError?: string };

const MAX_RECENT = 100;
const HEADER = 'time_utc,lat,lon,alt_m,pos_from,rat,mhz,band,earfcn,pci,duplex,prb,mcc,mnc,tac,cell_id,signal_db_rel,snr_db,source\n';

const WIGLE_HEADER =
  'WigleWifi-1.6,appRelease=rune/0.1,model=Rune,release=0.1,device=rune,display=,board=sigil-scope,brand=Rune,star=Sol,body=3,subBody=0\n' +
  'MAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,CurrentLatitude,CurrentLongitude,AltitudeMeters,AccuracyMeters,RCOIs,MfgrId,Type\n';
const REWRITE_MS = 60 * 1000, REWRITE_DB = 5;

const files = (): { cellsAppend(n: string, t: string): Promise<string>; cellsUploadAppend?(n: string, t: string): Promise<string>; openCells(): Promise<void> } | undefined =>
  (typeof window !== 'undefined' ? (window as any).runeDesktop : undefined);

let state: CellState = { recent: [], total: 0, unique: 0, operators: {}, file: null };
const seen = new Set<string>();
const mapped = new Set<string>();   // cells with a dot on Drive > Live already
const listeners = new Set<(s: CellState) => void>();
const notify = () => listeners.forEach((l) => l(state));
export const getCells = () => state;
export function subscribeCells(cb: (s: CellState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }
export const openCellsFolder = () => files()?.openCells();

const pad = (n: number) => String(n).padStart(2, '0');
const utc = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
const csv = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const okPos = (lat?: number, lon?: number) => lat != null && lon != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);

// The big operators by MCC/MNC, for reports; anything else shows its code.
const OPERATORS: Record<string, string> = {
  '310/260': 'T-Mobile', '310/410': 'AT&T', '311/480': 'Verizon', '310/120': 'Sprint', '312/530': 'Sprint',
  '313/340': 'Dish', '311/580': 'US Cellular', '310/150': 'AT&T', '310/030': 'AT&T', '302/720': 'Rogers', '302/610': 'Bell',
  '302/220': 'Telus', '334/020': 'Telcel', '334/050': 'AT&T Mexico', '234/15': 'Vodafone UK', '234/10': 'O2 UK',
  '234/30': 'EE', '234/20': 'Three UK', '262/01': 'Telekom', '262/02': 'Vodafone DE', '262/03': 'O2 DE',
};
export const operatorName = (op: string) => (OPERATORS[op] ? `${OPERATORS[op]} (${op})` : op);

/** "310/260": the operator of a cell that gave its SIB1. */
export const operatorOf = (c: CellSighting) => (c.mcc != null && c.mnc != null ? `${String(c.mcc).padStart(3, '0')}/${String(c.mnc).padStart(c.mncd ?? 2, '0')}` : '');

let pending = '';
let writing = false;
function append(text: string) {
  if (!state.file) {
    const d = new Date();
    state = { ...state, file: `rune_cells_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}.csv` };
    pending = HEADER;
  }
  pending += text;
  flush();
}
// The upload copy (WiGLE CSV): its own file, started with the first sighting that qualifies.
let up: PartedLog | null = null;
const upLast = new Map<string, { at: number; sig: number }>();
function wigleRow(c: CellSighting, op: string) {
  if (c.mcc == null || c.mnc == null || !c.mcc || !c.tac || !c.ci || !okPos(c.lat, c.lon)) return;
  const id = `${String(c.mcc).padStart(3, '0')}${String(c.mnc).padStart(c.mncd ?? 2, '0')}`;
  const mac = `${id}_${c.tac}_${c.ci}`;
  const prev = upLast.get(mac);
  if (prev && c.at - prev.at < REWRITE_MS && c.sig < prev.sig + REWRITE_DB) return;
  upLast.set(mac, { at: c.at, sig: c.sig });
  if (!up) {
    const d = new Date(c.at);
    up = new PartedLog(`rune_cells_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}.csv`,
      WIGLE_HEADER, (name, text) => {
        const f = files();
        return f?.cellsUploadAppend ? f.cellsUploadAppend(name, text) : Promise.reject(new Error('no desktop'));
      });
  }
  const rssi = Math.min(-1, Math.round(c.sig));
  up.add(`${mac},${csv(OPERATORS[op] ?? '')},LTE;${id},${utc(new Date(c.at))},${c.earfcn >= 0 ? c.earfcn : ''},,${rssi},` +
    `${c.lat!.toFixed(6)},${c.lon!.toFixed(6)},${c.alt != null ? c.alt.toFixed(1) : ''},,,,LTE\n`);
  upFlush();
}
async function upFlush() {
  if (!up?.pending) return;
  try { await up.flush(); } catch { /* kept queued */ }
  if (up?.pending) setTimeout(upFlush, 1000);   // rows queued while a write was going, or a failed write
}

async function flush() {
  const f = files();
  if (!f || writing || !pending || !state.file) return;
  writing = true;
  const chunk = pending; pending = '';
  try { await f.cellsAppend(state.file, chunk); if (state.writeError) { state = { ...state, writeError: undefined }; notify(); } }
  catch (e: any) { pending = chunk + pending; state = { ...state, writeError: String(e?.message ?? e) }; notify(); }
  finally { writing = false; if (pending) setTimeout(flush, 1000); }
}

/** A {"t":"cell"} line from a board link; fix: Rune's best position, used when the board sent none. */
export function addCell(address: string, from: string, j: any, fix: (Fix & { from: string }) | null) {
  const own = okPos(num(j.lat), num(j.lon));
  const c: CellSighting = {
    at: Date.now(), from, mhz: num(j.mhz) ?? 0, band: num(j.band) ?? 0, earfcn: num(j.earfcn) ?? -1, pci: num(j.pci) ?? -1,
    duplex: typeof j.duplex === 'string' ? j.duplex.slice(0, 3) : '', prb: num(j.prb) ?? 0,
    mcc: num(j.mcc), mnc: num(j.mnc), mncd: num(j.mncd), tac: num(j.tac), ci: num(j.ci),
    sig: num(j.sig) ?? 0, snr: num(j.snr) ?? 0,
    lat: own ? j.lat : fix?.lat, lon: own ? j.lon : fix?.lon, alt: own ? num(j.alt) : fix?.alt,
    posFrom: own ? 'board' : fix ? fix.from : '',
  };
  const key = c.ci != null ? `${operatorOf(c)}:${c.ci}` : `${c.mhz}:${c.pci}`;
  const fresh = !seen.has(key);
  if (fresh) seen.add(key);
  const op = operatorOf(c);
  const operators = op ? { ...state.operators, [op]: (state.operators[op] ?? 0) + 1 } : state.operators;
  state = { ...state, recent: [c, ...state.recent].slice(0, MAX_RECENT), total: state.total + 1, unique: seen.size, operators };
  notify();
  // This run's tally (the post-drive breakdown), with or without a position.
  noteCell(address, { key, op, band: c.band, mhz: c.mhz, snr: c.snr, hasPos: c.lat != null && c.lon != null });
  // Drive > Live map: a dot where each cell was first heard with a position. (Not its first sighting: a
  // board that starts streaming before there is a fix would never get a dot.)
  if (!mapped.has(key) && c.lat != null && c.lon != null) { mapped.add(key); addCapturePoint({ lat: c.lat, lon: c.lon, kind: 'cell', label: `${op || 'LTE'} PCI ${c.pci} · ${c.mhz.toFixed(1)} MHz` }); }
  // The Map tab: one point per cell, where this board heard it strongest (Rune's fix when the board has none).
  noteCapture({ src: address, srcName: from, kind: 'cell', id: key, label: `${op || 'LTE'} PCI ${c.pci}`,
    detail: `band ${c.band} · ${c.mhz.toFixed(1)} MHz${c.ci != null ? ` · cell ${c.ci}` : ''} · SNR ${c.snr.toFixed(1)} dB`,
    rssi: c.sig, lat: own ? c.lat : undefined, lon: own ? c.lon : undefined });
  wigleRow(c, op);
  // The tower estimates (cells/towers.ts): the same ID the logs give it when they are read back. Without a
  // position it only counts for an OpenCelliD lookup.
  {
    const full = c.mcc != null && c.mnc != null && !!c.mcc && !!c.tac && !!c.ci;
    const plmn = full ? `${String(c.mcc).padStart(3, '0')}${String(c.mnc).padStart(c.mncd ?? (c.mcc! >= 310 && c.mcc! <= 316 ? 3 : 2), '0')}` : '';
    if (full || okPos(c.lat, c.lon)) noteTowerSample({
      id: full ? `${plmn}_${c.tac}_${c.ci}` : `${c.mhz.toFixed(1)}MHz_PCI${c.pci}`,
      name: `LTE${plmn ? ` ${plmn.slice(0, 3)}/${plmn.slice(3)}` : ''} PCI ${c.pci}`,
      detail: [`band ${c.band}`, `${c.mhz.toFixed(1)} MHz`, `EARFCN ${c.earfcn}`, full ? `TAC ${c.tac} · cell ${c.ci}` : '', `by ${from}`].filter(Boolean).join(' · '),
      lat: okPos(c.lat, c.lon) ? c.lat! : NaN, lon: okPos(c.lat, c.lon) ? c.lon! : NaN, sig: c.sig, t: Math.floor(c.at / 1000) * 1000,
    });
  }
  const p = (v?: number, d = 6) => (v == null ? '' : v.toFixed(d));
  append([utc(new Date(c.at)), p(c.lat), p(c.lon), p(c.alt, 1), csv(c.posFrom), 'lte', c.mhz.toFixed(1), c.band, c.earfcn, c.pci, c.duplex,
    c.prb, c.mcc ?? '', c.mnc ?? '', c.tac ?? '', c.ci ?? '', c.sig.toFixed(1), c.snr.toFixed(1), csv(from)].join(',') + '\n');
}
