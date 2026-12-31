// Stingray alerts from Sigil-Hvnt3r (an Orbic RC400L running the Rayhunter fork, desktop/hvnt3r.js): its
// analyzers flag base-station behaviour that fake cells ("Stingrays", IMSI catchers) show, such as an
// identity request out of place, a null cipher or a forced downgrade to 2G. Each alert has a severity
// (Low, Medium, High) and the analyzer's reason.
//
// Rune pops up each new one over every page (until dismissed) with where it was and the cell the
// device was on, and keeps the last 200 in SIGINT > Stingray. The device sends its earlier alerts
// again whenever its stream opens: those are kept but never pop up again.
import type { Fix } from '../boards/drivelog';
import { getCells } from '../cells/store';
import { playCue } from '../sound';

export type Severity = 'Low' | 'Medium' | 'High';
export type Stingray = {
  key: string; at: number; device: string; deviceName: string; severity: Severity; msg: string;
  lat?: number; lon?: number; posFrom?: string;
  /** The cell the device last reported when the alert came in: "Verizon B2 EARFCN 1025 PCI 236". */
  cell?: string;
  dismissed: boolean;
};
export type StingrayState = { alerts: Stingray[] };

const KEY = 'rune.stingrays';
const MAX = 200;
/** An alert older than this when Rune first hears it is history (a replay), not news. */
const FRESH_MS = 5 * 60 * 1000;

const load = (): Stingray[] => {
  try { const j = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(j) ? j.slice(0, MAX) : []; } catch { return []; }
};
let state: StingrayState = { alerts: typeof localStorage !== 'undefined' ? load() : [] };
const listeners = new Set<(s: StingrayState) => void>();
function publish(alerts: Stingray[]) {
  state = { alerts };
  try { localStorage.setItem(KEY, JSON.stringify(alerts)); } catch { /* full */ }
  listeners.forEach((l) => l(state));
}
export const getStingrays = () => state;
export function subscribeStingrays(cb: (s: StingrayState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }

const severity = (v: unknown): Severity => (v === 'High' || v === 'Medium' ? v : 'Low');
export const SEVERITY_RANK: Record<Severity, number> = { Low: 1, Medium: 2, High: 3 };

function cellNow(from: string): string | undefined {
  const c = getCells().recent.find((x) => x.from === from);
  if (!c) return undefined;
  const op = c.mcc != null && c.mnc != null ? `${c.mcc}-${String(c.mnc).padStart(c.mncd ?? 2, '0')} ` : '';
  return `${op}B${c.band} EARFCN ${c.earfcn} PCI ${c.pci}${c.ci != null ? ` cell ${c.ci}` : ''}`;
}

/** A {"t":"stingray"} line: at is the device's time in Unix seconds. fix: Rune's best position. */
export function addStingray(device: string, deviceName: string, j: any, fix: (Fix & { from: string }) | null, now = Date.now()) {
  const at = typeof j.at === 'number' && j.at > 1e9 ? j.at * 1000 : now;
  const msg = typeof j.msg === 'string' ? j.msg.slice(0, 500) : 'Suspicious base station';
  const key = `${device}|${Math.round(at / 1000)}|${msg}`;
  if (state.alerts.some((a) => a.key === key)) return;
  const fresh = now - at < FRESH_MS;
  const a: Stingray = {
    key, at, device, deviceName, severity: severity(j.severity), msg,
    ...(fresh && fix ? { lat: fix.lat, lon: fix.lon, posFrom: fix.from } : {}),
    cell: fresh ? cellNow(deviceName) : undefined,
    dismissed: !fresh,
  };
  publish([a, ...state.alerts].sort((x, y) => y.at - x.at).slice(0, MAX));
  if (fresh) playCue('alert');
}

export function dismissStingray(key: string) {
  publish(state.alerts.map((a) => (a.key === key ? { ...a, dismissed: true } : a)));
}
export function dismissAllStingrays() { publish(state.alerts.map((a) => (a.dismissed ? a : { ...a, dismissed: true }))); }
export function clearStingrays() { publish([]); }
