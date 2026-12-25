// Rune's sound cues (Settings > Sound), made with Web Audio: no sound files. Each cue can be turned
// off, and all share one volume. They play on this computer's current output (Settings > Sound).
//   alert    a device on SIGINT > Alert list was heard again (a new encounter)
//   message  a Meshtastic / MeshCore message arrived on SIGINT > Mesh
//   drive    a wardrive started (rising) or ended (falling)
//   upload   automatic or manual uploads finished with something sent
import { useEffect, useState } from 'react';
import { subscribeAlerts } from './alerts/store';
import { connected, subscribeLink } from './boards/link';
import { counts } from './devices/runs';

export type Cue = 'alert' | 'message' | 'drive' | 'driveEnd' | 'upload';
export type CueSetting = 'alert' | 'message' | 'drive' | 'upload';
export type SoundCfg = { on: boolean; vol: number; cues: Record<CueSetting, boolean> };
const KEY = 'rune.sound';
const DEFAULT: SoundCfg = { on: true, vol: 0.6, cues: { alert: true, message: true, drive: true, upload: false } };

let cfg: SoundCfg = (() => {
  try { const j = JSON.parse(localStorage.getItem(KEY) || 'null'); if (j && typeof j === 'object') return { ...DEFAULT, ...j, cues: { ...DEFAULT.cues, ...(j.cues || {}) } }; } catch { /* defaults */ }
  return DEFAULT;
})();
const listeners = new Set<(c: SoundCfg) => void>();
export const getSound = () => cfg;
export function setSound(p: Partial<SoundCfg>) {
  cfg = { ...cfg, ...p, cues: { ...cfg.cues, ...(p.cues || {}) } };
  try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch { /* private mode */ }
  listeners.forEach((l) => l(cfg));
}
export function useSound(): SoundCfg {
  const [c, setC] = useState(cfg);
  useEffect(() => { listeners.add(setC); return () => { listeners.delete(setC); }; }, []);
  return c;
}

// ------------------------------------------------------------------ synth
let ctx: AudioContext | null = null;
function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const A = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!A) return null;
  if (!ctx) ctx = new A();
  if (ctx!.state === 'suspended') ctx!.resume().catch(() => {});
  return ctx;
}
// One note: frequency glide f0 → f1 over dur, with a quick attack and an exponential release.
function note(a: AudioContext, at: number, f0: number, f1: number, dur: number, gain: number, type: OscillatorType = 'square') {
  const o = a.createOscillator(), g = a.createGain(), lp = a.createBiquadFilter();
  o.type = type;
  o.frequency.setValueAtTime(f0, at);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), at + dur);
  lp.type = 'lowpass'; lp.frequency.value = 3800;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(lp); lp.connect(g); g.connect(a.destination);
  o.start(at); o.stop(at + dur + 0.02);
}
const PATTERNS: Record<Cue, (a: AudioContext, t: number, v: number) => void> = {
  // Urgent: three hard two-tone pulses.
  alert: (a, t, v) => { for (let i = 0; i < 3; i++) { note(a, t + i * 0.22, 1320, 1320, 0.09, v); note(a, t + i * 0.22 + 0.1, 880, 880, 0.09, v); } },
  // Message: a soft rising chirp pair.
  message: (a, t, v) => { note(a, t, 660, 990, 0.09, v * 0.7, 'triangle'); note(a, t + 0.11, 990, 1480, 0.12, v * 0.7, 'triangle'); },
  // Drive on: rising sweep; off: falling.
  drive: (a, t, v) => { note(a, t, 330, 990, 0.25, v * 0.6, 'sawtooth'); note(a, t + 0.27, 1320, 1320, 0.06, v * 0.5); },
  driveEnd: (a, t, v) => { note(a, t, 990, 330, 0.3, v * 0.6, 'sawtooth'); },
  // Upload: a bright confirm.
  upload: (a, t, v) => { note(a, t, 784, 784, 0.08, v * 0.6, 'triangle'); note(a, t + 0.09, 1047, 1047, 0.08, v * 0.6, 'triangle'); note(a, t + 0.18, 1568, 1568, 0.16, v * 0.6, 'triangle'); },
};
const setting = (c: Cue): CueSetting => (c === 'driveEnd' ? 'drive' : c);
const lastAt: Partial<Record<Cue, number>> = {};
/** Play a cue if sound and that cue are on. force: play anyway (the Test buttons). */
export function playCue(c: Cue, force = false) {
  if (!force && (!cfg.on || !cfg.cues[setting(c)])) return;
  const now = Date.now();
  if (!force && now - (lastAt[c] ?? 0) < 1500) return;      // no machine-gunning
  lastAt[c] = now;
  const a = audio();
  if (!a) return;
  PATTERNS[c](a, a.currentTime + 0.02, 0.25 * Math.max(0, Math.min(1, cfg.vol)));
}

// ------------------------------------------------------------------ hooks
let hooked = false;
/** Start listening for the events that have cues. Called once by the HUD. */
export function startSoundCues() {
  if (hooked || typeof window === 'undefined') return;
  hooked = true;
  // Alerts: a new encounter (a new live entry or a new start time).
  const seen = new Map<string, number>();
  let first = true;
  subscribeAlerts((s) => {
    let fresh = false;
    for (const a of s.live) { if (seen.get(a.key) !== a.startedAt) { if (!first) fresh = true; seen.set(a.key, a.startedAt); } }
    first = false;
    if (fresh) playCue('alert');
  });
  // Drive: a connected board starting or stopping a Rune run (not one scanning by itself since boot).
  let driving: boolean | null = null;
  subscribeLink((lk) => {
    const d = connected(lk).some(counts);
    if (driving !== null && d !== driving) playCue(d ? 'drive' : 'driveEnd');
    driving = d;
  });
  // Mesh: an incoming message newer than any seen.
  const mesh = (window as any).runeMesh;
  if (mesh) {
    let newest = Infinity;
    mesh.state().then((s: any) => { newest = Math.max(0, ...((s?.messages || []).map((m: any) => m.time))); }).catch(() => { newest = 0; });
    mesh.onEvent((m: any) => {
      if ((m.t !== 'messages' && m.t !== 'changed') || newest === Infinity) return;
      const inc = (m.messages || []).filter((x: any) => !x.outgoing && x.time > newest);
      newest = Math.max(newest, ...(m.messages || []).map((x: any) => x.time));
      if (inc.length) playCue('message');
    });
  }
  // Uploads: a run that sent something.
  (window as any).runeUploads?.onEvent((m: any) => { if (m.t === 'done' && m.sent > 0) playCue('upload'); });
}

// ------------------------------------------------------------------ war drive debrief
// The breakdown after a run (devices/debrief.tsx), on the Drive cue's switch. Built for weight rather
// than beeps: every sound goes through one bus with soft saturation (so the sub's harmonics carry on
// a small speaker), a compressor that glues the layers, and a dark generated reverb for the tails.
// Hits are a pitch-dropping sub, a 100-200 Hz body and a short noise transient; the held bed under
// the banner is a low detuned chord through a slow-opening filter.
export type Sfx = 'thump' | 'impact' | 'hold' | 'stretch' | 'swell' | 'close' | 'row' | 'tick' | 'level' | 'done'
  | 'alarm' | 'glitch' | 'chirp' | 'cut' | 'chatter' | 'unlock';
type Bus = { dry: AudioNode; verb: AudioNode };
let bus: Bus | null = null;
let noiseBuf: AudioBuffer | null = null;
function noiseBuffer(a: AudioContext) {
  if (!noiseBuf) {
    noiseBuf = a.createBuffer(1, a.sampleRate * 2, a.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}
function fxBus(a: AudioContext): Bus {
  if (bus) return bus;
  const dry = a.createGain();
  const shaper = a.createWaveShaper();
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) { const x = (i / (curve.length - 1)) * 2 - 1; curve[i] = Math.tanh(2.2 * x) / Math.tanh(2.2); }
  shaper.curve = curve; shaper.oversample = '4x';
  const comp = a.createDynamicsCompressor();
  comp.threshold.value = -20; comp.knee.value = 8; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.3;
  // Reverb: two seconds of decaying noise, darker as it goes.
  const len = Math.floor(a.sampleRate * 2.4), ir = a.createBuffer(2, len, a.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) { const k = i / len; lp += (Math.random() * 2 - 1 - lp) * (0.5 - 0.42 * k); d[i] = lp * Math.pow(1 - k, 2.6); }
  }
  const conv = a.createConvolver(); conv.buffer = ir;
  const verb = a.createGain(); verb.gain.value = 0.9;
  const vlp = a.createBiquadFilter(); vlp.type = 'lowpass'; vlp.frequency.value = 2600;
  dry.connect(shaper); shaper.connect(comp); comp.connect(a.destination);
  verb.connect(conv); conv.connect(vlp); vlp.connect(comp);
  bus = { dry, verb };
  return bus;
}
type Env = { at: number; dur: number; gain: number; attack?: number; verb?: number };
// Route a voice to the bus, with an envelope and a reverb send.
function voice(a: AudioContext, src: AudioNode, e: Env) {
  const b = fxBus(a), g = a.createGain();
  const atk = e.attack ?? 0.003;
  g.gain.setValueAtTime(0.0001, e.at);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, e.gain), e.at + atk);
  g.gain.exponentialRampToValueAtTime(0.0001, e.at + Math.max(atk + 0.01, e.dur));
  src.connect(g); g.connect(b.dry);
  if (e.verb) { const s = a.createGain(); s.gain.value = e.verb; g.connect(s); s.connect(b.verb); }
}
function osc(a: AudioContext, e: Env & { f0: number; f1?: number; glide?: number; type?: OscillatorType; lp?: number; lp1?: number }) {
  const o = a.createOscillator();
  o.type = e.type ?? 'sine';
  o.frequency.setValueAtTime(e.f0, e.at);
  if (e.f1) o.frequency.exponentialRampToValueAtTime(Math.max(15, e.f1), e.at + (e.glide ?? e.dur));
  let out: AudioNode = o;
  if (e.lp) {
    const f = a.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.8;
    f.frequency.setValueAtTime(e.lp, e.at);
    if (e.lp1) f.frequency.exponentialRampToValueAtTime(e.lp1, e.at + e.dur);
    o.connect(f); out = f;
  }
  voice(a, out, e);
  o.start(e.at); o.stop(e.at + e.dur + 0.05);
}
function hiss(a: AudioContext, e: Env & { f: number; f1?: number; type?: BiquadFilterType; q?: number }) {
  const s = a.createBufferSource(), f = a.createBiquadFilter();
  s.buffer = noiseBuffer(a); s.loop = true;
  f.type = e.type ?? 'lowpass'; f.Q.value = e.q ?? 0.7;
  f.frequency.setValueAtTime(e.f, e.at);
  if (e.f1) f.frequency.exponentialRampToValueAtTime(e.f1, e.at + e.dur);
  s.connect(f); voice(a, f, e);
  s.start(e.at, Math.random()); s.stop(e.at + e.dur + 0.05);
}
// The core hit: sub drop, body, transient. size 0..1 scales length and tail.
function hit(a: AudioContext, at: number, v: number, size: number, pitch = 1) {
  osc(a, { at, f0: 72 * pitch, f1: 30, glide: 0.25 + size * 0.5, dur: 0.5 + size * 1.1, gain: v * 2.6, verb: 0.15 + size * 0.3 });
  osc(a, { at, f0: 190 * pitch, f1: 62, glide: 0.09 + size * 0.08, dur: 0.18 + size * 0.25, gain: v * 1.6, type: 'triangle', verb: 0.25 });
  hiss(a, { at, f: 2200, f1: 300, dur: 0.05 + size * 0.12, gain: v * (0.7 + size * 0.5), verb: 0.4 });
  hiss(a, { at, f: 1800, type: 'highpass', dur: 0.025 + size * 0.015, gain: v * (0.35 + size * 0.3), verb: 0.2 }); // the crack on the front
}
// A low, inharmonic metal ring: plate struck far away.
function ring(a: AudioContext, at: number, v: number, base = 310) {
  [1, 1.47, 2.09, 2.76].forEach((m, i) => osc(a, { at, f0: base * m, dur: 1.4 - i * 0.25, gain: v * 0.16 / (i + 1), verb: 0.9 }));
}
const SFX: Record<Sfx, (a: AudioContext, t: number, v: number, i: number) => void> = {
  thump: (a, t, v) => { hit(a, t, v, 0.5); },
  impact: (a, t, v) => {
    hit(a, t, v * 1.15, 1);
    hiss(a, { at: t, f: 500, f1: 90, type: 'bandpass', q: 0.6, dur: 0.9, gain: v * 0.55, attack: 0.01, verb: 0.6 });
    ring(a, t + 0.01, v, 260);
  },
  hold: (a, t, v) => {
    // Low detuned minor bed (A1, E2, C3) through a filter that opens and closes over the hold.
    [[55, 'sawtooth', 0.5], [55.4, 'sawtooth', 0.35], [82.4, 'sawtooth', 0.32], [130.8, 'triangle', 0.22]].forEach(([f, ty, g]) =>
      osc(a, { at: t, f0: f as number, type: ty as OscillatorType, dur: 3.6, attack: 0.6, gain: v * (g as number), lp: 180, lp1: 700, verb: 0.5 }));
    hiss(a, { at: t, f: 900, f1: 300, type: 'bandpass', q: 0.5, dur: 3.4, attack: 0.8, gain: v * 0.12, verb: 0.7 });
  },
  stretch: (a, t, v) => {
    hiss(a, { at: t, f: 250, f1: 1400, type: 'bandpass', q: 1.4, dur: 0.24, attack: 0.02, gain: v * 0.6, verb: 0.3 });
    for (let k = 0; k < 4; k++) osc(a, { at: t + k * 0.055, f0: 140 - k * 12, f1: 60, dur: 0.07, gain: v * 0.9, type: 'triangle' });
  },
  swell: (a, t, v) => {
    hiss(a, { at: t, f: 180, f1: 3200, dur: 0.45, attack: 0.4, gain: v * 0.5, verb: 0.5 });
    osc(a, { at: t, f0: 40, f1: 70, dur: 0.45, attack: 0.4, gain: v * 1.6 });
  },
  close: (a, t, v) => { hit(a, t, v * 0.9, 0.45, 0.9); ring(a, t, v * 0.6, 220); },
  row: (a, t, v, i) => { hit(a, t, v * 0.6, 0.12, [1, 0.92, 1.08, 0.96][i % 4]); hiss(a, { at: t, f: 3200, type: 'bandpass', q: 1.5, dur: 0.03, gain: v * 0.25 }); },
  tick: (a, t, v) => { osc(a, { at: t, f0: 260, f1: 90, dur: 0.05, gain: v * 0.6, type: 'triangle' }); hiss(a, { at: t, f: 2800, type: 'bandpass', q: 2, dur: 0.02, gain: v * 0.2 }); },
  level: (a, t, v) => {
    hit(a, t, v * 1.3, 1.2, 0.85);
    ring(a, t, v * 1.1, 196);
    [[110, 0.3], [164.8, 0.22], [220, 0.16]].forEach(([f, g]) => osc(a, { at: t + 0.02, f0: f, type: 'sawtooth', dur: 1.8, attack: 0.02, gain: v * g, lp: 1400, lp1: 200, verb: 0.6 }));
  },
  // Threat (a Flock camera this run): a pressure bed with a steady alarm whine for the whole card,
  // data-glitch bursts, a falling chirp when the protocol line comes up, and a hard cut at the end.
  alarm: (a, t, v) => {
    hit(a, t, v * 1.2, 0.9, 0.8);
    hiss(a, { at: t, f: 140, f1: 90, dur: 3.7, attack: 0.08, gain: v * 0.9, verb: 0.3 });
    osc(a, { at: t, f0: 41, f1: 38, dur: 3.7, attack: 0.1, gain: v * 1.6 });
    osc(a, { at: t + 0.05, f0: 905, dur: 3.6, attack: 0.06, gain: v * 0.11, verb: 0.4 });
    osc(a, { at: t + 0.05, f0: 911, dur: 3.6, attack: 0.06, gain: v * 0.07, type: 'triangle' });
  },
  glitch: (a, t, v) => {
    for (let k = 0; k < 9; k++) hiss(a, { at: t + k * 0.028 + Math.random() * 0.01, f: 900 + Math.random() * 3800, type: 'bandpass', q: 6, dur: 0.022, gain: v * (0.35 + Math.random() * 0.3) });
    osc(a, { at: t, f0: 150, f1: 70, dur: 0.12, gain: v * 1.2, type: 'triangle' });
  },
  chirp: (a, t, v) => { osc(a, { at: t, f0: 4400, f1: 2400, dur: 0.22, gain: v * 0.16, verb: 0.5 }); hit(a, t, v * 0.9, 0.5); },
  cut: (a, t, v) => { hiss(a, { at: t, f: 1500, type: 'highpass', dur: 0.03, gain: v * 0.6 }); osc(a, { at: t, f0: 90, f1: 40, dur: 0.15, gain: v * 1.4 }); },
  // Fine high data ticks, like a panel filling with text.
  chatter: (a, t, v) => { for (let k = 0; k < 14; k++) hiss(a, { at: t + k * 0.035, f: 2400 + (k % 3) * 700, type: 'bandpass', q: 4, dur: 0.016, gain: v * 1.6 }); },
  unlock: (a, t, v) => { hit(a, t, v * 1.1, 0.8, 0.95); ring(a, t, v * 0.9, 233); },
  done: (a, t, v) => {
    hit(a, t, v * 0.7, 0.3); hit(a, t + 0.16, v * 0.9, 0.6, 0.9);
    [[73.4, 0.3], [110, 0.22]].forEach(([f, g]) => osc(a, { at: t + 0.16, f0: f, type: 'sawtooth', dur: 1.6, attack: 0.05, gain: v * g, lp: 900, lp1: 150, verb: 0.6 }));
  },
};
/** How far behind the audio clock the speaker is (ms): the visuals wait this long so they land with the sound. */
export function audioLatencyMs() { const a = ctx as any; return a ? Math.round(((a.outputLatency || 0) + (a.baseLatency || 0)) * 1000) : 0; }
/** Make (or wake) the audio output ahead of a sequence, so its first sound is not late. */
export function primeAudio() { audio(); }
const sfxVol = () => (cfg.on && cfg.cues.drive ? 0.25 * Math.max(0, Math.min(1, cfg.vol)) : 0);
/** One debrief sound. i varies the pitch of rows. */
export function playSfx(s: Sfx, i = 0) {
  const v = sfxVol(); if (!v) return;
  const a = audio(); if (!a) return;
  SFX[s](a, a.currentTime + 0.01, v, i);
}
/** The pressure under a filling bar: a low growl and rumble that rise for ms and then let go. */
export function fillSfx(ms: number) {
  const v = sfxVol(); if (!v) return;
  const a = audio(); if (!a) return;
  const at = a.currentTime + 0.01, d = Math.max(0.2, ms / 1000);
  osc(a, { at, f0: 36, f1: 58, dur: d + 0.3, attack: d * 0.85, gain: v * 1.8 });
  osc(a, { at, f0: 55, f1: 82, type: 'sawtooth', dur: d + 0.3, attack: d * 0.85, gain: v * 0.45, lp: 140, lp1: 520, verb: 0.3 });
  hiss(a, { at, f: 120, f1: 600, dur: d + 0.3, attack: d * 0.85, gain: v * 0.5, verb: 0.4 });
}
