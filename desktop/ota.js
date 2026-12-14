// Over-the-air updates for sigil-sense boards (main process). Two ways, both checked by the board
// against the image's SHA-256 before it boots it (sigil-sense main/ota.c):
//   Bluetooth: the image goes in chunks over the board's own link (this computer's Bluetooth or a
//              Rune Link dongle), on the OTA characteristic.
//   Wi-Fi:     the board joins Wi-Fi and downloads the image from a small HTTP server here.
// Images come from the sigil-sense build folders and ~/Documents/Rune/firmware/<board>.bin.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const OTA_PORT = 47871;                 // the Wi-Fi way's download server (the firewall must allow it)
const CHUNK = 240;                      // data bytes per Bluetooth write (+4 offset bytes): boards use MTU 256
const SMALL_CHUNK = 160;                // for a link that settled on a smaller MTU still

let send = () => {}, ble = null, docs = null;
// A command line to the board; a failure shows up as the board not answering (waitFor), not a crash.
const say = (address, line) => { Promise.resolve().then(() => ble.sendLine(address, line)).catch(() => {}); };
const jobs = new Map();                 // board address -> job
const waiters = [];                     // { address, test(m), resolve, reject, timer }

// ---------- images ----------
const SEARCH = () => [
  { dir: path.join(docs, 'Rune', 'firmware'), flat: true },
  { dir: path.join(os.homedir(), 'Work', 'sigil-sense', 'firmware', 'sigil-sense', 'build'), flat: false },
];

/** What an ESP app image says about itself (esp_app_desc_t, 32 bytes in). */
function describe(buf) {
  if (buf.length < 256 || buf[0] !== 0xE9 || buf.readUInt32LE(32) !== 0xABCD5432) return null;
  const str = (o, n) => buf.subarray(o, o + n).toString('utf8').replace(/\0.*$/s, '');
  return { version: str(48, 32), project: str(80, 32), built: `${str(128, 16)} ${str(112, 16)}`.trim(), app: buf.subarray(176, 184).toString('hex') };
}

function images() {
  const out = [];
  for (const { dir, flat } of SEARCH()) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) {
      const file = flat ? path.join(dir, n) : path.join(dir, n, 'sigil-sense.bin');
      const board = flat ? n.replace(/\.bin$/, '').replace(/^sigil-sense-/, '') : n;
      if ((flat && !n.endsWith('.bin')) || (!flat && n.endsWith('-bundle'))) continue;
      let buf;
      try { buf = fs.readFileSync(file); } catch { continue; }
      const d = describe(buf);
      if (!d || d.project !== 'sigil-sense') continue;
      out.push({ board, file, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), mtime: fs.statSync(file).mtimeMs, ...d });
    }
  }
  // Newest first per board, so the first match is the one to use.
  return out.sort((a, b) => b.mtime - a.mtime);
}

// ---------- board answers ----------
/** Every page event passes here first (main.js): {"t":"ota"} and info lines move the jobs on. */
// The board reports the start of its ELF SHA-256 (ESP-IDF keeps 9 hex by default); the image has 16.
const sameBuild = (imageApp, boardApp) => !!imageApp && !!boardApp && boardApp.length >= 8 && imageApp.startsWith(boardApp.toLowerCase());

function observe(m) {
  if (!m || m.type !== 'line' || typeof m.line !== 'string' || !m.line.startsWith('{"t":"')) return;
  let j;
  try { j = JSON.parse(m.line); } catch { return; }
  for (const w of [...waiters]) if (w.address === m.address && w.test(j)) { done(w); w.resolve(j); }
  const job = jobs.get(m.address);
  if (!job) return;
  if (j.t === 'info' && job.state === 'restarting' && j.app) {
    if (sameBuild(job.image.app, j.app)) update(job, { state: 'updated', note: 'Running the new build. It confirms itself after 30 seconds.' });
    else update(job, { state: 'error', note: 'The board came back on its old build: the new one did not start, so it was rolled back.' });
  }
  if (j.t === 'ota' && j.state === 'confirmed' && (job.state === 'updated' || job.state === 'restarting')) { update(job, { state: 'confirmed', note: 'Updated and confirmed.' }); finishJob(job); }
}
function done(w) { clearTimeout(w.timer); const i = waiters.indexOf(w); if (i >= 0) waiters.splice(i, 1); }
function waitFor(address, test, ms, what) {
  return new Promise((resolve, reject) => {
    const w = { address, test, resolve, reject };
    w.timer = setTimeout(() => { done(w); reject(new Error(`no answer from the board (${what})`)); }, ms);
    waiters.push(w);
  });
}
const otaAnswer = (states) => (j) => j.t === 'ota' && (states.includes(j.state) || j.state === 'error');

// ---------- jobs ----------
function update(job, p) {
  Object.assign(job, p);
  send({ type: 'ota', address: job.address, job: { via: job.via, state: job.state, sent: job.sent, size: job.image.size, note: job.note, board: job.image.board, built: job.image.built } });
}
function finishJob(job) { setTimeout(() => { if (jobs.get(job.address) === job) jobs.delete(job.address); }, 60000); }
function fail(job, e) { update(job, { state: 'error', note: e.message || String(e) }); finishJob(job); }

async function viaBluetooth(job) {
  const { address, image } = job;
  const buf = fs.readFileSync(image.file);
  let tries = 0, chunk = CHUNK;
  for (;;) {
    // "begin" with the same size and SHA-256 resumes: the answer says how much the board has.
    say(address, `ota begin ${image.size} ${image.sha256}`);
    const r = await waitFor(address, otaAnswer(['ready']), 30000, 'ota begin');
    if (r.state === 'error') throw new Error(r.e || 'the board refused the update');
    let off = r.have || 0;
    update(job, { state: 'sending', sent: off });
    try {
      let last = 0;
      while (off < buf.length) {
        const data = buf.subarray(off, Math.min(off + chunk, buf.length));
        const pkt = Buffer.alloc(4 + data.length);
        pkt.writeUInt32LE(off, 0); data.copy(pkt, 4);
        await ble.otaWrite(address, pkt);
        off += data.length;
        if (off - last >= 16384 || off === buf.length) { last = off; update(job, { sent: off }); }
        if (job.cancel) throw new Error('cancelled');
      }
      break;
    } catch (e) {
      if (job.cancel || ++tries > 5) throw e;
      if (chunk > SMALL_CHUNK) chunk = SMALL_CHUNK;          // a smaller MTU on this link: smaller writes
      update(job, { note: `Link hiccup (${e.message}); resuming…` });
      await new Promise((res) => setTimeout(res, 2000));
    }
  }
  update(job, { state: 'checking', note: 'Checking the image on the board…' });
  say(address, 'ota end');
  const r = await waitFor(address, otaAnswer(['done']), 60000, 'ota end');
  if (r.state === 'error') throw new Error(r.e || 'the board rejected the image');
  update(job, { state: 'restarting', note: 'The board is restarting on the new build…' });
  setTimeout(() => { if (job.state === 'restarting') fail(job, new Error('The board did not come back within 3 minutes. If it stays away, it rolls back to the old build on its next restart.')); }, 180000);
}

// The download server: one URL per job (a random token), nothing else is served.
let server = null;
const served = new Map();               // token -> job
function startServer() {
  if (server) return Promise.resolve();
  server = http.createServer((req, res) => {
    const m = /^\/ota\/([0-9a-f]{32})\.bin$/.exec(req.url || '');
    const job = m && served.get(m[1]);
    if (!job || req.method !== 'GET') { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': job.image.size });
    update(job, { state: 'sending', sent: 0, note: 'The board is downloading the image…' });
    const s = fs.createReadStream(job.image.file);
    let n = 0, last = 0;
    s.on('data', (c) => { n += c.length; if (n - last >= 65536 || n === job.image.size) { last = n; update(job, { sent: n }); } });
    s.on('end', () => update(job, { state: 'restarting', note: 'Downloaded. The board checks it and restarts on the new build…' }));
    s.pipe(res);
  });
  return new Promise((resolve, reject) => { server.once('error', (e) => { server = null; reject(e); }); server.listen(OTA_PORT, '0.0.0.0', resolve); });
}

/** This computer's address on its main network (the interface with the default route). */
function lanAddress() {
  let iface = null;
  try {
    const route = fs.readFileSync('/proc/net/route', 'utf8').split('\n').slice(1).map((l) => l.trim().split(/\s+/));
    const def = route.find((r) => r[1] === '00000000');
    if (def) iface = def[0];
  } catch { /* not Linux */ }
  const all = os.networkInterfaces();
  const pick = (list) => (list || []).find((a) => a.family === 'IPv4' && !a.internal);
  return (iface && pick(all[iface])?.address) || Object.values(all).map(pick).find(Boolean)?.address || null;
}

async function viaWifi(job, net) {
  const ip = lanAddress();
  if (!ip) throw new Error('This computer is not on a network the board could reach.');
  await startServer();
  const token = crypto.randomBytes(16).toString('hex');
  served.set(token, job);
  const hex = (s) => Buffer.from(String(s), 'utf8').toString('hex');
  if (net && net.ssid) say(job.address, `ota net ${hex(net.ssid)}${net.pass ? ' ' + hex(net.pass) : ''}`);
  say(job.address, `ota wifi http://${ip}:${OTA_PORT}/ota/${token}.bin ${job.image.size} ${job.image.sha256}`);
  const r = await waitFor(job.address, otaAnswer(['wifi']), 30000, 'ota wifi');
  if (r.state === 'error') throw new Error(r.e || 'the board refused the update');
  update(job, { state: 'joining', note: `The board left Bluetooth to join Wi-Fi and download from ${ip}:${OTA_PORT}…` });
  // No download within 2 minutes: the board could not join or reach this computer (firewall).
  setTimeout(() => { if (job.state === 'joining') fail(job, new Error(`The board did not download the image. Check the Wi-Fi network, and that this computer's firewall lets port ${OTA_PORT} in from it.`)); }, 120000);
  setTimeout(() => { served.delete(token); if (job.state === 'restarting') fail(job, new Error('The board did not come back within 4 minutes.')); }, 240000);
}

async function start(address, board, via, net) {
  if (jobs.has(address) && !['error', 'confirmed'].includes(jobs.get(address).state)) throw new Error('An update is already running for this board.');
  const image = images().find((i) => i.board === board);
  if (!image) throw new Error(`No sigil-sense image for ${board}: build it, or put it in Documents/Rune/firmware/${board}.bin.`);
  const job = { address, via, image, state: 'starting', sent: 0, note: '' };
  jobs.set(address, job);
  update(job, {});
  (via === 'wifi' ? viaWifi(job, net) : viaBluetooth(job)).catch((e) => fail(job, e));
}

function setup({ ipcMain, allowed, sendToPage, documents, bleApi }) {
  send = sendToPage; ble = bleApi; docs = documents;
  const guard = (fn) => async (e, ...a) => { if (!allowed(e)) throw new Error('not allowed'); return fn(...a); };
  ipcMain.handle('ota-images', guard(() => images().map(({ file, ...i }) => ({ ...i, from: file }))));
  ipcMain.handle('ota-start', guard((address, board, via, net) => start(String(address), String(board), via === 'wifi' ? 'wifi' : 'ble', net && typeof net === 'object' ? { ssid: String(net.ssid || ''), pass: String(net.pass || '') } : null)));
  ipcMain.handle('ota-cancel', guard((address) => { const j = jobs.get(String(address)); if (j) j.cancel = true; }));
  ipcMain.handle('ota-jobs', guard(() => [...jobs.values()].map((j) => ({ address: j.address, via: j.via, state: j.state, sent: j.sent, size: j.image.size, note: j.note, board: j.image.board, built: j.image.built }))));
  ipcMain.handle('ota-info', guard(() => ({ port: OTA_PORT, ip: lanAddress() })));
}

module.exports = { setup, observe };
