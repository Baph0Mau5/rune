// War Rig > Channels: split the Wi-Fi channels between the boards Rune is connected to.
//
// Same rule as the firmware's cluster planner (sigil-sense cluster_proto.c cl_plan_auto): channels
// are dealt out heaviest first (1/6/11 weigh 3, 5 GHz 2, the other 2.4 GHz ones 1), each to the board
// with the least load that can hear it. 2.4-only boards take the 2.4 GHz load, so dual-band boards
// mostly end up on 5 GHz. A board sends "chans 1,6,11" (saved on the board) or "chans auto" (back to
// its band's own table).
export type PlanBoard = { address: string; five: boolean };
export type Plan = Record<string, number[]>;

const PLAN: { ch: number; w: number; five: boolean }[] = [
  { ch: 1, w: 3, five: false }, { ch: 6, w: 3, five: false }, { ch: 11, w: 3, five: false },
  ...[2, 3, 4, 5, 7, 8, 9, 10, 12, 13].map((ch) => ({ ch, w: 1, five: false })),
  ...[36, 40, 44, 48, 149, 153, 157, 161, 165].map((ch) => ({ ch, w: 2, five: true })),
];
export const CH_24 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
export const CH_5 = [36, 40, 44, 48, 149, 153, 157, 161, 165];
const MAX = 24; // CL_MAX_CHANS

export function autoPlan(boards: PlanBoard[]): Plan {
  const load = new Map<string, number>(), out: Plan = {};
  for (const b of boards) { load.set(b.address, 0); out[b.address] = []; }
  for (const w of [3, 2, 1]) for (const c of PLAN) {
    if (c.w !== w) continue;
    let best: PlanBoard | null = null;
    for (const b of boards) {
      if (c.five && !b.five) continue;
      if (out[b.address].length >= MAX) continue;
      // A 2.4 GHz channel goes to a 2.4-only board first, when there is one: dual-band boards keep 5 GHz.
      const pen = (x: PlanBoard) => (!c.five && x.five && boards.some((o) => !o.five) ? 1000 : 0) + load.get(x.address)!;
      if (!best || pen(b) < pen(best) || (pen(b) === pen(best) && out[b.address].length < out[best.address].length)) best = b;
    }
    if (!best) continue;
    out[best.address].push(c.ch);
    load.set(best.address, load.get(best.address)! + c.w);
  }
  return out;
}

/** "1, 6,11 36" -> [1,6,11,36], or an error. Same checks as the firmware (cl_parse_chans). */
export function parseChans(s: string, five: boolean): number[] | string {
  const parts = s.split(/[\s,]+/).filter(Boolean);
  if (!parts.length) return 'No channels';
  const out: number[] = [];
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return `"${p}" is not a channel`;
    const c = Number(p);
    const ok = (c >= 1 && c <= 14) || (c >= 32 && c <= 177 && c % 4 === 0) || (c >= 149 && c <= 177 && c % 4 === 1);
    if (!ok) return `${c} is not a Wi-Fi channel`;
    if (c > 14 && !five) return `${c} is 5 GHz: this board is 2.4 GHz only`;
    if (out.includes(c)) return `${c} is listed twice`;
    out.push(c);
  }
  if (out.length > MAX) return `At most ${MAX} channels`;
  return out;
}
export const chansText = (c: number[]) => c.join(', ');
export const sameList = (a?: number[], b?: number[]) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);
