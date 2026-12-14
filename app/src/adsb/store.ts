// ADS-B from this computer's SDRs (desktop/adsb.js runs dump1090-fa per SDR and merges them).
export type Aircraft = {
  hex: string; flight: string; reg: string; type: string; typeDesc: string; category: string; categoryText: string;
  lat: number | null; lon: number | null; posAt: number; alt: number | 'ground' | null; gs: number | null; track: number | null;
  vrate: number | null; squawk: string; rssi: number | null; seenAt: number; firstAt: number; source: string; sources: string[]; emergency: string;
};
export type AdsbDecoder = { kind: string; name: string; state: string; error: string | null; startedAt?: number; messages?: number; count?: number };
export type AdsbStatus = {
  installed: boolean; installCmd?: string; db: boolean; present: { kind: string; name: string }[]; decoders: AdsbDecoder[];
  running: boolean; logged: number; file: string | null; master: string | null; writeError?: string;
};
export type UploadResult = { at: number; ok: boolean; text: string; sent?: number; credited?: number };
export type UploadState = { busy: boolean; last: Record<string, UploadResult>; pending: Record<string, number>; sightings: number };
export type AdsbState = { status: AdsbStatus | null; aircraft: Aircraft[]; busy: boolean; error?: string; upload: UploadState | null };

type Bridge = { run(on: boolean): Promise<AdsbStatus>; status(): Promise<{ status: AdsbStatus; aircraft: Aircraft[] }>; upload(): Promise<UploadState>; uploadState(): Promise<UploadState>; onEvent(cb: (m: any) => void): () => void };
const bridge = (): Bridge | undefined => (typeof window !== 'undefined' ? (window as any).runeAdsb : undefined);

let state: AdsbState = { status: null, aircraft: [], busy: false, upload: null };
const listeners = new Set<(s: AdsbState) => void>();
const set = (p: Partial<AdsbState>) => { state = { ...state, ...p }; listeners.forEach((l) => l(state)); };
export const getAdsb = () => state;
export const adsbSupported = () => !!bridge();
export function subscribeAdsb(cb: (s: AdsbState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }

let started = false;
export function startAdsbFeed() {
  const b = bridge();
  if (!b || started) return;
  started = true;
  b.onEvent((m) => { if (m?.t === 'adsb') set({ status: m.status, aircraft: sortAircraft(m.aircraft ?? []) }); else if (m?.t === 'adsbup') set({ upload: m.state }); });
  b.uploadState().then((u) => set({ upload: u })).catch(() => {});
  b.status().then((r) => set({ status: r.status, aircraft: sortAircraft(r.aircraft ?? []) })).catch(() => {});
}
const sortAircraft = (a: Aircraft[]) => [...a].sort((x, y) => y.seenAt - x.seenAt);

export async function runAdsb(on: boolean) {
  const b = bridge();
  if (!b) return;
  set({ busy: true, error: undefined });
  try { set({ status: await b.run(on) }); } catch (e: any) { set({ error: String(e?.message ?? e) }); } finally { set({ busy: false }); }
}

/** Send what WDGWars, WarDrift and ADS-B endpoints still lack (desktop/adsb-upload.js). */
export async function uploadAdsb() {
  const b = bridge();
  if (!b) return;
  try { set({ upload: await b.upload() }); } catch (e: any) { set({ error: String(e?.message ?? e) }); }
}

/** Positioned within the last minute: drawn on the map. */
export const onMap = (a: Aircraft, now = Date.now()) => a.lat != null && a.lon != null && now - a.posAt < 60000;
export const altText = (a: Aircraft) => (a.alt === 'ground' ? 'ground' : a.alt == null ? '—' : `${a.alt.toLocaleString()} ft`);
export const typeText = (a: Aircraft) => [a.type, a.typeDesc || a.categoryText].filter(Boolean).join(' · ') || a.categoryText || 'type unknown';
export const label = (a: Aircraft) => a.flight || a.reg || a.hex;
