// Copy Sigil boards' SD logs for a run onto this PC and catch what the upload services missed
// (user, 2026-12-24). While a run goes, runs.ts tells us every log file each board reported
// ({"t":"sd","file":N}: a board starts a new file at each boot and each drive start, so these are the
// run's files). Nothing is copied when the run ends: the drive review asks "check for missed rows?"
// (devices/debrief.tsx), and SIGINT > Uploads lists runs not checked yet. A check pulls each file with
// the firmware's `logget <file> <offset>` (sigil-sense 1.2): {"t":"logchunk","file","o","e","d"} lines,
// a window at a time, then {"t":"logpart","file","next","size"}; a chunk the link dropped shows as an
// offset gap and is asked for again. The copy goes to ~/Documents/Rune/board-logs/<board>/, the board's
// own upload receipts (`log <file>`) beside it; for every service that never got the file an upload
// copy is made in <board>/pending-upload/, so it goes up with the drive's other uploads. The card keeps
// its own copy. Files a check could not reach (board out of range, link dropped) wait and are pulled
// the next time the board connects.
import { getLink, sendTo, subscribeLink } from './link';
import { runsUmbravox } from '../umbravox/pullcore';
import type { BoardLive } from './types';

export type SdJob = { file: number; got: number; size: number; retries: number; from: number };   // from: where this window began
export type SdPull = {
  board: string;            // folder name: Sigil-<id>
  queue: number[];          // files still to copy, oldest first
  job?: SdJob;
  done: number[];           // copied this session
  error?: string;
  unsupported?: boolean;    // the firmware has no logget: needs sigil-sense 1.2 or newer
  checking?: number;        // copied; its receipts and missed rows are being worked out
  lastSaved?: string;
};

type Files = {
  boardLogSave(board: string, no: number, text: string): Promise<{ file: string; rows?: number; kept?: boolean }>;
  boardLogHave(board: string): Promise<Record<string, number>>;
  boardLogReceipts(board: string, no: number, sent: string[]): Promise<boolean>;
  boardLogMakeUpload(board: string, no: number): Promise<Missed>;
  boardLogMissed(board: string, no: number): Promise<Missed>;
  boardLogBoards?(): Promise<Record<string, string>>;
  sdcardFind?(): Promise<SdCard[]>;
  sdcardPick?(): Promise<SdCard | null>;
  sdcardImport?(dir: string, board: string): Promise<{ board: string; files: number[]; copied: number; kept: number }>;
};

/** Rows of a copied file no upload service got from us (desktop/missedrows.js); files: the upload files made. */
export type Missed = { rows: number; missed: number; by: Record<string, number>; files: { name: string; rows: number; services: string[] }[] };
/** A copied file some upload service never got (or the board could not say): Rune asks before making an upload file. */
export type SdOffer = { id: string; address: string; board: string; file: number; rows?: number; missing: string[]; unknown?: boolean; at: number; made?: string; error?: string };
const SVC_LABEL: Record<string, string> = { wigle: 'WiGLE', wdg: 'WDG Wars', wardrift: 'WarDrift' };
export const svcLabel = (s: string) => SVC_LABEL[s] ?? s;
const OFFERS = 'rune.sdpull.offers';
let offers: SdOffer[] = [];
const offerListeners = new Set<(o: SdOffer[]) => void>();
export const getSdOffers = () => offers;
export function subscribeSdOffers(cb: (o: SdOffer[]) => void) { offerListeners.add(cb); cb(offers); return () => { offerListeners.delete(cb); }; }
function setOffers(o: SdOffer[]) {
  offers = o;
  try { localStorage.setItem(OFFERS, JSON.stringify(o.filter((x) => !x.made))); } catch { /* session only */ }
  offerListeners.forEach((l) => l(offers));
}

/** Yes: write the upload file (board-logs/<board>/pending-upload/), marked done for what the board already sent. */
export async function acceptSdOffer(id: string) {
  const o = offers.find((x) => x.id === id), f = files();
  if (!o || !f) return;
  try { const m = await f.boardLogMakeUpload(o.board, o.file); const made = m.missed ? `${m.missed.toLocaleString()} rows in ${m.files.length} upload file${m.files.length === 1 ? '' : 's'}` : 'no missed rows after all'; setOffers(offers.map((x) => (x.id === id ? { ...x, made, error: undefined } : x))); }
  catch (e: any) { setOffers(offers.map((x) => (x.id === id ? { ...x, error: String(e?.message ?? e) } : x))); }
}
/** No: forget the offer (the copy in board-logs stays; Merge can still use it). */
export function dismissSdOffer(id: string) { setOffers(offers.filter((x) => x.id !== id)); }

// After a save, the board's receipts for that file: {"t":"log","file":N,"wigle":{"state":"sent"},...}.
const RECEIPT_MS = 8000;
const awaiting = new Map<string, { file: number; board: string; rows?: number; timer: ReturnType<typeof setTimeout> }>();
function askReceipts(address: string, board: string, file: number, rows?: number) {
  // No answer: the copy is kept and the user decides on Uploads (an upload to a service that already has it would count twice).
  const timer = setTimeout(() => { awaiting.delete(address); offer(address, board, file, rows, ['wigle', 'wdg', 'wardrift'], true); counted(address, file, 'unknown'); kick(address); }, RECEIPT_MS);
  awaiting.set(address, { file, board, rows, timer });
  put(address, { checking: file });
  sendTo(address, `log ${file}`);
}
function offer(address: string, board: string, file: number, rows: number | undefined, missing: string[], unknown = false) {
  if (!missing.length) return;
  const id = `${board}|${file}`;
  const add = (m?: Missed) => {
    if (m && !m.missed) return;   // every row reached the services some other way: nothing to ask
    setOffers([...offers.filter((x) => x.id !== id), { id, address, board, file, rows: m ? m.missed : rows, missing: m ? Object.keys(m.by).filter((s) => m.by[s]) : missing, unknown, at: Date.now() }]);
  };
  const f = files();
  if (f?.boardLogMissed) f.boardLogMissed(board, file).then(add, () => add()); else add();
}
const files = (): Files | undefined => (typeof window !== 'undefined' && (window as any).runeDesktop?.boardLogSave ? (window as any).runeDesktop : undefined);

const KEY = 'rune.sdpull.pending';      // { address: { board, files: number[] } }
const STALL_MS = 10_000;
const MAX_RETRIES = 6;
const NO_ANSWER = 3;                    // stalls at offset 0 with nothing back: old firmware

let state: Record<string, SdPull> = {};
const listeners = new Set<(s: Record<string, SdPull>) => void>();
const notify = () => listeners.forEach((l) => l(state));
export const getSdPulls = () => state;
export function subscribeSdPulls(cb: (s: Record<string, SdPull>) => void) { listeners.add(cb); cb(state); return () => { listeners.delete(cb); }; }

const parts = new Map<string, string[]>();
const stall = new Map<string, ReturnType<typeof setTimeout>>();
const silent = new Map<string, number>();

function put(address: string, p: Partial<SdPull>) {
  const cur = state[address] ?? { board: boardName(address), queue: [], done: [] };
  state = { ...state, [address]: { ...cur, ...p } };
  notify();
  save();
}

function save() {
  try {
    const out: Record<string, { board: string; files: number[] }> = {};
    for (const [a, s] of Object.entries(state)) {
      const left = [...(s.job ? [s.job.file] : []), ...s.queue];
      if (left.length) out[a] = { board: s.board, files: left };   // unsupported ones too: pulled after a firmware update
    }
    localStorage.setItem(KEY, JSON.stringify(out));
  } catch { /* no storage: the queue lives for this session */ }
}

function boardName(address: string, b?: BoardLive): string {
  const x = b ?? getLink().boards[address];
  const id = x?.info?.id;
  return id ? `Sigil-${String(id).replace(/[^A-Za-z0-9]/g, '')}` : `board-${address.replace(/:/g, '')}`;
}

/** A Sigil board with a card, linked now. Not an UMBRAVOX: it has no `logs`, and umbravox/pull.ts copies its files. */
function ready(b?: BoardLive): boolean {
  return !!b && b.status === 'connected' && (b.kind ?? 'sigil') === 'sigil' && !!b.info && b.info.sd !== false && !runsUmbravox(b);
}

// ---- runs.ts feeds these ----
const seen = new Map<string, Set<number>>();   // address -> files reported during the run
let collecting = false;

export function sdRunStarted() { seen.clear(); collecting = true; }

/** Called on every link update while a run goes. */
export function sdRunNote(b: BoardLive) {
  if (!collecting || (b.kind ?? 'sigil') !== 'sigil' || runsUmbravox(b)) return;
  const f = b.sd?.file;
  if (typeof f !== 'number' || f < 1) return;
  let s = seen.get(b.address);
  if (!s) seen.set(b.address, (s = new Set()));
  s.add(f);
}

/** Runs whose SD files have not been checked: run id -> address -> { board, files }. Kept across restarts. */
export type SdRun = { id: string; started: number; boards: Record<string, { board: string; files: number[] }>; checking?: boolean; result?: SdCheckResult };
export type SdCheckResult = { copied: number; uploads: number; rows: number; waiting: number; unknown: number; failed: number; at: number };
const RUNS = 'rune.sdpull.runs';
let runs: Record<string, SdRun> = {};
const runListeners = new Set<(r: Record<string, SdRun>) => void>();
export const getSdRuns = () => runs;
export function subscribeSdRuns(cb: (r: Record<string, SdRun>) => void) { runListeners.add(cb); cb(runs); return () => { runListeners.delete(cb); }; }
function setRuns(r: Record<string, SdRun>) {
  runs = r;
  try { localStorage.setItem(RUNS, JSON.stringify(Object.fromEntries(Object.entries(r).filter(([, x]) => !x.result).map(([k, x]) => [k, { ...x, checking: false }])))); } catch { /* session only */ }
  runListeners.forEach((l) => l(runs));
}

// ---- From the SD card in a card reader (user, 2026-12-24): the same missed-rows step as over
// Bluetooth, fed from the card's sigil folder. The card holds the board's own receipts
// (uploads.json), so no file needs a yes. A card does not say which board it came from, only its
// model: the user picks the board (Rune offers the ones with that model).
export type SdCard = { dir: string; label: string; files: number; bytes: number; model: string };
export type CardCheck = { card: SdCard; board: string; step: 'copying' | 'checking'; done: number; total: number };
let cardCheck: CardCheck | null = null;
const cardListeners = new Set<(c: CardCheck | null) => void>();
const setCard = (c: CardCheck | null) => { cardCheck = c; cardListeners.forEach((l) => l(c)); };
export function subscribeCardCheck(cb: (c: CardCheck | null) => void) { cardListeners.add(cb); cb(cardCheck); return () => { cardListeners.delete(cb); }; }
export const cardsSupported = () => !!files()?.sdcardFind;
export async function findSdCards(): Promise<SdCard[]> { return (await files()?.sdcardFind?.()) ?? []; }
export async function pickSdCard(): Promise<SdCard | null> { return (await files()?.sdcardPick?.()) ?? null; }
const modelOf = (s?: string) => String(s ?? '').replace(/\s*\(.*\)\s*$/, '').trim().toLowerCase();
/** Boards a card with this model could have come from: board folders Rune keeps and connected boards. All of them when none match. */
export async function boardsForCard(model: string): Promise<string[]> {
  const known: Record<string, string> = { ...((await files()?.boardLogBoards?.().catch(() => ({}))) ?? {}) };
  for (const [a, b] of Object.entries(getLink().boards)) if ((b.kind ?? 'sigil') === 'sigil' && !runsUmbravox(b) && b.info?.id) known[boardName(a, b)] = b.info?.board ?? known[boardName(a, b)] ?? '';
  const names = Object.keys(known).filter((n) => /^Sigil-/.test(n)).sort();
  const m = modelOf(model);
  const same = m ? names.filter((n) => modelOf(known[n]) === m) : [];
  return same.length ? same : names;
}
/** Copy the card's logs into the board's folder, then add each file's missed rows to the uploads. Runs it covers are cleared. */
export async function checkSdCard(card: SdCard, board: string, runIds: string[] = []): Promise<SdCheckResult> {
  const f = files();
  if (!f?.sdcardImport) throw new Error('Reading SD cards needs the desktop app.');
  const r: SdCheckResult = { copied: 0, uploads: 0, rows: 0, waiting: 0, unknown: 0, failed: 0, at: Date.now() };
  setCard({ card, board, step: 'copying', done: 0, total: card.files });
  try {
    const imp = await f.sdcardImport(card.dir, board);
    for (let i = 0; i < imp.files.length; i++) {
      setCard({ card, board, step: 'checking', done: i, total: imp.files.length });
      try {
        const m = await f.boardLogMakeUpload(board, imp.files[i]);
        if (m.missed) { r.uploads++; r.rows += m.missed; } else r.copied++;
      } catch { r.failed++; }
    }
    r.at = Date.now();
    const id = `card-${new Date().toISOString().slice(0, 19)}`;
    const rest = Object.fromEntries(Object.entries(runs).filter(([k]) => !runIds.includes(k)));
    setRuns({ ...rest, [id]: { id, started: Date.now(), boards: { [`card:${board}`]: { board, files: imp.files } }, result: r } });
    return r;
  } finally { setCard(null); }
}

/** The run ended: remember its files for the check (nothing is copied yet). */
export function sdRunEnded(runId: string, started: number) {
  collecting = false;
  const boards: SdRun['boards'] = {};
  for (const [address, fs] of seen) if (fs.size) boards[address] = { board: boardName(address), files: [...fs].sort((a, b) => a - b) };
  seen.clear();
  if (Object.keys(boards).length) setRuns({ ...runs, [runId]: { id: runId, started, boards } });
}
/** True when the run has SD files that were never checked. */
export const hasSdCheck = (runId: string) => !!runs[runId] && !runs[runId].result;

// ---- a check ----
// Files in a check carry its run id: their receipts make upload copies without asking.
const autoOf = new Map<string, string>();      // `${address}|${file}` -> run id
const tally = new Map<string, SdCheckResult>();
const waiters = new Map<string, (r: SdCheckResult) => void>();
const key = (a: string, f: number) => `${a}|${f}`;

/** Copy a run's SD files, make upload copies for what any service missed; resolves when every board
 *  has finished, or is out of reach (its files stay queued for its next connect). */
export function checkRunSd(runId: string): Promise<SdCheckResult> {
  const r = runs[runId];
  const empty: SdCheckResult = { copied: 0, uploads: 0, rows: 0, waiting: 0, unknown: 0, failed: 0, at: Date.now() };
  if (!r) return Promise.resolve(empty);
  if (r.checking && waiters.has(runId)) return new Promise((res) => { const prev = waiters.get(runId)!; waiters.set(runId, (x) => { prev(x); res(x); }); });
  tally.set(runId, { ...empty });
  setRuns({ ...runs, [runId]: { ...r, checking: true, result: undefined } });
  for (const [address, b] of Object.entries(r.boards)) {
    const cur = state[address];
    const want = b.files.filter((f) => !cur?.queue.includes(f) && cur?.job?.file !== f);
    for (const f of b.files) autoOf.set(key(address, f), runId);
    put(address, { board: cur?.board ?? b.board, queue: [...(cur?.queue ?? []), ...want], error: undefined, unsupported: false });
    silent.delete(address);
    kick(address);
  }
  return new Promise((res) => { waiters.set(runId, res); settle(runId); });
}

// A file of a check is finished one way or another: count it, and end the check once none is left in flight.
function counted(address: string, file: number, what: 'copied' | 'uploads' | 'unknown' | 'failed') {
  if (state[address]?.checking === file) put(address, { checking: undefined });
  const runId = autoOf.get(key(address, file));
  if (!runId) return;
  const t = tally.get(runId);
  if (t) t[what]++;
  autoOf.delete(key(address, file));
  settle(runId);
}
function settle(runId: string) {
  const r = runs[runId], res = waiters.get(runId);
  if (!r || !res) return;
  // Still busy: a board that is linked and has one of this run's files queued, in progress or awaiting receipts.
  for (const address of Object.keys(r.boards)) {
    const s = state[address];
    if (!s || s.unsupported || !ready(getLink().boards[address])) continue;
    const mine = (f: number) => autoOf.get(key(address, f)) === runId;
    if ((s.job && mine(s.job.file)) || s.queue.some(mine) || (awaiting.has(address) && mine(awaiting.get(address)!.file))) return;
  }
  // Done: what is left belongs to boards out of reach.
  const t = tally.get(runId) ?? { copied: 0, uploads: 0, rows: 0, waiting: 0, unknown: 0, failed: 0, at: 0 };
  for (const [address, b] of Object.entries(r.boards)) for (const f of b.files) if (autoOf.get(key(address, f)) === runId && state[address]?.queue.includes(f)) t.waiting++;
  t.at = Date.now();
  waiters.delete(runId); tally.delete(runId);
  setRuns({ ...runs, [runId]: { ...r, checking: false, result: t } });
  res(t);
}

// ---- the copy ----
const settleAll = () => { for (const id of [...waiters.keys()]) settle(id); };
function kick(address: string) {
  const s = state[address];
  if (!s || s.job || s.unsupported || !s.queue.length || awaiting.has(address)) { settleAll(); return; }
  if (!ready(getLink().boards[address])) { settleAll(); return; }   // tried again when it connects
  const [file, ...rest] = s.queue;
  put(address, { queue: rest, board: boardName(address) });
  start(address, file, 0, 0, 0);
}

function start(address: string, file: number, from: number, size: number, retries: number) {
  if (from === 0) parts.set(address, []);
  put(address, { job: { file, got: from, size, retries, from }, error: undefined });
  sendTo(address, `logget ${file} ${from}`);
  watch(address);
}

function watch(address: string) {
  clearTimeout(stall.get(address));
  stall.set(address, setTimeout(() => {
    const j = state[address]?.job;
    if (!j) return;
    if (j.got === 0 && !(parts.get(address)?.length)) {
      const n = (silent.get(address) ?? 0) + 1;
      silent.set(address, n);
      if (n >= NO_ANSWER) {
        // Nothing at all back, three times: this firmware has no logget. Keep the files for later.
        put(address, { job: undefined, queue: [j.file, ...(state[address]?.queue ?? [])], unsupported: true,
          error: 'This board\'s firmware cannot send its SD logs yet: flash sigil-sense 1.2 or newer.' });
        settleAll();
        return;
      }
    }
    if (j.retries >= MAX_RETRIES) { hold(address, j.file, `file ${j.file} stopped at ${j.got} of ${j.size || '?'} bytes: will try again when the board reconnects`); return; }
    start(address, j.file, j.got, j.size, j.retries + 1);
  }, STALL_MS));
}

// Put the file back in the queue and wait for the next connect.
function hold(address: string, file: number, error: string) {
  clearTimeout(stall.get(address));
  parts.delete(address);
  put(address, { job: undefined, queue: [file, ...(state[address]?.queue ?? []).filter((f) => f !== file)], error });
  settleAll();   // a check does not wait for a board that dropped: the file is pulled on its next connect
}

function finish(address: string, error?: string, saved?: string, waitReceipts = false) {
  clearTimeout(stall.get(address));
  const j = state[address]?.job;
  parts.delete(address);
  put(address, { job: undefined, error, lastSaved: saved ?? state[address]?.lastSaved, done: j && !error ? [...(state[address]?.done ?? []), j.file] : state[address]?.done ?? [] });
  if (!waitReceipts) kick(address);   // otherwise the receipt answer (or its time-out) moves on
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** A line from a board link; true when it was one of these. */
export function onSdPullLine(address: string, j: any): boolean {
  // A `logs` listing for Check connected boards: {"t":"log","file":N,"wigle":"sent",...} per file, then {"t":"logs"}.
  const L = listing.get(address);
  if (L && j.t === 'log' && typeof j.wigle === 'string') {
    const st = ['wigle', 'wdg', 'wardrift'].map((s) => String(j[s] ?? ''));
    if (num(j.file) > 0 && st.some((x) => x !== 'sent' && x !== 'empty')) L.files.push(num(j.file));
    return true;
  }
  if (L && j.t === 'logs') { clearTimeout(L.timer); listing.delete(address); L.done(L.files); return true; }
  if (j.t === 'log') {
    const w = awaiting.get(address);
    if (!w || num(j.file) !== w.file || typeof j.wigle !== 'object') return false;   // a `logs` list line, not ours
    clearTimeout(w.timer); awaiting.delete(address);
    const st = (s: string) => String(j[s]?.state ?? '');
    const svcs = ['wigle', 'wdg', 'wardrift'];
    const sent = svcs.filter((s) => st(s) === 'sent');
    // "empty": the board found no rows to send; nothing to get credit for.
    const missing = svcs.filter((s) => st(s) !== 'sent' && st(s) !== 'empty');
    const f = files();
    const done = (what: 'copied' | 'uploads' | 'failed') => { counted(address, w.file, what); kick(address); };
    const receipts = f ? f.boardLogReceipts(w.board, w.file, sent).catch(() => false) : Promise.resolve(false);
    if (!missing.length) { receipts.then(() => done('copied')); return true; }
    if (autoOf.has(key(address, w.file)) && f) {
      // Part of a check: the upload copy is made at once, so it goes up with the drive's other uploads.
      receipts.then(() => f.boardLogMakeUpload(w.board, w.file)).then((m) => {
        // Only the rows no service got from us go up; a file whose rows all reached them by another path needs nothing.
        const t = tally.get(autoOf.get(key(address, w.file)) ?? '');
        if (t) t.rows += m.missed;
        done(m.missed ? 'uploads' : 'copied');
      }, (e) => { offer(address, w.board, w.file, w.rows, missing); setOffers(offers.map((x) => (x.id === `${w.board}|${w.file}` ? { ...x, error: String(e?.message ?? e) } : x))); done('failed'); });
      return true;
    }
    offer(address, w.board, w.file, w.rows, missing);
    receipts.then(() => done('copied'));
    return true;
  }
  if (j.t !== 'logchunk' && j.t !== 'logpart') return false;
  const job = state[address]?.job;
  if (!job || num(j.file) !== job.file) return true;
  silent.delete(address);
  if (j.t === 'logchunk') {
    const o = num(j.o), d = String(j.d ?? '');
    if (o !== job.got) {
      // A line went missing: ask again from the gap once this window's logpart comes (repeats ignored).
      return true;
    }
    parts.get(address)?.push(d);
    put(address, { job: { ...job, got: j.e != null ? num(j.e) : o + d.length } });
    watch(address);
    return true;
  }
  // logpart: the end of a window.
  if (j.err) {
    if (j.err === 'no such file') { counted(address, job.file, 'failed'); finish(address, `file ${job.file} is no longer on the card`); return true; }
    hold(address, job.file, `file ${job.file}: ${j.err}`); return true;
  }
  const size = num(j.size);
  if (job.got < size) {
    // A window that moved on is fine; one that brought nothing (a gap at its start, or a zero-filled
    // tail the board never flushed) counts as a retry, and past the limit what came is kept.
    const stuck = job.got === job.from;
    if (stuck && job.retries >= MAX_RETRIES) {
      if (job.got > 0) saveNow(address, job); else hold(address, job.file, `file ${job.file}: nothing came back`);
      return true;
    }
    start(address, job.file, job.got, size, stuck ? job.retries + 1 : 0);
    return true;
  }
  saveNow(address, job);
  return true;
}

function saveNow(address: string, job: SdJob) {
  const text = (parts.get(address) ?? []).join('');
  const f = files();
  clearTimeout(stall.get(address));
  if (!f) { finish(address, 'Saving needs the desktop app'); return; }
  const board = state[address].board;
  f.boardLogSave(board, job.file, text)
    .then((r) => { finish(address, undefined, r.file, true); askReceipts(address, board, job.file, r.rows); },
      (e) => hold(address, job.file, `file ${job.file}: could not save (${String(e?.message ?? e)})`));
}

/** The board's link went away mid-copy: keep the file for its next connect. */
export function dropSdPull(address: string) {
  const j = state[address]?.job;
  if (j) hold(address, j.file, `the link dropped during file ${j.file}: will finish when the board reconnects`);
}

// Start: files left over from an earlier session, and a pull whenever a waiting board connects.
let started = false;
export function startSdPulls() {
  if (started) return;
  started = true;
  try {
    const left = JSON.parse(localStorage.getItem(KEY) || '{}');
    for (const [a, v] of Object.entries<any>(left)) if (Array.isArray(v?.files) && v.files.length) state[a] = { board: String(v.board || boardName(a)), queue: v.files.map(Number).filter((n: number) => n > 0), done: [] };
  } catch { /* nothing kept */ }
  try { const r = JSON.parse(localStorage.getItem(RUNS) || '{}'); if (r && typeof r === 'object') runs = r; } catch { /* none */ }
  try { const o = JSON.parse(localStorage.getItem(OFFERS) || '[]'); if (Array.isArray(o)) offers = o.filter((x) => x && typeof x.id === 'string'); } catch { /* none */ }
  const up = new Map<string, boolean>();
  subscribeLink((link) => {
    for (const b of Object.values(link.boards)) {
      const now = ready(b);
      if (now && !up.get(b.address) && state[b.address]?.queue.length) setTimeout(() => kick(b.address), 4000);  // let info/sd lines come first
      if (!now && up.get(b.address) && state[b.address]?.job) dropSdPull(b.address);
      up.set(b.address, now);
    }
  });
  notify();
}

/** Boards page: try a board that was marked unsupported again (after a firmware update). */
export function retrySdPull(address: string) {
  silent.delete(address);
  put(address, { unsupported: false, error: undefined });
  kick(address);
}

/** Uploads: stop listing a run (its SD files are left on the cards). */
export function forgetSdRun(runId: string) { const { [runId]: _, ...rest } = runs; setRuns(rest); }
/** Uploads: clear a finished check's summary line. */
export function clearSdResult(runId: string) { forgetSdRun(runId); }

// ---- Check connected boards (Uploads): every SD file some service lacks, for drives before this feature too ----
const listing = new Map<string, { files: number[]; done: (f: number[]) => void; timer: ReturnType<typeof setTimeout> }>();
function listLogs(address: string): Promise<number[]> {
  return new Promise((done) => {
    // No closing {"t":"logs"} in time: go on with the files listed so far.
    const timer = setTimeout(() => { const L = listing.get(address); listing.delete(address); done(L?.files ?? []); }, 15_000);
    listing.set(address, { files: [], done, timer });
    sendTo(address, 'logs');
  });
}
/** The Sigil boards with a card that are linked now. */
export const checkableBoards = () => Object.values(getLink().boards).filter((b) => ready(b));
/** List each connected board's SD logs, then check every file whose rows some service may lack. */
export async function checkConnectedBoards(): Promise<SdCheckResult | null> {
  const boards = checkableBoards();
  if (!boards.length) return null;
  const lists = await Promise.all(boards.map(async (b) => [b.address, await listLogs(b.address)] as const));
  const map: SdRun['boards'] = {};
  for (const [a, f] of lists) if (f.length) map[a] = { board: boardName(a), files: [...new Set(f)].sort((x, y) => x - y) };
  const id = `boards-${new Date().toISOString().slice(0, 19)}`;
  if (!Object.keys(map).length) {
    const r: SdRun = { id, started: Date.now(), boards: {}, result: { copied: 0, uploads: 0, rows: 0, waiting: 0, unknown: 0, failed: 0, at: Date.now() } };
    setRuns({ ...runs, [id]: r });
    return r.result!;
  }
  setRuns({ ...runs, [id]: { id, started: Date.now(), boards: map } });
  return checkRunSd(id);
}
