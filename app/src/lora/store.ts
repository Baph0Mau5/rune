// This computer's LoRa receiver: the rune-lora@ service on the uConsole AIO v2 (desktop/lora.js).
// Phones and computers without the desktop bridge just see `supported: false`.

export type LoraNode = {
  protocol: string; id: string; name?: string; short_name?: string; node_type?: string; hardware_name?: string;
  count: number; rssi?: number; snr?: number; best_rssi?: number; first_seen?: number; last_seen?: number;
  profile?: string; best_fix?: [number, number]; position?: { latitude?: number; longitude?: number } | null;
  hops?: number; last_text?: string;
};
export type LoraStatus = {
  v: number; updated: number; state: 'idle' | 'starting' | 'capturing' | 'stopping' | 'error' | 'stopped'; error: string | null;
  board: string; region: string; mode: string; transmit: boolean;
  profile: { label?: string; frequency_hz?: number; bandwidth_hz?: number; spreading_factor?: number; protocol?: string } | null;
  plan: string[]; dwell_remaining: number | null; elapsed: number; session: string | null;
  counters: Record<string, number>;
  radio?: { chip_mode?: string; rssi_inst_dbm?: number; noise_floor_dbm?: number; rssi_peak_dbm?: number; device_errors?: string[]; rx_restarts?: number; header_errors?: number; crc_errors?: number; timeouts?: number; received?: number };
  gps: { status?: string; source?: string }; node_count: number;
  by_protocol: Record<string, number>; nodes: LoraNode[];
  messages: { time: number; protocol: string; channel: string; from: string; text: string; rssi: number | null }[];
  fileAge?: number;
};
export type LoraState = { supported: boolean; installed: boolean | null; unit: string; active: string | null; status: LoraStatus | null; busy?: boolean; error?: string };

type Bridge = { get(): Promise<LoraState | null>; run(on: boolean): Promise<boolean>; onEvent(cb: (m: LoraState) => void): () => void };
const bridge = (): Bridge | undefined => (typeof window !== 'undefined' ? (window as any).runeLora : undefined);

let state: LoraState = { supported: !!bridge(), installed: null, unit: '', active: null, status: null };
const listeners = new Set<(s: LoraState) => void>();
function set(p: Partial<LoraState>) { state = { ...state, ...p }; listeners.forEach((l) => l(state)); }

let started = false;
function start() {
  const b = bridge();
  if (!b || started) return;
  started = true;
  b.onEvent((m) => set({ ...m, supported: true }));
  b.get().then((m) => { if (m) set({ ...m, supported: true }); }).catch(() => {});
}

export const getLora = () => state;
export function subscribeLora(cb: (s: LoraState) => void) { start(); listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }

/** True while the service is up and its status file is fresh (it writes every 2 s). */
export const loraLive = (s: LoraState) => s.active === 'active' && !!s.status && s.status.state === 'capturing' && (s.status.fileAge ?? 99) < 10;

export async function runLora(on: boolean) {
  const b = bridge();
  if (!b) return;
  set({ busy: true, error: undefined });
  try { await b.run(on); } catch (e: any) { set({ error: String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') }); }
  finally { set({ busy: false }); }
}
