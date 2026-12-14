// SIGINT > Trends: patterns across past drives that are easy to miss, worked out from the SIGINT
// points (osint/store.ts) once per load:
//   moving   devices that moved with you during a drive (seen across several places, km apart): a
//            tracker, a car next to you, or your own phone and headphones (mark those as yours)
//   groups   devices that moved together, drive after drive
//   hotspots access points seen at places far apart (an AP should not move: a car, bus or phone hotspot)
//   regulars devices seen on many drives, away from your base
//   surveil  surveillance gear (osint/suspicious.ts) seen on more than one drive
//   fresh    strong new signals at your base in the latest drive
// A drive is a run of sightings with no gap over 45 min. A place is a cell of about 500 m. Your base is
// the places most drives start or pass through. Bluetooth addresses mostly rotate every few minutes,
// so a named Bluetooth device is also followed by its name across addresses.
import type { OsintData } from './store';
import { SUS, suspicious } from './suspicious';

export type TrendKind = 'moving' | 'mine' | 'groups' | 'hotspots' | 'regulars' | 'surveil' | 'fresh';
export type Item = {
  key: string; kind: 'wifi' | 'ble'; id: string; name: string; byName: boolean; macs: number;
  idx: number[]; best: number; drives: number; first: number; last: number;
  km: number;          // the furthest it went with you in one drive, or how far apart its places are
  minutes: number;     // how long it stayed with you in that drive
  withDrives: number;  // drives it moved with you
  why: string;
};
export type Group = { key: string; items: Item[]; drives: number; idx: number[]; best: number; last: number; why: string };
export type Trends = {
  drives: number; base: [number, number] | null; at: number;
  moving: Item[]; groups: Group[]; hotspots: Item[]; regulars: Item[]; surveil: Item[]; fresh: Item[];
};

const GAP_MS = 45 * 60e3;
const CELL = 0.005;                 // degrees, about 500 m
// Moving: spread well past radio range. Wi-Fi carries further than Bluetooth, so it needs more: a
// roadside AP heard along a few km of road is not moving.
const MOVE_KM = { wifi: 3.5, ble: 1.5 }, MOVE_CELLS = 3, MOVE_MIN = 3;
const HOT_KM = 3;
// Groups: sightings are sparse, so "together" is the same 10-minute window of a drive both moved in.
const WIN_MS = 10 * 60e3;
const R = 6371, RAD = Math.PI / 180;
const km = (a: number, b: number, c: number, d: number) => {
  const x = (d - b) * RAD * Math.cos(((a + c) / 2) * RAD), y = (c - a) * RAD;
  return Math.sqrt(x * x + y * y) * R;
};
// Fixes that are not real positions: 0,0 and the San Francisco default some GPS code falls back to.
const bogus = (lat: number, lon: number) => (Math.abs(lat) < 0.01 && Math.abs(lon) < 0.01) || (Math.abs(lat - 37.7749) < 1e-4 && Math.abs(lon + 122.4194) < 1e-4);
const badId = (id: string) => !id || /^(00[:-]?){5}00$/i.test(id) || /^(ff[:-]?){5}ff$/i.test(id);
// Names too generic to follow across addresses.
const generic = (n: string) => n.length < 4 || /^(net|ble|bt|le|tv|unknown|n\/a|null|\d+)$/i.test(n);

type Acc = { rows: number[] };
// A cell key: (lat cell + 20000) * 1e5 + lon cell, both non-negative. cellPos gives its corner.
const cellKey = (lat: number, lon: number) => (Math.floor(lat / CELL) + 20000) * 1e5 + Math.floor((lon + 180) / CELL);
const cellPos = (k: number): [number, number] => [(Math.floor(k / 1e5) - 20000) * CELL, (k % 1e5) * CELL - 180];

/** Spread (km) of a set of cell keys, and the number of cells. */
function spread(cells: Set<number>) {
  const c = [...cells].slice(0, 80).map(cellPos);
  let s = 0;
  for (let a = 0; a < c.length; a++) for (let b = a + 1; b < c.length; b++) s = Math.max(s, km(c[a][0], c[a][1], c[b][0], c[b][1]));
  return s;
}

let cacheFor: OsintData | null = null, cacheMine = '', cached: Trends | null = null;

export function trends(d: OsintData | null, mine: Set<string>): Trends | null {
  if (!d) return null;
  const mk = [...mine].sort().join(',');
  if (d === cacheFor && mk === cacheMine && cached) return cached;
  const n = d.kind.length;

  // Drives: sort by time, a gap over GAP_MS starts the next one.
  const ord = new Uint32Array(n); for (let i = 0; i < n; i++) ord[i] = i;
  ord.sort((a, b) => d.t[a] - d.t[b]);
  const drive = new Int32Array(n), cell = new Float64Array(n);
  let dv = 0;
  for (let k = 0; k < n; k++) { if (k && d.t[ord[k]] - d.t[ord[k - 1]] > GAP_MS) dv++; drive[ord[k]] = dv; }
  const drives = n ? dv + 1 : 0;
  for (let i = 0; i < n; i++) cell[i] = bogus(d.lat[i], d.lon[i]) ? -1 : cellKey(d.lat[i], d.lon[i]);

  // Base: the places in the most drives (at least 3, and a third of them).
  const cellDrives = new Map<number, Set<number>>();
  for (let i = 0; i < n; i++) { if (cell[i] < 0) continue; let s = cellDrives.get(cell[i]); if (!s) cellDrives.set(cell[i], (s = new Set())); s.add(drive[i]); }
  const baseCells = new Set<number>();
  let base: [number, number] | null = null, baseBest = 0;
  for (const [c, s] of cellDrives) {
    if (s.size >= Math.max(3, drives / 3)) baseCells.add(c);
    if (s.size > baseBest) { baseBest = s.size; const p = cellPos(c); base = [p[0] + CELL / 2, p[1] + CELL / 2]; }
  }
  if (!baseCells.size) base = null;

  // Every device (Wi-Fi and Bluetooth by address; named Bluetooth also by name).
  const by = new Map<string, Acc>();
  const add = (key: string, i: number) => { let a = by.get(key); if (!a) by.set(key, (a = { rows: [] })); a.rows.push(i); };
  for (let i = 0; i < n; i++) {
    const k = d.kind[i];
    if (k > 1 || badId(d.id[i])) continue;
    add(`${k === 0 ? 'wifi' : 'ble'}|${d.id[i]}`, i);
    if (k === 1 && d.name[i] && !generic(d.name[i])) add(`name|${d.name[i]}`, i);
  }

  const items: Item[] = [];
  const visits = new Map<string, Set<string>>(); // key -> 10-minute windows it moved with you in, for groups
  for (const [key, a] of by) {
    const rows = a.rows;
    const byName = key.startsWith('name|');
    const macSet = byName ? new Set(rows.map((i) => d.id[i])) : null;
    // A name on one address is the same as the address entry.
    if (byName && macSet!.size < 2) continue;
    const dset = new Set<number>();
    let best = rows[0], first = Infinity, last = 0;
    for (const i of rows) { dset.add(drive[i]); if (d.rssi[i] > d.rssi[best]) best = i; first = Math.min(first, d.t[i]); last = Math.max(last, d.t[i]); }
    if (rows.length < 2 && !mine.has(key)) continue;
    // Moving with you: per drive, how many places, how far apart, for how long.
    let withDrives = 0, mKm = 0, mMin = 0;
    const perDrive = new Map<number, number[]>();
    for (const i of rows) { let r = perDrive.get(drive[i]); if (!r) perDrive.set(drive[i], (r = [])); r.push(i); }
    const vis = new Set<string>();
    const moveKm = key.startsWith('wifi|') ? MOVE_KM.wifi : MOVE_KM.ble;
    for (const [dr, r] of perDrive) {
      if (r.length < MOVE_CELLS) continue;
      const cs = new Set<number>(); let t0 = Infinity, t1 = 0;
      for (const i of r) { if (cell[i] >= 0) cs.add(cell[i]); t0 = Math.min(t0, d.t[i]); t1 = Math.max(t1, d.t[i]); }
      if (cs.size < MOVE_CELLS) continue;
      const s = spread(cs), mins = (t1 - t0) / 60e3;
      if (s < moveKm || mins < MOVE_MIN) continue;
      withDrives++;
      if (s > mKm) { mKm = s; mMin = mins; }
      for (const i of r) vis.add(String(Math.floor(d.t[i] / WIN_MS)));
    }
    // Places far apart for an access point that never moved with you: a hotspot on the move.
    let apart = 0;
    if (!byName && key.startsWith('wifi|') && withDrives === 0 && dset.size >= 2) {
      const cs = new Set<number>(); for (const i of rows) if (cell[i] >= 0) cs.add(cell[i]);
      if (cs.size >= 2) apart = spread(cs);
    }
    const kind = key.startsWith('wifi|') ? 'wifi' : 'ble';
    const it: Item = {
      key, kind, id: byName ? `${macSet!.size} addresses` : key.slice(key.indexOf('|') + 1), name: byName ? key.slice(5) : d.name[best] || d.name[rows[0]] || '',
      byName, macs: macSet?.size ?? 1, idx: rows, best, drives: dset.size, first, last, km: withDrives ? mKm : apart, minutes: mMin, withDrives, why: '',
    };
    if (!it.name) for (const i of rows) if (d.name[i]) { it.name = d.name[i]; break; }
    items.push(it);
    if (withDrives && (!byName || withDrives >= 2)) visits.set(key, vis);
  }

  const recent = (a: Item, b: Item) => b.last - a.last;
  const plural = (x: number, w: string) => `${x} ${w}${x === 1 ? '' : 's'}`;
  const dist = (x: number) => (x >= 10 ? x.toFixed(0) : x.toFixed(1));

  // Moving with you, and yours. A name entry only counts when it moved with you on 2+ drives
  // (a common speaker model would otherwise be everyone's).
  const moving: Item[] = [];
  for (const it of items) {
    if (!it.withDrives) continue;
    if (it.byName && it.withDrives < 2) continue;
    it.why = `with you for ${dist(it.km)} km${it.minutes ? ` over ${Math.round(it.minutes)} min` : ''}${it.withDrives > 1 ? ` · on ${it.withDrives} of ${drives} drives` : ''}${it.byName ? ` · ${it.macs} rotating addresses` : ''}`;
    moving.push(it);
  }
  moving.sort((a, b) => b.withDrives - a.withDrives || b.km - a.km || recent(a, b));

  // Groups: devices that moved with you in mostly the same 10-minute windows. Union-find over pairs.
  const keys = [...visits.keys()];
  const inv = new Map<string, number[]>();
  keys.forEach((k, ki) => { for (const v of visits.get(k)!) { let l = inv.get(v); if (!l) inv.set(v, (l = [])); l.push(ki); } });
  const shared = new Map<number, number>();
  for (const l of inv.values()) {
    if (l.length < 2 || l.length > 60) continue; // a place everyone passes through says nothing
    for (let a = 0; a < l.length; a++) for (let b = a + 1; b < l.length; b++) { const p = l[a] * 1e6 + l[b]; shared.set(p, (shared.get(p) ?? 0) + 1); }
  }
  const parent = keys.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  for (const [p, c] of shared) {
    const a = Math.floor(p / 1e6), b = p % 1e6;
    const va = visits.get(keys[a])!.size, vb = visits.get(keys[b])!.size;
    if (c >= 3 && c / Math.min(va, vb) >= 0.4) parent[find(a)] = find(b);
  }
  const itemOf = new Map(items.map((x) => [x.key, x]));
  const gm = new Map<number, Item[]>();
  keys.forEach((k, i) => { const r = find(i); let l = gm.get(r); if (!l) gm.set(r, (l = [])); l.push(itemOf.get(k)!); });
  const groups: Group[] = [];
  for (const l of gm.values()) {
    if (l.length < 2) continue;
    l.sort((a, b) => b.withDrives - a.withDrives || b.idx.length - a.idx.length);
    const ds = new Set<number>(); for (const x of l) for (const i of x.idx) ds.add(drive[i]);
    const idx = l.flatMap((x) => x.idx).slice(0, 5000);
    const best = l[0].best;
    const yours = l.filter((x) => mine.has(x.key)).length;
    groups.push({ key: l.map((x) => x.key).join(','), items: l, drives: Math.max(...l.map((x) => x.withDrives)), idx, best, last: Math.max(...l.map((x) => x.last)),
      why: `${plural(l.length, 'device')} moved together on ${plural(Math.max(...l.map((x) => x.withDrives)), 'drive')}${yours ? ` · ${yours} of them yours` : ''}` });
  }
  groups.sort((a, b) => b.drives - a.drives || b.items.length - a.items.length || b.last - a.last);

  // Hotspots on the move.
  const hotspots = items.filter((x) => !x.byName && x.kind === 'wifi' && !x.withDrives && x.km >= HOT_KM)
    .map((x) => ({ ...x, why: `the same access point at places ${dist(x.km)} km apart · ${plural(x.drives, 'drive')}` }))
    .sort((a, b) => b.drives - a.drives || b.km - a.km);

  // Regulars away from base: on 3+ drives, mostly outside your base places.
  const regulars = items.filter((x) => {
    if (x.byName || x.withDrives || x.drives < Math.max(4, Math.round(drives * 0.2))) return false;
    let away = 0; for (const i of x.idx) if (cell[i] >= 0 && !baseCells.has(cell[i])) away++;
    return away / x.idx.length > 0.6;
  }).map((x) => ({ ...x, why: `on ${x.drives} of ${drives} drives, away from your base` })).sort((a, b) => b.drives - a.drives || recent(a, b));

  // Surveillance gear on more than one drive.
  const surveil: Item[] = [];
  for (const s of suspicious(d)) {
    if (SUS[s.hit.type].group === 'home') continue;
    const ds = new Set(s.idx.map((i) => drive[i]));
    if (ds.size < 2) continue;
    surveil.push({ key: s.key, kind: s.kind, id: s.id, name: s.name, byName: false, macs: 1, idx: s.idx, best: s.best, drives: ds.size, first: s.first, last: s.last,
      km: 0, minutes: 0, withDrives: 0, why: `${SUS[s.hit.type].label} · ${s.hit.vendor} · on ${ds.size} drives` });
  }
  surveil.sort((a, b) => b.drives - a.drives || recent(a, b));

  // New at your base in the latest drive that passed it: strong, never heard before.
  const fresh: Item[] = [];
  if (baseCells.size) {
    let lastBase = -1;
    for (let i = 0; i < n; i++) if (baseCells.has(cell[i])) lastBase = Math.max(lastBase, drive[i]);
    for (const x of items) {
      if (x.byName || x.drives !== 1 || drive[x.idx[0]] !== lastBase || d.rssi[x.best] < -65) continue;
      if (!x.idx.some((i) => baseCells.has(cell[i]))) continue;
      fresh.push({ ...x, why: `first heard on the latest drive, ${d.rssi[x.best]} dBm at your base` });
    }
    fresh.sort((a, b) => d.rssi[b.best] - d.rssi[a.best]);
  }

  cached = { drives, base, at: Date.now(), moving, groups, hotspots, regulars, surveil, fresh };
  cacheFor = d; cacheMine = mk;
  return cached;
}
