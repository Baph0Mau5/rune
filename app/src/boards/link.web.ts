// Live link to Sigil boards over Bluetooth (desktop: window.runeBle from desktop/ble.js).
// Keeps one record per board, built from the status lines the board sends.
import { gpsState } from './gpstext';
import type { BoardLive, ClusterNode, FoundBoard, LinkState, LinkStatus, LocalGps } from './types';
import { parseDone, parseHeader, parseNodeBat, parseNodeConfig, parseNodeEvent, parseNodeInfo, parseNodeList, parseRecord, SnapshotHeader, SnapshotRecord } from '../biscuit/snapshot';
import { Fix, beginDrive, endDrive, getDrive, logRow, wigleAuth } from './drivelog';
import { flipperBoards, idFromBle, noteFlipperBoard } from './bridge';
import { addSubGhzFind, dropSubGhzSource, setSubGhzStatus } from '../subghz/store';
import { dropFlipperLogs, onFlipperLogLine } from '../subghz/pull';
import { onSdPullLine } from './sdpull';
import { claimBoard, releaseBoard } from './claims';
import { claimTimeSend, dropCoreFiles, noteFilesUnsupported, noteTimeSent, onTimeReply, onUmbravoxFileLine } from '../umbravox/pull';
import { parseCluster, clusterStep } from '../umbravox/pullcore';
import { noteAp } from '../drive/feed';
import { dropLoraBoard, getBoardLora, onBoardLoraLine } from '../lora/boards';
import { noteCapture } from '../map/captures';
import { addCell } from '../cells/store';
import { addStingray, noteStingrayCapture } from '../hvnt3r/store';
export type { BoardLive, FoundBoard, LinkState, LinkStatus, LocalGps } from './types';

type Bridge = {
  scan(on: boolean): Promise<void>; list(): Promise<FoundBoard[]>; connect(a: string): Promise<void>;
  disconnect(a: string, forget: boolean): Promise<void>; send(a: string, line: string): Promise<void>;
  passkey(code: string | null): Promise<void>; park(a: string, on: boolean): Promise<void>; auto(): Promise<string[]>; onEvent(cb: (m: any) => void): () => void;
};
const bridge = (): Bridge | undefined => (typeof window !== 'undefined' ? (window as any).runeBle : undefined);
type GpsdBridge = { get(): Promise<LocalGps | null>; onEvent(cb: (m: LocalGps) => void): () => void };
const gpsdBridge = (): GpsdBridge | undefined => (typeof window !== 'undefined' ? (window as any).runeGpsd : undefined);

let state: LinkState = { supported: !!bridge(), scanning: false, found: [], boards: {}, passkeyFor: null, error: undefined };
const listeners = new Set<(s: LinkState) => void>();
function set(p: Partial<LinkState>) {
  const prev = state;
  state = { ...state, ...p };
  // The Rune Link dongle's own USB port is the relay, not a board: never keep a card for it
  // (a "Board on USB" saved before it was recognised would otherwise sit at "connecting").
  const lps = state.runeLink ? (state.runeLink.ports ?? (state.runeLink.port ? [state.runeLink.port] : [])) : [];
  if (lps.some((lp) => state.boards[lp])) { const rest = { ...state.boards }; for (const lp of lps) delete rest[lp]; state = { ...state, boards: rest }; }
  // Boards stream stats and sightings many times a second, and every listener (most of the HUD)
  // re-renders on each call. getLink() is current at once; listeners hear at most 5 times a second.
  // Nothing subscribed needs every step: they all compare with what they saw last.
  // A change of shape (a board added, removed or changing status, this PC's GPS appearing or going)
  // goes out at once, so pages never pair a fresh bestFix() with a snapshot that lacks its source.
  if (shapeChanged(prev, state)) { flushLink(); return; }
  if (!emitQueued) { emitQueued = true; setTimeout(flushLink, EMIT_MS); }
}
function shapeChanged(a: LinkState, b: LinkState) {
  if (!!a.local !== !!b.local || a.local?.status !== b.local?.status) return true;
  if (a.boards === b.boards) return false;
  const ka = Object.keys(a.boards), kb = Object.keys(b.boards);
  if (ka.length !== kb.length) return true;
  for (const k of kb) { const x = a.boards[k]; if (!x || x.status !== b.boards[k].status) return true; }
  return false;
}
const EMIT_MS = 200;
let emitQueued = false;
function flushLink() {
  emitQueued = false;   // a pending timer then finds nothing new and just repeats the same state
  listeners.forEach((l) => l(state)); syncParking();
}

// A board on a Flipper's header (BFFB v2) links through the Flipper only: its captures come over
// the Flipper's Sigil app, and its own link would only take a Rune Link slot. So it stays parked
// (remembered, no link of its own) for as long as Rune keeps that Flipper, even while the Flipper
// is out of range or reconnecting. It gets its own link only when there is no Flipper to carry it:
// the Flipper was forgotten or disconnected in Rune. desktop/ble.js saves the park across restarts.
const CARRY_GRACE = 2 * 60 * 1000;
const parked = new Set<string>();
const parkedAt = new Map<string, number>();
// After startup a parked board waits UNPARK_AFTER for its Flipper (connect + the Sigil app's answer)
// before it gets its own link, so a Flipper that is coming up does not make it link for a moment.
const UNPARK_AFTER = 30000;
let readyAt = 0;
let parkReady = false;   // set once startLink knows the remembered boards: before that a missing Flipper card means "not loaded yet"
function syncParking(now = Date.now()) {
  const b = bridge();
  if (!b || !b.park) return;
  // Board ID -> the Flipper that carries it: a Flipper whose Sigil app is up (desktop/ble.js and
  // runelink.js report a Flipper as connected only once the app answers), or answered in the last
  // CARRY_GRACE (a short drop or reconnect). A Flipper in range with the app closed carries nothing.
  const known = flipperBoards();
  const carriers = new Map<string, string>();
  for (const f of Object.values(state.boards)) {
    if (f.kind !== 'flipper' || f.hint) continue;
    if (f.status !== 'connected' && !(f.heardAt && now - f.heardAt < CARRY_GRACE)) continue;
    const id = (f.kind === 'flipper' && f.info?.id ? String(f.info.id) : known[f.address])?.toUpperCase();
    if (id) carriers.set(id, f.address);
  }
  for (const d of Object.values(state.boards)) {
    if (d.kind === 'flipper' || d.kind === 'usb' || d.kind === 'dragon' || d.kind === 'biscuit' || d.address.startsWith('usb:')) continue;
    const carried = carriers.has(idFromBle(d.address));
    // Park again if its link came back anyway (a park sent before a Rune Link said hello).
    const back = parked.has(d.address) && d.status !== 'off' && now - (parkedAt.get(d.address) ?? 0) > 10000;
    if (carried && (!parked.has(d.address) || back)) { parked.add(d.address); parkedAt.set(d.address, now); b.park(d.address, true).catch(() => parked.delete(d.address)); }
    else if (!carried && parked.has(d.address) && parkReady && now - readyAt > UNPARK_AFTER) { parked.delete(d.address); b.park(d.address, false).catch(() => {}); }
  }
}
setInterval(() => syncParking(), 5000);
/** True while a board's own link is parked because a Flipper carries it. */
export const isParked = (a: string) => parked.has(a);
function patch(address: string, p: Partial<BoardLive>) {
  const b = state.boards[address] ?? blank(address);
  set({ boards: { ...state.boards, [address]: { ...b, ...p } } });
}
const blank = (address: string): BoardLive => ({ address, name: nameOf(address), status: 'off', log: [] });
// The name BlueZ has for the board (it keeps it after the board goes away), else the board ID.
const nameOf = (a: string) => (a.startsWith('usb:') ? 'Board on USB' : state.found.find((f) => f.address === a)?.name ?? `Sigil-${idFromBle(a)}`);

export const getLink = () => state;
export function subscribeLink(cb: (s: LinkState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }

let started = false;
// LoRa boards: refresh their radio settings and counters every 15 s.
setInterval(() => {
  const b = bridge();
  if (!b) return;
  for (const a of Object.keys(getBoardLora().stats)) if (state.boards[a]?.status === 'connected') b.send(a, 'lora').catch(() => {});
}, 15000);
// Ask boards without a fix how their GPS is doing (satellites in view), every 20 s.
setInterval(() => {
  const b = bridge();
  if (!b) return;
  for (const x of Object.values(state.boards)) if (x.status === 'connected' && gpsState(x, Date.now()).state !== 'fix') b.send(x.address, 'gps').catch(() => {});
}, 20000);
// Cores: ask for their node list every 15 s (a Sigil core's "cluster" carries it; a Biscuit answers
// getnodesnapshot with its node role and roster, and its relayed rows name their node anyway).
setInterval(() => {
  const b = bridge();
  if (!b) return;
  for (const x of Object.values(state.boards)) {
    if (x.status !== 'connected') continue;
    // Umbravox answers the Biscuit node commands with ERROR:unsupported: no roster to ask it for.
    if (x.kind === 'biscuit' && x.bmfr !== 'Umbravox' && x.blink !== 'ghostlink') b.send(x.address, 'CMD:getnodesnapshot:').catch(() => {});
    else if (x.cluster?.role === 'core') b.send(x.address, 'cluster').catch(() => {});
  }
}, 15000);

/** Listen to the desktop bridge and reconnect boards used last time. Safe to call more than once. */
// Sigil-Hvnt3r has no GPS: every few seconds it gets Rune's best fix (desktop/hvnt3r.js posts it to the
// device), so its own CSV and recordings carry positions too. Only a fresh fix, never one it gave itself.
const HVNT3R_GPS_MS = 5000;
function feedHvnt3r() {
  const now = Date.now();
  const list = Object.values(state.boards).filter((b) => b.status === 'connected' && String(b.info?.fw ?? '').startsWith('sigil-hvnt3r/'));
  if (!list.length) return;
  const f = bestFix(now);
  if (!f || !Number.isFinite(f.lat) || !Number.isFinite(f.lon)) return;
  for (const b of list) if (f.from !== b.name) bridge()?.send(b.address, `gps ${f.lat.toFixed(6)} ${f.lon.toFixed(6)}`).catch(() => {});
}

export function startLink() {
  const b = bridge();
  if (!b || started) return;
  started = true;
  const g = gpsdBridge();
  if (g) { g.onEvent((local) => set({ local })); g.get().then((local) => { if (local) set({ local }); }).catch(() => {}); }
  b.onEvent(onEvent);
  setInterval(feedHvnt3r, HVNT3R_GPS_MS);
  (b as any).runeLink?.().then((link: any) => set({ runeLink: link })).catch(() => {});
  // Names first, so remembered boards show their own name before they connect.
  // Parked boards (a BFFB on a Flipper) are not auto-connected: show their cards as off.
  const parkedList = (b as any).parked?.().catch(() => [] as string[]) ?? Promise.resolve([] as string[]);
  b.list().catch(() => [] as FoundBoard[]).then((found) => { set({ found }); return parkedList; })
    .then((pk: string[]) => { for (const a of pk) { parked.add(a); parkedAt.set(a, Date.now()); if (!state.boards[a]) patch(a, { status: 'off' }); } return b.auto(); })
    .then((addrs) => { addrs.forEach((a) => { if (!state.boards[a]) patch(a, { status: 'connecting' }); }); parkReady = true; readyAt = Date.now(); syncParking(); })
    .catch((e) => { parkReady = true; readyAt = Date.now(); set({ error: String(e?.message ?? e) }); });
}

function onEvent(m: any) {
  if (m.type === 'boards') {
    set({ found: m.boards });
    // A board that has not told us its name yet takes the one BlueZ knows.
    for (const f of m.boards as FoundBoard[]) { const b = state.boards[f.address]; if (b && !b.info && !b.bmodel && f.name && b.name !== f.name) patch(f.address, { name: f.name }); }
  }
  else if (m.type === 'scan') set({ scanning: !!m.on });
  else if (m.type === 'runelink') set({ runeLink: m.link });
  else if (m.type === 'ota') set({ ota: { ...(state.ota ?? {}), [m.address]: m.job } });
  else if (m.type === 'passkey') set({ passkeyFor: m.address, passkeyHint: m.hint, passkeyNumber: m.mode === 'confirm' && typeof m.number === 'number' ? m.number : null });
  else if (m.type === 'state') {
    const cur = state.boards[m.address];
    if (m.state === 'off' && !cur) return;
    patch(m.address, { status: m.state as LinkStatus, hint: m.hint, error: m.error ?? (m.state === 'connected' || m.state === 'waiting' ? undefined : cur?.error), ...(m.kind ? { kind: m.kind } : {}), ...(m.state === 'connected' ? { connectedAt: Date.now() } : {}) });
    // Through a Rune Link a board can be 'connected' before pairing is done (subscribing needs no
    // encryption, commands do): there the prompt closes only when the Link says pairing is over.
    if (m.state === 'connected' && state.passkeyFor === m.address && m.via !== 'rune-link') set({ passkeyFor: null });
    if (m.state !== 'connected') { dropSubGhzSource(m.address); dropFlipperLogs(m.address); dropCoreFiles(m.address); dropLoraBoard(m.address); }
    // Every board streams its captures the way a Biscuit does (each sighting as it happens) and Rune
    // drops the repeats (drive/feed.ts). A board forgets "stream on" when its link drops, so it is
    // sent on every connect, including links a Rune Link kept across a Rune restart.
    if (m.state === 'connected' && cur?.status !== 'connected' && (m.kind ?? cur?.kind ?? 'sigil') !== 'biscuit') bridge()?.send(m.address, 'stream on').catch(() => {});
    // Ask every Sigil board for its LoRa radio: boards without one answer {"present":false}.
    if (m.state === 'connected' && cur?.status !== 'connected' && ['sigil', 'usb'].includes(m.kind ?? cur?.kind ?? 'sigil')) bridge()?.send(m.address, 'lora').catch(() => {});
    // A Biscuit does not resume its scan after a reconnect (wiki): start it again if it was running.
    if (m.state === 'connected' && cur?.status !== 'connected' && (m.kind ?? cur?.kind) === 'biscuit') bridge()?.send(m.address, 'CMD:getnodesnapshot:').catch(() => {});
    if (m.state === 'connected' && cur?.kind === 'biscuit' && cur.wantRun) {
      patch(m.address, { resumes: (cur.resumes ?? 0) + 1, log: [...cur.log.slice(-60), `${new Date().toLocaleTimeString()} reconnected: restarting the wardrive`] });
      sendTo(m.address, cur.wantCmd ?? 'CMD:wardriveall:');
    }
  } else if (m.type === 'line') (m.kind === 'biscuit' ? onBiscuit : onLine)(m.address, m.line);
}

// Per-minute rates over the last 30 s from running totals.
function rates(b: BoardLive, wifi: number, ble: number, now: number, restarted: boolean): Partial<BoardLive> {
  const hist = (restarted ? [] : (b.hist ?? [])).filter((x) => now - x.at <= 30000);
  hist.push({ at: now, wifi, ble });
  const first = hist[0], dt = (now - first.at) / 60000;
  return { hist, rate: dt > 0.05 ? { wifi: Math.max(0, (wifi - first.wifi) / dt), ble: Math.max(0, (ble - first.ble) / dt) } : b.rate };
}

/** The GPS fix to use: this computer's own receiver (gpsd) or the freshest connected Sigil board. */
// One GPS source at a time: two receivers disagree by 10-20 m, so taking whichever reported last
// made the track zigzag and stamped rows from alternating positions. Stay with the current source
// while its fix is fresh (< 10 s); pick a new one only when it goes stale, and then prefer this
// computer's own GPS (it is where the boards are, and it needs no link).
export const LOCAL_GPS = 'local-gps';
export const LOCAL_GPS_NAME = 'this computer';
let fixFrom: string | null = null;
const localFresh = (now: number) => { const g = state.local; return !!g && g.mode >= 2 && g.lat != null && g.lon != null && now - g.at <= 10000; };
const okBoardPos = (j: any) => typeof j.lat === 'number' && typeof j.lon === 'number' && !(j.lat === 0 && j.lon === 0);

export function bestFix(now = Date.now()): (Fix & { from: string }) | null {
  const fresh = (b: BoardLive) => b.status === 'connected' && !!b.gps && b.gps.fix > 0 && !!b.gpsAt && now - b.gpsAt <= 10000;
  const keep = fixFrom === LOCAL_GPS ? localFresh(now) : !!fixFrom && !!state.boards[fixFrom] && fresh(state.boards[fixFrom]);
  if (!keep) {
    let best: BoardLive | null = null;
    if (localFresh(now)) fixFrom = LOCAL_GPS;
    else {
      for (const b of Object.values(state.boards)) if (fresh(b) && (!best || b.gpsAt! > best.gpsAt!)) best = b;
      fixFrom = best ? best.address : null;
    }
  }
  if (fixFrom === LOCAL_GPS) { const g = state.local!; return { lat: g.lat!, lon: g.lon!, alt: g.alt ?? 0, from: LOCAL_GPS_NAME }; }
  const b = fixFrom ? state.boards[fixFrom] : null;
  return b ? { lat: b.gps!.lat, lon: b.gps!.lon, alt: b.gps!.alt, from: b.name } : null;
}

// Sightings of our own boards are not logged: same first 5 bytes and a last byte within 3.
function ownBoard(mac: string) {
  const m = mac.toUpperCase();
  return Object.values(state.boards).some((b) => {
    const a = b.address.toUpperCase();
    return a.slice(0, 14) === m.slice(0, 14) && Math.abs(parseInt(a.slice(15), 16) - parseInt(m.slice(15), 16)) <= 3;
  });
}

const MAC_RE = /([0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){5})/;
/** Add to (or start) a node of a core, in the patch being built. row: one more record relayed from it. */
function touchNode(b: BoardLive, p: Partial<BoardLive>, rawId: string, add: Partial<ClusterNode>, now: number, row = false) {
  const id = rawId.trim().toUpperCase();
  if (!id || id === 'LOCAL') return;              // a Biscuit's own C5 chip, not a node
  const all = { ...(p.cnodes ?? b.cnodes ?? {}) };
  const cur = all[id] ?? { id, rx: 0, lastAt: now };
  all[id] = { ...cur, ...add, id, rx: cur.rx + (row ? 1 : 0), lastAt: row || add.online ? now : cur.lastAt };
  p.cnodes = all;
}
/** Snapshots being received, per Biscuit: the header, then its records until RSP:nodesnapshot ends it. */
const staging = new Map<string, { h: SnapshotHeader; recs: SnapshotRecord[] }>();
const NODE_STATE = ['offline', 'connected', 'discovered'] as const;
/** Replace a Biscuit's roster with a finished snapshot. Rows relayed this session (rx) are kept. */
function commitSnapshot(b: BoardLive, p: Partial<BoardLive>, recs: SnapshotRecord[], now: number) {
  const old = b.cnodes ?? {};
  const all: Record<string, ClusterNode> = {};
  for (const [id, n] of Object.entries(old)) all[id] = { ...n, listed: false, pending: undefined, online: false };
  for (const r of recs) {
    const cur = old[r.mac];
    all[r.mac] = { ...(cur ?? { rx: 0, lastAt: now }), id: r.mac, listed: true, pending: !r.saved, online: r.state === 1, state: NODE_STATE[r.state],
      rssi: r.rssi, ntype: r.ntype, fw: r.fw || cur?.fw, lastAt: r.state === 1 ? now : cur?.lastAt ?? now };
  }
  p.cnodes = all;
}
const biscuitTaps = new Set<(address: string, line: string) => void>();
/** Hear every line a Biscuit sends (biscuit/fleet.ts reads the replies to its node commands). */
export function tapBiscuit(cb: (address: string, line: string) => void) { biscuitTaps.add(cb); return () => { biscuitTaps.delete(cb); }; }
function onBiscuit(address: string, line: string) {
  try { onBiscuitLine(address, line); } finally { biscuitTaps.forEach((cb) => { try { cb(address, line); } catch { /* a tap's own problem */ } }); }
}
function onBiscuitLine(address: string, line: string) {
  const b = state.boards[address] ?? blank(address);
  const now = Date.now();
  const p: Partial<BoardLive> = { heardAt: now, kind: 'biscuit' };
  const c = { ...(b.bcount ?? { wifi: 0, ble: 0, flock: 0 }) };
  let row: { ble: boolean; classic?: boolean; mac: string; name: string; auth: string; ch: number; rssi: number } | null = null;
  let note = true;
  if (line.startsWith('{')) {
    try {
      const j = JSON.parse(line);
      if (j.t === 'binfo') {
        const umbra = j.mfr === 'Umbravox';
        // An Umbravox in its Biscuit bridge mode calls itself "Biscuit DIY": name it for what it is.
        p.bmodel = umbra && (!j.model || /^Biscuit/i.test(j.model)) ? 'Umbravox' : j.model;
        p.bfw = [j.fw, j.sw].filter((x: string) => x && x !== '99.99.99').join(' / ');
        p.bmfr = j.mfr || undefined; p.blink = j.link === 'ghostlink' ? 'ghostlink' : 'biscuit';
        if (p.bmodel) p.name = `${p.bmodel} ${address.replace(/:/g, '').slice(-4)}`;
      }
      if (j.t === 'bstatus') { p.bstatus = j; // A Biscuit reports 0 until it has measured (seen right after boot): treat that as unknown.
        if (typeof j.battery === 'number' && j.battery > 0) p.batt = { present: true, pct: j.battery, mv: 0 }; note = false; }
    } catch { /* not JSON */ }
  } else if (line.startsWith('DATA:AP:') || line.startsWith('DATA:NODEAP:')) {
    // SSID,BSSID,Channel,RSSI,Security[,NodeMAC]: SSIDs have commas replaced, so split on commas.
    const f = line.slice(line.indexOf(':', 5) + 1).split(',');
    const node = line.startsWith('DATA:NODEAP:');
    if (f.length >= (node ? 6 : 5)) {
      const k = node ? f.length - 6 : f.length - 5;
      const ssid = f.slice(0, k + 1).join(','), bssid = f[k + 1], ch = Number(f[k + 2]), rssi = Number(f[k + 3]), sec = f[k + 4];
      // Wiki parser rules: RSSI and security must be present (never substitute 0).
      if (MAC_RE.test(bssid) && /^\d{1,3}$/.test(f[k + 2]) && /^-?\d{1,3}$/.test(f[k + 3]) && /^\[.+\]$/.test(sec)) {
        c.wifi++; row = { ble: false, mac: bssid, name: ssid, auth: wigleAuth(sec), ch, rssi };
        if (node && MAC_RE.test(f[k + 5])) touchNode(b, p, f[k + 5], { online: true }, now, true);
      }
    }
    note = false;
  } else if (line.startsWith('DATA:BT:') || line.startsWith('DATA:NODEBT:')) {
    // Name,MAC,RSSI,Type[,...]: find the MAC, the name is everything before it.
    const body = line.slice(line.indexOf(':', 5) + 1);
    // Node lines add ",NodeMAC" after the type (wiki: Name,MAC,RSSI,Type,NodeMAC[,SF=XX]).
    const m = body.match(/^(.*?),([0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){5}),(-?\d+),(BLE|Classic|Unknown)\b(?:,([0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){5}))?/);
    if (m) {
      c.ble++; row = { ble: true, classic: m[4] === 'Classic', mac: m[2], name: m[1], auth: '', ch: 0, rssi: Number(m[3]) };
      if (line.startsWith('DATA:NODEBT:') && m[5]) touchNode(b, p, m[5], { online: true }, now, true);
    }
    note = false;
  } else if (line.startsWith('DATA:NODESNAPSHOT:')) {
    // Node roster, all at once (Biscuit Manager's snapshot protocol): header, records, then RSP:nodesnapshot.
    const h = parseHeader(line.slice(18), now);
    if (h) { staging.set(address, { h, recs: [] }); p.bnodes = { role: h.role, enabled: h.enabled, encrypt: h.encrypt, maxActive: h.maxActive, known: h.known, capacity: h.capacity, at: now }; }
    else staging.delete(address);
    note = false;
  } else if (line.startsWith('DATA:NODESTATE:')) {
    const r = parseRecord(line.slice(15));
    const st = staging.get(address);
    if (r && st && r.id === st.h.id) st.recs.push(r);
    note = false;
  } else if (line.startsWith('RSP:nodesnapshot:')) {
    const d = parseDone(line.slice(17));
    const st = staging.get(address);
    if (d && st && d.id === st.h.id) {
      staging.delete(address);
      if (d.ok) commitSnapshot(b, p, st.recs, now);
    }
    note = !d?.ok;
  } else if (line.startsWith('DATA:NODEINFO:')) {
    // Live status of a node the roster already has (a snapshot decides which nodes exist and which are saved).
    const n = parseNodeInfo(line.slice(14));
    if (n && b.cnodes?.[n.mac]) touchNode(b, p, n.mac, { online: n.online, ...(n.rssi ? { rssi: n.rssi } : {}), ...(n.fw ? { fw: n.fw } : {}) }, now);
    note = false;
  } else if (line.startsWith('DATA:NODEEVENT:')) {
    const e = parseNodeEvent(line.slice(15));
    if (e && b.cnodes?.[e.mac]) touchNode(b, p, e.mac, { event: e.event, eventAt: now }, now);
    note = false;
  } else if (line.startsWith('RSP:nodeconfig:')) {
    // Older firmware's config reply. Newer firmware answers it too; the snapshot header says the same.
    const cfg = parseNodeConfig(line.slice(15), now);
    if (cfg && !b.bnodes) p.bnodes = cfg;
  } else if (line.startsWith('RSP:nodelist:')) {
    // Older firmware's roster (no saved flag): only used while no snapshot has been read.
    if (!staging.has(address)) for (const n of parseNodeList(line.slice(13))) touchNode(b, p, n.mac, { listed: true, online: true, rssi: n.rssi, fw: n.fw || undefined }, now);
  } else if (line.startsWith('DATA:NODEBAT:')) {
    const m = parseNodeBat(line.slice(13));
    if (m && m.pct > 0) touchNode(b, p, m.mac, { batt: m.pct }, now);
  } else if (line.startsWith('DATA:FLOCK:')) {
    c.flock++;
  } else if (/^STATUS:2:/.test(line) || /^RSP:(wardrive\w*|btwardrive|flockwardrive|btflockwardrive):OK/.test(line)) {
    p.run = true;
  } else if (/^STATUS:(1|6):/.test(line) || /^RSP:stopscan:OK/.test(line)) {
    p.run = false;
  } else if (line.startsWith('TIME:') || line.startsWith('DATA:STATS:')) note = false;
  else if (line.startsWith('WD:')) {
    // GhostLink lines with no Biscuit equivalent (desktop/ghostlink.js): kept for the board's tab.
    const g = { ...(b.ghost ?? {}), at: now };
    if (line.startsWith('WD:CAPS ')) g.caps = Object.fromEntries([...line.slice(8).matchAll(/(\w+)=(\S*)/g)].map((m) => [m[1], m[2]]));
    else if (line.startsWith('WD:PLAN ')) g.plan = line.slice(8).replace(/^chans=/, '');
    else if (line.startsWith('WD:STATUS ')) g.status = line.slice(10);
    else if (line.startsWith('WD:HEALTH ')) g.health = line.slice(10);
    p.ghost = g;
    note = !/^WD:(AP|BT|STATUS|HEALTH|PLAN|CAPS|MODE|BEGIN)\b/.test(line);
  }
  p.bcount = c;
  if (row && !ownBoard(row.mac)) {
    if (!row.ble) noteAp(row, b.name);
    noteCapture({ src: address, srcName: b.name, kind: row.ble ? 'ble' : 'wifi', id: row.mac.toUpperCase(), label: row.name || (row.ble ? row.mac : '<hidden>'), detail: row.ble ? (row.classic ? 'Classic' : 'BLE') : `ch ${row.ch} · ${row.auth}`, rssi: row.rssi });
    const r = logRow(row, bestFix(now));
    if (r === 'logged') p.logged = (b.logged ?? 0) + 1;
  }
  if (row || c.flock !== b.bcount?.flock) {
    // Biscuits send no stat line: build one from the counts so the Drive page reads the same.
    const up = b.connectedAt ? Math.round((now - b.connectedAt) / 1000) : 0;
    p.stat = { wifi: c.wifi, ble: c.ble, up, ch: row && !row.ble ? row.ch : b.stat?.ch ?? 0, run: p.run ?? b.run ?? false };
    if (!b.statAt || now - b.statAt > 2500) Object.assign(p, rates(b, c.wifi, c.ble, now, false), { statAt: now });
  }
  if (note) p.log = [...b.log.slice(-60), `${new Date(now).toLocaleTimeString()} ${line.slice(0, 160)}`];
  patch(address, p);
}

const infoAsked: Record<string, number> = {};   // when 'info' was last asked again of a board that never answered it

function onLine(address: string, raw: string) {
  const line = raw.replace(/^@SIGIL\s*/, '');
  let j: any;
  try { j = JSON.parse(line); } catch { return; }
  const b = state.boards[address] ?? blank(address);
  const now = Date.now();
  const p: Partial<BoardLive> = { heardAt: now };
  // SD-card logs from a Flipper (subghz/pull.ts): file lists and pulled chunks, kept out of the board log.
  if (typeof j.t === 'string' && j.t.startsWith('sg') && onFlipperLogLine(address, j)) { patch(address, p); return; }
  // SD logs copied at the end of a run (boards/sdpull.ts): kept out of the board log too.
  if ((j.t === 'logchunk' || j.t === 'logpart' || j.t === 'log' || j.t === 'logs') && onSdPullLine(address, j)) { patch(address, p); return; }
  // SD-card logs from an UMBRAVOX handheld (umbravox/pull.ts), and its answer when its firmware cannot send them.
  if (typeof j.t === 'string' && /^v(file|files|chunk|done)$/.test(j.t) && onUmbravoxFileLine(address, j)) { patch(address, p); return; }
  if (j.t === 'err' && j.why === 'unsupported' && /^file/.test(String(j.cmd ?? ''))) { noteFilesUnsupported(address); patch(address, p); return; }
  // Its clock anchor (answer to "time"), and the quiet "unsupported" from older firmware.
  if (j.t === 'time') { onTimeReply(address, j); patch(address, p); return; }
  if (j.t === 'err' && j.cmd === 'time') { patch(address, p); return; }
  // LoRa (boards with an SX1262): nodes and radio settings, kept in lora/boards.ts.
  if ((j.t === 'lora' || j.t === 'lorastat' || j.t === 'loranode') && onBoardLoraLine(address, b.name, j)) { patch(address, p); return; }
  switch (j.t) {
    case 'info': {
      p.info = j; if (b.kind === 'flipper' && j.id) noteFlipperBoard(address, String(j.id));
      // An UMBRAVOX core in its Rune mode speaks Sigil and says so in fw ("umbravox/2.0.0"): it keeps its own name.
      // sigil-scope (an S3 that scans cell towers only) is "Scope-": told apart from a sigil-sense S3 at a glance.
      const brand = String(j.fw ?? '').startsWith('umbravox/') ? 'UMBRAVOX' : String(j.fw ?? '').startsWith('sigil-scope/') ? 'Scope' : 'Sigil';
      if (brand === 'UMBRAVOX' && claimTimeSend(address)) { const utc = Math.floor(Date.now() / 1000); noteTimeSent(address, utc); sendTo(address, `time ${utc}`).catch(() => {}); }
      // Sigil-Hvnt3r (desktop/hvnt3r.js): an Orbic over its USB tethering or Wi-Fi, which the info line says.
      if (String(j.fw ?? '').startsWith('sigil-hvnt3r/')) { p.name = `Hvnt3r via ${j.hvnt3r?.via === 'Wi-Fi' ? 'Wi-Fi' : 'USB'}`; break; }
      p.name = b.kind === 'dragon' ? `Dragon Detector ${j.id}` : b.kind === 'flipper' ? `${brand}-${j.id} via Flipper` : b.kind === 'usb' ? `${brand}-${j.id} via USB` : `${brand}-${j.id}`;
      break;
    }
    case 'stat': {
      // Counts as numbers whatever a board sends (a string here once turned the BT total into text).
      const cnt = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : Number(x) || 0);
      j.wifi = cnt(j.wifi); j.ble = cnt(j.ble); j.ch = cnt(j.ch);
      Object.assign(p, rates(b, j.wifi, j.ble, now, !!(b.stat && j.up < b.stat.up)));
      p.stat = j; p.statAt = now; p.run = !!j.run;
      // Still no name: the board missed the 'info' asked for at connect (a USB board resets when its port opens
      // and can still be booting). Ask again now and then until it answers.
      if (!b.info && b.kind !== 'flipper' && b.kind !== 'biscuit' && now - (infoAsked[address] ?? 0) > 15000) {
        infoAsked[address] = now;
        bridge()?.send(address, 'info').catch(() => {});
      }
      break;
    }
    case 'drive': p.run = !!j.run; break;
    // sigil-scope: which LTE bands it sweeps. A reply without the preset list keeps the list from before.
    case 'region': p.region = { ...j, list: Array.isArray(j.list) ? j.list : b.region?.list }; break;
    // sigil-scope: an LTE cell. A board without GPS sends no position: Rune's own best fix stands in.
    case 'cell': addCell(address, b.name, j, okBoardPos(j) ? null : bestFix(now)); patch(address, { heardAt: now }); return;
    // Sigil-Hvnt3r: a suspected fake base station (hvnt3r/store.ts pops it up and keeps it).
    case 'stingray': addStingray(address, b.name, j, bestFix(now)); break;
    // Sigil-Hvnt3r: the capture ZIP desktop/hvnt3r.js saved for an alert, ready to submit to the EFF.
    case 'stingray-capture': noteStingrayCapture(address, j); break;
    // Per-AP lines: boards on USB send every one (Bluetooth boards only after "stream on").
    // Streamed lines skip the board's state entirely: at 20-80 a second, a patch per line would
    // re-render the page for nothing (stat lines keep heardAt fresh).
    case 'wifi':
      noteAp({ mac: j.mac, name: typeof j.ssid === 'string' ? j.ssid : '', ch: j.ch, rssi: j.rssi, auth: j.enc }, b.name);
      noteCapture({ src: address, srcName: b.name, kind: 'wifi', id: String(j.mac ?? '').toUpperCase(), label: typeof j.ssid === 'string' && j.ssid ? j.ssid : '<hidden>', detail: `ch ${j.ch ?? '?'} · ${j.enc ?? ''}`, rssi: j.rssi, lat: j.lat, lon: j.lon });
      return;
    case 'ble':
      noteCapture({ src: address, srcName: b.name, kind: 'ble', id: String(j.mac ?? '').toUpperCase(), label: typeof j.name === 'string' && j.name ? j.name : String(j.mac ?? ''), detail: j.atype ? `${j.atype} address` : '', rssi: j.rssi, lat: j.lat, lon: j.lon });
      return;
    case 'nmea': return;
    case 'gps': p.gps = j; p.gpsAt = now; break;
    case 'gpsstat': p.gpsstat = j; break;
    case 'sd': p.sd = j; break;
    case 'batt': p.batt = j; break;
    case 'chans': if (j.ok !== false && Array.isArray(j.chans)) { p.chans = { mode: j.mode === 'manual' ? 'manual' : 'auto', chans: j.chans.map(Number) }; p.chansAt = now; } break;
    case 'cluster':
      if (!j.ev || j.ev === 'role' || j.ev === 'status') {
        p.cluster = j;
        // A core's full reply lists its nodes; the role event does not, so keep the last list until the next reply.
        if (j.role !== 'core') p.cnodes = undefined;
        else if (Array.isArray(j.list)) {
          // An UMBRAVOX handheld also says which coordinator each node reports through, and lists the coordinators.
          const tree = parseCluster(j, now);
          const st = clusterStep({ shown: b.cnodes, stage: b.cstage }, j, now);
          p.cnodes = st.shown; p.cstage = st.stage;
          p.ccoords = tree.coords;
        }
      }
      // The rest of a reply's node list (one line holds only so many): added to the list the reply set.
      if (j.ev === 'more') { const st = clusterStep({ shown: b.cnodes, stage: b.cstage }, j, now); p.cnodes = st.shown; p.cstage = st.stage; }
      // A node joined or went quiet: ask the core for its list now rather than at the next poll.
      if (j.ev === 'node_join' || j.ev === 'node_lost' || j.ev === 'coord_join' || j.ev === 'coord_lost' || j.ev === 'role') bridge()?.send(address, 'cluster').catch(() => {});
      break;
    case 'upload': if (j.state) p.upload = j; break;
    // Dragon Detector over USB (desktop/serial.js): its detector view and node state.
    case 'dragon': p.dragon = j; break;
    // Sub-GHz from a Flipper's CC1101 (the Sigil app): its own store, not the board's event log.
    case 'subghz': addSubGhzFind(address, b.name, j); patch(address, { heardAt: now }); return;
    case 'subghzstat': setSubGhzStatus(address, b.name, j); patch(address, { heardAt: now }); return;
    default: break;
  }
  if (j.t !== 'stat' && j.t !== 'sd' && j.t !== 'dragon' && j.t !== 'batt') p.log = [...b.log.slice(-60), `${new Date(now).toLocaleTimeString()} ${line.slice(0, 160)}`];
  patch(address, p);
}

const call = async (fn: () => Promise<unknown>) => {
  try { set({ error: undefined }); await fn(); } catch (e: any) { set({ error: String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') }); }
};

export const scan = (on: boolean) => call(async () => { set({ scanning: on }); await bridge()!.scan(on); });
export const connectBoard = (a: string) => call(async () => { patch(a, { status: 'connecting', error: undefined }); await bridge()!.connect(a); });
export const disconnectBoard = (a: string, forget = false) => call(async () => {
  await bridge()!.disconnect(a, forget);
  const { [a]: _gone, ...rest } = state.boards; set({ boards: rest });
});
/** Several Rune Links: link this board through the dongle with this MAC only, or back to Auto (null). */
export const assignToLink = (a: string, mac: string | null) => call(async () => {
  const b = bridge() as any;
  if (!b?.runeLinkAssign) throw new Error('Assigning boards to a Rune Link needs the desktop app.');
  await b.runeLinkAssign(a, mac);
});
/** Spread the Auto boards evenly over the plugged-in Rune Links. */
export const balanceLinks = () => call(async () => {
  const b = bridge() as any;
  if (!b?.runeLinkBalance) throw new Error('Balancing needs the desktop app.');
  await b.runeLinkBalance();
});
export const sendTo = (a: string, line: string) => call(() => bridge()!.send(a, line));
/** Sub-GHz on a Flipper running the Sigil app: start, stop, or pick the band (0 = 433, 1 = 900, 2 = both). */
export const subghzCommand = (a: string, cmd: 'start' | 'stop' | 'status' | `band ${0 | 1 | 2 | 3}`) => sendTo(a, cmd === 'status' ? 'subghz' : `subghz ${cmd}`);
const isBiscuit = (a: string) => state.boards[a]?.kind === 'biscuit';
/** Start a board. Rune's own drive log starts with the first board that has no positioned log of its own. */
/** Start a board. A Biscuit-path board can be given its wardrive command (CMD:wardrive: is 2.4 GHz only, CMD:wardrive5g: 5 GHz only). */
export const startDrive = (a: string, biscuitCmd: 'CMD:wardriveall:' | 'CMD:wardrive:' | 'CMD:wardrive5g:' = 'CMD:wardriveall:') => {
  claimBoard(a);
  if (isBiscuit(a)) { beginDrive('biscuits'); patch(a, { bcount: { wifi: 0, ble: 0, flock: 0 }, logged: 0, hist: [], rate: undefined, wantRun: true, resumes: 0, wantCmd: biscuitCmd }); }
  return sendTo(a, isBiscuit(a) ? biscuitCmd : 'scan');
};
export const stopDrive = async (a: string) => {
  releaseBoard(a);
  await sendTo(a, isBiscuit(a) ? 'CMD:stopscan:' : 'stop');
  if (isBiscuit(a)) patch(a, { run: false, wantRun: false });
  // The drive log ends when no Biscuit is running any more.
  if (getDrive() && !Object.values(state.boards).some((b) => b.kind === 'biscuit' && b.run && b.address !== a)) endDrive('biscuits');
};
export const givePasskey = (code: string | null) => call(async () => { await bridge()!.passkey(code); set({ passkeyFor: null, passkeyNumber: null }); });
/** Numeric comparison: confirm (the numbers match) or refuse. */
export const confirmPairing = (ok: boolean) => givePasskey(ok ? 'confirm' : null);

/** Boards with a live link right now. */
export const connected = (s: LinkState) => Object.values(s.boards).filter((b) => b.status === 'connected');
