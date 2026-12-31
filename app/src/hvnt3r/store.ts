// Stingray alerts from Sigil-Hvnt3r (an Orbic RC400L running the Rayhunter fork, desktop/hvnt3r.js): its
// analyzers flag base-station behaviour that fake cells ("Stingrays", IMSI catchers) show, such as an
// identity request out of place, a null cipher or a forced downgrade to 2G. Each alert has a severity
// (Low, Medium, High) and the analyzer's reason.
//
// Rune pops up each new one over every page (until dismissed) with where it was and the cell the
// device was on, and keeps the last 200 in SIGINT > Stingray. The device sends its earlier alerts
// again whenever its stream opens: those are kept but never pop up again.
//
// On each alert the device also saves its current recording as the capture ZIP the EFF wants (qmdl +
// pcap + metadata); desktop/hvnt3r.js reports it with a {"t":"stingray-capture"} line. Once it is on
// this computer, SIGINT > Stingray offers a one-tap hand-off to the EFF over Signal (the EFF's only
// intake): Rune fills the note (date, place, device, version) and opens Signal; the user attaches the
// ZIP and sends. Captures hold the user's location, so they go only to the EFF, never public.
import { getDrive, subscribeDrive, type Fix } from '../boards/drivelog';
import { getCells } from '../cells/store';
import { submitStingrayCapture } from '../platform';
import { playCue } from '../sound';

export type Severity = 'Low' | 'Medium' | 'High';
/** The capture the device saved for an alert: the Rayhunter ZIP (qmdl + pcap + metadata) the EFF wants.
 *  desktop/hvnt3r.js pulls it from the device on the alert and reports it with a {"t":"stingray-capture"}
 *  line. ready once the ZIP is on this computer; submitted once it has been handed to Signal. */
// deferred: captured during a drive, so the send prompt waits for the drive's end (not raised yet).
// prompt: the drive has ended and this capture is being offered for submission now.
export type Capture = { ready: boolean; dir?: string; zip?: string; recording?: string; version?: string; error?: string; submitted?: boolean; deferred?: boolean; prompt?: boolean };
export type Stingray = {
  key: string; at: number; device: string; deviceName: string; severity: Severity; msg: string;
  lat?: number; lon?: number; posFrom?: string;
  /** The cell the device last reported when the alert came in: "Verizon B2 EARFCN 1025 PCI 236". */
  cell?: string;
  capture?: Capture;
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

// Is a drive running? A capture made during one waits for the drive's end before Rune asks the user
// to send it, so they are not fiddling with Signal mid-drive. The subscription is deferred a tick:
// this module and boards/drivelog import each other, so the drive module may not be ready at load.
let driveOn = false;
function onDrive(d: unknown) {
  const on = !!d;
  if (driveOn && !on) releaseDriveCaptures(); // the drive ended: offer the drive's captures now
  driveOn = on;
}
if (typeof subscribeDrive === 'function') {
  const start = () => { driveOn = !!getDrive(); subscribeDrive(onDrive); };
  typeof queueMicrotask === 'function' ? queueMicrotask(start) : setTimeout(start, 0);
}

/** Drive ended: turn every deferred capture into a live submit prompt. */
function releaseDriveCaptures() {
  let any = false;
  const alerts = state.alerts.map((a) => {
    if (a.capture?.deferred && !a.capture.submitted) { any = true; return { ...a, capture: { ...a.capture, deferred: false, prompt: true } }; }
    return a;
  });
  if (any) { publish(alerts); playCue('alert'); }
}

/** "Not now" on the drive-end prompt: keep the captures (SIGINT > Stingray still offers them). */
export function dismissStingrayPrompt() {
  publish(state.alerts.map((a) => (a.capture?.prompt ? { ...a, capture: { ...a.capture, prompt: false } } : a)));
}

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

/** A {"t":"stingray-capture"} line from desktop/hvnt3r.js: the capture ZIP the device saved for the
 *  most recent alert with this reason (they share one recording, so one ZIP covers them all). */
export function noteStingrayCapture(device: string, j: any) {
  const msg = typeof j.msg === 'string' ? j.msg.slice(0, 500) : 'Suspicious base station';
  const alerts = state.alerts.slice();
  const i = alerts.findIndex((a) => a.device === device && a.msg === msg); // newest first: the one just raised
  if (i < 0) return;
  const cap: Capture = j.ok
    ? { ready: true, dir: typeof j.dir === 'string' ? j.dir : undefined, zip: typeof j.zip === 'string' ? j.zip : 'capture.zip', recording: j.recording, version: j.version, deferred: driveOn }
    : { ready: false, recording: j.recording, version: j.version, error: typeof j.error === 'string' ? j.error : 'capture failed' };
  if (alerts[i].capture?.submitted) return; // never overwrite a capture already handed off
  alerts[i] = { ...alerts[i], capture: cap };
  publish(alerts);
}

/** The note the EFF asks for alongside a capture (support-feedback-community.html): date, location,
 *  device and model, Rayhunter version, and what the analyzer flagged. */
export function stingraySubmissionNote(a: Stingray): string {
  const d = new Date(a.at);
  const loc = a.lat != null && a.lon != null ? `${a.lat.toFixed(5)}, ${a.lon.toFixed(5)}${a.posFrom ? ` (from ${a.posFrom})` : ''}` : 'not recorded';
  return [
    'Possible IMSI-catcher ("Stingray") capture from Rayhunter / Sigil-Hvnt3r.',
    '',
    `Capture date: ${d.toISOString()} (${d.toLocaleString()})`,
    `Capture location: ${loc}`,
    'Device: Orbic RC400L',
    'Device model: Orbic RC400L (Qualcomm MDM9207 / mdm9607)',
    `Rayhunter version: ${a.capture?.version || 'Sigil-Hvnt3r (Rayhunter fork)'}`,
    `Alert severity: ${a.severity}`,
    `What the analyzer flagged: ${a.msg}`,
    `Serving cell at the time: ${a.cell || 'unknown'}`,
    '',
    'Attached: capture.zip (Rayhunter QMDL + PCAP + metadata).',
  ].join('\n');
}

/** Hand a ready capture to Signal (platform-specific), then mark it submitted. */
export async function submitStingray(key: string): Promise<{ ok: boolean; error?: string }> {
  const a = state.alerts.find((x) => x.key === key);
  if (!a?.capture?.ready) return { ok: false, error: 'no capture ready' };
  const r = await submitStingrayCapture(a.capture.dir ?? '', stingraySubmissionNote(a));
  if (r.ok) publish(state.alerts.map((x) => (x.key === key ? { ...x, capture: { ...x.capture!, submitted: true, deferred: false, prompt: false } } : x)));
  return r;
}

export function dismissStingray(key: string) {
  publish(state.alerts.map((a) => (a.key === key ? { ...a, dismissed: true } : a)));
}
export function dismissAllStingrays() { publish(state.alerts.map((a) => (a.dismissed ? a : { ...a, dismissed: true }))); }
export function clearStingrays() { publish([]); }
