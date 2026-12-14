// Client for the sigil-api daemon running on the wardriver.
import { getSecret, setSecret } from './storage';

export type Conn = { host: string; key: string };

let cached: Conn | null = null;

export async function loadConn(): Promise<Conn> {
  if (cached) return cached;
  const raw = await getSecret('sigil.conn');
  if (raw) { cached = JSON.parse(raw); return cached!; }
  // Desktop with the local stack installed (uconsole/install-kismet.sh): use it until one is saved.
  const local = typeof window !== 'undefined' ? await (window as any).runeRadios?.localSigil?.().catch(() => null) : null;
  cached = local ?? { host: '10.7.7.7', key: '' };
  return cached!;
}

export async function saveConn(c: Conn) {
  cached = { host: c.host.trim(), key: c.key.trim() };
  await setSecret('sigil.conn', JSON.stringify(cached));
}

const base = (c: Conn) => (c.host.includes('://') ? c.host : `http://${c.host}`).replace(/\/$/, '');
export const urlFor = (c: Conn, path: string) => base(c) + path;
export const logUrl = (c: Conn, path: string) => urlFor(c, `/api/logs/${path.split('/').map(encodeURIComponent).join('/')}`);
export const authHeader = (c: Conn) => ({ Authorization: `Bearer ${c.key}` });

export class ApiError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}

export async function api<T = any>(path: string, opts: { method?: string; json?: unknown; timeoutMs?: number } = {}): Promise<T> {
  const c = await loadConn();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 8000);
  try {
    const r = await fetch(urlFor(c, path), {
      method: opts.method ?? (opts.json !== undefined ? 'POST' : 'GET'),
      headers: { ...authHeader(c), ...(opts.json !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined,
      signal: ctl.signal,
    });
    if (!r.ok) throw new ApiError(r.status, (await r.text()) || `HTTP ${r.status}`);
    return (await r.json()) as T;
  } catch (e: any) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(0, e?.name === 'AbortError' ? 'Wardriver not reachable (timeout)' : String(e?.message ?? e));
  } finally {
    clearTimeout(timer);
  }
}

export const post = <T = any>(path: string, json: unknown = {}) => api<T>(path, { json });

/** Live status stream; reconnects forever until the returned function is called. */
export function subscribeStatus(onStatus: (s: Status) => void, onConn: (up: boolean) => void): () => void {
  let ws: WebSocket | null = null;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout>;
  const open = async () => {
    const c = await loadConn();
    const wsUrl = urlFor(c, `/api/ws?key=${encodeURIComponent(c.key)}`).replace(/^http/, 'ws');
    ws = new WebSocket(wsUrl);
    ws.onopen = () => onConn(true);
    ws.onmessage = (e) => onStatus(JSON.parse(e.data));
    ws.onclose = () => { onConn(false); if (!stopped) retry = setTimeout(open, 3000); };
    ws.onerror = () => ws?.close();
  };
  open();
  return () => { stopped = true; clearTimeout(retry); ws?.close(); };
}

// ---- response shapes (see sigil_api.py) ----
export type Source = { uuid: string; name: string; iface: string; type: string; running: boolean; packets: number; channel: string; hopping: boolean; error: string | null };
export type Status = {
  time: number;
  gps: { fix: number; lat: number; lon: number; alt: number | null; speed: number | null } | null;
  sweep: { running: boolean; file: string | null; params: { device: string; lo_mhz: number; hi_mhz: number; bin_hz: number } | null; error: string | null; bytes: number };
  storage: 'persistent' | 'ram' | 'unknown';
  control_iface: string | null;
  disk: { free: number; total: number } | null;
  wifi_hw: { iface: string; driver: string; usb: boolean }[];
  kismet: { ok: boolean; devices?: number; uptime?: number; error?: string };
  sources: Source[];
  phys: { phy: string; devices: number; packets: number }[];
  companions: Companions | null;
};
export type CompanionDev = {
  id: string; kind: string; transport?: string; name?: string; connected?: boolean; error?: string | null;
  firmware?: string; chip?: string; band?: string; gps?: boolean; hardware?: string; mode?: string;
  wifi?: number; ble?: number; last?: string;
};
export type Companions = {
  time: number; devices: CompanionDev[]; unique: number; total: number; csv: string | null;
  fix: { lat: number; lon: number; fix: number; age: number } | null;
};
export type Device = { mac: string; name?: string; phy: string; type: string; manuf?: string; channel?: string; freq?: number; crypt?: number; first?: number; last: number; packets?: number; signal?: number; max_signal?: number; loc?: [number, number] };
export type LogFile = { path: string; size: number; mtime: number };
export type Spectrum = { freqs: number[]; power: number[] };
