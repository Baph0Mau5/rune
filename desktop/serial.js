// USB serial link to Sigil boards on Linux and Windows (main process). Same text commands and "@SIGIL {json}"
// status lines as the boards' Bluetooth control service, so the page treats them alike; boards on
// USB show up as kind 'usb' with an address "usb:<by-id name>".
//
// Which ports: Espressif native-USB ports (303a, USB-Serial-JTAG: T-Dongle C5, XIAOs) are opened by
// themselves when they appear in /dev/serial/by-id. USB-to-serial bridges (CP210x, CH34x: AWOK,
// Mini, Marauders) are NOT opened automatically, because opening them toggles DTR/RTS and resets
// the board. A port is kept only if it answers `info` like a Sigil board.
//
// Per-capture lines (wifi/ble/nmea, several per second) are dropped here unless the page asked for
// "stream on", matching what the boards' Bluetooth service does.
//
// Dragon Detector (ValleyTech, ESP32-S3 round displays) is recognised too: it answers `badge info`
// with "BADGE_INFO <version> <res> <storage> <board>". It has no Sigil status lines, so this module
// polls it (`status`, `contacts`, and on GPS builds `wardrive counters` / `gps status`) and turns
// the replies into the same JSON lines Sigil boards send ({"t":"info"}, "stat", "batt", "gps",
// "drive") plus {"t":"dragon"} with its detector view.
//
// A Rune Link dongle (sigil-sense/firmware/rune-link) is an Espressif port too: it ignores the
// probes and answers {"c":"hello"} in "@L {json}" lines. Such a port is handed to runelink.js
// (board links through the dongle) and never shown as a board. Rune's scan/stop become wardrive start/stop
// on builds that wardrive; other commands it does not have are not sent.
//
// Windows has no /dev/serial/by-id and no TTYs: there the ports come from the serialport library
// (COM ports, listed with their USB ids) and get by-id style names, so everything above them, the
// page included, works the same. Espressif USB-Serial-JTAG ports (303a:1001) get the name Linux
// gives them, so they are opened by themselves on both.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const tty = require('tty');
const runelink = require('./runelink');

const BY_ID = '/dev/serial/by-id';
const WIN = process.platform === 'win32';
let SerialPort = null;
if (WIN) { try { ({ SerialPort } = require('serialport')); } catch (e) { console.warn(`[serial] serialport did not load: ${e.message}`); } }
const comOf = new Map();   // Windows: by-id style name -> COM port, while plugged in
const AUTO = /^usb-Espressif_USB_JTAG_serial_debug_unit_/;
const CAPTURE = /^\{"t":"(wifi|ble|nmea)"/;
const PROBE_MS = 3000;

let send = () => {};
const ports = new Map(); // address -> { dev, fd, stream, buf, state, stream_on, heard, closing }
// by-id names that did not answer like a Sigil board, with the tty they pointed at (until unplugged).
// A board that resets re-creates its tty (new inode), maybe faster than the 2 s poll sees it gone:
// that counts as unplugged too, so a board flashed or reset out of its bootloader gets probed again.
const ignored = new Map();
// (On Windows the COM port stands in for the inode: a reset board comes back on the same one.)
const devIno = (name) => { if (WIN) return comOf.get(name) ?? null; try { return fs.statSync(path.join(BY_ID, name)).ino; } catch { return null; } };
const ignore = (name) => ignored.set(name, devIno(name));
let timer = null;
// The flasher has the USB ports (Web Serial): keep none open and open none until it lets go.
// Opening a T-Dongle's port here while esptool talks to it takes the port away from the flasher.
let held = false;

const addrOf = (name) => `usb:${name}`;
const setState = (address, state, extra = {}) => send({ type: 'state', address, state, kind: 'usb', ...extra });

function stty(dev) {
  return new Promise((resolve) => {
    // raw, no echo; -hupcl so closing does not drop DTR (no reset on close).
    execFile('stty', ['-F', dev, '115200', 'raw', '-echo', '-hupcl'], { timeout: 3000 }, () => resolve());
  });
}

async function open(name) {
  const address = addrOf(name);
  if (ports.has(address)) return;
  const dev = path.join(BY_ID, name);
  const p = { dev, name, fd: null, stream: null, buf: '', state: 'connecting', stream_on: false, heard: false, closing: false, kind: null, dd: null };
  ports.set(address, p);
  setState(address, 'connecting');
  try {
    if (WIN) {
      const com = comOf.get(name);
      if (!SerialPort || !com) throw new Error(SerialPort ? 'not plugged in' : 'serial support did not load');
      // hupcl off: closing leaves DTR alone, so the board does not reset (as -hupcl on Linux).
      const sp = new SerialPort({ path: com, baudRate: 115200, autoOpen: false, hupcl: false });
      await new Promise((res, rej) => sp.open((e) => (e ? rej(e) : res())));
      p.sp = sp;
      sp.on('data', (chunk) => onData(address, p, chunk));
      sp.on('error', () => close(address, 'lost'));
      sp.on('close', () => { if (!p.closing) close(address, 'lost'); });
    } else {
    await stty(dev);
    p.fd = await new Promise((res, rej) => fs.open(dev, fs.constants.O_RDWR | fs.constants.O_NOCTTY | fs.constants.O_NONBLOCK, (e, fd) => (e ? rej(e) : res(fd))));
    // A serial port is a TTY: libuv reads it on the event loop (no thread held per port).
    p.stream = new tty.ReadStream(p.fd);
    p.stream.on('data', (chunk) => onData(address, p, chunk));
    p.stream.on('error', () => close(address, 'lost'));
    }
    write(address, 'info').catch(() => {});
    rawWrite(p, '{"c":"hello"}').catch(() => {});   // a Rune Link answers this; boards ignore it
    // No Sigil answer yet: ask the way Dragon Detector names itself (harmless elsewhere).
    setTimeout(() => { if (ports.has(address) && !p.kind) rawWrite(p, 'badge info'); }, 700);
    setTimeout(() => {
      if (!ports.has(address) || p.heard) return;
      // Not a Sigil board (or not answering): leave it alone until it is replugged.
      ignore(name);
      close(address, 'off', true);
    }, PROBE_MS);
  } catch (e) {
    ports.delete(address);
    setState(address, 'error', { error: `Could not open the USB port: ${e.message}` });
  }
}

function onData(address, p, chunk) {
  p.buf += chunk.toString('utf8');
  let i;
  while ((i = p.buf.indexOf('\n')) >= 0) {
    const raw = p.buf.slice(0, i).replace(/\r$/, ''); p.buf = p.buf.slice(i + 1);
    // Anything from a Rune Link that is not @L protocol is its boot ROM or a crash report: keep it.
    if (p.kind === 'link') { if (raw.includes('@L ')) runelink.onLine(raw, address); else if (raw.trim()) console.warn(`[rune-link] ${raw}`); continue; }
    if (!p.kind && raw.startsWith('@L ')) {
      // A Rune Link: not a board. Hide the "Board on USB" entry and give the port to runelink.js.
      p.kind = 'link'; p.heard = true;
      setState(address, 'off');
      runelink.attach({ address, write: (line) => rawWrite(p, line).catch(() => {}) });
      runelink.onLine(raw, address);
      continue;
    }
    if (p.kind === 'dragon' || (!p.kind && /^BADGE_INFO |DRAGON DETECTOR /.test(raw))) { onDragonLine(address, p, raw); continue; }
    const at = raw.indexOf('@SIGIL ');
    if (at < 0) continue;                                   // ESP-IDF log output
    const line = raw.slice(at + 7).trim();
    if (!p.heard) {
      p.heard = true; p.state = 'connected'; p.kind = 'sigil';
      setState(address, 'connected');
      for (const c of ['gps', 'batt', 'sd', 'cluster']) write(address, c).catch(() => {});
    }
    if (!p.stream_on && CAPTURE.test(line)) continue;
    send({ type: 'line', address, kind: 'usb', line });
  }
  if (p.buf.length > 16384) p.buf = '';
}

// Writes go through a per-port queue: the port is non-blocking, and a burst of commands (the page
// asks info/gps/batt/sd/cluster at once) can fill the TTY buffer for a moment (EAGAIN). Retry those.
function write(address, line) {
  const p = ports.get(address);
  if (!p || (p.fd == null && !p.sp)) return Promise.reject(new Error('Board not connected over USB.'));
  let s = String(line).slice(0, 500);
  if (s === 'mode link') reprobe(address);          // it restarts as a Rune Link (T-Dongle bundle)
  if (s === 'stream on') p.stream_on = true;
  if (s === 'stream off') p.stream_on = false;
  if (p.kind === 'dragon') {
    s = dragonCommand(p, s);
    if (!s) return Promise.resolve();   // nothing it can do (e.g. Start on a build without GPS)
  }
  return rawWrite(p, s);
}

function rawWrite(p, s) {
  const data = Buffer.from(s + '\n', 'utf8');
  const job = () => new Promise((res, rej) => {
    if (p.sp) {
      if (p.closing) return rej(new Error('Board not connected over USB.'));
      p.sp.write(data, (e) => (e ? rej(e) : p.sp.drain((e2) => (e2 ? rej(e2) : res()))));
      return;
    }
    let tries = 0, off = 0;
    const go = () => {
      if (p.closing || p.fd == null) return rej(new Error('Board not connected over USB.'));
      fs.write(p.fd, data, off, data.length - off, null, (e, n) => {
        if (e && (e.code === 'EAGAIN' || e.code === 'EWOULDBLOCK') && ++tries < 100) return setTimeout(go, 10);
        if (e) return rej(e);
        off += n;
        if (off < data.length) return setTimeout(go, 0);
        res();
      });
    };
    go();
  });
  p.queue = (p.queue || Promise.resolve()).then(job, job);
  return p.queue;
}

function close(address, state = 'off', quiet = false) {
  const p = ports.get(address);
  if (!p) return;
  p.closing = true;
  ports.delete(address);
  clearInterval(p.poll);
  // libuv reopens a TTY for its stream, so destroying the stream does not close our fd: close both.
  // (Leaving it open kept the port held, and could take bytes meant for another program.)
  try { if (p.stream) p.stream.destroy(); } catch { /* gone */ }
  if (p.fd != null) { try { fs.closeSync(p.fd); } catch { /* already closed */ } p.fd = null; }
  if (p.sp) { try { if (p.sp.isOpen) p.sp.close(() => {}); } catch { /* gone */ } p.sp = null; }
  if (p.kind === 'link') { runelink.detach(address); return; }
  if (!quiet || p.heard) setState(address, state);
}

// ---------- Dragon Detector ----------
const kv = (text) => { const o = {}; for (const m of text.matchAll(/(\w+)=(\S*)/g)) o[m[1]] = m[2]; return o; };
const short = (board) => board.replace(/^Waveshare ESP32-S3-Touch-/, 'Waveshare ').replace(/^Waveshare ESP32-S3-/, 'Waveshare ');
const GENERIC = new Set(['Wi-Fi', 'BLE', 'Wi-Fi AP', 'Wi-Fi client', '']);
const emit = (address, obj) => send({ type: 'line', address, kind: 'dragon', line: JSON.stringify(obj) });

function dragonInfo(address, p) {
  const d = p.dd;
  emit(address, { t: 'info', board: short(d.board), id: p.name.replace(/.*_([0-9A-F:]{17})-if\d+$/i, '$1').replace(/:/g, '').slice(-4).toUpperCase(),
    fw: `dragon-detector/${d.ver}`, chip: 'esp32s3', screen: true, sd: d.wardrive, gps: d.wardrive, '5g': false, band: '2g4',
    role: d.wardrive ? 'wardrive' : 'detector', pair_open: false, wardrive: d.wardrive });
}

function onDragonLine(address, p, raw) {
  const line = raw.trim();
  if (!p.kind) {
    // First sign of Dragon Detector: from here on this port speaks its protocol.
    p.kind = 'dragon'; p.heard = true; p.state = 'connected';
    p.dd = { ver: '?', board: 'Dragon Detector', wardrive: false, running: false, contacts: null, list: null, health: {}, node: null, alerts: [] };
    setState(address, 'connected', { kind: 'dragon' });
    rawWrite(p, 'node status').catch(() => {});        // a node mode answers NODE_STATUS ... active=1
    rawWrite(p, 'wardrive counters').catch(() => {});   // answers WARDRIVE_COUNTERS only on GPS builds
    clearInterval(p.poll);
    let tick = 0;
    p.poll = setInterval(() => {
      if (p.closing) return;
      tick++;
      rawWrite(p, 'status').catch(() => {});
      // A running node refuses everything but node and read-only commands (NODE_BUSY).
      if (p.dd.node) { rawWrite(p, 'node status').catch(() => {}); return; }
      if (p.dd.wardrive) { rawWrite(p, 'wardrive counters').catch(() => {}); rawWrite(p, 'gps status').catch(() => {}); }
      if (tick % 3 === 0) { rawWrite(p, 'contacts').catch(() => {}); rawWrite(p, 'alerts status').catch(() => {}); }
    }, 3000);
  }
  const d = p.dd;
  let m;
  // A `contacts` reply is a run of "BLE|WIFI <mac> <rssi> <name> [<family>] <evidence>" lines.
  if ((m = /^(BLE|WIFI) ([0-9A-F:]{17}) (-?\d+) (.*?) ?\[([^\]]*)\] ?(.*)$/i.exec(line))) {
    if (!d.list) { d.list = []; setTimeout(() => finishContacts(address, p), 400); }
    d.list.push({ ble: m[1].toUpperCase() === 'BLE', mac: m[2].toUpperCase(), rssi: Number(m[3]), name: m[4].trim(), family: m[5].trim(), evidence: m[6].trim() });
    return;
  }
  if ((m = /^BADGE_INFO (\S+) (\d+) (\S+) (.+)$/.exec(line))) {
    d.ver = m[1]; d.board = m[4];
    dragonInfo(address, p);
  } else if (/^DRAGON DETECTOR /.test(line)) {
    rawWrite(p, 'badge info').catch(() => {});        // it just restarted: name it again
  } else if (line.startsWith('HEALTH ')) {
    const h = kv(line); d.health = h;
    emit(address, { t: 'stat', wifi: Number(h.wifi) || 0, ble: Number(h.ble) || 0, up: Math.round((Number(h.uptime) || 0) / 1000), ch: Number(h.channel) || 0, run: d.running });
    emitDragon(address, p);
  } else if ((m = /^BATTERY (\d+)% (\w+)/.exec(line))) {
    // 0% while charging means it has not measured yet: unknown, not empty.
    const pct = Number(m[1]);
    emit(address, pct > 0 ? { t: 'batt', present: true, pct, charging: m[2] === 'charging', mv: 0 } : { t: 'batt', present: false, mv: 0 });
  } else if (line.startsWith('NODE_STATUS ')) {
    const n = kv(line);
    d.node = n.active === '1' ? { mode: n.mode, phase: n.phase, core: n.core, linked: n.linked === '1', channel: Number(n.channel) || 0,
      plan: n.plan || '', dwell: Number(n.dwell_ms) || 0, wifi: Number(n.wifi) || 0, ble: Number(n.ble) || 0, sent: Number(n.sent) || 0,
      failed: Number(n.failed) || 0, other: n.other || 'NONE', remembered: n.remembered || '' } : null;
    emitDragon(address, p);
  } else if (/^NODE_BUSY/.test(line)) {
    if (!d.node) { d.node = { mode: '?', phase: '?', core: 'NONE', linked: false }; rawWrite(p, 'node status').catch(() => {}); }
  } else if (/^NODE_OK stopped|^NODE_STOPPED/.test(line)) {
    d.node = null; emitDragon(address, p);
  } else if (/^NODE_OK (biscuit|jcmk)|^NODE_STARTED/.test(line)) {
    rawWrite(p, 'node status').catch(() => {});
  } else if ((m = /^ALERTS total=(\d+)/.exec(line))) {
    d.alertTotal = Number(m[1]); d.alertRows = [];
  } else if ((m = /^ALERT_ROW \d+ age_s=(\d+) count=(\d+) last_s=(\d+) title=(.*)$/.exec(line))) {
    (d.alertRows = d.alertRows || []).push({ age_s: Number(m[1]), count: Number(m[2]), last_s: Number(m[3]), title: m[4].slice(0, 80) });
  } else if (line === 'ALERTS_END') {
    d.alerts = (d.alertRows || []).slice(-5).reverse(); emitDragon(address, p);
  } else if (line.startsWith('WARDRIVE_COUNTERS ')) {
    const c = kv(line);
    if (!d.wardrive) { d.wardrive = true; dragonInfo(address, p); }
    const run = c.running === '1';
    if (run !== d.running) { d.running = run; emit(address, { t: 'drive', run }); }
    emit(address, { t: 'sd', state: run ? 'logging' : 'ready', on: true, file: 0, rows: (Number(c.wifi) || 0) + (Number(c.ble) || 0) });
  } else if ((m = /^GPS_FIX (-?[\d.]+) (-?[\d.]+) (-?[\d.]+)/.exec(line))) {
    emit(address, { t: 'gps', fix: 3, sats: Number(d.sats) || 0, lat: Number(m[1]), lon: Number(m[2]), alt: Number(m[3]), spd: 0 });
  } else if (/^WARDRIVE_OK started/.test(line)) {
    d.running = true; emit(address, { t: 'drive', run: true });
  } else if (/^WARDRIVE_OK stopping|^WARDRIVE_OK finishing/.test(line)) {
    d.running = false; emit(address, { t: 'drive', run: false });
  } else if (/^(WARDRIVE_ERROR|NODE_BUSY|WARDRIVE_BUSY|UPLOAD_BUSY)/.test(line)) {
    emit(address, { t: 'note', text: line });
  }
}

function emitDragon(address, p) {
  const d = p.dd, h = d.health || {};
  emit(address, { t: 'dragon', contacts: Number(h.contacts) || 0, alerts: Number(h.alerts) || 0, drops: Number(h.drops) || 0, phase: h.phase || '',
    families: d.families || {}, flagged: d.flagged || [], recent: d.alerts || [], node: d.node, wardrive: d.wardrive });
}

function finishContacts(address, p) {
  const d = p.dd, list = d.list || [];
  d.list = null;
  const families = {};
  for (const c of list) if (!GENERIC.has(c.family)) families[c.family] = (families[c.family] || 0) + 1;
  d.families = families;
  // The ones worth a look: anything Dragon Detector gave a specific family, strongest first.
  d.flagged = list.filter((c) => !GENERIC.has(c.family)).sort((a, b) => b.rssi - a.rssi).slice(0, 12)
    .map(({ ble, mac, rssi, name, family }) => ({ ble, mac, rssi, name, family }));
}

/** Rune's command -> what Dragon Detector understands ('' = nothing to send). */
function dragonCommand(p, s) {
  const d = p.dd || {};
  if (s === 'info') return 'badge info';
  if (s === 'scan') return d.wardrive ? 'wardrive start' : '';
  if (s === 'stop') return d.wardrive ? 'wardrive stop' : '';
  if (s === 'gps') return d.wardrive ? 'gps status' : '';
  if (['batt', 'sd', 'cluster', 'stream on', 'stream off'].includes(s)) return '';
  // Node control, only when the person presses it in Rune.
  if (s === 'node stop' || s === 'node biscuit' || s === 'node jcmk' || s === 'node status') return s;
  return '';   // Sigil-only commands: never pass them through to a board with its own protocol
}

// Windows: the COM ports with their USB ids, under by-id style names.
const clean = (x) => String(x || '').replace(/[^A-Za-z0-9_:.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
function winName(x) {
  const vid = String(x.vendorId || '').toLowerCase(), pid = String(x.productId || '').toLowerCase();
  const serial = clean(x.serialNumber) || clean(x.path);
  if (vid === '303a' && pid === '1001') return `usb-Espressif_USB_JTAG_serial_debug_unit_${serial}-if00`;
  return `usb-${clean(x.manufacturer) || 'USB'}_${vid || 'x'}_${pid || 'x'}_${serial}-if00`;
}
let listing = false;
async function winNames() {
  if (!SerialPort || listing) return null;   // null: no answer this time, change nothing
  listing = true;
  try {
    const list = await SerialPort.list();
    comOf.clear();
    for (const x of list) if (x.vendorId) comOf.set(winName(x), x.path);   // USB ports only
    return [...comOf.keys()];
  } catch { return null; } finally { listing = false; }
}

// Hotplug: look at /dev/serial/by-id (Windows: the COM ports) every 2 s.
async function poll() {
  let names = [];
  if (WIN) { names = await winNames(); if (!names) return; }
  else { try { names = fs.readdirSync(BY_ID); } catch { names = []; } }
  const present = new Set(names);
  for (const [address, p] of ports) if (!present.has(p.name)) close(address, 'off');   // unplugged
  for (const [n, ino] of [...ignored]) if (!present.has(n) || devIno(n) !== ino) ignored.delete(n);
  if (held) return;
  for (const n of names) if (AUTO.test(n) && !ignored.has(n) && !ports.has(addrOf(n))) open(n);
}

function start() {
  held = false;   // the page (re)loaded: no flasher holds the ports any more
  if (!timer) { timer = setInterval(() => { poll().catch(() => {}); }, 2000); }
  poll().catch(() => {});
  // The page may have (re)loaded: tell it about boards already open.
  for (const [address, p] of ports) if (p.heard && p.kind !== 'link') { setState(address, 'connected'); write(address, 'info').catch(() => {}); }
}

/** Connect a port by hand (e.g. a CP210x board, which may reset when opened). */
function connect(address) {
  const name = String(address).replace(/^usb:/, '');
  ignored.delete(name);
  return open(name);
}

/** Disconnect by hand: stays closed until the board is unplugged or connected again. */
function disconnect(address) {
  const p = ports.get(address);
  ignore(p ? p.name : String(address).replace(/^usb:/, ''));
  close(address, 'off');
  if (!p) setState(address, 'off');
}

const isUsb = (a) => String(a).startsWith('usb:');
function setup({ sendToPage }) { send = sendToPage; }

/** The board on this port is restarting as other firmware (T-Dongle bundle mode switch): close it
 *  without ignoring it, so the 2 s poll opens it again and finds out what it is now. */
function reprobe(address, ms = 1500) {
  setTimeout(() => { const p = ports.get(address); if (p) close(address, 'off', true); ignored.delete(String(address).replace(/^usb:/, '')); }, ms);
}

/** The flasher takes the USB ports (on) or gives them back (off). */
function hold(on) {
  held = !!on;
  if (held) for (const address of [...ports.keys()]) close(address, 'off', true);
  else poll().catch(() => {});
}

module.exports = { setup, start, write, close, connect, disconnect, isUsb, reprobe, hold };
