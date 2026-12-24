// Live access-point feed for Drive > Live: every Wi-Fi network Rune hears about one by one, newest
// first, deduplicated by BSSID. Every device streams each sighting the way a Biscuit does (Sigil
// boards get "stream on" when they connect, boards on USB always send them), plus this computer's
// own capture; Rune drops the repeats here.
export type FeedAp = { bssid: string; ssid: string; ch: number; rssi: number; auth: string; from: string; first: number; last: number; hits: number };
export type FeedState = { aps: FeedAp[]; total: number; version: number };

const MAX = 400;      // remembered for dedup and "newest" order
const SHOW = 120;     // rows on screen: the window shows about 8, nobody scrolls back hundreds live
const byBssid = new Map<string, FeedAp>();
let state: FeedState = { aps: [], total: 0, version: 0 };
const listeners = new Set<(s: FeedState) => void>();
let queued = false;

// Hundreds of APs a minute on a busy drive: rebuild the list at most once a second.
function publish() {
  if (queued) return;
  queued = true;
  setTimeout(() => {
    queued = false;
    const aps = [...byBssid.values()].sort((a, b) => b.last - a.last).slice(0, SHOW);
    if (byBssid.size > MAX * 2) for (const a of [...byBssid.values()].sort((x, y) => x.last - y.last).slice(0, byBssid.size - MAX)) byBssid.delete(a.bssid);
    state = { aps, total: state.total, version: state.version + 1 };
    listeners.forEach((l) => l(state));
  }, 1000);
}

export const getFeed = () => state;
export function subscribeFeed(cb: (s: FeedState) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }

/** One sighting of an access point. */
export function noteAp(a: { mac: string; name?: string; ch?: number; rssi?: number; auth?: string }, from: string) {
  const bssid = String(a.mac || '').toUpperCase();
  if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(bssid)) return;
  const now = Date.now();
  const prev = byBssid.get(bssid);
  if (!prev) state = { ...state, total: state.total + 1 };
  byBssid.set(bssid, {
    bssid, ssid: (a.name ?? prev?.ssid ?? '').slice(0, 40), ch: a.ch ?? prev?.ch ?? 0, rssi: a.rssi ?? prev?.rssi ?? -100,
    auth: a.auth ?? prev?.auth ?? '', from, first: prev?.first ?? now, last: now, hits: (prev?.hits ?? 0) + 1,
  });
  publish();
}
