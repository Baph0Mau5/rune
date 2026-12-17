// How hot a sigil burns: a level 0..1 that builds while its device or node pulls in data and cools when it stops
// (pure: no imports, so node can test it). Heats over seconds, cools over longer, so a busy device glows steadily
// and a quiet one fades rather than blinking off.

export const RISE_MS = 3000, FALL_MS = 15000;

/** Data per minute to a target heat 0..1: a square-root curve, full at `full` a minute. */
export function heatTarget(perMin: number, full: number): number {
  return Number.isFinite(perMin) && perMin > 0 && full > 0 ? Math.min(1, Math.sqrt(perMin / full)) : 0;
}

/** One step of `dtMs` toward the target: exponential, with a faster rise than fall. */
export function heatStep(prev: number, target: number, dtMs: number): number {
  const h = Number.isFinite(prev) ? Math.max(0, Math.min(1, prev)) : 0;
  if (!(dtMs > 0)) return h;
  const tau = target > h ? RISE_MS : FALL_MS;
  const next = target + (h - target) * Math.exp(-dtMs / tau);
  return Math.max(0, Math.min(1, next));
}

/** What is known about one device or node at a tick: a stated rate (per minute), or a running count of reports, or
 * a mark (such as its last-heard time) that moves when data arrives. */
export type HeatReading = { key: string; perMin?: number; count?: number; mark?: number };

/** One tick for everything shown: the new heats, and the counts or marks to compare against next time. */
export const MIN_TICK_MS = 1000;

/** Under a second since the last tick (a redraw for some other reason) changes nothing: `advanced` is false, and the
 * caller keeps its last tick time, so rates are always judged over at least a second. */
export function heatTick(heats: Record<string, number>, marks: Record<string, number>, readings: HeatReading[], dtMs: number, full: number) {
  if (!(dtMs >= MIN_TICK_MS)) return { heats, marks, advanced: false };
  const nh: Record<string, number> = {}, nm: Record<string, number> = {};
  for (const r of readings) {
    const prev = marks[r.key];
    let target = 0;
    if (r.perMin != null) target = heatTarget(r.perMin, full);
    else if (r.count != null) { if (prev != null && dtMs > 0) target = heatTarget(Math.max(0, r.count - prev) * 60000 / dtMs, full); nm[r.key] = r.count; }
    else if (r.mark != null) { if (prev != null && r.mark !== prev) target = 1; nm[r.key] = r.mark; }
    nh[r.key] = heatStep(heats[r.key] ?? 0, target, dtMs);
  }
  return { heats: nh, marks: nm, advanced: true };
}
