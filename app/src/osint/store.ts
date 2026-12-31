// SIGINT data: every past wardrive's sightings (desktop/osint.js reads the master log and Rune's other
// logs), the layer toggles, and the signal search. Columns stay typed arrays: ~200k points.
export const KINDS = ['wifi', 'ble', 'subghz', 'lora', 'adsb', 'cell'] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_LABEL: Record<Kind, string> = { wifi: 'Wi-Fi', ble: 'Bluetooth', subghz: 'Sub-GHz', lora: 'LoRa', adsb: 'ADS-B', cell: 'Cells' };
export const KIND_COLOR: Record<Kind, string> = { wifi: '#C8FF2E', ble: '#00e5ff', subghz: '#ff246e', lora: '#ffb020', adsb: '#b18cff', cell: '#ff8a1f' };

export type OsintData = {
  master: string | null; loadedAt: number;
  sources: { label: string; file: string | null; rows: number }[];
  routes: [number, number][][];
  kind: Uint8Array; lat: Float64Array; lon: Float64Array; t: Float64Array; rssi: Int16Array; src: Uint16Array;
  id: string[]; name: string[]; extra: string[];
};
export type Layers = Record<Kind | 'heat' | 'routes', boolean>;
export type OsintState = {
  data: OsintData | null; loading: boolean; error?: string;
  layers: Layers;
  query: string;
  matches: number[];        // indexes of points matching the search (capped)
  matchTotal: number;
  selected: number | null;  // a point picked on the map or in the results
  counts: Record<Kind, number>;
};

const MAX_MATCHES = 500;
const files = (): { osintLoad(): Promise<OsintData> } | undefined => (typeof window !== 'undefined' ? (window as any).runeDesktop : undefined);
const zero = (): Record<Kind, number> => ({ wifi: 0, ble: 0, subghz: 0, lora: 0, adsb: 0, cell: 0 });

let state: OsintState = {
  data: null, loading: false, query: '', matches: [], matchTotal: 0, selected: null, counts: zero(),
  layers: { heat: true, routes: true, wifi: true, ble: true, subghz: true, lora: true, adsb: true, cell: true },
};
const listeners = new Set<(s: OsintState) => void>();
const set = (p: Partial<OsintState>) => { state = { ...state, ...p }; listeners.forEach((l) => l(state)); };
export const getOsint = () => state;
export function subscribeOsint(cb: (s: OsintState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }
export const osintSupported = () => !!files();

export async function loadOsint() {
  const f = files();
  if (!f || state.loading) return;
  set({ loading: true, error: undefined });
  try {
    const data = await f.osintLoad();
    const counts = zero();
    for (let i = 0; i < data.kind.length; i++) counts[KINDS[data.kind[i]]]++;
    set({ data, counts, loading: false, selected: null });
    search(state.query);
  } catch (e: any) {
    set({ loading: false, error: String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') });
  }
}

export const toggleLayer = (k: keyof Layers) => set({ layers: { ...state.layers, [k]: !state.layers[k] } });
export const select = (i: number | null) => set({ selected: i });

/** Search a signal: a MAC / BSSID (or part of one), an SSID, a Sub-GHz protocol or ID, a LoRa node name, a cell (PCI, cell ID, operator code). */
export function search(q: string) {
  const d = state.data;
  const query = q.trim();
  if (!d || !query) { set({ query: q, matches: [], matchTotal: 0 }); return; }
  const needle = query.toLowerCase();
  const macLike = /^[0-9a-f:.-]{4,}$/i.test(query);
  const hex = needle.replace(/[^0-9a-f]/g, '');
  const out: number[] = [];
  let total = 0;
  for (let i = 0; i < d.kind.length; i++) {
    if (!state.layers[KINDS[d.kind[i]]]) continue;
    const hit = (macLike && hex.length >= 4 && d.id[i].toLowerCase().replace(/[^0-9a-f]/g, '').includes(hex))
      || d.name[i].toLowerCase().includes(needle) || d.id[i].toLowerCase().includes(needle);
    if (!hit) continue;
    total++;
    if (out.length < MAX_MATCHES) out.push(i);
  }
  set({ query: q, matches: out, matchTotal: total });
}

/** Every sighting of the same signal as point i (same ID, or same name for ID-less Sub-GHz rows). */
export function sightingsOf(i: number): number[] {
  const d = state.data;
  if (!d) return [];
  const id = d.id[i], name = d.name[i], k = d.kind[i];
  const out: number[] = [];
  for (let j = 0; j < d.kind.length; j++) if (d.kind[j] === k && (id ? d.id[j] === id : d.name[j] === name)) out.push(j);
  return out;
}
