// SIGINT > Spectrum: the RTL-SDR's waterfall and tuner, off the main thread.
// rtl_tcp streams the dongle's I/Q (8-bit, 1.024 MS/s) on a local port: retuning and gain changes
// go over that socket, so they take effect at once without restarting anything. From the I/Q this
// worker makes ~20 waterfall rows a second (1024-bin FFT, Hann, averaged) and, while listening,
// demodulates the tuned frequency (WFM, NFM, AM, USB, LSB) to 32 kHz audio played with aplay.
// Receive only: nothing here can transmit.
const { parentPort } = require('worker_threads');
const { spawn } = require('child_process');
const net = require('net');

const RATE = 1024000;          // samples a second: 1.024 MHz of spectrum on screen
const N = 1024;                // FFT size: 1 kHz a bin
const ROW_HZ = 20;             // waterfall rows a second
const AVG = 4;                 // FFTs averaged into each row
const PERIOD = Math.round(RATE / ROW_HZ);
const AUDIO = 32000;
const TUNERS = ['unknown', 'E4000', 'FC0012', 'FC0013', 'FC2580', 'R820T', 'R828D'];

let cfg = { center: 100.1e6, gain: 0, ppm: 0, listen: false, offset: 0, mode: 'wfm', vol: 0.6, squelch: null };
let tcp = null, sock = null, stopping = false;
const post = (m, transfer) => parentPort.postMessage(m, transfer || []);

// ---------------------------------------------------------------- rtl_tcp control
function cmd(c, v, signed) {
  if (!sock || sock.destroyed) return;
  const b = Buffer.alloc(5); b[0] = c;
  if (signed) b.writeInt32BE(v | 0, 1); else b.writeUInt32BE(v >>> 0, 1);
  sock.write(b);
}
const setFreq = () => cmd(0x01, Math.round(cfg.center));
function setGain() {
  if (!cfg.gain) { cmd(0x03, 0); return; }          // automatic
  cmd(0x03, 1); cmd(0x04, Math.round(cfg.gain * 10)); // manual, tenths of a dB
}

function freePort() {
  return new Promise((res, rej) => { const s = net.createServer(); s.unref(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
}

async function start() {
  stopping = false;
  dm = null; blkN = 0; blocks = 0; phase = 0; acc.fill(0);
  const port = await freePort();
  let errTail = '';
  tcp = spawn('rtl_tcp', ['-a', '127.0.0.1', '-p', String(port), '-f', String(Math.round(cfg.center)), '-s', String(RATE), '-g', String(cfg.gain || 0), '-P', String(cfg.ppm || 0)], { stdio: ['ignore', 'pipe', 'pipe'] });
  tcp.on('error', (e) => post({ t: 'error', error: e.code === 'ENOENT' ? 'rtl_tcp is not installed (rtl-sdr package)' : e.message }));
  if (tcp.pid) post({ t: 'pid', pid: tcp.pid });
  // Its "listening..." line goes to stdout, which is buffered in a pipe: keep trying the port instead.
  const tail = (d) => { errTail = (errTail + d.toString('utf8')).slice(-800); };
  tcp.stdout.on('data', tail); tcp.stderr.on('data', tail);
  const me = tcp;
  setTimeout(() => { if (!sock && tcp === me && !stopping) connect(port, 0, me); }, 400);
  tcp.on('exit', (code) => {
    if (tcp !== me) return;          // an earlier rtl_tcp finishing after a quick restart
    tcp = null;
    if (stopping) return;
    post({ t: 'error', error: /usb_claim_interface|busy|-6/i.test(errTail) ? 'The RTL-SDR is in use by another program'
      : /No supported devices/i.test(errTail) ? 'No RTL-SDR found (is the AIO SDR rail on?)'
      : `rtl_tcp stopped (${code}): ${errTail.split('\n').filter(Boolean).pop() || ''}` });
  });
}

// owner: the rtl_tcp this connection is for. Stopped (or restarted) meanwhile: the connection is dropped.
const current = (owner) => !stopping && tcp === owner;
function connect(port, tries, owner) {
  const s = net.connect(port, '127.0.0.1');
  let header = Buffer.alloc(0), pending = null;
  s.on('connect', () => {
    if (!current(owner)) { s.destroy(); return; }
    sock = s; setGain(); post({ t: 'running' });
  });
  s.on('data', (d) => {
    if (header.length < 12) {
      header = Buffer.concat([header, d]);
      if (header.length < 12) return;
      if (header.toString('latin1', 0, 4) === 'RTL0') post({ t: 'tuner', tuner: TUNERS[header.readUInt32BE(4)] || 'unknown', gains: header.readUInt32BE(8) });
      d = header.subarray(12);
    }
    if (pending) { d = Buffer.concat([pending, d]); pending = null; }
    if (d.length & 1) { pending = Buffer.from(d.subarray(d.length - 1)); d = d.subarray(0, d.length - 1); }
    if (d.length) chunk(d);
  });
  s.on('error', () => { if (!sock && current(owner) && tries < 50) setTimeout(() => { if (current(owner)) connect(port, tries + 1, owner); }, 200); });
  s.on('close', () => { if (sock === s) sock = null; });
}

// rtl_tcp sometimes ignores SIGTERM once its client has gone: SIGKILL it after a second. 'stopped'
// tells the main process the dongle is free again.
function stop() {
  stopping = true;
  listen(false);
  if (sock) { sock.destroy(); sock = null; }
  const p = tcp;
  if (!p) { post({ t: 'stopped' }); return; }
  const hard = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* gone */ } }, 1000);
  p.once('exit', () => { clearTimeout(hard); post({ t: 'stopped', pid: p.pid }); });
  p.kill('SIGTERM');
}

// ---------------------------------------------------------------- FFT (radix 2, in place)
const LOG2N = Math.log2(N);
const rev = new Uint16Array(N);
for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < LOG2N; b++) r |= ((i >> b) & 1) << (LOG2N - 1 - b); rev[i] = r; }
const cosT = new Float32Array(N / 2), sinT = new Float32Array(N / 2);
for (let i = 0; i < N / 2; i++) { cosT[i] = Math.cos(-2 * Math.PI * i / N); sinT[i] = Math.sin(-2 * Math.PI * i / N); }
const win = new Float32Array(N);
for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
const re = new Float32Array(N), im = new Float32Array(N);
function fft() {
  for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let i = 0; i < N; i += size) {
      for (let j = 0, k = 0; j < half; j++, k += step) {
        const a = i + j, b = a + half;
        const tr = re[b] * cosT[k] - im[b] * sinT[k];
        const ti = re[b] * sinT[k] + im[b] * cosT[k];
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
      }
    }
  }
}

// Waterfall state: AVG blocks of N samples are taken at the start of each PERIOD.
const acc = new Float32Array(N);
const blkI = new Float32Array(N), blkQ = new Float32Array(N);
let blkN = 0, blocks = 0, phase = 0;
// A full-scale tone is 0 dB: the window's coherent gain is N/2.
const NORM = 1 / ((N / 2) * (N / 2));
function addBlock() {
  for (let i = 0; i < N; i++) { re[i] = blkI[i] * win[i]; im[i] = blkQ[i] * win[i]; }
  fft();
  for (let i = 0; i < N; i++) acc[i] += re[i] * re[i] + im[i] * im[i];
  blocks++;
}
function emitRow() {
  if (!blocks) return;
  // dBFS per bin, 0.5 dB steps from -125 dB: byte = (dB + 125) * 2. Negative frequencies on the left.
  const row = new Uint8Array(N);
  for (let k = 0; k < N; k++) {
    const p = acc[k] / blocks * NORM;
    const db = 10 * Math.log10(p + 1e-20);
    const v = Math.round((db + 125) * 2);
    row[(k + N / 2) % N] = v < 0 ? 0 : v > 255 ? 255 : v;
    acc[k] = 0;
  }
  blocks = 0;
  post({ t: 'row', row, center: cfg.center, rate: RATE }, [row.buffer]);
}

// ---------------------------------------------------------------- filters
function lowpass(fc, taps) {      // windowed sinc (Hamming), fc as a fraction of the sample rate
  const h = new Float32Array(taps), M = taps - 1;
  let sum = 0;
  for (let n = 0; n < taps; n++) {
    const x = n - M / 2;
    const s = x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x);
    h[n] = s * (0.54 - 0.46 * Math.cos(2 * Math.PI * n / M));
    sum += h[n];
  }
  for (let n = 0; n < taps; n++) h[n] /= sum;
  return h;
}
// Streaming FIR decimator for one channel (call twice for I and Q with their own state).
class Decim {
  constructor(D, h) { this.D = D; this.h = h; this.hist = new Float32Array(h.length - 1); this.ph = 0; }
  run(x, n) {
    const T = this.h.length, h = this.h, D = this.D;
    const L = T - 1 + n, w = new Float32Array(L);
    w.set(this.hist); w.set(x.subarray(0, n), T - 1);
    const out = new Float32Array(Math.ceil((L - T + 1 - this.ph) / D) + 1);
    let m = 0, j = this.ph;
    for (; j + T <= L; j += D) { let s = 0; for (let k = 0; k < T; k++) s += h[k] * w[j + k]; out[m++] = s; }
    this.ph = j - n;
    this.hist = w.slice(L - (T - 1));
    return out.subarray(0, m);
  }
}

// ---------------------------------------------------------------- demodulators
// Each mode: first decimation (from 1.024 MS/s), the IF rate it gives, and the IF bandwidth.
const MODES = {
  wfm: { d1: 4, bw: 100e3 },       // 256 kHz IF, then 8:1 to audio
  nfm: { d1: 32, bw: 8e3 },
  am: { d1: 32, bw: 5e3 },
  usb: { d1: 32, bw: 1.5e3, ssb: 1 },
  lsb: { d1: 32, bw: 1.5e3, ssb: -1 },
};
let dm = null;            // demod state for the current mode
function makeDemod(mode) {
  const m = MODES[mode] || MODES.wfm;
  const ifRate = RATE / m.d1;
  const h1 = lowpass(m.bw / RATE, m.d1 * 4 + 1);
  const d = { mode, m, ifRate, dI: new Decim(m.d1, h1), dQ: new Decim(m.d1, h1), lastI: 1, lastQ: 0, dc: 0, agc: 0.1, deem: 0, lp: 0, ssbPh: 0 };
  if (mode === 'wfm') {
    d.aud = new Decim(ifRate / AUDIO, lowpass(15e3 / ifRate, 8 * (ifRate / AUDIO) + 1));
    d.deemA = 1 - Math.exp(-1 / (ifRate * 75e-6));       // 75 µs, the US broadcast standard
    d.fmScale = 1 / (2 * Math.PI * 75e3 / ifRate);
  } else if (mode === 'nfm') d.fmScale = 1 / (2 * Math.PI * 5e3 / ifRate);
  return d;
}

// The NCO that brings the listened frequency to 0 Hz. SSB is tuned to the middle of its 3 kHz side.
let ncoR = 1, ncoI = 0;
let dcI = 0, dcQ = 0;
let mixI = new Float32Array(0), mixQ = new Float32Array(0);
let levelAcc = 0, levelN = 0, levelAt = 0;

function chunk(buf) {
  if (DEBUG) dbg.chunks++;
  const n = buf.length >> 1;
  const listening = cfg.listen && dm;
  if (listening && mixI.length < n) { mixI = new Float32Array(n); mixQ = new Float32Array(n); }
  const shift = listening ? cfg.offset + (dm.m.ssb ? dm.m.ssb * 1500 : 0) : 0;
  const w = -2 * Math.PI * shift / RATE, dr = Math.cos(w), di = Math.sin(w);
  for (let i = 0; i < n; i++) {
    let I = (buf[2 * i] - 127.5) / 127.5, Q = (buf[2 * i + 1] - 127.5) / 127.5;
    dcI += (I - dcI) * 1e-4; dcQ += (Q - dcQ) * 1e-4;      // the RTL's DC spike
    I -= dcI; Q -= dcQ;
    if (phase < N * AVG) { blkI[blkN] = I; blkQ[blkN] = Q; if (++blkN === N) { addBlock(); blkN = 0; } }
    if (++phase >= PERIOD) { phase = 0; blkN = 0; emitRow(); }
    if (listening) {
      mixI[i] = I * ncoR - Q * ncoI; mixQ[i] = I * ncoI + Q * ncoR;
      const r = ncoR * dr - ncoI * di; ncoI = ncoR * di + ncoI * dr; ncoR = r;
    }
  }
  if (!listening) return;
  const g = 1 / Math.hypot(ncoR, ncoI); ncoR *= g; ncoI *= g;
  demod(n);
}

function demod(n) {
  const d = dm;
  const I = d.dI.run(mixI, n), Q = d.dQ.run(mixQ, n), m = I.length;
  // Signal level in the IF passband (dBFS), for the meter and the squelch.
  let p = 0; for (let k = 0; k < m; k++) p += I[k] * I[k] + Q[k] * Q[k];
  levelAcc += p; levelN += m;
  const now = Date.now();
  if (now - levelAt > 200) { post({ t: 'level', db: 10 * Math.log10(levelAcc / Math.max(1, levelN) + 1e-20) }); levelAcc = 0; levelN = 0; levelAt = now; }
  const open = cfg.squelch == null || 10 * Math.log10(p / Math.max(1, m) + 1e-20) >= cfg.squelch;

  let audio;
  if (d.mode === 'wfm' || d.mode === 'nfm') {
    const out = new Float32Array(m);
    for (let k = 0; k < m; k++) {
      // Phase difference between samples: x[k] * conj(x[k-1]).
      const a = I[k] * d.lastI + Q[k] * d.lastQ, b = Q[k] * d.lastI - I[k] * d.lastQ;
      d.lastI = I[k]; d.lastQ = Q[k];
      let v = Math.atan2(b, a) * d.fmScale;
      if (d.mode === 'wfm') { d.deem += (v - d.deem) * d.deemA; v = d.deem; }
      else { d.lp += (v - d.lp) * 0.45; v = d.lp; }     // soften NFM hiss above ~3 kHz
      out[k] = v;
    }
    audio = d.mode === 'wfm' ? d.aud.run(out, m) : out;
  } else {
    // AM: the envelope; SSB: shift the 3 kHz side back to 0..3 kHz and keep the real part.
    audio = new Float32Array(m);
    const w = d.m.ssb ? 2 * Math.PI * d.m.ssb * 1500 / d.ifRate : 0;
    for (let k = 0; k < m; k++) {
      let v;
      if (d.m.ssb) { d.ssbPh += w; if (d.ssbPh > Math.PI) d.ssbPh -= 2 * Math.PI; else if (d.ssbPh < -Math.PI) d.ssbPh += 2 * Math.PI; v = I[k] * Math.cos(d.ssbPh) - Q[k] * Math.sin(d.ssbPh); }
      else { v = Math.hypot(I[k], Q[k]); d.dc += (v - d.dc) * 0.002; v -= d.dc; }
      const a = Math.abs(v); d.agc += (a - d.agc) * (a > d.agc ? 0.01 : 0.0005);
      audio[k] = v / (d.agc * 4 + 1e-4);
    }
  }
  out16(audio, open);
}

const DEBUG = !!process.env.SPEC_DEBUG;
const dbg = { chunks: 0, audioIn: 0, written: 0, dropped: 0, nan: 0, queued: 0 };
if (DEBUG) setInterval(() => { post({ t: 'debug', ...dbg }); for (const k in dbg) dbg[k] = 0; }, 1000).unref();
function out16(a, open) {
  if (!a.length) return;     // an empty block: writing 0 bytes to aplay's pipe fails with EFAULT in Electron
  if (DEBUG) { dbg.audioIn += a.length; for (let k = 0; k < a.length; k++) if (a[k] !== a[k]) { dbg.nan++; break; } }
  const pcm = new Int16Array(a.length);
  const g = open ? cfg.vol * 0.9 : 0;
  for (let k = 0; k < a.length; k++) { let v = a[k] * g; v = v > 1 ? 1 : v < -1 ? -1 : v; pcm[k] = (v * 32767) | 0; }
  post({ t: 'audio', pcm: pcm.buffer }, [pcm.buffer]);
}

// Audio goes to the main process (spectrum.js), which plays it with aplay. Not from here: inside
// Electron, writing to a pipe from a worker thread fails with EFAULT after the first block, and
// aplay then sees the end of its input and stops.
function listen(on) {
  cfg.listen = !!on;
  if (on) { if (!dm || dm.mode !== cfg.mode) dm = makeDemod(cfg.mode); }
  else post({ t: 'level', db: null });
}

parentPort.on('message', (m) => {
  if (m.t === 'start') { Object.assign(cfg, m.cfg); start().catch((e) => post({ t: 'error', error: e.message })); if (cfg.listen) listen(true); }
  else if (m.t === 'set') {
    const before = { ...cfg };
    Object.assign(cfg, m.cfg);
    if (cfg.center !== before.center) setFreq();
    if (cfg.gain !== before.gain) setGain();
    if (cfg.ppm !== before.ppm) cmd(0x05, cfg.ppm, true);
    if (cfg.mode !== before.mode && dm) dm = makeDemod(cfg.mode);
    if (cfg.listen !== before.listen) listen(cfg.listen);
  } else if (m.t === 'stop') stop();
});
