// Logs on an UMBRAVOX handheld's SD card (/umbravox/sessions WiGLE CSVs, /umbravox/captures pcaps), pulled over
// its Sigil link into ~/Documents/Rune/umbravox/<core id>/ (desktop/vfiles.js). Session logs then show on
// SIGINT > Uploads. Protocol (docs/superpowers/specs/2026-12-19-umbravox-handheld-import-design.md):
// "files" lists them ({"t":"vfile"} per file, then {"t":"vfiles"}); "file get <n> [offset]" sends one as
// {"t":"vchunk","o","e","d":base64} lines and ends with {"t":"vdone"}. A gap asks again from where it is.
// Mirrors subghz/pull.ts (the Flipper's logs); the byte work is in pullcore.ts.
import { sendTo } from '../boards/link';
import { addFile, doneAction, joinBytes, parseTimeReply, takeChunk, toBase64, toImport, type VFile } from './pullcore';

export type VJob = { name: string; size: number; got: number; retries: number; asked?: number; saving?: boolean };
export type CoreFiles = {
  listing: boolean;
  files: VFile[];
  job?: VJob;
  queue: string[];
  error?: string;
  lastSaved?: string;
  listedAt?: number;
  /** The firmware answered "unsupported": it cannot send its logs yet. */
  unsupported?: boolean;
  /** Files saved in this import run. */
  saved: number;
  /** Per nofix session (its stamp): scans without GPS put on Rune's tracks, and those that could not be. */
  placed?: Record<string, { placed: number; unplaced: number }>;
};

type Desk = {
  umbravoxSave(core: string, name: string, b64: string): Promise<string>;
  umbravoxPulled(core: string): Promise<Record<string, number>>;
  umbravoxPlace(core: string, hint?: { boot: number; ms: number; utc: number }): Promise<Record<string, { placed: number; unplaced: number }>>;
};
const desk = (): Desk | undefined => (typeof window !== 'undefined' ? (window as any).runeDesktop : undefined);

const blank = (): CoreFiles => ({ listing: false, files: [], queue: [], saved: 0 });
let state: Record<string, CoreFiles> = {};
const listeners = new Set<(s: Record<string, CoreFiles>) => void>();
const notify = () => listeners.forEach((l) => l(state));
export const getCoreFiles = () => state;
export function subscribeCoreFiles(cb: (s: Record<string, CoreFiles>) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }

const coreOf = new Map<string, string>();         // address -> core id (its folder)
const parts = new Map<string, Uint8Array[]>();     // address -> bytes received for the current job
const stall = new Map<string, ReturnType<typeof setTimeout>>();
const autoAll = new Set<string>();                 // addresses where the list should be followed by "import new"
const MAX_RETRIES = 5;
const STALL_MS = 8000;
const listWait = new Map<string, ReturnType<typeof setTimeout>>();
const LIST_MS = 10_000;                            // this long with no line of the list: it is not coming

function put(address: string, p: Partial<CoreFiles>) {
  state = { ...state, [address]: { ...(state[address] ?? blank()), ...p } };
  notify();
}

/** Ask the core for its file list. `importNew`: then pull every file that is new or has grown. */
export function listCoreFiles(address: string, core: string, importNew = false) {
  coreOf.set(address, core || address.replace(/:/g, ''));
  if (importNew) autoAll.add(address); else autoAll.delete(address);
  put(address, { listing: true, error: undefined, saved: importNew ? 0 : state[address]?.saved ?? 0 });
  watchList(address);
  sendTo(address, 'files').catch((e) => endList(address, String(e?.message ?? e)));
}

function watchList(address: string) {
  clearTimeout(listWait.get(address));
  listWait.set(address, setTimeout(() => endList(address, 'The core did not send its whole file list. Try again.'), LIST_MS));
}

// Listing ended without a whole list. A late one still shows, but imports nothing by itself.
function endList(address: string, error: string) {
  clearTimeout(listWait.get(address));
  autoAll.delete(address);
  put(address, { listing: false, error });
}

export function pullCoreFile(address: string, name: string) {
  const s = state[address] ?? blank();
  if (s.job?.name === name || s.queue.includes(name)) return;
  if (s.job) { put(address, { queue: [...s.queue, name] }); return; }
  start(address, name, 0);
}

export function cancelCorePull(address: string) {
  clearTimeout(stall.get(address));
  parts.delete(address);
  autoAll.delete(address);
  if (state[address]?.job) sendTo(address, 'file stop').catch(() => {});
  put(address, { job: undefined, queue: [] });
}

function start(address: string, name: string, from: number, retries = 0) {
  const size = (state[address] ?? blank()).files.find((f) => f.name === name)?.size ?? 0;
  if (from === 0) parts.set(address, []);
  put(address, { job: { name, size, got: from, retries, asked: retries ? from : undefined }, error: undefined });
  sendTo(address, from ? `file get ${name} ${from}` : `file get ${name}`).catch(() => {});
  watch(address);
}

// No chunk for a while: ask again from where the job is, a few times, then give up on that file.
function watch(address: string) {
  clearTimeout(stall.get(address));
  stall.set(address, setTimeout(() => {
    const j = state[address]?.job;
    if (!j) return;
    if (j.retries >= MAX_RETRIES) { fail(address, `${j.name}: stopped at ${j.got} of ${j.size} bytes, the core stopped answering`); return; }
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

async function markPulled(address: string, thenImport: boolean) {
  const d = desk();
  const s = state[address];
  if (!d || !s) return;
  let have: Record<string, number> = {};
  try { have = await d.umbravoxPulled(coreOf.get(address) ?? 'umbravox'); } catch { /* the list still works without it */ }
  put(address, { files: state[address].files.map((x) => ({ ...x, pulled: have[x.name] ?? null })) });
  placeNofix(address);
  if (thenImport) for (const n of toImport(state[address].files, have)) pullCoreFile(address, n);
}

// Put the core's nofix scans on Rune's tracks (desktop/nofix.js) and keep the counts for the FILES panel.
// Needs a nofix file to have been pulled; a failure only means no counts.
function placeNofix(address: string) {
  const d = desk();
  if (!d || !d.umbravoxPlace) return;
  const core = coreOf.get(address) ?? 'umbravox';
  d.umbravoxPlace(core, timeHint(address)).then((placed) => { if (state[address]) put(address, { placed }); }, () => {});
}

/** A line from an UMBRAVOX core; true when it was one of these and needs nothing else. */
export function onUmbravoxFileLine(address: string, j: any): boolean {
  switch (j.t) {
    case 'vfile': {
      const s = state[address] ?? blank();
      put(address, { files: addFile(s.files, j) });
      if (s.listing) watchList(address);
      return true;
    }
    case 'vfiles': {
      clearTimeout(listWait.get(address));
      put(address, { listing: false, listedAt: Date.now(), error: j.err ? `The core says: ${j.err}` : undefined });
      const go = autoAll.has(address);
      autoAll.delete(address);
      markPulled(address, go);
      return true;
    }
    case 'vchunk': {
      const j0 = state[address]?.job;
      if (!j0 || j.n !== j0.name) return true;
      const r = takeChunk(j0, j);
      if (r.action !== 'take') { if (r.action === 'resume') start(address, j0.name, j0.got, j0.retries + 1); return true; }
      parts.get(address)?.push(r.bytes);
      put(address, { job: { ...j0, got: r.got, size: Math.max(j0.size, r.got) } });
      watch(address);
      return true;
    }
    case 'vdone': {
      const j0 = state[address]?.job;
      if (!j0 || j.n !== j0.name) return true;
      if (j.err) { fail(address, `${j0.name}: ${j.err}`); return true; }
      const act = doneAction(j0, j.b);
      if (act !== 'save') { if (act === 'resume') start(address, j0.name, j0.got, j0.retries + 1); return true; }
      clearTimeout(stall.get(address));
      put(address, { job: { ...j0, saving: true } });
      const bytes = joinBytes(parts.get(address) ?? []);
      parts.delete(address);
      const d = desk();
      const done = (saved?: string, error?: string) => {
        const s = state[address];
        put(address, {
          job: undefined, lastSaved: saved ?? s.lastSaved, error, saved: s.saved + (saved ? 1 : 0),
          files: s.files.map((x) => (x.name === j0.name && !error ? { ...x, size: Math.max(x.size, j0.got), pulled: bytes.length } : x)),
        });
        next(address);
        if (saved && /^(nofix\/|sessions\/.*\.gpx$)/.test(j0.name)) placeNofix(address);
      };
      if (!d) { done(undefined, 'Saving needs the desktop app'); return true; }
      d.umbravoxSave(coreOf.get(address) ?? 'umbravox', j0.name, toBase64(bytes)).then((p) => done(p), (e) => done(undefined, String(e?.message ?? e)));
      return true;
    }
    default:
      return false;
  }
}

/** An "unsupported" reply to "files" or "file …": this firmware cannot send its logs. */
export function noteFilesUnsupported(address: string) {
  clearTimeout(stall.get(address));
  clearTimeout(listWait.get(address));
  parts.delete(address);
  autoAll.delete(address);
  put(address, { listing: false, job: undefined, queue: [], unsupported: true });
}

// The clock anchor for Rune: the utc we sent with "time" and what the core answered (boot id, millis).
const sentUtc = new Map<string, number>();
const timeSent = new Set<string>();                 // addresses we sent "time" to on this connection
/** True once per connection: "time" is sent on the first info only, so a reply always pairs with the utc it answers. */
export function claimTimeSend(address: string): boolean {
  if (timeSent.has(address)) return false;
  timeSent.add(address);
  return true;
}
const hints = new Map<string, { boot: number; ms: number; utc: number }>();
export function noteTimeSent(address: string, utc: number) { sentUtc.set(address, utc); }
export function onTimeReply(address: string, j: any) {
  const h = parseTimeReply(j, sentUtc.get(address) ?? NaN);
  if (h && Number.isFinite(h.utc)) { hints.set(address, h); placeNofix(address); }   // a late reply still places (and saves) rows
}
export function timeHint(address: string) { return hints.get(address); }

/** The link went away: drop the job (the list stays). */
export function dropCoreFiles(address: string) {
  sentUtc.delete(address);
  hints.delete(address);
  timeSent.delete(address);
  if (state[address]?.listing) endList(address, 'The core disconnected before it sent its file list. Import again once it is back.');
  if (!state[address]?.job) return;
  fail(address, 'The core disconnected during the import. Import again once it is back.');
}
