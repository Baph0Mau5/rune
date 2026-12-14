// Rune's own capture on this computer (desktop/capture.js): Wi-Fi APs and rtl_433 sensor decodes.
// Wi-Fi rows go into the drive log (WiGLE CSV) stamped with the GPS fix; SDR decodes go to the
// Sub-GHz finds like a Flipper's. Phones / no desktop bridge: supported = false.
import { noteAp } from '../drive/feed';
import { beginDrive, endDrive, logRow } from '../boards/drivelog';
import { bestFix } from '../boards/link';
import { addSubGhzFind, setSubGhzStatus } from '../subghz/store';
import { LOCAL_SRC, noteCapture } from '../map/captures';

export type CaptureWifi = { running: boolean; mode: 'monitor' | 'scan' | null; iface: string | null; aps: number; error: string | null;
  status: { channels?: number; ch?: number; frames?: number; beacons?: number; aps?: number; dwell_ms?: number } | null };
export type CaptureSdr = { running: boolean; error: string | null; freq: string | null; finds: number; device: string | null };
export type CaptureBle = { running: boolean; error: string | null; adapter: string | null; name: string | null; devices: number; off: boolean; restarts?: number; fallback?: boolean };
export type CaptureState = {
  supported: boolean; helperInstalled: boolean; wifi: CaptureWifi; sdr: CaptureSdr; ble: CaptureBle;
  seen: number; logged: number; repeats: number; noFix: number;
  bleSeen: number; bleLogged: number; busy?: boolean; error?: string;
};

export type BtAdapter = { hci: string; address: string; name: string; powered: boolean; usb: boolean; usbDevice: string | null; sharesWifiCapture: boolean };
export type BtRoles = { adapters: BtAdapter[]; boardAdapter: string | null; boardAdapterInUse: string | null; scanAdapter: string; scanChosen: boolean; avoidReset: boolean };
type Which = { wifi: boolean; sdr: boolean; ble: boolean };
type Bridge = {
  get(): Promise<any>; run(on: boolean, which?: Which): Promise<{ ok: boolean; errors: string[] }>; onEvent(cb: (m: any) => void): () => void;
  btRoles(): Promise<BtRoles>; setBtRoles(r: { board?: string; scan?: string; avoidReset?: boolean }): Promise<BtRoles>;
};
const bridge = (): Bridge | undefined => (typeof window !== 'undefined' ? (window as any).runeCapture : undefined);

const SDR_ID = 'local-sdr', SDR_NAME = 'RTL-SDR (this PC)';
let state: CaptureState = {
  supported: !!bridge(), helperInstalled: false, seen: 0, logged: 0, repeats: 0, noFix: 0, bleSeen: 0, bleLogged: 0,
  wifi: { running: false, mode: null, iface: null, aps: 0, error: null, status: null },
  sdr: { running: false, error: null, freq: null, finds: 0, device: null },
  ble: { running: false, error: null, adapter: null, name: null, devices: 0, off: false },
};
const listeners = new Set<(s: CaptureState) => void>();
function set(p: Partial<CaptureState>) { state = { ...state, ...p }; listeners.forEach((l) => l(state)); }
const seenBssids = new Set<string>();
const seenBle = new Set<string>();

// rtl_433 decode -> the Sub-GHz kinds the Flipper uses.
function sdrKind(j: any): string {
  const m = `${j.model ?? ''} ${j.type ?? ''}`;
  if (/tpms/i.test(m)) return 'tpms';
  if (j.temperature_C != null || j.temperature_F != null || j.humidity != null || j.wind_avg_km_h != null || j.rain_mm != null) return 'weather';
  if (/remote|switch|button|doorbell|keyfob|fob/i.test(m) || j.button != null || j.cmd != null) return 'remote';
  return 'sensor';
}
function sdrInfo(j: any): string {
  const parts: string[] = [];
  if (j.temperature_C != null) parts.push(`${Number(j.temperature_C).toFixed(1)} °C`);
  else if (j.temperature_F != null) parts.push(`${Number(j.temperature_F).toFixed(1)} °F`);
  if (j.humidity != null) parts.push(`${j.humidity}%`);
  if (j.pressure_kPa != null) parts.push(`${j.pressure_kPa} kPa`);
  if (j.pressure_PSI != null) parts.push(`${j.pressure_PSI} psi`);
  if (j.battery_ok != null) parts.push(j.battery_ok ? 'battery ok' : 'battery low');
  return parts.join(' · ');
}
const sdrRecent = new Map<string, number>(); // model:id -> last logged ms (sensors repeat every few seconds)

function onEvent(m: any) {
  if (m.t === 'state') {
    set({ wifi: m.state.wifi, sdr: m.state.sdr, ble: m.state.ble });
    setSubGhzStatus(SDR_ID, SDR_NAME, { run: m.state.sdr.running, radio: 'sdr', band: 2, mhz: 0, mod: '', rssi: -130, finds: m.state.sdr.finds, logged: 0, nofix: 0, err: m.state.sdr.error ?? '' });
  } else if (m.t === 'wifi') {
    const a = m.ap;
    if (!a.bssid) return;
    seenBssids.add(a.bssid);
    noteAp({ mac: a.bssid, name: a.ssid, auth: a.auth, ch: a.ch, rssi: a.rssi }, 'this PC');
    noteCapture({ src: LOCAL_SRC, srcName: 'this PC', kind: 'wifi', id: String(a.bssid).toUpperCase(), label: a.ssid || '<hidden>', detail: `ch ${a.ch} · ${a.auth}`, rssi: a.rssi });
    const r = logRow({ ble: false, mac: a.bssid, name: a.ssid, auth: a.auth, ch: a.ch, rssi: a.rssi, mhz: a.mhz }, bestFix());
    set({ seen: seenBssids.size, logged: state.logged + (r === 'logged' ? 1 : 0), repeats: state.repeats + (r === 'repeat' ? 1 : 0), noFix: state.noFix + (r === 'nofix' ? 1 : 0) });
  } else if (m.t === 'ble') {
    const d = m.dev;
    seenBle.add(d.address);
    noteCapture({ src: LOCAL_SRC, srcName: 'this PC', kind: 'ble', id: String(d.address).toUpperCase(), label: d.name || d.address, detail: d.classic ? 'Classic' : 'BLE', rssi: d.rssi });
    const r = logRow({ ble: true, classic: !!d.classic, mac: d.address, name: d.name, auth: '', ch: 0, rssi: d.rssi }, bestFix());
    set({ bleSeen: seenBle.size, bleLogged: state.bleLogged + (r === 'logged' ? 1 : 0), noFix: state.noFix + (r === 'nofix' ? 1 : 0) });
  } else if (m.t === 'sdr') {
    const j = m.find;
    const key = `${j.model}:${j.id ?? j.channel ?? ''}`;
    const now = Date.now();
    if (now - (sdrRecent.get(key) ?? 0) < 30000) return;
    sdrRecent.set(key, now);
    const fix = bestFix();
    addSubGhzFind(SDR_ID, SDR_NAME, {
      kind: sdrKind(j), proto: String(j.model ?? ''), id: String(j.id ?? j.channel ?? ''), mhz: Number(j.freq ?? 0), mod: String(j.mod ?? ''),
      rssi: Number(j.rssi ?? -130), lat: fix?.lat ?? 0, lon: fix?.lon ?? 0, alt: fix?.alt ?? 0, info: sdrInfo(j),
    });
  }
}

let started = false;
function start() {
  const b = bridge();
  if (!b || started) return;
  started = true;
  b.onEvent(onEvent);
  b.get().then((s) => { if (s) set({ wifi: s.wifi, sdr: s.sdr, ble: s.ble, helperInstalled: !!s.helperInstalled }); }).catch(() => {});
}

export const getCapture = () => state;
export function subscribeCapture(cb: (s: CaptureState) => void) { start(); listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }
export const captureRunning = (s: CaptureState) => s.wifi.running || s.sdr.running || s.ble.running;
export const btRoles = () => bridge()?.btRoles();
export const setBtRoles = (r: { board?: string; scan?: string; avoidReset?: boolean }) => bridge()?.setBtRoles(r);

/** Start or stop this computer's Wi-Fi and SDR capture. Starting opens a drive log. */
export async function runCapture(on: boolean, which?: Which) {
  const b = bridge();
  if (!b) return;
  set({ busy: true, error: undefined });
  if (on) { beginDrive('local'); seenBssids.clear(); seenBle.clear(); set({ seen: 0, logged: 0, repeats: 0, noFix: 0, bleSeen: 0, bleLogged: 0 }); }
  try {
    const r = await b.run(on, which);
    if (!r.ok) set({ error: r.errors.join(' · ') });
  } catch (e: any) { set({ error: String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') }); }
  finally {
    if (!on || !captureRunning(state)) endDrive('local');
    const s = await b.get().catch(() => null);
    set({ busy: false, ...(s ? { wifi: s.wifi, sdr: s.sdr, ble: s.ble, helperInstalled: !!s.helperInstalled } : {}) });
  }
}
