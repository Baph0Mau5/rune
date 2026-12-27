// Runs: a run starts when any board starts scanning (or a Flipper starts its Sub-GHz scan) and ends
// 15 s after the last one stops. While it runs, Rune keeps per-device stats from the status lines
// the boards already send. Each run is saved to ~/Documents/Rune/runs/run_<start>.json and can be
// exported as a plain .txt report.
//
// The run keeps everything (user's choice, 2026-12-02): the route driven (lat, lon, time every
// 5 m moved) and every capture with a position (map/captures.ts: kind, ID, name, strongest position).
// Drive > History draws them. Since 2026-12-17 those two live in run_<start>.data.json beside the
// summary file: a long drive's data reached 23 MB, and rewriting it every 30 s and loading every past
// run's data at start was most of Rune's memory churn. The summary is saved every 30 s, the data every
// 3 minutes and at the end; past runs load as summaries and their data is read when it is needed. The .txt report stays stats-only: no locations, network names,
// MAC addresses or Sub-GHz IDs.
import { operatorName } from '../cells/store';
import type { BoardLive } from '../boards/types';
import { bestFix, getLink, subscribeLink } from '../boards/link';
import { getDrive } from '../boards/drivelog';
import { getSubGhz } from '../subghz/store';
import { getAdsb } from '../adsb/store';
import { eachCapture } from '../map/captures';
import type { CapKind } from '../map/captures';
import { DeviceNotes, boardModel, deviceKey, loadNotes, notesFor, rememberDevice } from './notes';
import { distM, perDist, speed } from '../units';
import { sdRunEnded, sdRunNote, sdRunStarted, startSdPulls } from '../boards/sdpull';
import { claimBoard, isClaimed, releaseAllBoards } from '../boards/claims';

export type DeviceRun = {
  key: string; name: string; kind: string; board: string; fw: string; notes: DeviceNotes;
  wifi: number; ble: number; rows: number; subghz: Record<string, number>; alerts: number; flock: number;
  peakWifi: number; peakBle: number;           // per minute
  runMs: number; connMs: number; fixMs: number; // time scanning, time linked, time scanning with a GPS fix
  drops: number; restarts: number;             // link drops, board reboots seen
  satsSum: number; satsN: number; satsMax: number; maxSpd: number; // m/s
  channels: Record<string, number>;           // seconds on each channel while scanning
  battStart?: number; battEnd?: number;
  firstAt: number; lastAt: number;
  cells?: number;                              // LTE cell sightings (sigil-scope)
};
/** LTE cells heard in a run (sigil-scope boards), with or without a position. ids: one per cell (operator + cell id,
 * or frequency + PCI), kept in the run file only; the report shows counts, operators and bands, never ids. */
export type RunCells = {
  sightings: number; ids: string[]; identified: string[]; operators: Record<string, number>; bands: Record<string, number>; noPos: number;
  best?: { mhz: number; band: number; op: string; snr: number };
};
/** A capture as the run keeps it: k kind, n name, r strongest RSSI, f/l first/last seen, s board that heard it strongest, h most sightings by one board. */
export type RunCapture = { k: CapKind; id: string; n: string; lat: number; lon: number; r: number; f: number; l: number; s: string; h: number };
export type Run = {
  id: string; started: number; ended: number | null; distanceM: number; driveRows: number; subghzTotal: number;
  devices: Record<string, DeviceRun>;
  route?: number[];                       // flat lat, lon, t (ms); runs saved before 2026-12-02 have none
  captures?: Record<string, RunCapture>;  // by kind|id since 2026-12-17 (one per device, strongest board); older runs by board|kind|id
  aircraft?: number;                      // aircraft heard while it ran (ADS-B); runs before 2026-12-09 have none
  cells?: RunCells;                       // LTE cells (sigil-scope); runs before 2026-12-27 have none
};
export type RunsState = { current: Run | null; past: Run[]; loaded: boolean; error?: string };

type Files = {
  runSave(name: string, text: string): Promise<string>; runList(): Promise<string[]>; runData(name: string): Promise<string>;
  runExport(name: string, text: string): Promise<string | null>; openRuns(): Promise<void>; runDelete(name: string): Promise<void>;
};
const files = (): Files | undefined => (typeof window !== 'undefined' ? (window as any).runeDesktop : undefined);

const GRACE_MS = 15000;
let state: RunsState = { current: null, past: [], loaded: false };
const listeners = new Set<(s: RunsState) => void>();
const notify = () => listeners.forEach((l) => l(state));
export const getRuns = () => state;
export function subscribeRuns(cb: (s: RunsState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }
export const openRunsFolder = () => files()?.openRuns();

const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`; };
export const runFile = (r: Run) => `run_${r.id}`;
/** A run without its route and captures (what past runs keep in memory). */
const summaryOf = ({ route: _r, captures: _c, ...rest }: Run): Run => rest;
/** The run with its route and captures, read from its data file when they are not in memory. */
export async function loadRunData(run: Run): Promise<Run> {
  if (run.route || run.captures) return run;
  try {
    const d = JSON.parse((await files()?.runData(`${runFile(run)}.data.json`)) || '{}');
    return { ...run, route: Array.isArray(d.route) ? d.route : undefined, captures: d.captures && typeof d.captures === 'object' ? d.captures : undefined };
  } catch { return run; }
}

// Counters from boards are running totals that reset when the board restarts or starts a new file.
// Add what grew since the last reading; a drop means it started again from 0.
const inc = (prev: number | undefined, cur: number | undefined) => (cur == null || prev == null ? 0 : cur >= prev ? cur - prev : cur);
type Last = { wifi?: number; ble?: number; rows?: number; up?: number; alerts?: number; flock?: number; up2?: boolean };
let last: Record<string, Last> = {};
let lastPos: { lat: number; lon: number } | null = null;
let idleSince = 0;
let planes = new Set<string>();           // ICAO hex of aircraft heard this run

function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const k = 111320, dx = (a.lon - b.lon) * k * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180), dy = (a.lat - b.lat) * k;
  return Math.sqrt(dx * dx + dy * dy);
}
const rowsOf = (b: BoardLive) => (b.kind === 'biscuit' ? b.logged : b.sd?.rows);

function blankDevice(key: string, b: BoardLive, now: number): DeviceRun {
  return {
    key, name: b.name.replace(/ via (Flipper|USB)$/, ''), kind: b.kind ?? 'sigil', board: boardModel(b), fw: b.info?.fw ?? b.bfw ?? '', notes: notesFor(key),
    wifi: 0, ble: 0, rows: 0, subghz: {}, alerts: 0, flock: 0, peakWifi: 0, peakBle: 0, runMs: 0, connMs: 0, fixMs: 0, drops: 0, restarts: 0,
    satsSum: 0, satsN: 0, satsMax: 0, maxSpd: 0, channels: {}, battStart: b.batt?.present ? b.batt.pct : undefined, firstAt: now, lastAt: now,
  };
}

function device(run: Run, b: BoardLive, now: number): DeviceRun | null {
  const key = deviceKey(b);
  if (!key) return null;
  if (!run.devices[key]) run.devices[key] = blankDevice(key, b, now);
  return run.devices[key];
}

// Counters: on every link update.
function onLink() {
  const run = state.current;
  const now = Date.now();
  for (const b of Object.values(getLink().boards)) {
    if (b.status === 'connected') rememberDevice(b);
    const key = deviceKey(b);
    if (!key) continue;
    const L = last[key] ?? (last[key] = {});
    const up = b.status === 'connected';
    if (run && L.up2 && !up) { const d = device(run, b, now); if (d) d.drops++; }
    L.up2 = up;
    if (!up) continue;
    if (run) sdRunNote(b);
    if (run) {
      const d = device(run, b, now)!;
      d.wifi += inc(L.wifi, b.stat?.wifi);
      d.ble += inc(L.ble, b.stat?.ble);
      d.rows += inc(L.rows, rowsOf(b));
      d.alerts += inc(L.alerts, b.dragon?.alerts);
      d.flock += inc(L.flock, b.bcount?.flock);
      if (b.stat && L.up != null && b.stat.up + 5 < L.up) d.restarts++;
      if (b.rate) { d.peakWifi = Math.max(d.peakWifi, b.rate.wifi); d.peakBle = Math.max(d.peakBle, b.rate.ble); }
      if (b.batt?.present && b.batt.pct != null) { d.battEnd = b.batt.pct; if (d.battStart == null) d.battStart = b.batt.pct; }
      d.name = b.name.replace(/ via (Flipper|USB)$/, ''); d.fw = b.info?.fw ?? b.bfw ?? d.fw; d.board = boardModel(b) || d.board;
      d.lastAt = now;
    }
    if (b.stat) { L.wifi = b.stat.wifi; L.ble = b.stat.ble; L.up = b.stat.up; }
    if (rowsOf(b) != null) L.rows = rowsOf(b);
    if (b.dragon) L.alerts = b.dragon.alerts;
    if (b.bcount) L.flock = b.bcount.flock;
  }
}

/** A decoded Sub-GHz find (subghz/store.ts): counted for the device that sent it, by kind only. */
export function noteSubGhz(address: string, kind: string) {
  const run = state.current;
  const b = getLink().boards[address];
  if (!run || !b) return;
  const d = device(run, b, Date.now());
  if (d) d.subghz[kind] = (d.subghz[kind] ?? 0) + 1;
}

// Each connected board's run state as last seen since it connected (its first stat after
// connecting is the baseline): stopped -> running while connected claims it (claims.ts).
const lastRun = new Map<string, boolean>();
function watchClaims() {
  for (const b of Object.values(getLink().boards)) {
    if (b.status !== 'connected') { lastRun.delete(b.address); continue; }
    if (!b.statAt || !b.connectedAt || b.statAt < b.connectedAt) continue;   // no fresh reading yet
    const run = !!b.run;
    if (lastRun.get(b.address) === false && run) claimBoard(b.address);
    lastRun.set(b.address, run);
  }
}
/** The board is scanning for a Rune run (not just scanning by itself since it booted). */
export const counts = (b: BoardLive) => !!b.run && isClaimed(b.address);

/** An LTE cell sighting (cells/store.ts): counted for the run and the board that heard it. */
export function noteCell(address: string, c: { key: string; op: string; band: number; mhz: number; snr: number; hasPos: boolean }) {
  const run = state.current;
  if (!run) return;
  const r = (run.cells ??= { sightings: 0, ids: [], identified: [], operators: {}, bands: {}, noPos: 0 });
  r.sightings++;
  if (!c.hasPos) r.noPos++;
  if (!r.ids.includes(c.key)) {
    r.ids.push(c.key);
    if (c.op) { r.identified.push(c.key); r.operators[c.op] = (r.operators[c.op] ?? 0) + 1; }
    if (c.band) r.bands[String(c.band)] = (r.bands[String(c.band)] ?? 0) + 1;
  } else if (c.op && !r.identified.includes(c.key)) { r.identified.push(c.key); r.operators[c.op] = (r.operators[c.op] ?? 0) + 1; }
  if (!r.best || c.snr > r.best.snr) r.best = { mhz: c.mhz, band: c.band, op: c.op, snr: c.snr };
  const b = getLink().boards[address];
  const d = b ? device(run, b, Date.now()) : null;
  if (d) d.cells = (d.cells ?? 0) + 1;
}

function scanningNow() {
  const boards = Object.values(getLink().boards).filter((b) => b.status === 'connected');
  const sub = getSubGhz().sources;
  return boards.some(counts) || Object.values(sub).some((s) => s.run && boards.some((b) => b.address === s.address));
}

// Time-based stats: once a second.
function tick() {
  const now = Date.now();
  watchClaims();
  const active = scanningNow();
  if (active) idleSince = 0;
  if (active && !state.current) begin(now);
  const run = state.current;
  if (!run) return;
  const sub = getSubGhz().sources;
  for (const b of Object.values(getLink().boards)) {
    if (b.status !== 'connected') continue;
    const d = device(run, b, now);
    if (!d) continue;
    d.connMs += 1000;
    const scanning = counts(b) || !!sub[b.address]?.run;
    if (!scanning) continue;
    d.runMs += 1000;
    if (b.gps && b.gps.fix > 0) {
      d.fixMs += 1000; d.satsSum += b.gps.sats; d.satsN++; d.satsMax = Math.max(d.satsMax, b.gps.sats);
      if (b.gps.spd < 70) d.maxSpd = Math.max(d.maxSpd, b.gps.spd); // a glitch can report silly speeds
    }
    if (counts(b) && b.stat?.ch) d.channels[String(b.stat.ch)] = (d.channels[String(b.stat.ch)] ?? 0) + 1;
  }
  const f = bestFix();
  if (f) {
    const moved = !lastPos || metres(lastPos, f) >= 5;
    if (lastPos) { const m = metres(lastPos, f); if (m >= 5 && m < 500) run.distanceM += m; }
    if (moved) { lastPos = { lat: f.lat, lon: f.lon }; (run.route ??= []).push(+f.lat.toFixed(6), +f.lon.toFixed(6), now); }
  }
  for (const a of getAdsb().aircraft) if (a.seenAt >= run.started) planes.add(a.hex);
  run.aircraft = planes.size;
  const dl = getDrive();
  if (dl && dl.started >= run.started) run.driveRows = dl.rows;
  if (!active) {
    if (!idleSince) idleSince = now;
    if (now - idleSince >= GRACE_MS) { end(idleSince); return; }
  }
  if (now % 30000 < 1000) persist(run, now % 180000 < 1000);
  notify();
}

function begin(now: number) {
  state = { ...state, current: { id: stamp(now), started: now, ended: null, distanceM: 0, driveRows: 0, subghzTotal: 0, devices: {} } };
  lastPos = null;
  planes = new Set();
  sdRunStarted();
  // Baselines are the last readings: only what grows from here counts toward this run.
  onLink();
  notify();
}

function end(at: number) {
  const run = state.current;
  if (!run) return;
  run.ended = at;
  releaseAllBoards();
  run.subghzTotal = Object.values(run.devices).reduce((a, d) => a + Object.entries(d.subghz).reduce((x, [k, n]) => x + (k === 'activity' ? 0 : n), 0), 0);
  // The notes as they stood at the end of the run go with it.
  for (const d of Object.values(run.devices)) d.notes = notesFor(d.key);
  // The finished run keeps its data in memory for the breakdown; older ones drop to their summary.
  state = { ...state, current: null, past: [run, ...state.past.filter((r) => r.id !== run.id).map(summaryOf)] };
  persist(run, true);
  notify();
  // Which SD files each board wrote during the run, for the review's "check for missed rows?" (boards/sdpull.ts).
  sdRunEnded(run.id, run.started);
}

/** End the current run now instead of waiting for the grace period. */
export function endRunNow() { if (state.current) end(Date.now()); }

// Captures since the run began join the run (kept even if the Map tab is cleared later).
// Only what changed since the last take is copied (the map's list can hold 30,000).
// One entry per device: the map keeps one per board, and with several boards the run held the same
// device up to five times (89k entries on the 2026-12-17 drive), all saved every 3 minutes.
let taken = { id: '', at: 0 };
function takeCaptures(run: Run) {
  const into = (run.captures ??= {});
  const since = taken.id === run.id ? taken.at : 0;
  taken = { id: run.id, at: Date.now() };
  for (const c of eachCapture()) {
    if (c.last < since) continue;
    if (c.last < run.started || (run.ended && c.first > run.ended)) continue;
    const key = `${c.kind}|${c.id.toUpperCase()}`, prev = into[key];
    const f = Math.max(c.first, run.started);
    if (!prev || c.rssi >= prev.r) {
      into[key] = { k: c.kind, id: c.id, n: c.label || prev?.n || c.id, lat: +c.lat.toFixed(6), lon: +c.lon.toFixed(6), r: c.rssi, f: Math.min(f, prev?.f ?? f), l: Math.max(c.last, prev?.l ?? 0), s: c.srcName, h: Math.max(c.hits, prev?.h ?? 0) };
    } else { prev.f = Math.min(prev.f, f); prev.l = Math.max(prev.l, c.last); prev.h = Math.max(prev.h, c.hits); }
  }
}

async function persist(run: Run, withData: boolean) {
  const f = files();
  if (!f) return;
  const copy: Run = { ...summaryOf(run), devices: Object.fromEntries(Object.entries(run.devices).map(([k, d]) => [k, { ...d, notes: run.ended ? d.notes : notesFor(k) }])) };
  try {
    // Data first: a summary is never newer than its data by more than the 3-minute gap.
    takeCaptures(run);   // every save, so Drive > History's live map stays current
    if (withData) {
      await f.runSave(`${runFile(run)}.data.json`, JSON.stringify({ route: run.route ?? [], captures: run.captures ?? {} }));
    }
    await f.runSave(`${runFile(run)}.json`, JSON.stringify(copy, null, 1));
  } catch (e: any) { state = { ...state, error: `Could not save the run: ${e?.message ?? e}` }; notify(); }
}

export async function deleteRun(r: Run) {
  try { await files()?.runDelete(`${runFile(r)}.json`); } catch { /* already gone */ }
  state = { ...state, past: state.past.filter((x) => x.id !== r.id) };
  notify();
}

async function loadPast() {
  const f = files();
  if (!f) { state = { ...state, loaded: true }; notify(); return; }
  try {
    const texts = await f.runList();
    const past: Run[] = [];
    for (const t of texts) { try { const r = JSON.parse(t); if (r && r.id && r.devices) past.push(summaryOf({ ...r, ended: r.ended ?? r.started })); } catch { /* skip a broken file */ } }
    past.sort((a, b) => b.started - a.started);
    state = { ...state, loaded: true, past };
  } catch (e: any) { state = { ...state, loaded: true, error: `Could not read saved runs: ${e?.message ?? e}` }; }
  notify();
}

let started = false;
export function startRuns() {
  if (started) return;
  started = true;
  loadNotes();
  startSdPulls();
  subscribeLink(() => onLink());
  setInterval(tick, 1000);
  loadPast();
}

// ---------- the .txt report ----------

const KIND_TXT: Record<string, string> = {
  tpms: 'tire sensors', weather: 'weather stations', sensor: 'door / alarm sensors', remote: 'remotes', fob: 'key fobs', activity: 'strong signals (no decode)',
};
const dur = (ms: number) => { const s = Math.round(ms / 1000); return s < 3600 ? `${Math.floor(s / 60)}m ${pad(s % 60)}s` : `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m`; };
const n = (v: number) => Math.round(v).toLocaleString('en-US');
const when = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '-');
/** Count per km or mile driven (Settings > Units). */
export const perKm = perDist;
export const runLength = (r: Run) => (r.ended ?? Date.now()) - r.started;

/** Channels as "1 22%, 6 21%, ..." by time spent, most first. */
export function channelText(d: DeviceRun) {
  const total = Object.values(d.channels).reduce((a, b) => a + b, 0);
  if (!total) return '';
  return Object.entries(d.channels).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([c, s]) => `${c} ${Math.round((s / total) * 100)}%`).join(', ');
}
export const subghzText = (d: DeviceRun) => Object.entries(d.subghz).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${n(v)} ${KIND_TXT[k] ?? k}`).join(', ');

export function reportText(r: Run): string {
  const L: string[] = [];
  const row = (label: string, value: string) => { if (value) L.push(`  ${label.padEnd(16)} ${value}`); };
  L.push('RUNE RUN REPORT', '');
  row('Run', `${when(r.started)} to ${r.ended ? when(r.ended).slice(11) : 'still running'} (${dur(runLength(r))})`);
  row('Distance', r.distanceM >= 50 ? distM(r.distanceM) : 'not moving / no GPS');
  row('Devices', String(Object.keys(r.devices).length));
  if (r.driveRows) row('Rune drive log', `${n(r.driveRows)} rows (Biscuits)`);
  if (r.subghzTotal) row('Sub-GHz finds', n(r.subghzTotal));
  if (r.aircraft) row('Aircraft (ADS-B)', n(r.aircraft));
  if (r.cells?.sightings) {
    const c = r.cells;
    row('Cell towers', `${n(c.ids.length)} cells (${n(c.identified.length)} identified), ${n(c.sightings)} sightings${c.noPos ? `, ${n(c.noPos)} without a position` : ''}`);
    row('Operators', Object.entries(c.operators).sort((a, b) => b[1] - a[1]).map(([op, k]) => `${operatorName(op)} ${n(k)}`).join(', '));
    row('Cell bands', Object.entries(c.bands).sort((a, b) => b[1] - a[1]).map(([bd, k]) => `${bd} (${n(k)})`).join(', '));
    if (c.best) row('Strongest cell', `${c.best.op ? `${operatorName(c.best.op)}, ` : ''}band ${c.best.band}, ${c.best.mhz.toFixed(1)} MHz, SNR ${c.best.snr.toFixed(1)} dB`);
  }
  L.push('', '  This report has no locations, network names, MAC addresses, Sub-GHz IDs or cell IDs.', '  Comments are included as you wrote them.', '');
  const devices = Object.values(r.devices).sort((a, b) => b.wifi + b.ble - (a.wifi + a.ble));
  for (const d of devices) {
    L.push(`== ${d.name}${d.kind === 'flipper' ? ' (with Flipper)' : ''} ==`);
    row('Board', d.board);
    row('Firmware', [d.notes.firmware, d.fw && d.fw !== d.notes.firmware ? `reports ${d.fw}` : ''].filter(Boolean).join(', '));
    row('Antenna', d.notes.antenna || 'not noted');
    if (d.notes.comments.trim()) {
      const lines = d.notes.comments.trim().split(/\r?\n/);
      row('Comments', lines[0]);
      for (const x of lines.slice(1)) L.push(`  ${''.padEnd(16)} ${x}`);
    }
    row('Scanning', `${dur(d.runMs)} of ${dur(d.connMs)} linked`);
    if (d.wifi || d.runMs) row('Wi-Fi seen', [n(d.wifi), perKm(d.wifi, r.distanceM), d.peakWifi ? `peak ${n(d.peakWifi)}/min` : '', d.runMs >= 60000 ? `avg ${n(d.wifi / (d.runMs / 60000))}/min` : ''].filter(Boolean).join(', '));
    if (d.ble || d.runMs) row('Bluetooth seen', [n(d.ble), perKm(d.ble, r.distanceM), d.peakBle ? `peak ${n(d.peakBle)}/min` : ''].filter(Boolean).join(', '));
    if (d.rows) row('Rows logged', n(d.rows));
    if (d.flock) row('Flock hits', n(d.flock));
    if (d.alerts) row('Alerts', n(d.alerts));
    row('Sub-GHz', subghzText(d));
    if (d.cells) row('Cells', `${n(d.cells)} sightings`);
    row('Channels', channelText(d));
    if (d.runMs) row('GPS fix', d.satsN ? `${pct(d.fixMs, d.runMs)} of scan time, ${(d.satsSum / d.satsN).toFixed(1)} sats avg, ${d.satsMax} max` : 'none');
    if (d.maxSpd) row('Top speed', speed(d.maxSpd));
    if (d.battStart != null) row('Battery', d.battEnd != null && d.battEnd !== d.battStart ? `${d.battStart}% to ${d.battEnd}%` : `${d.battStart}%`);
    row('Link drops', d.drops ? String(d.drops) : 'none');
    if (d.restarts) row('Board restarts', String(d.restarts));
    L.push('');
  }
  L.push(`Made by Rune on ${when(Date.now())}.`);
  return L.join('\n') + '\n';
}

/** Save the report through a Save dialog (starts in ~/Documents/Rune/runs). Returns the path, or null if cancelled. */
export async function exportRun(r: Run): Promise<string | null> {
  const f = files();
  if (!f) throw new Error('Exporting works in the desktop app.');
  return f.runExport(`rune_run_${r.id}.txt`, reportText(r));
}
