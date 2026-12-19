// Which of Rune's devices wear a sigil around the seal behind the pages, and where (pure: no imports, so node can
// test it). Like the T-Display coordinator's nodes: one sigil per device, up to twelve; a device keeps its place while
// it stays, a newcomer takes the next free one. Connected devices are live and burn each time they are heard;
// dropped ones (lost, reconnecting, waiting, error, still connecting) go ash; ones switched off are not shown.

export type SealDevice = { address: string; status: string; heardAt?: number };
export type DeviceSigil = { key: string; live: boolean; flareAt?: number };

const MAX = 12;

/** The slot order: the previous order with leavers taken out, then newcomers (sorted, so it is stable). */
export function assignSlots(prev: string[], present: string[]): string[] {
  const here = new Set(present);
  const kept = prev.filter((a) => here.has(a));
  const known = new Set(kept);
  return [...kept, ...present.filter((a) => !known.has(a)).sort()].slice(0, MAX);
}

export function sealNodesOf(boards: SealDevice[], prevSlots: string[]): { nodes: DeviceSigil[]; slots: string[] } {
  const shown = boards.filter((b) => b.status !== 'off');
  const by = new Map(shown.map((b) => [b.address, b]));
  const slots = assignSlots(prevSlots, shown.map((b) => b.address));
  const nodes = slots.map((a) => { const b = by.get(a)!; return { key: a, live: b.status === 'connected', flareAt: b.heardAt }; });
  return { nodes, slots };
}
