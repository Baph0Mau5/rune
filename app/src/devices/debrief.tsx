// The war drive breakdown: plays when a run ends (devices/runs.ts), over Drive › History on that
// run. Its motion and sound are shaped on reference clips the user picked, drawn in Rune's own type,
// palette and wording:
//   1. WAR DRIVE COMPLETE (about 5 s): a white reticle, a lime square snaps in around it, stretches
//      sideways in steps into a wide bar, the title flickers on in serif caps, holds over a low
//      sustained tone, then the bar steps back to a square with a + and dithers away.
//   2. If the run logged a Flock camera: THREAT ENCOUNTERED, then PRTCL AVICIDE_RDY (Threat below),
//      over an alarm bed.
//   3. WAR DRIVE BREAKDOWN: the XP bar fills with a white-hot edge over a rising rumble (a hit on
//      each level), the XP lines stack in, the capture tallies land one by one with the newest row
//      lit, a bracket cursor ticks across the device types, and a violet summary row closes it.
//   4. If the run's XP crossed a level, the level-up card (profile/levelup.tsx) with what it unlocked.
// Every element lands on its own sound, and the visuals wait out the speaker's latency.
// Any key or a click skips ahead; once done, any key closes it. U (or the button) uploads the drive
// to every upload service with a key, once its log has closed. Home › R (or the last-drive line, or
// Drive › History › Breakdown) plays it again. XP is the profile count taken when the run started
// against the count after it ended, so it matches Profile > Levels.
import React, { useEffect, useRef, useState } from 'react';
import { MONO, MONO_MED, PIXEL, SANS_BOLD, SERIF, accA, useTheme } from '../ui';
import { Run, getRuns, loadRunData, runLength, subscribeRuns } from './runs';
import { KIND_COLOR } from '../map/captures';
import { KINDS, KindId, kindOf } from '../osint/kinds';
import { Stats, levelOf, totalXp, xpLines } from '../profile/xp';
import { getProfile, holdLevelUp, refreshStats } from '../profile/store';
import { Celebration } from '../profile/levelup';
import { audioLatencyMs, fillSfx, playSfx, primeAudio } from '../sound';
import type { Sfx } from '../sound';
import { distM } from '../units';
import { goTo } from '../nav';
import { checkRunSd, getSdPulls, getSdRuns, hasSdCheck, subscribeSdPulls, subscribeSdRuns } from '../boards/sdpull';
import { resultText } from '../boards/sdviews';

type Tally = { id: string; label: string; sub: string; n: number; color: string; glyph: string };
type KindCount = { id: KindId; label: string; color: string; n: number };
// flockAdverts: the Biscuits' live Flock counter (every advert heard, so one camera counts many times);
// the Flock row in kinds is unique cameras from the logged captures.
export type Debrief = { run: Run; tallies: Tally[]; kinds: KindCount[]; flockAdverts: number; xp: { from: number; to: number } | null; gains: { label: string; xp: number }[]; counting?: boolean };

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const fmt = (v: number) => Math.round(v).toLocaleString('en-US');
const pad2 = (v: number) => String(v).padStart(2, '0');
const durText = (ms: number) => { const m = Math.round(ms / 60000); return m < 60 ? `${m} MIN` : `${Math.floor(m / 60)}H ${pad2(m % 60)}M`; };

export function summarize(run: Run, start: Stats | null, end: Stats | null): Debrief {
  const caps = Object.values(run.captures ?? {});
  const devs = Object.values(run.devices);
  // Two boards hearing the same thing count it once.
  const uniq = (k: string) => new Set(caps.filter((c) => c.k === k).map((c) => c.id.toUpperCase())).size;
  const ssids = new Set(caps.filter((c) => c.k === 'wifi' && c.n.trim()).map((c) => c.n.trim())).size;
  // Captures keep only what had a position; without GPS the boards' own counts stand in.
  const bssids = uniq('wifi') || sum(devs.map((d) => d.wifi));
  const ble = uniq('ble') || sum(devs.map((d) => d.ble));
  const tallies: Tally[] = [
    { id: 'ssid', label: 'SSIDs', sub: 'network names', n: ssids, color: KIND_COLOR.wifi, glyph: 'SS' },
    { id: 'bssid', label: 'BSSIDs', sub: 'access points', n: bssids, color: KIND_COLOR.wifi, glyph: 'AP' },
    { id: 'ble', label: 'Bluetooth', sub: 'devices', n: ble, color: KIND_COLOR.ble, glyph: 'BT' },
    { id: 'lora', label: 'LoRa', sub: 'nodes', n: uniq('lora'), color: KIND_COLOR.lora, glyph: 'LR' },
    { id: 'subghz', label: 'Sub-GHz', sub: 'decoded finds', n: Math.max(run.subghzTotal, uniq('subghz')), color: KIND_COLOR.subghz, glyph: 'SG' },
    { id: 'adsb', label: 'ADS-B', sub: 'aircraft', n: run.aircraft ?? 0, color: '#A45CFF', glyph: 'AC' },
    // LTE cells (sigil-scope): the run's own tally counts cells heard without a position too.
    { id: 'cell', label: 'Cells', sub: 'cell towers', n: Math.max(run.cells?.ids.length ?? 0, uniq('cell')), color: KIND_COLOR.cell, glyph: 'LT' },
  ];
  const seen = new Map<string, KindId>();
  for (const c of caps) {
    if (c.k !== 'wifi' && c.k !== 'ble') continue;
    const key = `${c.k}|${c.id.toUpperCase()}`;
    if (seen.has(key)) continue;
    const k = kindOf(c.k, c.id, c.n);
    if (k) seen.set(key, k);
  }
  const count: Partial<Record<KindId, number>> = {};
  for (const k of seen.values()) count[k] = (count[k] ?? 0) + 1;
  // The boards' live Flock detection counts adverts, not cameras: kept apart (flockAdverts).
  const flockAdverts = sum(devs.map((d) => d.flock ?? 0));
  const kinds = KINDS.filter((k) => (count[k.id] ?? 0) > 0).map((k) => ({ ...k, n: count[k.id]! })).slice(0, 16);
  let xp: Debrief['xp'] = null;
  const gains: Debrief['gains'] = [];
  if (start && end) {
    xp = { from: totalXp(start), to: Math.max(totalXp(start), totalXp(end)) };
    const before = new Map(xpLines(start).map((l) => [l.id, l.xp]));
    for (const l of xpLines(end)) { const g = l.xp - (before.get(l.id) ?? 0); if (g > 0) gains.push({ label: l.label, xp: g }); }
    gains.sort((a, b) => b.xp - a.xp);
  }
  return { run, tallies, kinds, flockAdverts, xp, gains };
}

// ---------------------------------------------------------------- when it shows
let pending: Debrief | null = null;
const listeners = new Set<(d: Debrief | null) => void>();
const publish = (d: Debrief | null) => { pending = d; listeners.forEach((l) => l(d)); };
/** A breakdown is on screen (the live threat card waits). */
export const debriefOpen = () => !!pending;
// The last breakdown's XP counts are kept on this computer, so replaying it shows the same XP and
// unlocks. Other past runs replay without XP (their counts were not kept).
const LAST = 'rune.lastDebrief';
type Saved = { id: string; start: Stats | null; end: Stats | null };
const loadLast = (): Saved | null => { try { return JSON.parse(localStorage.getItem(LAST) || 'null'); } catch { return null; } };
/** Replay a run's breakdown: the latest run when none is given (home: R). False if there is no run. */
export function replayDebrief(run?: Run): boolean {
  const r = run ?? getRuns().past.reduce<Run | null>((a, x) => (!a || x.started > a.started ? x : a), null);
  if (!r) return false;
  const saved = loadLast();
  const own = saved?.id === r.id ? saved : null;
  // A past run's captures are read from its data file first (summaries only stay in memory).
  loadRunData(r).then((full) => publish(summarize(full, own?.start ?? null, own?.end ?? null)));
  return true;
}
function close() { publish(null); holdLevelUp(false); }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function freshStats() {
  for (let i = 0; i < 300 && getProfile().counting; i++) await sleep(200);
  await refreshStats();
  return getProfile().stats;
}

let base: { id: string; stats: Stats | null } | null = null;
let started = false;
/** Watch for runs ending. Called once by the HUD. */
export function startDebrief() {
  if (started || typeof window === 'undefined') return;
  started = true;
  // A run already going when Rune opened has no starting count: it gets the breakdown without XP.
  let cur: string | null = getRuns().current?.id ?? null;
  subscribeRuns((s) => {
    const id = s.current?.id ?? null;
    if (id && id !== cur) {
      cur = id;
      base = null;
      freshStats().then((stats) => { if (cur === id) base = { id, stats }; }, () => {});
    } else if (!id && cur) {
      const run = s.past.find((r) => r.id === cur);
      cur = null;
      if (run) finish(run);
    }
  });
}
// The breakdown opens at once, over Drive > History on this run; the XP joins it when the recount
// (which reads every log, so it can take a while) is done.
async function finish(run: Run) {
  // A blip (a board scanning for a few seconds with nothing heard) is not worth a breakdown.
  if (runLength(run) < 60000 && !Object.keys(run.captures ?? {}).length) return;
  const start = base?.id === run.id ? base.stats : null;
  if (start) holdLevelUp(true);
  goTo('drive', 'history');
  publish({ ...summarize(run, null, null), counting: !!start });
  if (!start) return;
  await sleep(2500); // the run file is written, so the count includes it
  const end = await freshStats().catch(() => null);
  try { localStorage.setItem(LAST, JSON.stringify({ id: run.id, start, end })); } catch { /* private mode */ }
  if (pending?.run.id === run.id) publish(summarize(run, start, end));
  else holdLevelUp(false); // closed before the count came: the usual level-up card shows it
}

// ---------------------------------------------------------------- upload from the breakdown
// Sends what each upload service (SIGINT > Uploads) still lacks, ADS-B included. A drive's log
// counts as still being written for 3 minutes after its last row (desktop/uploads.js), so right
// after a run the upload waits for this run's logs to close, then sends. It carries on if the
// breakdown is closed.
type Up = { phase: 'idle' | 'waiting' | 'sending' | 'done' | 'error'; text: string; ok?: boolean };
let up: Up = { phase: 'idle', text: '' };
const upListeners = new Set<(u: Up) => void>();
const setUp = (u: Up) => { up = u; upListeners.forEach((l) => l(u)); };
function useUpload() {
  const [u, setU] = useState(up);
  useEffect(() => { upListeners.add(setU); setU(up); return () => { upListeners.delete(setU); }; }, []);
  return u;
}
const clean = (e: any) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
export async function uploadRun(run: Run) {
  if (up.phase === 'waiting' || up.phase === 'sending') return;
  const b = typeof window !== 'undefined' ? (window as any).runeUploads : undefined;
  if (!b) { setUp({ phase: 'error', text: 'Uploading works in the desktop app.' }); return; }
  try {
    let s = await b.state();
    const ready = (s.services || []).filter((x: any) => x.ready);
    if (!ready.length) { setUp({ phase: 'error', text: 'No upload keys yet: Settings › API Keys.' }); return; }
    // A missed-logs check still copying this run's SD files: they go up in this same send.
    if (getSdRuns()[run.id]?.checking) {
      setUp({ phase: 'waiting', text: 'Queued: copying the boards\' SD logs first, then it sends.' });
      await checkRunSd(run.id);
      s = await b.state();
    }
    for (;;) {
      const open = (s.files || []).filter((f: any) => f.writing && f.mtime >= run.started - 60000);
      if (!open.length) break;
      const left = Math.max(0, Math.max(...open.map((f: any) => f.mtime)) + 180000 - Date.now());
      setUp({ phase: 'waiting', text: `Queued: this drive's log closes in ${Math.floor(left / 60000)}:${pad2(Math.floor(left / 1000) % 60)}, then it sends.` });
      await sleep(Math.min(5000, left + 1000));
      s = await b.state();
    }
    setUp({ phase: 'sending', text: `Sending to ${ready.map((x: any) => x.name).join(', ')}…` });
    const off = b.onEvent((m: any) => {
      const p = m?.t === 'state' ? m.state?.progress : null;
      if (p) setUp({ phase: 'sending', text: `Sending ${p.service}: ${p.total > 1 ? `${p.done + 1} of ${p.total}` : p.file}…` });
    });
    try { s = await b.run(); } finally { off(); }
    const lines = ready.map((x: any) => ({ name: x.name, r: s.lastRun?.[x.id] }));
    const ok = lines.every((l: any) => !l.r || l.r.ok);
    setUp({ phase: 'done', ok, text: lines.map((l: any) => `${l.name}: ${(l.r?.text || 'done').replace(/\.$/, '')}`).join(' · ') });
  } catch (e) { setUp({ phase: 'error', text: clean(e) }); }
}

export function DebriefHost() {
  const [d, setD] = useState(pending);
  useEffect(() => { listeners.add(setD); setD(pending); return () => { listeners.delete(setD); }; }, []);
  return d ? <Overlay key={d.run.id + d.run.ended} d={d} /> : null;
}

// ---------------------------------------------------------------- the overlay
const div = (style: React.CSSProperties, children?: React.ReactNode, key?: React.Key) => React.createElement('div', { style, key }, children);
const BANNER = 5200;
const easeOut = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
// Report times (ms after the banner). The XP column runs on its own clock (XpClock), since the
// count can arrive late; the captures and device types do not wait for it.
const XP_AT = 400;
const XP_FILL_AT = 700;

function plan(d: Debrief) {
  const ev: { at: number; s: Sfx; i?: number }[] = [
    { at: 150, s: 'thump' }, { at: 600, s: 'impact' }, { at: 850, s: 'hold' }, { at: 1150, s: 'stretch' }, { at: 4480, s: 'swell' }, { at: 4950, s: 'close' },
  ];
  // A Flock this run: the threat card plays between the banner and the report.
  const cams = d.kinds.find((k) => k.id === 'flock')?.n ?? 0;
  const flock = cams || d.flockAdverts ? 1 : 0;
  if (flock) {
    for (const [at, sfx] of THREAT_EV) ev.push({ at: BANNER + at, s: sfx });
  }
  const R = BANNER + (flock ? THREAT_MS : 0);
  // Every element that appears has its sound on the same frame.
  ev.push({ at: R, s: 'tick' }, { at: R + XP_AT, s: 'row', i: 3 }, { at: R + XP_AT + 100, s: 'tick' });
  const tallyAt = 900;
  ev.push({ at: R + tallyAt - 150, s: 'tick' });
  d.tallies.forEach((_, k) => ev.push({ at: R + tallyAt + k * 300, s: 'row', i: k }));
  const typesAt = tallyAt + d.tallies.length * 300 + 250;
  ev.push({ at: R + typesAt - 150, s: 'chatter' });
  d.kinds.forEach((_, k) => ev.push({ at: R + typesAt + k * 220, s: 'row', i: k + 1 }));
  const sumAt = typesAt + Math.max(1, d.kinds.length) * 220 + 350;
  ev.push({ at: R + sumAt, s: 'done' });
  ev.sort((a, b) => a.at - b.at);
  return { ev, R, flock, cams, tallyAt, typesAt, sumAt, end: R + sumAt + 400 };
}
/** When the XP bar starts filling (report ms; null until the count is in) and for how long. */
type XpClock = { start: number | null; fill: number; gains: number };
const xpDone = (X: XpClock) => (X.start == null ? Infinity : X.start + X.fill + X.gains * 140 + 300);

// ---------------------------------------------------------------- missed rows (user, 2026-12-24)
// At the end of the review: "check the boards' SD cards for missed rows?" B (or Y) copies this run's
// SD files over Bluetooth (boards/sdpull.ts), adds the rows a service never got to the uploads, then
// uploads everything in one send. C (the card goes into a reader later) and N leave the run under
// SIGINT > Uploads > Missed rows, where either way can be chosen.
type SdAnswer = 'yes' | 'card' | 'no';
const sdAnswer = new Map<string, SdAnswer>();
function answerSd(run: Run, a: SdAnswer) {
  sdAnswer.set(run.id, a);
  if (a === 'yes') checkRunSd(run.id).then(() => uploadRun(run));
}
const sdKey = (k: string): SdAnswer | null => (k === 'b' || k === 'y' ? 'yes' : k === 'c' ? 'card' : k === 'n' ? 'no' : null);
const pad4 = (n: number) => String(n).padStart(4, '0');
function SdCard({ run, ask }: { run: Run; ask: boolean }) {
  const t = useTheme();
  const a = sdAnswer.get(run.id);
  const r = getSdRuns()[run.id];
  if (!ask && !a) return null;
  const btn = (label: string, primary: boolean, on: () => void, k: string) => React.createElement('button', {
    key: k, onClick: (ev: any) => { ev.stopPropagation(); on(); },
    style: { border: 0, cursor: 'pointer', padding: '7px 12px', fontFamily: MONO_MED, fontSize: 11, letterSpacing: 1.5, background: primary ? t.acc : '#2A2A31', color: primary ? t.ink : t.fg },
  }, label);
  let title = '', lines: string[] = [], buttons: React.ReactNode = null;
  if (ask) {
    const nb = r ? Object.keys(r.boards).length : 0;
    title = 'CHECK BOARDS\' SD CARDS FOR MISSED ROWS?';
    lines = [
      `Finds the rows of this run's log files on ${nb} board${nb === 1 ? '' : 's'} that WiGLE, WDG or WarDrift never got from you and adds them to the uploads.`,
      'B · Bluetooth now: the card stays in, but slow (about a minute a file) and the board must stay on and linked; then uploads it all.',
      'C · SD card later: fast, works with the board off; turn it off, take the card out and use a card reader.',
    ];
    buttons = div({ display: 'flex', gap: 8, flexWrap: 'wrap' }, [
      btn('B ▸ BLUETOOTH NOW', true, () => answerSd(run, 'yes'), 'b'),
      btn('C ▸ SD CARD LATER', false, () => answerSd(run, 'card'), 'c'),
      btn('N ▸ NOT NOW', false, () => answerSd(run, 'no'), 'n'),
    ], 'bt');
  } else if (a === 'card') {
    title = 'MISSED ROWS FROM THE CARD';
    lines = ['Turn the board off, put its SD card in a reader on this PC, then SIGINT › Uploads › Missed rows › From the card.'];
  } else if (a === 'no') {
    title = 'MISSED ROWS';
    lines = ['Check any time under SIGINT › Uploads › Missed rows, over Bluetooth or from the card.'];
  } else if (r?.checking) {
    title = 'CHECKING SD CARDS…';
    const p = getSdPulls();
    lines = Object.keys(r.boards).map((ad) => { const x = p[ad]; const j = x?.job; return `${x?.board ?? r.boards[ad].board}: ${j ? `file ${pad4(j.file)} ${j.size ? Math.min(99, Math.floor((j.got / j.size) * 100)) : 0}%` : x?.unsupported ? 'needs a firmware update' : x?.queue.length ? 'waiting' : 'done'}`; });
  } else if (r?.result) {
    title = 'SD CARDS CHECKED';
    lines = [resultText(r.result)];
  } else return null;
  return div({ position: 'absolute', left: '50%', bottom: 40, transform: 'translateX(-50%)', width: 'min(760px, 90%)', background: '#101016', border: `1px solid ${t.acc}`, padding: '12px 14px', display: 'flex', gap: 14, alignItems: 'center', zIndex: 2 } as React.CSSProperties, [
    div({ flex: 1, minWidth: 0 }, [
      div({ fontFamily: SANS_BOLD, fontSize: 14, color: t.fg, marginBottom: 3 }, title, 'tt'),
      ...lines.map((l, i) => div({ fontFamily: MONO, fontSize: 10, lineHeight: '14px', color: t.sub }, l, `l${i}`)),
    ], 'tx'),
    buttons,
  ], 'sd');
}

function Overlay({ d }: { d: Debrief }) {
  const t = useTheme();
  const u = useUpload();
  const P = useRef(plan(d)).current;
  const reduced = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const [e, setE] = useState(reduced ? P.end : 0);
  const clock = useRef({ t0: performance.now() - (reduced ? P.end : 0), next: 0, quiet: reduced, lvl: 0, flash: -1e9, gain: 0, celeb: 0 });
  const dRef = useRef(d); dRef.current = d;
  const X = useRef<XpClock>({ start: null, fill: 0, gains: 0 }).current;
  const levels = d.xp ? { from: levelOf(d.xp.from).level, to: levelOf(d.xp.to).level } : null;
  // Done: the right column has finished and the XP is in and filled (or there is none to wait for).
  const doneAt = Math.max(P.end, d.xp ? P.R + xpDone(X) : d.counting ? Infinity : 0);
  const celebAt = levels && levels.to > levels.from ? doneAt + 600 : Infinity;
  const [celebDone, setCelebDone] = useState(false);
  const celeb = e >= celebAt && !celebDone;
  const celebAtRef = useRef(celebAt); celebAtRef.current = celebAt;

  // The clock: one animation frame loop, about 30 redraws a second. Sounds fire as their time passes,
  // except the ones skipped over.
  // The visuals run behind the audio clock by the speaker's latency, so each pop lands with its sound.
  useEffect(() => {
    primeAudio();
    let raf = 0, last = 0;
    const loop = (now: number) => {
      const c = clock.current, dd = dRef.current;
      const el = now - c.t0, r = el - P.R;
      if (!c.celeb && el >= celebAtRef.current) { c.celeb = 1; playSfx('chatter'); }
      if (c.celeb === 1 && el >= celebAtRef.current + 583) { c.celeb = 2; playSfx('unlock'); }
      while (c.next < P.ev.length && P.ev[c.next].at <= el) {
        const x = P.ev[c.next++];
        if (c.quiet && x.s !== 'done') continue;
        playSfx(x.s, x.i);
      }
      if (dd.xp && X.start == null && r >= XP_FILL_AT) {
        X.start = Math.max(XP_FILL_AT, r); X.fill = dd.xp.to > dd.xp.from ? 1800 : 300; X.gains = dd.gains.length;
        c.lvl = levelOf(dd.xp.from).level;
        if (c.quiet) X.start -= X.fill + X.gains * 140 + 300; else fillSfx(X.fill);
      }
      if (dd.xp && X.start != null) {
        while (c.gain < X.gains && r >= X.start + X.fill * 0.4 + c.gain * 140) { c.gain++; if (!c.quiet) playSfx('tick'); }
        const L = levelOf(xpAt(dd, X, r)).level;
        if (L > c.lvl) { c.lvl = L; c.flash = el; if (!c.quiet) playSfx('level'); }
      }
      c.quiet = false;
      if (now - last > 30) { last = now; setE(el - audioLatencyMs()); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const skip = () => {
    const c = clock.current;
    const el = performance.now() - c.t0;
    if (el >= P.end) { if (!celeb) close(); return; }
    const to = el < BANNER ? (P.flock ? BANNER : P.R) : el < P.R ? P.R : P.end;
    c.t0 -= to - el; c.quiet = true;
    if (to === P.end && X.start != null) X.start = Math.min(X.start, P.end - P.R - X.fill - X.gains * 140 - 300);
  };
  const skipRef = useRef(skip); skipRef.current = skip;
  const celebRef = useRef(celeb); celebRef.current = celeb;
  const eRef = useRef(e); eRef.current = e;
  // The missed-logs question waits for the end of the review, and holds the review open until answered.
  const [, redraw] = useState(0);
  useEffect(() => { const a = subscribeSdRuns(() => redraw((x) => x + 1)); const b = subscribeSdPulls(() => redraw((x) => x + 1)); return () => { a(); b(); }; }, []);
  const askSd = (at: number) => at >= P.end && hasSdCheck(dRef.current.run.id) && !sdAnswer.has(dRef.current.run.id);
  const ask = !celeb && askSd(e);
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (celebRef.current) return; // the level-up card takes this key
      ev.preventDefault(); ev.stopPropagation();
      if (ev.repeat) return;
      const k = ev.key.toLowerCase();
      if (askSd(eRef.current)) {
        const a = sdKey(k);
        if (a) { answerSd(dRef.current.run, a); redraw((x) => x + 1); }
        return;
      }
      if (k === 'u' && eRef.current >= P.R) { uploadRun(dRef.current.run); return; }
      skipRef.current();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  const hint = ask ? 'B ▸ BLUETOOTH · C ▸ SD CARD · N ▸ NOT NOW' : e < P.end ? 'ANY KEY ▸ SKIP' : d.counting && !d.xp ? 'COUNTING XP · ANY KEY ▸ CLOSE' : 'ANY KEY ▸ CONTINUE';
  return React.createElement('div', {
    onClick: () => { if (!celeb && !ask) skip(); },
    role: 'dialog', 'aria-label': 'War drive breakdown',
    style: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, zIndex: 110, background: 'rgba(6,6,8,0.975)', overflow: 'hidden', cursor: 'default', userSelect: 'none' },
  }, [
    e < BANNER ? <Banner key="b" e={Math.max(0, e)} d={d} /> : e < P.R ? <Threat key="t" e={e - BANNER} n={P.cams} adverts={d.flockAdverts} /> : <Report key="r" e={e - P.R} d={d} P={P} X={X} u={u} flash={clock.current.flash - P.R} />,
    celeb && levels ? <Celebration key="c" from={levels.from} to={levels.to} onDone={() => setCelebDone(true)} /> : null,
    !celeb && e >= P.end ? <SdCard key="sd" run={d.run} ask={ask} /> : null,
    div({ position: 'absolute', right: 18, bottom: 12, fontFamily: MONO, fontSize: 10, letterSpacing: 1.5, color: t.mute }, hint, 'k'),
  ]);
}

/** The XP shown at report time r (ms): eased from the start count to the end count. */
function xpAt(d: Debrief, X: XpClock, r: number) {
  if (!d.xp) return 0;
  if (X.start == null) return d.xp.from;
  return d.xp.from + (d.xp.to - d.xp.from) * easeOut((r - X.start) / X.fill);
}

// ---------------------------------------------------------------- 1. WAR DRIVE COMPLETE
function Banner({ e, d }: { e: number; d: Debrief }) {
  const t = useTheme();
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const W = Math.min(880, vw - 80), SQ = 120;
  const step = (marks: [number, number][]) => { let v = marks[0][1]; for (const [at, x] of marks) if (e >= at) v = x; return v; };
  const w = e < 1150 ? SQ * step([[0, 0.7], [550, 0.9], [600, 1]]) : e < 4450 ? step([[0, SQ], [1150, 300], [1200, 560], [1270, 800], [1330, W]]) : step([[0, W], [4450, 800], [4550, 520], [4650, 260], [4720, SQ]]);
  const h = e < 1150 ? w : step([[0, 132], [4720, SQ]]);
  const bar = e >= 500 && e < 5150;
  const title = e >= 1450 && e < 4450 && !(e >= 1500 && e < 1530) && !(e >= 1560 && e < 1600);
  const titleOp = e < 4300 ? 1 : Math.max(0, 1 - (e - 4300) / 150);
  const ticks = e >= 600 && e < 4450;
  const extras = e >= 1600 && e < 4300;
  const dither = e >= 4950;
  const typed = (s: string, from: number) => s.slice(0, Math.max(0, Math.floor((e - from) / 22)));
  const box = (style: React.CSSProperties, children?: React.ReactNode, key?: React.Key) => div({ position: 'absolute', left: '50%', top: '50%', ...style }, children, key);
  const reticle = (col: string, s: number) => [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y], i) =>
    box({ width: 9, height: 9, marginLeft: x < 0 ? -s / 2 : s / 2 - 9, marginTop: y < 0 ? -s / 2 : s / 2 - 9, borderColor: col, borderStyle: 'solid', borderWidth: 0,
      [x < 0 ? 'borderLeftWidth' : 'borderRightWidth']: 2, [y < 0 ? 'borderTopWidth' : 'borderBottomWidth']: 2 } as React.CSSProperties, null, `r${i}`));
  const mono = { fontFamily: MONO, fontSize: 9, letterSpacing: 1.5, color: t.acc, whiteSpace: 'nowrap' } as React.CSSProperties;
  const ended = d.run.ended ?? Date.now();
  return div({ position: 'absolute', inset: 0 }, [
    e >= 150 && e < 500 ? div({}, [...reticle('#F4F4F6', 36), box({ width: 4, height: 4, marginLeft: -2, marginTop: -2, background: '#F4F4F6' }, null, 'dot')], 'ret') : null,
    bar ? box({
      width: w, height: h, marginLeft: -w / 2, marginTop: -h / 2, background: t.acc, boxShadow: `0 0 40px ${accA(0.18)}`,
      opacity: dither ? (e < 5050 ? 0.8 : 0.4) : 1,
      WebkitMaskImage: dither ? 'repeating-conic-gradient(#000 0 25%, transparent 0 50%)' : undefined, WebkitMaskSize: dither ? (e < 5050 ? '4px 4px' : '6px 6px') : undefined,
    } as React.CSSProperties, [
      e < 1150 ? div({ position: 'absolute', inset: 0 }, [...reticle('#0A0A0C', 36), box({ width: 4, height: 4, marginLeft: -2, marginTop: -2, background: '#0A0A0C' }, null, 'dot')], 'in') : null,
      e >= 4720 ? box({ marginLeft: -14, marginTop: -26, fontFamily: MONO_MED, fontSize: 40, lineHeight: '52px', color: '#0A0A0C' }, '+', 'plus') : null,
      title ? div({ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: titleOp, fontFamily: SERIF, fontSize: Math.min(40, W / 21), letterSpacing: 2, color: '#0A0A0C', whiteSpace: 'nowrap' }, '+ WAR DRIVE COMPLETE +', 'tt') : null,
      title ? div({ position: 'absolute', left: 16, right: 16, bottom: 14, height: 1, background: '#0A0A0C', opacity: titleOp }, null, 'rule') : null,
      ...(title ? [[8, 8], [-8, 8], [8, -8], [-8, -8]].map(([x, y], i) => div({ position: 'absolute', width: 6, height: 6, background: '#0A0A0C', opacity: titleOp, [x > 0 ? 'left' : 'right']: Math.abs(x), [y > 0 ? 'top' : 'bottom']: Math.abs(y) } as React.CSSProperties, null, `cs${i}`)) : []),
    ], 'bar') : null,
    // Corner ticks just outside the shape.
    ...(ticks ? [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y], i) => box({
      width: 12, height: 12, marginLeft: x < 0 ? -w / 2 - 18 : w / 2 + 6, marginTop: y < 0 ? -h / 2 - 18 : h / 2 + 6, borderColor: t.acc, borderStyle: 'solid', borderWidth: 0,
      [x < 0 ? 'borderLeftWidth' : 'borderRightWidth']: 2, [y < 0 ? 'borderTopWidth' : 'borderBottomWidth']: 2,
    } as React.CSSProperties, null, `tk${i}`)) : []),
    ...(extras ? [
      box({ ...mono, marginLeft: -w / 2, marginTop: -h / 2 - 34 }, typed(`RUNE // RUN ${d.run.id}`, 1600), 'l1'),
      box({ ...mono, marginLeft: w / 2, marginTop: -h / 2 - 34, transform: 'translateX(-100%)' }, typed(durText(runLength(d.run)), 1700), 'l2'),
      box({ ...mono, marginLeft: -w / 2, marginTop: h / 2 + 24 }, typed(d.run.distanceM >= 50 ? distM(d.run.distanceM).toUpperCase() : 'NO DISTANCE', 1800), 'l3'),
      box({ ...mono, marginLeft: w / 2, marginTop: h / 2 + 24, transform: 'translateX(-100%)' }, typed(`ENDED ${pad2(new Date(ended).getHours())}:${pad2(new Date(ended).getMinutes())}`, 1900), 'l4'),
      ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, y], i) => box({ width: 3, height: 3, background: t.acc, marginLeft: x * (w / 2 + 30), marginTop: y * (h / 2 + 30) }, null, `d${i}`)),
      // The red dotted scan row under the bar.
      box({ width: w * 0.7, height: 2, marginLeft: -w * 0.35, marginTop: h / 2 + 48, backgroundImage: 'radial-gradient(circle, #ff246e 1px, transparent 1.5px)', backgroundSize: '7px 2px',
        backgroundPositionX: Math.floor(e / 40) * 7 % 70 }, null, 'scan'),
    ] : []),
  ], 'banner');
}

// ---------------------------------------------------------------- 2. WAR DRIVE BREAKDOWN
function Report({ e, d, P, X, u, flash }: { e: number; d: Debrief; P: ReturnType<typeof plan>; X: XpClock; u: Up; flash: number }) {
  const t = useTheme();
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
  const W = Math.min(1180, vw - 40), H = Math.min(680, vh - 64);
  const on = (at: number) => e >= at;
  // A pop that lands on its sound: fully there on its first frame, flashed bright, settling over three.
  const pop = (at: number): React.CSSProperties => {
    const f = Math.floor((e - at) / 33);
    return f < 0 ? { opacity: 0 } : f >= 3 ? {} : { filter: `brightness(${[1.9, 1.4, 1.15][f]})`, transform: `translateX(${[-4, -1, 0][f]}px)` };
  };
  const label = (s: string, key: string) => div({ fontFamily: SANS_BOLD, fontSize: 12, letterSpacing: 1.5, color: t.fg, margin: '0 0 8px' }, s, key);
  const frame = Math.min(1, e / 200);
  const section = e < P.tallyAt ? 0 : e < P.typesAt ? 1 : 2;

  // XP
  const xpNow = xpAt(d, X, e);
  const L = levelOf(xpNow);
  const filling = d.xp && X.start != null && e >= X.start && e < X.start + X.fill;
  const gainAt = (k: number) => (X.start == null ? Infinity : X.start + X.fill * 0.4 + k * 140);
  const lit = e - flash < 160 && e - flash >= 0;
  const gained = d.xp ? Math.round(xpNow - d.xp.from) : 0;
  const stripes = 'repeating-linear-gradient(135deg, #24242b 0 7px, #2e2e36 7px 14px)';
  const stripeShift = d.counting && !d.xp ? `${Math.floor(e / 60) % 20}px 0` : '0 0';
  const xpBlock = [
    label('XP REPORT', 'xl'),
    div({ display: 'flex', height: 42, ...pop(XP_AT) }, [
      div({ width: 58, background: lit ? t.acc : '#1A1A20', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: PIXEL, fontSize: 18, color: lit ? t.ink : t.acc }, d.xp ? String(L.level) : '–', 'lv'),
      div({ flex: 1, position: 'relative', background: stripes, backgroundSize: '19.8px 19.8px', backgroundPosition: stripeShift }, d.xp ? [
        div({ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${(lit ? 1 : L.frac) * 100}%`,
          background: filling ? `linear-gradient(90deg, ${t.acc} calc(100% - 46px), #F3FFD0 calc(100% - 8px), #FFFFFF)` : t.acc }, null, 'f'),
        // On the fill in black, or beside a short fill in white, so the stripes never hide it.
        div({ position: 'absolute', left: L.frac < 0.4 && !lit ? `calc(${L.frac * 100}% + 10px)` : 10, top: 0, bottom: 0, display: 'flex', alignItems: 'center', fontFamily: MONO_MED, fontSize: 11, letterSpacing: 1, color: L.frac < 0.4 && !lit ? t.fg : '#0A0A0C', whiteSpace: 'nowrap' },
          L.max ? 'MAX LEVEL' : `${fmt(L.into)} / ${fmt(L.need)} XP`, 'tx'),
      ] : div({ position: 'absolute', left: 10, top: 0, bottom: 0, display: 'flex', alignItems: 'center', fontFamily: MONO, fontSize: 11, letterSpacing: 1, color: d.counting ? t.acc : t.sub }, d.counting ? `COUNTING XP${'.'.repeat(1 + Math.floor(e / 400) % 3)}` : 'XP NOT MEASURED FOR THIS RUN', 'na'), 'bar'),
      div({ width: 40, background: '#34343c', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: PIXEL, fontSize: 14, color: t.mute }, d.xp && !L.max ? String(L.level + 1) : '', 'nx'),
    ], 'xb'),
    d.xp ? div({ display: 'flex', alignItems: 'baseline', gap: 12, margin: '14px 0 12px', ...pop(XP_AT + 100) }, [
      div({ fontFamily: PIXEL, fontSize: 34, color: t.acc }, `+${fmt(gained)}`, 'n'),
      div({ fontFamily: MONO_MED, fontSize: 12, letterSpacing: 2, color: t.acc }, 'XP', 'u'),
      levelOf(d.xp.to).level > levelOf(d.xp.from).level ? div({ fontFamily: MONO, fontSize: 11, color: t.violet2, marginLeft: 'auto' }, `LV ${levelOf(d.xp.from).level} ▸ ${levelOf(d.xp.to).level}`, 'lv') : null,
    ], 'big') : div({ fontFamily: MONO, fontSize: 11, lineHeight: '17px', color: t.sub, margin: '12px 0' }, d.counting ? 'Counting this run against everything you have logged. The bar fills when it is done.' : 'This run’s XP was not kept: Rune opened partway through it, or it ran before breakdowns. Profile › Levels has your total.', 'why'),
    ...d.gains.map((g, k) => div({ display: 'flex', alignItems: 'center', height: 30, padding: '0 10px', marginBottom: 4, background: '#C9C8D0', color: '#0A0A0C', ...pop(gainAt(k)) }, [
      div({ fontFamily: MONO, fontSize: 11, flex: 1 }, g.label, 'l'),
      div({ fontFamily: MONO_MED, fontSize: 11 }, `+${fmt(g.xp)} XP`, 'x'),
    ], `g${k}`)),
    d.xp && !d.gains.length ? div({ fontFamily: MONO, fontSize: 11, color: t.sub, ...pop(gainAt(0)) }, 'Nothing new for XP this run: everything heard was already in your logs.', 'none') : null,
  ];

  // Capture tallies: each lands, counts up, and stays lit until the next one lands.
  const lastRow = d.tallies.reduce((a, _, k) => (on(P.tallyAt + k * 260) ? k : a), -1);
  const rows = d.tallies.map((x, k) => {
    const at = P.tallyAt + k * 260;
    const hot = k === lastRow && e < P.typesAt + 100;
    const n = Math.round(x.n * easeOut((e - at) / 500));
    return div({ display: 'flex', alignItems: 'stretch', height: 40, marginBottom: 4, background: hot ? t.hi : '#15151A', ...pop(at) }, [
      div({ width: 40, background: x.color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: MONO_MED, fontSize: 11, color: '#0A0A0C' }, x.glyph, 'g'),
      div({ flex: 1, padding: '0 12px', display: 'flex', flexDirection: 'column', justifyContent: 'center' }, [
        div({ fontFamily: SANS_BOLD, fontSize: 14, color: hot ? '#0A0A0C' : t.fg }, x.label, 'l'),
        div({ fontFamily: MONO, fontSize: 9, letterSpacing: 1, color: hot ? '#3a3a44' : t.mute }, x.sub.toUpperCase(), 's'),
      ], 'm'),
      div({ padding: '0 14px', display: 'flex', alignItems: 'center', fontFamily: PIXEL, fontSize: 20, color: hot ? '#0A0A0C' : x.n ? t.fg : t.mute }, `×${fmt(n)}`, 'n'),
    ], x.id);
  });

  // Device types: the cursor brackets each tile as it is checked.
  const cur = d.kinds.reduce((a, _, k) => (on(P.typesAt + k * 200) ? k : a), -1);
  const corner = (i: number, col: string) => {
    const [x, y] = [[-1, -1], [1, -1], [-1, 1], [1, 1]][i];
    return div({ position: 'absolute', width: 8, height: 8, [x < 0 ? 'left' : 'right']: -5, [y < 0 ? 'top' : 'bottom']: -5, borderColor: col, borderStyle: 'solid', borderWidth: 0,
      [x < 0 ? 'borderLeftWidth' : 'borderRightWidth']: 2, [y < 0 ? 'borderTopWidth' : 'borderBottomWidth']: 2 } as React.CSSProperties, null, `c${i}`);
  };
  const tiles = d.kinds.length ? div({ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, opacity: on(P.typesAt - 150) ? 1 : 0 }, d.kinds.map((k, i) => {
    const done = i <= cur, here = i === cur && e < P.sumAt;
    return div({ position: 'relative', height: 54, padding: '7px 9px', background: '#15151A', border: `1px solid ${done ? k.color : t.line}`, opacity: done ? 1 : 0.28, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }, [
      div({ display: 'flex', alignItems: 'center', gap: 6 }, [div({ width: 7, height: 7, background: k.color }, null, 'sq'), div({ fontFamily: MONO, fontSize: 10, letterSpacing: 0.5, color: t.sub, whiteSpace: 'nowrap', overflow: 'hidden' }, k.label.toUpperCase(), 'l')], 'h'),
      div({ fontFamily: PIXEL, fontSize: 18, color: done ? t.fg : t.mute }, done ? fmt(k.n) : '–', 'n'),
      done ? div({ position: 'absolute', right: 6, bottom: 6, width: 14, height: 14, borderRadius: 7, background: t.acc, color: t.ink, fontSize: 10, lineHeight: '14px', textAlign: 'center', fontFamily: MONO_MED }, '✓', 'ok') : null,
      ...(here ? [0, 1, 2, 3].map((c) => corner(c, '#F4F4F6')) : []),
    ], k.id);
  })) : div({ fontFamily: MONO, fontSize: 11, lineHeight: '17px', color: t.sub, opacity: on(P.typesAt) ? 1 : 0 }, 'No device with a telling name this run. Trackers like AirTags send no name, so they only show on the boards’ live detection.', 'none');

  const r = d.run;
  return div({ position: 'absolute', left: '50%', top: '50%', width: W, height: H, marginLeft: -W / 2, marginTop: -H / 2, display: 'flex', flexDirection: 'column',
    clipPath: `inset(0 ${Math.round((1 - frame) * 100)}% 0 0)` }, [
    // Header
    div({ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 12, borderBottom: `1px solid ${t.line}`, marginBottom: 16 }, [
      div({ background: t.acc, color: t.ink, fontFamily: SANS_BOLD, fontSize: 18, letterSpacing: 1, padding: '4px 10px' }, 'WAR DRIVE BREAKDOWN', 'h'),
      ...['XP', 'CAPTURES', 'DEVICE TYPES'].map((s, i) => div({ fontFamily: MONO_MED, fontSize: 10, letterSpacing: 1.5, padding: '5px 9px', background: i === section ? t.fg : '#1A1A20', color: i === section ? '#0A0A0C' : t.mute }, s, s)),
      div({ flex: 1 }, null, 'f'),
      div({ fontFamily: MONO, fontSize: 10, letterSpacing: 1, color: t.mute, whiteSpace: 'nowrap' }, `RUN ${r.id} · ${durText(runLength(r))}${r.distanceM >= 50 ? ` · ${distM(r.distanceM).toUpperCase()}` : ''}`, 'm'),
    ], 'hd'),
    div({ flex: 1, display: 'flex', gap: 28, minHeight: 0 }, [
      div({ width: '40%', display: 'flex', flexDirection: 'column' }, xpBlock, 'left'),
      div({ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }, [
        on(P.tallyAt - 150) ? label('CAPTURE REPORT', 'cl') : null,
        ...rows,
        on(P.typesAt - 150) ? div({ height: 10 }, null, 'sp') : null,
        on(P.typesAt - 150) ? label('DEVICE TYPES', 'tl') : null,
        tiles,
      ], 'right'),
    ], 'body'),
    // The summary row.
    on(P.sumAt) ? div({ display: 'flex', alignItems: 'stretch', height: 44, marginTop: 12, background: '#1A1324', border: `1px solid ${t.violet}`, paddingRight: 6, ...pop(P.sumAt) }, [
      div({ width: 44, background: t.violet, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: MONO_MED, fontSize: 16, color: '#0A0A0C' }, '✓', 'g'),
      div({ flex: 1, minWidth: 0, padding: '0 14px', display: 'flex', flexDirection: 'column', justifyContent: 'center' }, [
        div({ fontFamily: SANS_BOLD, fontSize: 14, color: t.fg }, 'REPORT SUMMARY', 'l'),
        div({ fontFamily: MONO, fontSize: 10, color: t.violet2 }, `War drive logged: ${fmt(sum(d.tallies.filter((x) => x.id !== 'ssid').map((x) => x.n)))} captures, ${Object.keys(r.devices).length} device${Object.keys(r.devices).length === 1 ? '' : 's'}. Saved in Drive › History.`, 's'),
      ], 'm'),
      // Upload: the button, then what it is doing.
      div({ display: 'flex', alignItems: 'center', gap: 12, padding: '0 6px 0 0', maxWidth: '55%' }, [
        u.phase === 'idle' ? null : div({ fontFamily: MONO, fontSize: 10, lineHeight: '13px', color: u.phase === 'error' || (u.phase === 'done' && !u.ok) ? t.bad : u.phase === 'done' ? t.acc : t.sub,
          overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', textAlign: 'right' } as React.CSSProperties, u.text, 'st'),
        React.createElement('button', {
          key: 'b', disabled: u.phase === 'waiting' || u.phase === 'sending',
          onClick: (ev: any) => { ev.stopPropagation(); uploadRun(r); },
          'aria-label': 'Upload this drive to your upload services',
          style: { border: 0, cursor: 'pointer', padding: '7px 12px', fontFamily: MONO_MED, fontSize: 11, letterSpacing: 1.5, whiteSpace: 'nowrap',
            background: u.phase === 'waiting' || u.phase === 'sending' ? '#2A2A31' : t.acc, color: u.phase === 'waiting' || u.phase === 'sending' ? t.sub : t.ink },
        }, u.phase === 'waiting' ? 'QUEUED' : u.phase === 'sending' ? 'SENDING…' : u.phase === 'done' ? 'U ▸ UPLOAD AGAIN' : 'U ▸ UPLOAD'),
      ], 'up'),
    ], 'sum') : null,
  ], 'report');
}

// ---------------------------------------------------------------- 1b. THREAT ENCOUNTERED (a Flock this run)
// Timed on the reference clip: a red alert panel slams in, a blue panel wipes in beside it and its
// rows glitch into place, the alert line swaps to the protocol line in a blinking box, then it all
// folds into one red band across the screen over a field of + marks, and cuts.
export const THREAT_MS = 3700;
/** The threat card's sounds (ms from its start), each on the frame its element appears. */
export const THREAT_EV: [number, Sfx][] = [[0, 'alarm'], [500, 'glitch'], [750, 'chatter'], [1000, 'glitch'], [1250, 'tick'], [1600, 'chirp'], [2500, 'impact'], [2620, 'tick'], [3550, 'cut']];
const RED = '#FF2A3A', BLUE = '#3414FF', INK = '#0A0A0C';
/** n: unique Flock cameras logged; adverts: the Biscuits' advert counter (n can be 0 without GPS). */
export function Threat({ e, n, adverts = 0 }: { e: number; n: number; adverts?: number }) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const W = Math.min(1000, vw - 80), H = 280;
  const step = (marks: [number, number][]) => { let v = marks[0][1]; for (const [at, x] of marks) if (e >= at) v = x; return v; };
  const proto = e >= 1600;
  const blink = Math.floor((e - 1600) / 125) % 2 === 0;
  const band = e >= 2500;
  const rows = 7;
  const label = proto ? '+ PRTCL AVICIDE_RDY +' : null;
  const mono = (c: string) => ({ fontFamily: MONO, fontSize: 9, letterSpacing: 1.2, color: c, whiteSpace: 'nowrap' } as React.CSSProperties);
  const field = div({ position: 'absolute', inset: 0, opacity: band ? 1 : 0,
    backgroundImage: `linear-gradient(${RED}22 1px, transparent 1px), linear-gradient(90deg, ${RED}22 1px, transparent 1px)`, backgroundSize: '64px 64px', backgroundPosition: '-0.5px -0.5px' }, null, 'field');
  if (e >= 3550) return div({ position: 'absolute', inset: 0 }, e < 3640 ? div({ position: 'absolute', left: '10%', right: '25%', top: '42%', height: 90, background: BLUE, opacity: 0.85, transform: `skewX(-18deg)` }, null, 'g') : null, 'cut');
  if (band) {
    // The fold: the left panel stretches into a band across the whole screen.
    const k = step([[2500, 0.55], [2560, 0.8], [2620, 1]]);
    const bh = step([[2500, 150], [2560, 96], [2620, 64]]);
    const seg = Math.floor(e / 90) % 4;
    return div({ position: 'absolute', inset: 0, background: '#0D0D10' }, [
      field,
      div({ position: 'absolute', left: `${(1 - k) * 50}%`, right: `${(1 - k) * 50}%`, top: '50%', height: bh, marginTop: -bh / 2, background: RED,
        backgroundImage: `repeating-linear-gradient(90deg, transparent 0 ${180 + seg * 20}px, #c41a28 ${180 + seg * 20}px ${260 + seg * 20}px)` }, null, 'band'),
      div({ position: 'absolute', left: 0, right: 0, top: '50%', marginTop: -20, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center' },
        div({ padding: '4px 14px', background: blink ? INK : 'transparent', color: blink ? RED : INK, fontFamily: PIXEL, fontSize: 24, letterSpacing: 2 }, label, 't'), 'tb'),
    ], 'threat');
  }
  // Panel slam: three frames from a squashed bar to full size.
  const sx = step([[0, 0.35], [50, 0.8], [100, 1]]);
  const blueW = e < 500 ? 0 : step([[500, 0.25], [560, 0.6], [640, 0.9], [720, 1]]);
  const blueOp = e < 640 ? 0.55 : 1;
  const leftW = W * 0.44;
  const rowStyle = (i: number): React.CSSProperties => {
    if (e < 750) return { opacity: 0 };
    if (e < 1250) { // glitch: each row jumps to a random width and offset every 60 ms
      const r = Math.sin((i + 1) * 97.3 + Math.floor(e / 60) * 13.1) * 0.5 + 0.5;
      return { width: `${30 + r * 70}%`, marginLeft: `${(1 - r) * 35}%`, background: INK };
    }
    return { width: '100%', background: INK, backgroundImage: `repeating-linear-gradient(0deg, transparent 0 5px, ${RED} 5px 6px)`, backgroundSize: '100% 100%', backgroundRepeat: 'no-repeat', backgroundPosition: 'center', backgroundClip: 'content-box' };
  };
  return div({ position: 'absolute', left: '50%', top: '50%', width: W, height: H, marginLeft: -W / 2, marginTop: -H / 2, transform: `scaleY(${sx})` }, [
    // End blocks with their cell grids.
    div({ position: 'absolute', left: 0, top: 40, width: 46, height: 200, background: RED, backgroundImage: `linear-gradient(${INK} 1px, transparent 1px), linear-gradient(90deg, ${INK} 1px, transparent 1px)`, backgroundSize: '23px 23px' }, null, 'lb'),
    div({ position: 'absolute', right: 0, top: 40, width: 46, height: 200, background: RED, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 3, padding: '62px 5px' },
      [0, 1, 2, 3].map((i) => div({ background: INK, opacity: 0.85 }, null, i)), 'rb'),
    // One red bar end to end; the alert sits on its left, the blue panel covers the rest.
    div({ position: 'absolute', left: 46, right: 46, top: 90, height: 100, background: RED }, null, 'bar'),
    // The alert panel.
    div({ position: 'absolute', left: 46, top: 90, width: leftW - 46, height: 100, background: RED, display: 'flex', alignItems: 'center', gap: 16, padding: '0 18px', boxSizing: 'border-box' }, [
      React.createElement('svg', { key: 'i', width: 54, height: 50, viewBox: '0 0 54 50' }, [
        React.createElement('path', { key: 'p', d: 'M27 3 L51 46 L3 46 Z', fill: 'none', stroke: INK, strokeWidth: 5, strokeLinejoin: 'round' }),
        React.createElement('rect', { key: 'a', x: 24.5, y: 17, width: 5, height: 15, fill: INK }),
        React.createElement('rect', { key: 'b', x: 24.5, y: 36, width: 5, height: 5, fill: INK }),
      ]),
      proto
        ? div({ padding: '3px 8px', background: blink ? INK : 'transparent', color: blink ? RED : INK, fontFamily: PIXEL, fontSize: 18, lineHeight: '22px', letterSpacing: 1, whiteSpace: 'nowrap' }, 'PRTCL AVICIDE_RDY', 'pr')
        : div({ color: INK, fontFamily: PIXEL, fontSize: 22, lineHeight: '24px', letterSpacing: 1 }, ['THREAT', React.createElement('br', { key: 'br' }), 'ENCOUNTERED'], 'tx'),
    ], 'alert'),
    div({ position: 'absolute', left: 52, top: 52, color: RED, fontFamily: PIXEL, fontSize: 18, letterSpacing: 1 }, n ? `FLOCK ×${n}` : 'FLOCK', 'n'),
    div({ position: 'absolute', left: 52, top: 200, display: 'flex', flexDirection: 'column', gap: 2 }, [
      div(mono(RED), 'SIG MATCH  FLOCK SAFETY / ALPR', 'a'),
      div(mono(RED), `CAMERAS  ${n}${adverts ? `  ·  ADVERTS  ${adverts}` : ''}`, 'b'),
      div(mono(RED), proto ? 'AVICIDE  ARMED: CHECK IT ON SITE' : 'AVICIDE  STANDBY', 'c'),
    ], 'st'),
    // The blue panel and its rows.
    blueW ? div({ position: 'absolute', left: leftW, top: 10, width: (W - 56 - leftW) * blueW, height: H - 20, background: BLUE, opacity: blueOp, overflow: 'hidden' }, [
      ...[[4, 4], [-4, 4], [4, -4], [-4, -4]].map(([x, y], i) => div({ position: 'absolute', width: 8, height: 8, background: RED, [x > 0 ? 'left' : 'right']: 4, [y > 0 ? 'top' : 'bottom']: 4 } as React.CSSProperties, null, `c${i}`)),
      div({ position: 'absolute', left: '18%', right: '18%', top: 22, bottom: 22, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }, Array.from({ length: rows }, (_, i) =>
        div({ height: 24, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 6px', boxSizing: 'border-box', ...rowStyle(i) }, [
          div(mono(BLUE), `FLK-${pad2(i + 1)}`, 'l'), div(mono(BLUE), e < 1250 ? '' : i < n ? 'LOGGED' : '–', 'r'),
        ], i)), 'rows'),
    ], 'blue') : null,
    blueW ? div({ position: 'absolute', left: leftW, top: -22, color: RED, fontFamily: SANS_BOLD, fontSize: 20, letterSpacing: 1, opacity: e < 600 ? 0.4 : 1, whiteSpace: 'nowrap' }, '!ALPR_SIGNATURE_MATCH!', 'title') : null,
    // Bracket rules either side of the blue panel.
    ...[10, H - 12].flatMap((y, i) => [
      div({ position: 'absolute', left: leftW - 120, top: y, width: 100, height: 2, background: RED }, null, `rl${i}`),
      div({ position: 'absolute', right: 10, top: y, width: 90, height: 2, background: RED }, null, `rr${i}`),
    ]),
  ], 'threat');
}
