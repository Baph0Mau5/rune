// The pure part of pulling logs off an UMBRAVOX handheld over its Sigil link (umbravox/pull.ts does the
// sending and the store). Protocol: docs/superpowers/specs/2026-12-19-umbravox-handheld-import-design.md.
// No imports, so `node --test app/src/umbravox/pullcore.test.mjs` runs it as is.

export type VFile = { name: string; size: number; pulled?: number | null };
export type Coord = { id: string; nodes: number; rx: number; lastAt: number };
export type TreeNode = { id: string; rx: number; lastAt: number; via?: string };

/** A board whose firmware is UMBRAVOX: it speaks Sigil, but its card is read with file commands of its own (pull.ts), not `logs`. */
export const runsUmbravox = (b?: { info?: { fw?: unknown } | null }) => String(b?.info?.fw ?? '').startsWith('umbravox/');

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
// Only the folders and kinds of file the handheld offers, never a way out of them, and never a file Rune writes
// there itself. desktop/vfiles.js (target) has the same rule for saving.
const okName = (n: string) => /^(sessions\/[^/]+\.(csv|gpx)|captures\/[^/]+\.pcap(ng)?|nofix\/[^/]+\.csv)$/i.test(n)
  && !/-placed\.csv$/i.test(n) && !n.includes('..');

/** One {"t":"vfile"} line into the list: one entry per name, newest (highest) name first. */
export function addFile(list: VFile[], j: { n?: unknown; b?: unknown }): VFile[] {
  const name = typeof j.n === 'string' ? j.n : '';
  if (!okName(name)) return list;
  const prev = list.find((f) => f.name === name);
  return [...list.filter((f) => f.name !== name), { name, size: num(j.b), pulled: prev?.pulled ?? null }]
    .sort((a, b) => b.name.localeCompare(a.name));
}

/** Names that are not on disk yet, or are bigger on the card than on disk (a session still growing). */
export function toImport(files: VFile[], onDisk: Record<string, number>): string[] {
  return files.filter((f) => onDisk[f.name] == null || onDisk[f.name] < f.size).map((f) => f.name);
}

function fromBase64(d: string): Uint8Array | null {
  try {
    const s = atob(d);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  } catch { return null; }
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function joinBytes(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** The part of a job these look at. `asked`: the offset already asked for again (the rest of the old send is still
 *  arriving; pull.ts's stall timer asks once more if nothing comes). `saving`: every byte is in, the file is being written. */
type Gap = { got: number; asked?: number; saving?: boolean };

/** What a {"t":"vdone"} of `b` bytes means for the job. */
export function doneAction(job: Gap, b: unknown): 'save' | 'resume' | 'ignore' {
  if (job.saving) return 'ignore';
  if (num(b) > job.got) return job.asked === job.got ? 'ignore' : 'resume';
  return 'save';
}

/** One {"t":"vchunk"} against the bytes received so far. take: append `bytes`, now `got`.
 *  resume: a chunk went missing (or arrived damaged), ask again from `got`. ignore: a repeat, or already asked. */
export function takeChunk(job: Gap, j: { o?: unknown; e?: unknown; d?: unknown }):
  { action: 'take'; got: number; bytes: Uint8Array } | { action: 'resume' | 'ignore' } {
  const o = num(j.o);
  if (job.saving || o < job.got) return { action: 'ignore' };
  const again = { action: job.asked === job.got ? 'ignore' : 'resume' } as const;
  if (o > job.got) return again;
  const bytes = fromBase64(String(j.d ?? ''));
  if (!bytes || (j.e != null && num(j.e) - o !== bytes.length)) return again;
  return { action: 'take', got: o + bytes.length, bytes };
}

function addTreeNodes(nodes: Record<string, TreeNode>, j: any, now: number): Record<string, TreeNode> {
  for (const x of Array.isArray(j?.list) ? j.list : []) {
    if (!x || typeof x.id !== 'string') continue;
    nodes[x.id] = { id: x.id, rx: num(x.rx), lastAt: now - num(x.age) * 1000, ...(typeof x.via === 'string' && x.via ? { via: x.via } : {}) };
  }
  return nodes;
}

/** A `{"t":"cluster","ev":"more"}` line: the nodes the last reply had no room for, added to a copy of its list. */
export function mergeClusterMore(prev: Record<string, TreeNode> | undefined, j: any, now: number): Record<string, TreeNode> {
  return addTreeNodes({ ...(prev ?? {}) }, j, now);
}

/**
 * The node list Rune shows, from a core's `cluster` reply and its `ev:"more"` lines. A line with `more: true` has
 * more to follow: it is staged and the shown list stays until the last part, then the whole list is swapped in, so
 * a re-asked list never flickers down to its first page. A reply with no marker (it fit, or older firmware) is shown
 * at once. A "more" with nothing staged (its reply was lost) is ignored; the next reply starts over.
 */
export type ClusterView = { shown: Record<string, TreeNode> | undefined; stage: Record<string, TreeNode> | undefined };
export function clusterStep(st: ClusterView, j: any, now: number): ClusterView {
  const isMore = j?.ev === 'more';
  if (isMore && !st.stage) return st;
  const nodes = isMore ? addTreeNodes({ ...st.stage }, j, now) : addTreeNodes({}, j, now);
  return j?.more === true ? { shown: st.shown, stage: nodes } : { shown: nodes, stage: undefined };
}

/** A full `cluster` reply: nodes (with the coordinator each reports through) and the live coordinators. */
export function parseCluster(j: any, now: number): { nodes: Record<string, TreeNode>; coords: Record<string, Coord> } {
  const nodes = addTreeNodes({}, j, now);
  const coords: Record<string, Coord> = {};
  for (const x of Array.isArray(j?.coords) ? j.coords : []) {
    if (!x || typeof x.id !== 'string') continue;
    coords[x.id] = { id: x.id, nodes: num(x.nodes), rx: num(x.rx), lastAt: now - num(x.age) * 1000 };
  }
  return { nodes, coords };
}

/** A {"t":"time"} reply: the handheld's boot id and millis at the moment it took `sentUtc`. Numbers only. */
export function parseTimeReply(j: any, sentUtc: number): { boot: number; ms: number; utc: number } | null {
  const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (!j || !ok(j.boot) || !ok(j.ms)) return null;
  return { boot: j.boot, ms: j.ms, utc: sentUtc };
}
