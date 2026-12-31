// Rune's own drive log: rows heard by boards that do not keep a positioned log of their own
// (Biscuits send bare DATA lines), stamped with the freshest GPS fix from a connected board and
// written as WiGLE CSV 1.6 to ~/Documents/Rune/drives. Same repeat rule as the boards
// (logdedup.c, the Biscuit rule): a Wi-Fi BSSID at most twice per drive, the second time only
// from 20 m or more away; a Bluetooth address once. Nothing here uploads anything.
// A long drive is written in parts of under 39 MB (logparts.ts), so every part fits the upload caps.

import { addCapturePoint } from '../drive/track';
import { PartedLog } from './logparts';

export type Fix = { lat: number; lon: number; alt: number };
// mhz: the radio frequency when known (needed for 6 GHz, whose channel numbers overlap 2.4 GHz).
export type Row = { ble: boolean; classic?: boolean; mac: string; name: string; auth: string; ch: number; rssi: number; mhz?: number };
export type DriveInfo = { file: string; path?: string; rows: number; started: number; skipped: number; noFix: number };

const HEADER =
  'WigleWifi-1.6,appRelease=rune/0.1,model=Rune,release=0.1,device=rune,display=,board=rune,brand=Rune,star=Sol,body=3,subBody=0\n' +
  'MAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,CurrentLatitude,CurrentLongitude,AltitudeMeters,AccuracyMeters,RCOIs,MfgrId,Type\n';

const files = (): { driveAppend(n: string, t: string): Promise<string>; openDrives(): Promise<void> } | undefined =>
  (typeof window !== 'undefined' ? (window as any).runeDesktop : undefined);

let drive: DriveInfo | null = null;
let log: PartedLog | null = null;
let seen = new Map<string, { n: number; lat: number; lon: number }>();
const listeners = new Set<(d: DriveInfo | null) => void>();
const notifyNow = () => listeners.forEach((l) => l(drive && { ...drive }));
// Rows arrive many times a second on a busy drive: tell listeners at most twice a second.
let notifyQueued = false;
const notify = () => { if (notifyQueued) return; notifyQueued = true; setTimeout(() => { notifyQueued = false; notifyNow(); }, 500); };
export function subscribeDrive(cb: (d: DriveInfo | null) => void) { listeners.add(cb); cb(drive && { ...drive }); return () => { listeners.delete(cb); }; }
export const getDrive = () => drive;
export const openDrives = () => files()?.openDrives();

const pad = (n: number) => String(n).padStart(2, '0');
const utc = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;

// Several sources share one drive (Biscuits, this computer's own radios): it ends with the last.
const owners = new Set<string>();
export function beginDrive(owner = 'boards') {
  owners.add(owner);
  if (drive) return;
  const d = new Date();
  const file = `rune_${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}.csv`;
  drive = { file, rows: 0, started: d.getTime(), skipped: 0, noFix: 0 };
  seen = new Map();
  log = new PartedLog(file, HEADER, (name, text) => {
    const f = files();
    if (!f) return Promise.reject(new Error('no desktop'));
    return f.driveAppend(name, text);
  });
  notify();
}
export function endDrive(owner = 'boards') {
  owners.delete(owner);
  if (!drive || owners.size) return;
  flush().finally(() => { drive = null; log = null; notifyNow(); });
}

// Distance in metres (small-distance approximation is plenty for a 20 m rule).
function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const k = 111320, dx = (a.lon - b.lon) * k * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180), dy = (a.lat - b.lat) * k;
  return Math.sqrt(dx * dx + dy * dy);
}
const freq = (ch: number, mhz?: number) => (mhz ? Math.round(mhz) : ch === 14 ? 2484 : ch >= 1 && ch <= 13 ? 2407 + 5 * ch : ch >= 32 ? 5000 + 5 * ch : '');
// Quoted when it holds a quote, comma or line break (\r too: some readers split rows on it).
const csv = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** Offer one sighting. Returns 'logged', 'repeat', 'nofix' or 'off' (no drive running). */
export function logRow(r: Row, fix: Fix | null): 'logged' | 'repeat' | 'nofix' | 'off' {
  if (!drive) return 'off';
  if (!fix) { drive.noFix++; notify(); return 'nofix'; }
  const key = (r.ble ? 'b' : 'w') + r.mac.toUpperCase();
  const prev = seen.get(key);
  if (prev && (r.ble || prev.n >= 2 || metres(prev, fix) < 20)) { drive.skipped++; return 'repeat'; }
  seen.set(key, { n: (prev?.n ?? 0) + 1, lat: fix.lat, lon: fix.lon });
  const t = utc(new Date());
  log!.add(r.ble
    ? `${r.mac.toUpperCase()},${csv(r.name)},${r.classic ? '[BT]' : '[BLE]'},${t},0,,${r.rssi},${fix.lat.toFixed(6)},${fix.lon.toFixed(6)},${fix.alt.toFixed(1)},,,,${r.classic ? 'BT' : 'BLE'}\n`
    : `${r.mac.toUpperCase()},${csv(r.name)},${r.auth},${t},${r.ch},${freq(r.ch, r.mhz)},${r.rssi},${fix.lat.toFixed(6)},${fix.lon.toFixed(6)},${fix.alt.toFixed(1)},,,,WIFI\n`);
  drive.file = log!.file;
  drive.rows++;
  notify();
  addCapturePoint({ lat: fix.lat, lon: fix.lon, kind: r.ble ? 'ble' : 'wifi', label: r.name || r.mac.toUpperCase() });
  return 'logged';
}

async function flush() {
  if (!drive || !log || !log.pending || !files()) return;
  const l = log, d = drive;
  try { await l.flush(); } catch { /* kept queued for the next flush */ }
  if (l.path) d.path = l.path;
}
setInterval(() => { flush(); }, 2000);

// Biscuit security tokens -> the WiGLE AuthMode text the Sigil boards write.
const AUTH: Record<string, string> = {
  OPEN: '[ESS]', WEP: '[WEP][ESS]', WPA_PSK: '[WPA-PSK][ESS]', WPA_ENTERPRISE: '[WPA-EAP][ESS]', WPA2_PSK: '[WPA2-PSK][ESS]',
  WPA_WPA2_PSK: '[WPA-PSK][WPA2-PSK][ESS]', WPA2_ENTERPRISE: '[WPA2-EAP][ESS]', WPA3_PSK: '[WPA3-SAE][ESS]', WPA3_ENTERPRISE: '[WPA3-EAP][ESS]',
  WPA2_WPA3_PSK: '[WPA2-PSK][WPA3-SAE][ESS]', WPA2_WPA3_ENTERPRISE: '[WPA2-EAP][WPA3-EAP][ESS]', OWE: '[OWE][ESS]', WAPI_PSK: '[WAPI-PSK][ESS]',
};
export const wigleAuth = (token: string) => AUTH[token.replace(/^\[|\]$/g, '')] ?? '[ESS]';
