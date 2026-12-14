// Sub-GHz logs on a Flipper's SD card (the Sigil app writes apps_data/sigil/subghz_<date>.csv while
// it surveys), pulled over the Bluetooth bridge into ~/Documents/Rune/subghz/flipper/<flipper>/.
//
// Flipper app 0.11 or newer: "subghz logs" lists them ({"t":"sglog"} per file, then {"t":"sglogs"}),
// "subghz get <name> [offset]" sends one as {"t":"sgchunk","o":from,"e":to,"d":text} lines and ends with
// {"t":"sgdone"}. A chunk the link dropped shows as an offset gap; Rune asks again from there.
import { sendTo } from '../boards/link';

export type FlipperLog = { name: string; size: number; pulled: number | null };
export type PullJob = { name: string; size: number; got: number; retries: number };
export type FlipperLogs = {
  listing: boolean;
  files: FlipperLog[];
  job?: PullJob;
  queue: string[];
  error?: string;
  lastSaved?: string;
  listedAt?: number;
};

type Files = {
  subghzSave(who: string, name: string, text: string): Promise<string>;
  subghzPulled(who: string): Promise<Record<string, number>>;
};
const files = (): Files | undefined => (typeof window !== 'undefined' ? (window as any).runeDesktop : undefined);

const blank = (): FlipperLogs => ({ listing: false, files: [], queue: [] });
let state: Record<string, FlipperLogs> = {};
const listeners = new Set<(s: Record<string, FlipperLogs>) => void>();
const notify = () => listeners.forEach((l) => l(state));
export const getFlipperLogs = () => state;
export function subscribeFlipperLogs(cb: (s: Record<string, FlipperLogs>) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }

const who = new Map<string, string>(); // address -> folder name (the Flipper's name)
const parts = new Map<string, string[]>(); // address -> text received so far for the current job
const stall = new Map<string, ReturnType<typeof setTimeout>>();
const MAX_RETRIES = 5;
const STALL_MS = 8000;

function put(address: string, p: Partial<FlipperLogs>) {
  state = { ...state, [address]: { ...(state[address] ?? blank()), ...p } };
  notify();
}
const folder = (name: string) => name.replace(/[^A-Za-z0-9._-]/g, '_') || 'flipper';

/** The folder pulled logs go to. The Flipper's own name when its app sends it (0.11: "flipper" in
 *  the sglogs line); otherwise its Bluetooth address, which, unlike the name Rune shows, never changes. */
export function noteFlipperName(address: string, _shown?: string) { if (!who.has(address)) who.set(address, `flipper-${address.replace(/:/g, '')}`); }

/** Ask the Flipper for its log list. */
export function listFlipperLogs(address: string, name: string) {
  noteFlipperName(address, name);
  put(address, { listing: true, files: [], error: undefined });
  sendTo(address, 'subghz logs');
}

/** Pull one log, or queue it behind the one in progress. */
export function pullFlipperLog(address: string, name: string) {
  const s = state[address] ?? blank();
  if (s.job?.name === name || s.queue.includes(name)) return;
  if (s.job) { put(address, { queue: [...s.queue, name] }); return; }
  start(address, name, 0);
}

/** Every log that is new or has grown since it was last pulled. */
export function pullNewFlipperLogs(address: string) {
  const s = state[address];
  if (!s) return;
  for (const f of s.files) if (f.pulled == null || f.pulled < f.size) pullFlipperLog(address, f.name);
}

export function cancelFlipperPull(address: string) {
  clearTimeout(stall.get(address));
  parts.delete(address);
  put(address, { job: undefined, queue: [] });
}

function start(address: string, name: string, from: number, retries = 0) {
  const s = state[address] ?? blank();
  const size = s.files.find((f) => f.name === name)?.size ?? 0;
  if (from === 0) parts.set(address, []);
  put(address, { job: { name, size, got: from, retries }, error: undefined });
  sendTo(address, from ? `subghz get ${name} ${from}` : `subghz get ${name}`);
  watch(address);
}

// No chunk for a while (the link dropped a line, or the Flipper app closed): ask again from where we are.
function watch(address: string) {
  clearTimeout(stall.get(address));
  stall.set(address, setTimeout(() => {
    const j = state[address]?.job;
    if (!j) return;
    if (j.retries >= MAX_RETRIES) { fail(address, `stopped at ${j.got} of ${j.size} bytes: the Flipper stopped answering`); return; }
    start(address, j.name, j.got, j.retries + 1);
  }, STALL_MS));
}

function fail(address: string, error: string) {
  clearTimeout(stall.get(address));
  parts.delete(address);
  put(address, { job: undefined, error });
  next(address);
}

function next(address: string) {
  const s = state[address];
  if (!s || s.job || s.queue.length === 0) return;
  const [n, ...rest] = s.queue;
  put(address, { queue: rest });
  start(address, n, 0);
}

async function markPulled(address: string) {
  const f = files();
  const s = state[address];
  if (!f || !s) return;
  try {
    const have = await f.subghzPulled(who.get(address) ?? 'flipper');
    put(address, { files: state[address].files.map((x) => ({ ...x, pulled: have[x.name] ?? null })) });
  } catch { /* the list still works without it */ }
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** A line from a Flipper link; true when it was one of these and needs nothing else. */
export function onFlipperLogLine(address: string, j: any): boolean {
  switch (j.t) {
    case 'sglog': {
      const s = state[address] ?? blank();
      const name = String(j.n ?? '');
      if (!name) return true;
      const rest = s.files.filter((f) => f.name !== name);
      put(address, { files: [...rest, { name, size: num(j.b), pulled: null }].sort((a, b) => b.name.localeCompare(a.name)) });
      return true;
    }
    case 'sglogs':
      if (typeof j.flipper === 'string' && j.flipper.trim()) who.set(address, folder(j.flipper.trim()));
      put(address, { listing: false, listedAt: Date.now() });
      markPulled(address);
      return true;
    case 'sgchunk': {
      const j0 = state[address]?.job;
      if (!j0 || j.n !== j0.name) return true;
      const o = num(j.o), d = String(j.d ?? '');
      if (o !== j0.got) {
        // A line went missing (o > got): ask again from the gap. Repeats (o < got) are ignored.
        if (o > j0.got) start(address, j0.name, j0.got, j0.retries + 1);
        return true;
      }
      parts.get(address)?.push(d);
      put(address, { job: { ...j0, got: j.e != null ? num(j.e) : o + d.length } });
      watch(address);
      return true;
    }
    case 'sgdone': {
      const j0 = state[address]?.job;
      if (!j0 || j.n !== j0.name) return true;
      if (j.err) { fail(address, `${j0.name}: ${j.err}`); return true; }
      if (num(j.b) > j0.got) { start(address, j0.name, j0.got, j0.retries + 1); return true; }
      clearTimeout(stall.get(address));
      const text = (parts.get(address) ?? []).join('');
      parts.delete(address);
      const f = files();
      const done = (saved?: string, error?: string) => {
        put(address, {
          job: undefined, lastSaved: saved, error,
          files: state[address].files.map((x) => (x.name === j0.name && !error ? { ...x, size: Math.max(x.size, j0.got), pulled: text.length } : x)),
        });
        next(address);
      };
      if (!f) { done(undefined, 'Saving needs the desktop app'); return true; }
      f.subghzSave(who.get(address) ?? 'flipper', j0.name, text).then((p) => done(p), (e) => done(undefined, String(e?.message ?? e)));
      return true;
    }
    case 'sgdel':
      if (j.ok) put(address, { files: (state[address]?.files ?? []).filter((f) => f.name !== j.n) });
      return true;
    default:
      return false;
  }
}

/** The Flipper link went away: drop the job (the list stays until the next one). */
export function dropFlipperLogs(address: string) {
  if (!state[address]?.job) return;
  fail(address, 'The Flipper disconnected during the pull. Pull again once it is back.');
}
