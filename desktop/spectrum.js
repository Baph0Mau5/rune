// SIGINT > Spectrum: runs the waterfall and tuner (spectrum-dsp.js, a worker thread) on the RTL-SDR.
// While it runs it borrows the dongle from rtl_433 and dump1090 (sdrrole.js), which pick it up again
// when it stops. The tuner settings and saved stations are kept in userData/spectrum.json.
const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');
const { spawn } = require('child_process');
const sdrRole = require('./sdrrole');

const MODES = ['wfm', 'nfm', 'am', 'usb', 'lsb'];
const MIN_HZ = 24e6, MAX_HZ = 1766e6;      // what an R820T tunes
const SPAN = 1.024e6;

let send = () => {}, file = null, worker = null, stopTimer = null;
// rtl_tcp and aplay belong to this process, not the worker: ending the worker does not end them.
const pids = new Set();
let pidFile = null, logFile = null;
// A short log of the radio's audio side (userData/spectrum.log), kept under 64 KB.
function log(msg) {
  if (!logFile) return;
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 65536) fs.renameSync(logFile, logFile + '.1');
    fs.appendFileSync(logFile, `${new Date().toISOString()} ${msg}\n`);
  } catch { /* best effort */ }
}
// The helpers' pids, so a Rune that crashed doesn't leave the dongle taken.
function savePids() { if (pidFile) try { fs.writeFileSync(pidFile, JSON.stringify([...pids])); } catch { /* best effort */ } }
function killChildren() { for (const p of pids) { try { process.kill(p, 'SIGKILL'); } catch { /* already gone */ } } pids.clear(); savePids(); }
// Kill rtl_tcp / aplay left running by an earlier Rune (only those, checked by name).
function killStale() {
  let old = [];
  try { old = JSON.parse(fs.readFileSync(pidFile, 'utf8')); } catch { return; }
  for (const p of Array.isArray(old) ? old : []) {
    let name = '';
    try { name = fs.readFileSync(`/proc/${p}/comm`, 'utf8').trim(); } catch { continue; }
    if (name === 'rtl_tcp' || name === 'aplay') try { process.kill(p, 'SIGKILL'); } catch { /* gone */ }
  }
  try { fs.unlinkSync(pidFile); } catch { /* none */ }
}
let cfg = { center: 100.1e6, offset: 0, mode: 'wfm', gain: 0, ppm: 0, vol: 0.6, squelch: null, listen: false, saved: [] };
const state = { running: false, starting: false, tuner: null, error: null };

function load(userData) {
  file = path.join(userData, 'spectrum.json');
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); cfg = { ...cfg, ...clean(j), listen: false }; } catch { /* first run */ }
}
function save() { if (file) try { const { listen, ...keep } = cfg; fs.writeFileSync(file, JSON.stringify(keep)); } catch { /* kept for this session */ } }

// Only known fields with sane values get through from the page.
function clean(p) {
  const out = {};
  const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);
  if (p.center !== undefined) { const v = num(p.center, MIN_HZ, MAX_HZ); if (v !== undefined) out.center = Math.round(v); }
  if (p.offset !== undefined) { const v = num(p.offset, -SPAN / 2, SPAN / 2); if (v !== undefined) out.offset = Math.round(v); }
  if (MODES.includes(p.mode)) out.mode = p.mode;
  if (p.gain !== undefined) { const v = num(p.gain, 0, 50); if (v !== undefined) out.gain = Math.round(v * 10) / 10; }
  if (p.ppm !== undefined) { const v = num(p.ppm, -200, 200); if (v !== undefined) out.ppm = Math.round(v); }
  if (p.vol !== undefined) { const v = num(p.vol, 0, 1); if (v !== undefined) out.vol = v; }
  if (p.squelch === null) out.squelch = null; else if (p.squelch !== undefined) { const v = num(p.squelch, -120, 0); if (v !== undefined) out.squelch = v; }
  if (p.listen !== undefined) out.listen = !!p.listen;
  if (Array.isArray(p.saved)) out.saved = p.saved.slice(0, 60).map((s) => ({ name: String(s?.name ?? '').slice(0, 40), hz: num(s?.hz, MIN_HZ, MAX_HZ), mode: MODES.includes(s?.mode) ? s.mode : 'nfm' })).filter((s) => s.hz);
  return out;
}

// ---------------------------------------------------------------- audio out (aplay)
const AUDIO = 32000;
let play = null, playStarts = [];
function startPlayer() {
  if (play) return;
  // aplay reaches PipeWire through XDG_RUNTIME_DIR; a Rune started without it (from a launcher or
  // hyprctl) would get "Host is down", so fill it in.
  const env = { ...process.env };
  if (!env.XDG_RUNTIME_DIR && typeof process.getuid === 'function') env.XDG_RUNTIME_DIR = `/run/user/${process.getuid()}`;
  pending = []; pendingBytes = 0; writing = false;
  const me = spawn('aplay', ['-q', '-t', 'raw', '-f', 'S16_LE', '-r', String(AUDIO), '-c', '1', '--buffer-time=200000'], { stdio: ['pipe', 'ignore', 'pipe'], env });
  play = me;
  if (me.pid) { pids.add(me.pid); savePids(); }
  let err = '';
  me.stderr.on('data', (d) => { err = (err + d.toString('utf8')).slice(-300); });
  me.stdin.on('error', (e) => log(`aplay pipe error ${e.code || e.message}`));
  me.on('error', (e) => { if (play !== me) return; play = null; noSound(e.code === 'ENOENT' ? 'aplay is not installed (alsa-utils)' : e.message); });
  log(`aplay started (pid ${me.pid})`);
  me.on('exit', (code, signal) => {
    log(`aplay exited code=${code} signal=${signal} stderr=${JSON.stringify(err.slice(-200))}`);
    if (me.pid) pids.delete(me.pid);
    if (play !== me) return;
    play = null;
    if (!cfg.listen || !state.running) return;
    // Still listening: start it again, unless it keeps dying (3 times in 10 s), then say why.
    const now = Date.now();
    playStarts = playStarts.filter((t) => now - t < 10000);
    if (playStarts.length < 3) { playStarts.push(now); setTimeout(() => { if (cfg.listen && state.running) startPlayer(); }, 300); return; }
    noSound(`aplay keeps stopping (${err.split('\n').filter(Boolean).pop() || `exit ${code ?? signal}`})`);
  });
}
function stopPlayer() {
  const p = play; play = null;
  pending = []; pendingBytes = 0; writing = false;
  if (!p) return;
  try { p.stdin.end(); } catch { /* closed */ }
  p.kill('SIGTERM');
}
function noSound(why) {
  state.error = `No sound: ${why}`;
  cfg.listen = false;
  if (worker) worker.postMessage({ t: 'set', cfg: { listen: false } });
  push();
}
// One write to aplay at a time, the waiting audio joined into one buffer: inside Rune, several
// queued writes to the pipe (Node batches them) failed with EFAULT, and aplay then saw the end of
// its input and stopped after the first fraction of a second.
let pending = [], pendingBytes = 0, writing = false;
function playPcm(ab) {
  if (!play || !ab || !ab.byteLength) return;     // never write 0 bytes: EFAULT in Electron
  const b = Buffer.from(new Uint8Array(ab));
  // Keep at most half a second waiting: the dongle's clock and the sound card's drift apart.
  if (pendingBytes + b.length > AUDIO) return;
  pending.push(b); pendingBytes += b.length;
  flush();
}
function flush() {
  if (writing || !pending.length || !play || !play.stdin.writable) return;
  const me = play;
  const chunk = pending.length === 1 ? pending[0] : Buffer.concat(pending, pendingBytes);
  pending = []; pendingBytes = 0;
  writing = true;
  me.stdin.write(chunk, () => { writing = false; if (play === me) flush(); });
}

const snapshot = () => ({ ...state, cfg: { ...cfg }, span: SPAN });
const push = () => send({ t: 'state', state: snapshot() });

// The worker lives as long as Rune: it starts and stops rtl_tcp and aplay itself, so it is the one
// that waits on them (a worker that is ended leaves its finished children as zombies).
function ensureWorker() {
  if (worker) return worker;
  worker = new Worker(path.join(__dirname, 'spectrum-dsp.js'));
  worker.on('message', (m) => {
    if (m.t === 'audio') { if (cfg.listen) playPcm(m.pcm); }
    else if (m.t === 'row' || m.t === 'level') { if (state.running) send(m); }
    else if (m.t === 'running') { if (!state.starting) return; state.running = true; state.starting = false; if (cfg.listen) startPlayer(); push(); }
    else if (m.t === 'tuner') { state.tuner = m.tuner; push(); }
    else if (m.t === 'pid') { pids.add(m.pid); savePids(); }
    // Only the rtl_tcp that ended leaves the list: after a quick Stop and Start, the new one is in it too.
    else if (m.t === 'stopped') { clearTimeout(stopTimer); if (m.pid) { pids.delete(m.pid); savePids(); } if (!state.running && !state.starting) sdrRole.borrow(false); }
    else if (m.t === 'error') { state.error = m.error; stop(true); }
    else if (m.t === 'log' || m.t === 'debug') log(m.t === 'log' ? m.msg : JSON.stringify(m));
  });
  worker.on('error', (e) => { state.error = e.message; worker = null; killChildren(); stop(true); });
  worker.on('exit', () => { worker = null; });
  return worker;
}

function start() {
  if (state.running || state.starting) return snapshot();
  clearTimeout(stopTimer);
  state.starting = true; state.error = null;
  sdrRole.borrow(true);
  push();
  // Give rtl_433 / dump1090 a moment to let go of the USB device.
  setTimeout(() => { if (state.starting) ensureWorker().postMessage({ t: 'start', cfg }); }, 1200);
  return snapshot();
}

function stop(keepError) {
  log(`radio stop${keepError ? ` (error: ${state.error})` : ''}`);
  const was = state.running || state.starting;
  state.starting = false; state.running = false;
  if (!keepError) state.error = null;
  cfg.listen = false;
  stopPlayer();
  if (worker) {
    worker.postMessage({ t: 'stop' });
    // The worker answers 'stopped' once rtl_tcp has gone; if it never does, kill what it started.
    clearTimeout(stopTimer);
    stopTimer = setTimeout(() => { killChildren(); sdrRole.borrow(false); }, 3000);
  } else if (was || sdrRole.borrowed()) sdrRole.borrow(false);
  push();
  return snapshot();
}

function set(patch) {
  const c = clean(patch || {});
  // A tuned frequency off the edge of the screen recentres the dongle on it.
  if (c.offset !== undefined && Math.abs(c.offset) > SPAN * 0.45) { c.center = Math.round((c.center ?? cfg.center) + c.offset); c.offset = 0; }
  if (c.listen !== undefined) log(`page set listen=${c.listen}`);
  if (c.listen) state.error = null;
  cfg = { ...cfg, ...c };
  if (worker && (state.running || state.starting)) worker.postMessage({ t: 'set', cfg: { center: cfg.center, offset: cfg.offset, mode: cfg.mode, gain: cfg.gain, ppm: cfg.ppm, vol: cfg.vol, squelch: cfg.squelch, listen: cfg.listen } });
  if (c.listen === true && state.running) { playStarts = []; startPlayer(); }
  if (c.listen === false) stopPlayer();
  save();
  push();
  return snapshot();
}

function setup({ ipcMain, allowed, sendToPage, userData }) {
  send = sendToPage;
  load(userData);
  pidFile = path.join(userData, 'spectrum-pids.json');
  logFile = path.join(userData, 'spectrum.log');
  killStale();
  ipcMain.handle('spectrum-state', (e) => (allowed(e) ? snapshot() : null));
  ipcMain.handle('spectrum-run', (e, on) => { if (!allowed(e)) throw new Error('not allowed'); return on ? start() : stop(); });
  ipcMain.handle('spectrum-set', (e, patch) => { if (!allowed(e)) throw new Error('not allowed'); return set(patch && typeof patch === 'object' ? patch : {}); });
}
function shutdown() { stopPlayer(); killChildren(); if (worker) { worker.terminate(); worker = null; } }

module.exports = { setup, shutdown };
