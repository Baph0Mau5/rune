// When a rite plays: what changed on the UMBRAVOX cores Rune is attuned to. Pure (no imports): the watch keeps
// its own memory and is stepped with a snapshot of the boards, so node tests it directly.
// Rules (spec 2026-12-17): a node joining is a rite; for the first 10 s after a core connects, joins are
// gathered into one ("8 NODES ATTUNED") so a reconnect is not a flood; a node not heard for 60 s goes quiet,
// once, and is welcomed back when heard again; a drive beginning or ending is a rite.

export const GRACE_MS = 10_000;
export const QUIET_MS = 60_000;
export const MAX_WAITING = 3;

export type RiteTone = 'identity' | 'alert' | 'error';
export type RiteEvent = { key: string; title: string; detail?: string; tone: RiteTone };
/** One board as the watch sees it. nodes: node id to when it was last heard (ms). */
export type BoardSnap = { name: string; connected: boolean; run: boolean; nodes: Record<string, number> };

type Mem = { graceUntil: number; gathered: Set<string>; known: Set<string>; quiet: Set<string>; run?: boolean };

export function createRiteWatch() {
  const mem = new Map<string, Mem>();
  let n = 0;
  const ev = (addr: string, title: string, detail: string, tone: RiteTone): RiteEvent => ({ key: `${addr}#${++n}`, title, detail, tone });
  return {
    step(boards: Record<string, BoardSnap>, now: number): RiteEvent[] {
      const out: RiteEvent[] = [];
      for (const [addr, b] of Object.entries(boards)) {
        let m = mem.get(addr);
        if (!b.connected) { mem.delete(addr); continue; }
        if (!m) { m = { graceUntil: now + GRACE_MS, gathered: new Set(), known: new Set(), quiet: new Set() }; mem.set(addr, m); }
        const ids = Object.keys(b.nodes);
        if (now < m.graceUntil) {
          for (const id of ids) m.gathered.add(id);
        } else {
          if (m.gathered.size) {
            for (const id of ids) m.gathered.add(id);
            // Only nodes heard lately are attuned; one long silent is not announced at all (not even as quiet)
            // until it is heard, when it joins.
            const g = [...m.gathered].filter((id) => b.nodes[id] !== undefined && now - b.nodes[id] <= QUIET_MS);
            if (g.length) out.push(g.length === 1 ? ev(addr, `NODE ${g[0]} JOINED`, b.name, 'identity') : ev(addr, `${g.length} NODES ATTUNED`, b.name, 'identity'));
            for (const id of g) m.known.add(id);
            m.gathered.clear();
          }
          for (const id of ids) {
            const silent = now - b.nodes[id] > QUIET_MS;
            if (!m.known.has(id)) { if (!silent) { m.known.add(id); out.push(ev(addr, `NODE ${id} JOINED`, b.name, 'identity')); } continue; }
            if (silent && !m.quiet.has(id)) { m.quiet.add(id); out.push(ev(addr, `NODE ${id} WENT QUIET`, b.name, 'alert')); }
            else if (!silent && m.quiet.has(id)) { m.quiet.delete(id); out.push(ev(addr, `NODE ${id} RETURNED`, b.name, 'identity')); }
          }
        }
        if (m.run !== undefined && m.run !== b.run) out.push(ev(addr, b.run ? 'DRIVE BEGUN' : 'DRIVE ENDED', b.name, 'identity'));
        m.run = b.run;
      }
      for (const addr of [...mem.keys()]) if (!boards[addr]) mem.delete(addr);
      return out;
    },
  };
}

/** The rites waiting to be shown: the newest MAX_WAITING. */
export function enqueue(q: RiteEvent[], evs: RiteEvent[]): RiteEvent[] {
  return [...q, ...evs].slice(-MAX_WAITING);
}
