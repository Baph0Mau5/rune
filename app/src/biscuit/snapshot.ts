// Biscuit node replies, read the way Biscuit Manager 1.1.0 reads them (its NodeSnapshotProtocol and
// BiscuitDataParsers). Firmware 1.4.27 and later answer CMD:getnodesnapshot: with three kinds of line:
//   DATA:NODESNAPSHOT:<version>,<id>,<enabled>,<encrypt>,<maxActive>,<role>,<capacity>,<known>,<records>
//   DATA:NODESTATE:<id>,<index>,<saved>,<MAC>,<state>,<rssi>,<scans>,<role>,<firmware b64url>,<type>,<caps>
//   RSP:nodesnapshot:<id>,OK,<records>   or   RSP:nodesnapshot:<id>,ERROR,<reason>
// state: 0 offline (saved), 1 connected, 2 discovered (not saved). type: 0 unknown, 1 C5 (single-chip boards and
// dedicated Biscuit Nodes such as a XIAO C5), 2 Pro, 3 Ultra.
// A snapshot replaces the whole roster at once: nodes it leaves out are gone from the Manager.
import type { BiscuitNodeCfg } from '../boards/types';

const MAC = /^(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/;
const int = (s: string | undefined) => (s != null && /^-?\d+$/.test(s.trim()) ? Number(s.trim()) : NaN);
const bool = (s: string | undefined) => (s?.trim() === '1' ? true : s?.trim() === '0' ? false : undefined);

export type SnapshotHeader = BiscuitNodeCfg & { id: number; records: number };
export type SnapshotRecord = { id: number; index: number; saved: boolean; mac: string; state: 0 | 1 | 2; rssi: number; scans: number; role: number; fw: string; ntype: NodeType };
export type NodeType = 'unknown' | 'c5' | 'pro' | 'ultra';

/** The payload after "DATA:NODESNAPSHOT:", or null when it breaks one of the app's rules. */
export function parseHeader(payload: string, now = Date.now()): SnapshotHeader | null {
  const f = payload.split(',');
  if (f.length < 9) return null;
  const version = int(f[0]), id = int(f[1]), enabled = bool(f[2]), encrypt = bool(f[3]), maxActive = int(f[4]);
  const role = f[5].trim().toLowerCase(), capacity = int(f[6]), known = int(f[7]), records = int(f[8]);
  if (version !== 1 || !(id >= 0 && id <= 65535) || enabled == null || encrypt == null) return null;
  if (!(maxActive >= 1 && maxActive <= 20) || encrypt !== (maxActive <= 6)) return null;
  if (role !== 'off' && role !== 'manager' && role !== 'node') return null;
  if (!(capacity > 0) || !(known >= 0 && known <= capacity) || !(records >= known && records <= known + maxActive)) return null;
  return { id, enabled, encrypt, maxActive, role, capacity, known, records, at: now };
}

/** The payload after "DATA:NODESTATE:", or null. */
export function parseRecord(payload: string): SnapshotRecord | null {
  const f = payload.split(',');
  if (f.length < 11) return null;
  const id = int(f[0]), index = int(f[1]), saved = bool(f[2]), mac = f[3].trim().toUpperCase();
  const state = int(f[4]), rssi = int(f[5]), scans = int(f[6]), role = int(f[7]), type = int(f[9]);
  if (!(id >= 0 && id <= 65535) || !(index >= 0) || saved == null || !MAC.test(mac)) return null;
  if (state !== 0 && state !== 1 && state !== 2) return null;
  if ((saved && state === 2) || (!saved && state === 0)) return null;
  if (!(rssi >= -127 && rssi <= 20) || !(scans >= 0) || !(role >= 0 && role <= 255)) return null;
  const ntype: NodeType | null = type === 0 ? 'unknown' : type === 1 ? 'c5' : type === 2 ? 'pro' : type === 3 ? 'ultra' : null;
  if (!ntype) return null;
  return { id, index, saved, mac, state, rssi, scans, role, fw: decodeFw(f[8]), ntype };
}

/** The payload after "RSP:nodesnapshot:": which snapshot ended, and whether it worked. */
export function parseDone(payload: string): { id: number; ok: boolean; reason?: string } | null {
  const f = payload.split(',');
  const id = int(f[0]);
  if (Number.isNaN(id) || !f[1]) return null;
  const ok = f[1].trim().toUpperCase() === 'OK';
  return { id, ok, reason: ok ? undefined : (f.slice(2).join(',').trim() || 'unknown error') };
}

/** Firmware version: base64url, no padding. Empty or undecodable reads as ''. */
export function decodeFw(s: string): string {
  const t = (s ?? '').trim();
  if (!t || !/^[A-Za-z0-9_-]+$/.test(t) || t.length % 4 === 1) return '';
  try {
    const b = t.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4));
    return decodeURIComponent(Array.from(bin, (ch) => '%' + ch.charCodeAt(0).toString(16).padStart(2, '0')).join(''));
  } catch { return ''; }
}

/** The older RSP:nodeconfig: reply: "<enabled>,<network>,<encrypt>,<maxActive>,<role>|<nodes>". */
export function parseNodeConfig(payload: string, now = Date.now()): BiscuitNodeCfg | null {
  const f = payload.split('|')[0].split(',');
  const maxActive = int(f[3]);
  const role = (f[4] ?? '').trim().toLowerCase();
  if (Number.isNaN(maxActive) || (role !== 'off' && role !== 'manager' && role !== 'node')) return null;
  return { role, enabled: f[0]?.trim() === '1', encrypt: f[2]?.trim() === '1', maxActive, known: 0, capacity: 30, at: now };
}

/** The older RSP:nodelist: reply: "MAC=rssi=firmware,MAC=rssi=firmware". Empty or "OK" is no nodes. */
export function parseNodeList(payload: string): { mac: string; rssi: number; fw: string }[] {
  if (!payload || payload === 'OK') return [];
  return payload.split(',').map((e) => e.split('=')).filter((x) => x.length >= 3 && MAC.test(x[0].trim()))
    .map((x) => ({ mac: x[0].trim().toUpperCase(), rssi: int(x[1]) || 0, fw: x[2].trim() }));
}

/** DATA:NODEBAT:<MAC>:<percent>. */
export function parseNodeBat(payload: string): { mac: string; pct: number } | null {
  const i = payload.lastIndexOf(':');
  if (i <= 0) return null;
  const pct = int(payload.slice(i + 1));
  const mac = payload.slice(0, i).trim().toUpperCase();
  return MAC.test(mac) && pct >= 0 && pct <= 100 ? { mac, pct } : null;
}

/** DATA:NODEINFO:<MAC>,<state>,<rssi>,<x>,<x>,<firmware>,<kind>[,...]: a node's live status, e.g.
 * "02:00:00:10:C5:5C,Connected,0,0,0,v1.3.0,biscuit,0,0". online as Biscuit's app reads the state word. */
export function parseNodeInfo(payload: string): { mac: string; online: boolean; rssi: number; fw: string } | null {
  const f = payload.split(',');
  if (f.length < 5) return null;
  const mac = f[0].trim().toUpperCase();
  if (!MAC.test(mac)) return null;
  const st = f[1].trim().toLowerCase();
  const fw = (f[5] ?? '').trim();
  return { mac, online: ['1', 'connected', 'discovered', 'ok', 'online'].includes(st), rssi: int(f[2]) || 0, fw: fw === 'unknown' ? '' : fw };
}

/** DATA:NODEEVENT:<MAC>,<event>[,<detail>], e.g. "02:00:00:30:E4:64,rejected," (asked to join, not added). */
export function parseNodeEvent(payload: string): { mac: string; event: string; detail: string } | null {
  const f = payload.split(',');
  const mac = (f[0] ?? '').trim().toUpperCase();
  if (!MAC.test(mac) || !f[1]?.trim()) return null;
  return { mac, event: f[1].trim().toLowerCase(), detail: f.slice(2).join(',').trim() };
}
