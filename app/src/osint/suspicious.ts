// SIGINT > Suspicious: past sightings that match known surveillance gear and attack tools, the same
// signatures the boards' anti-surveillance detection uses (sigil-sense main/detect_sig.c, built from
// public facts: vendor OUI registries, flock-you, SquachWatch's DETECTIONS.md, AirGuard).
//
// Logged rows carry the MAC, the SSID or Bluetooth name and the type, not the raw advert, so what can
// be matched afterwards is: Wi-Fi MAC prefixes, SSID rules and Bluetooth name rules. Matches that need
// the advert itself (AirTags and other trackers, Remote ID, Flock's GATT UUID, Pwnagotchi beacons) only
// show on the boards' live detection.
import { OUIS } from './signatures';
import type { OsintData } from './store';

export type SusType = 'flock' | 'alpr' | 'axon' | 'raven' | 'glasses' | 'drone' | 'camera' | 'ring' | 'skimmer' | 'flipper' | 'pineapple';
export const SUS: Record<SusType, { label: string; group: 'surveillance' | 'attack' | 'home' }> = {
  flock: { label: 'Flock / ALPR', group: 'surveillance' },
  alpr: { label: 'ALPR / police radio', group: 'surveillance' },
  axon: { label: 'Body camera', group: 'surveillance' },
  raven: { label: 'ShotSpotter / Raven', group: 'surveillance' },
  glasses: { label: 'Camera glasses', group: 'surveillance' },
  drone: { label: 'Drone', group: 'surveillance' },
  camera: { label: 'Security camera', group: 'home' },
  ring: { label: 'Ring / doorbell', group: 'home' },
  skimmer: { label: 'Possible skimmer', group: 'attack' },
  flipper: { label: 'Flipper Zero', group: 'attack' },
  pineapple: { label: 'Pineapple / deauther', group: 'attack' },
};
export const SUS_COLOR: Record<'surveillance' | 'attack' | 'home', string> = { surveillance: '#ff246e', attack: '#ffb020', home: '#7f8aa3' };

export type SusHit = { type: SusType; conf: 'low' | 'med' | 'high'; vendor: string; why: string };

const ouiMap = new Map(OUIS.map(([p, type, conf, vendor]) => [p, { type: type as SusType, conf: conf as SusHit['conf'], vendor }]));
const pre = (s: string, p: string) => s.toLowerCase().startsWith(p.toLowerCase());
const has = (s: string, p: string) => s.toLowerCase().includes(p.toLowerCase());

export function matchWifi(mac: string, ssid: string): SusHit | null {
  const s = ssid || '';
  if (s.toLowerCase() === 'flock' || pre(s, 'flock-') || pre(s, 'Flock Camera')) return { type: 'flock', conf: 'high', vendor: 'Flock Safety', why: 'SSID' };
  if (pre(s, 'AB2-') || pre(s, 'AB3-') || pre(s, 'AB4-') || pre(s, 'AXON-')) return { type: 'axon', conf: 'high', vendor: 'Axon body cam', why: 'SSID' };
  if (pre(s, 'Pineapple_')) return { type: 'pineapple', conf: 'med', vendor: 'WiFi Pineapple', why: 'SSID' };
  if (pre(s, 'pwned')) return { type: 'pineapple', conf: 'med', vendor: 'ESP deauther', why: 'SSID' };
  const o = ouiMap.get(mac.slice(0, 8).toUpperCase());
  if (o) return { ...o, why: `OUI ${mac.slice(0, 8).toUpperCase()}` };
  return null;
}

const SKIM = new Set(['hc-03', 'hc-05', 'hc-06', 'rn42', 'bt04-a']);
export function matchBle(name: string): SusHit | null {
  const n = name || '';
  if (!n) return null;
  if (SKIM.has(n.toLowerCase())) return { type: 'skimmer', conf: 'med', vendor: 'BT serial module', why: 'NAME' };
  if (/^(flock_setup|fs ext battery)$/i.test(n) || pre(n, 'Flock') || has(n, 'Pigvision') || /^FS-[0-9A-F]{4,12}$/i.test(n)) return { type: 'flock', conf: 'med', vendor: 'Flock Safety', why: 'NAME' };
  if (pre(n, 'Axon') || has(n, 'BodyWorn')) return { type: 'axon', conf: 'med', vendor: 'Axon', why: 'NAME' };
  if (has(n, 'Flipper')) return { type: 'flipper', conf: 'med', vendor: 'Flipper Zero', why: 'NAME' };
  return null;
}

/** One suspicious device across every past sighting of it. */
export type SusDevice = { key: string; kind: 'wifi' | 'ble'; id: string; name: string; hit: SusHit; idx: number[]; best: number; first: number; last: number };

let cacheFor: OsintData | null = null;
let cached: SusDevice[] = [];
/** Every suspicious device in the SIGINT data (worked out once per load). */
export function suspicious(d: OsintData | null): SusDevice[] {
  if (!d) return [];
  if (d === cacheFor) return cached;
  const by = new Map<string, SusDevice>();
  for (let i = 0; i < d.kind.length; i++) {
    const k = d.kind[i];
    if (k > 1) continue; // Wi-Fi 0, Bluetooth 1
    const h = k === 0 ? matchWifi(d.id[i], d.name[i]) : matchBle(d.name[i]);
    if (!h) continue;
    const kind = k === 0 ? 'wifi' : 'ble';
    const key = `${kind}|${d.id[i]}`;
    let s = by.get(key);
    if (!s) { s = { key, kind, id: d.id[i], name: d.name[i], hit: h, idx: [], best: i, first: d.t[i] || Infinity, last: d.t[i] || 0 }; by.set(key, s); }
    s.idx.push(i);
    if (d.rssi[i] > d.rssi[s.best]) s.best = i;
    if (d.t[i]) { s.first = Math.min(s.first, d.t[i]); s.last = Math.max(s.last, d.t[i]); }
    if (!s.name && d.name[i]) s.name = d.name[i];
  }
  cached = [...by.values()].sort((a, b) => b.last - a.last);
  cacheFor = d;
  return cached;
}

/** The suspicious match for one SIGINT point, if any. */
export function suspiciousAt(d: OsintData, i: number): SusHit | null {
  return d.kind[i] === 0 ? matchWifi(d.id[i], d.name[i]) : d.kind[i] === 1 ? matchBle(d.name[i]) : null;
}
