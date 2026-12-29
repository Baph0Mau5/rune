// The Grimoire Seal's model, ported from the UMBRAVOX T-Display coordinator (seal_present.h, seal_render.h) so the
// seal draws the same: power from live nodes and activity, the flicker while nodes are missing, the final form at
// twelve live, ring speeds, sparks, embers, the twelve sigil slots and which connected board is the core
// (pure: no imports, so node can test it).

export const LIVE_MS = 75_000;          // a node is live if heard this recently (seal only)
export const MAX_NODES = 12;
export const FINAL_HOLD_MS = 5000;      // the final form lingers this long after dropping below twelve live
export const FIN_RAMP_MS = 1500;        // the outer ring fades to ember and speeds up over this long
export const TRACE_MS = 3500;           // one lap of the heptagram trace
export const FLICKER_SPAN_MIN_MS = 60;
export const FLICKER_SPAN_VAR_MS = 140;
export const DIM = 0.25;                // opacity of the inner works while dim
export const SPARK_PERIOD_MS = 1000;
export const SPARK_MS = 500;            // a spark crosses its sigil line in this long
export const SPARK_FLASH_MS = 90;       // the arrival flash
export const EMBER_N = 48;

/** Sigil centres in seal units (outer ring r 80): the coordinator's kSigX/kSigY less its centre (160, 85).
 *  Outer pairs first (left, right), then the inner column. */
export const SLOTS: [number, number][] = [
  [-143, -63], [143, -63], [-143, 0], [143, 0], [-143, 63], [143, 63],
  [-100, -47], [100, -47], [-112, 0], [112, 0], [-100, 47], [100, 47],
];

/** Rune for each slot: even runes for slots 0-6, odd ones after, so all twelve differ. */
export function sigilGlyph(k: number): number {
  return k < 7 ? k * 2 : (k - 7) * 2 + 1;
}

const fin = (x: number) => (Number.isFinite(x) ? x : 0);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** 0..1: up to 2/3 from the live node count, up to 1/3 from activity. */
export function power(liveN: number, activity: number): number {
  return clamp(clamp(fin(liveN), 0, MAX_NODES) / MAX_NODES * 2 / 3 + clamp(fin(activity), 0, 1) / 3, 0, 1);
}

/** Power in eighths, so CSS animations are not restarted on every small change. */
export function stepPower(p: number): number {
  return Math.round(p * 8) / 8;
}

/** Chance a flicker span is dim: 0.86 with none live, then 5% per missing node, 0 at twelve. */
export function flickerOdds(liveN: number): number {
  if (liveN >= MAX_NODES) return 0;
  if (liveN <= 0) return 860 / 1000;
  return (MAX_NODES - liveN) * 50 / 1000;
}

/** One flicker span from two uniform rolls in 0..1. */
export function flickerRoll(liveN: number, r1: number, r2: number): { dim: boolean; ms: number } {
  return { dim: r1 < flickerOdds(liveN), ms: FLICKER_SPAN_MIN_MS + Math.floor(r2 * FLICKER_SPAN_VAR_MS) };
}

/** The steady level that stands in for the flicker under calm or reduced motion: its average brightness. */
export function calmLevel(liveN: number): number {
  return 1 - (1 - DIM) * flickerOdds(liveN);
}

export type FinalState = { on: boolean; belowSince: number | null };
export const FINAL0: FinalState = { on: false, belowSince: null };

/** The final form: on at twelve live; after a drop it holds FINAL_HOLD_MS from that drop, then ends. */
export function finalStep(prev: FinalState, liveN: number, now: number): FinalState {
  if (liveN >= MAX_NODES) return { on: true, belowSince: null };
  if (!prev.on) return FINAL0;
  if (prev.belowSince === null) return { on: true, belowSince: now };
  if (now - prev.belowSince >= FINAL_HOLD_MS) return FINAL0;
  return prev;
}

/** Playback-rate multipliers on the rings' base turns (outer 180 s, inner 240 s). Without a core, today's speeds
 *  (p is the activity); with one, 1x..5x with power and the outer ring 3x more in the final form. */
export function ringRates(core: boolean, p: number, final: boolean): { outer: number; inner: number } {
  if (!core) return { outer: 180 / (180 - p * 90), inner: 240 / (240 - p * 120) };
  const inner = 1 + 4 * p;
  return { outer: inner * (final ? 3 : 1), inner };
}

export type Spark = { slot: number; delayMs: number };

/** Sparks for one SPARK_PERIOD_MS cycle: up to 10 at full power, shared round the live slots, evenly spread. */
export function sparkPlan(p: number, liveSlots: number[]): Spark[] {
  const n = liveSlots.length;
  const count = n ? Math.round(p * 10) : 0;
  const out: Spark[] = [];
  for (let i = 0; i < count; i++) out.push({ slot: liveSlots[i % n], delayMs: 0 - Math.round(i * SPARK_PERIOD_MS / count) });
  return out;
}

export type EmberSpec = { x: number; y: number; size: 1 | 2 | 3; lifeMs: number; rise: number; delayMs: number };

/** Embers below the seal: up to EMBER_N; about 1 in 4 big (size 2 or 3), slower and longer lived. Coordinates in
 *  seal units about the centre (the coordinator's spawn box 100..220 x 110..130 about (160, 85)); rise in units
 *  over a life. Negative delays start each one part way through its life. */
export function emberPlan(p: number, rand: () => number): EmberSpec[] {
  const count = Math.round(clamp(fin(p), 0, 1) * EMBER_N);
  const out: EmberSpec[] = [];
  for (let i = 0; i < count; i++) {
    const x = -60 + rand() * 120;
    const y = 25 + rand() * 20;
    const big = rand() < 0.25;
    const size: 1 | 2 | 3 = big ? (rand() < 0.5 ? 2 : 3) : 1;
    const lifeMs = big ? 3000 : 2000;
    const rise = big ? 21 : 24;   // 7 units/s for 3 s; 12 units/s for 2 s
    out.push({ x, y, size, lifeMs, rise, delayMs: 0 - Math.floor(rand() * lifeMs) });
  }
  return out;
}

type CNode = { id: string; rx: number; lastAt: number; via?: string };
type CCoord = { id: string; nodes: number; rx: number; lastAt: number };
export type CoreNode = { key: string; live: boolean; flareAt: number; rx: number };

/** A core's nodes as sigils: sorted by id (as the UMBRAVOX tab lists them), at most twelve. A node behind a
 *  coordinator has no record count of its own (the handheld does not know it), so it takes an even share of what
 *  its coordinator delivered: its seal slot warms with the coordinator's work instead of sitting cold. */
export function coreNodes(cnodes: Record<string, CNode> | undefined, now: number, ccoords?: Record<string, CCoord>): CoreNode[] {
  const rxOf = (n: CNode) => {
    const c = n.via ? ccoords?.[n.via] : undefined;
    return c ? c.rx / Math.max(1, c.nodes) : n.rx;
  };
  return Object.values(cnodes ?? {})
    .sort((a, b) => a.id.localeCompare(b.id))
    .slice(0, MAX_NODES)
    .map((n) => ({ key: n.id, live: now - n.lastAt < LIVE_MS, flareAt: n.lastAt, rx: rxOf(n) }));
}

/** How strongly the background seal shows: faint behind most pages (16% at rest, 28% with the nodes running hot),
 *  stronger behind the drive pages, where it is the backdrop to the drive itself (60% to 90%). */
export function sealOpacity(fire: number, strong: boolean): number {
  const f = clamp(fire, 0, 1);
  return strong ? 0.6 + f * 0.3 : 0.16 + f * 0.12;
}

export type CoreBoard = {
  address: string; status: string; name?: string; kind?: string; info?: { fw?: string }; cluster?: { role: string };
  cnodes?: Record<string, CNode>; ccoords?: Record<string, CCoord>; rate?: { wifi: number; ble: number }; run?: boolean;
};

/** The connected UMBRAVOX core (lowest address if several), its nodes and how many are live; null if none.
 *  An UMBRAVOX board is a Sigil board (not a biscuit) reporting fw "umbravox/..." or named "UMBRAVOX-...". */
export function coreOf<B extends CoreBoard>(boards: B[], now: number): { board: B; nodes: CoreNode[]; liveN: number } | null {
  const cores = boards
    .filter((b) => b.status === 'connected' && b.cluster?.role === 'core' && b.kind !== 'biscuit'
      && (String(b.info?.fw ?? '').startsWith('umbravox/') || /^UMBRAVOX-/.test(b.name ?? '')))
    .sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0));
  if (!cores.length) return null;
  const nodes = coreNodes(cores[0].cnodes, now, cores[0].ccoords);
  return { board: cores[0], nodes, liveN: nodes.filter((n) => n.live).length };
}

/** Dev sampler: ?seal=N live nodes (0..12), 6 if absent or not a number. */
export function sealCountParam(search: string): number {
  const n = parseInt(new URLSearchParams(search).get('seal') ?? '', 10);
  return Number.isFinite(n) ? clamp(n, 0, MAX_NODES) : 6;
}
