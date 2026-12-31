// Sigil-Hvnt3r (main process): an Orbic RC400L hotspot running Sigil-Hvnt3r, a Rayhunter fork that logs the
// LTE cells its modem hears and watches for fake base stations ("Stingrays"). It has no serial port or
// Bluetooth: it is reached over HTTP at 192.168.1.1:8080, through its USB tethering (plugged in) or by joining
// its Wi-Fi. Rune finds it on its own when this computer has an address in 192.168.1.x and the device answers
// /api/sigil/cells with fw "sigil-hvnt3r/...", then reads /api/sigil/stream (one JSON object per line).
//
// The page sees it as a USB board ("hvnt3r:<host>", kind 'usb') sending the same lines as other boards:
//   {"t":"info"}  made here from the device's info line (board "orbic", fw "sigil-hvnt3r/<version>")
//   {"t":"cell"}  passed on as sent: signal in dBm (unit "dbm"), cell identity once the modem read SIB1
//   {"t":"stingray"}  the device's {"t":"alert","kind":"stingray"} lines: severity Low/Medium/High and why
// The device's echo of positions Rune gave it ({"t":"gps"}) and its keep-alive pings are dropped.
//
// Commands from the page: "info" says who it is again; "gps <lat> <lon>" posts Rune's best fix to the
// device's /api/gps, so its own CSV and recordings get positions. Anything else is ignored.
const http = require('http');
const os = require('os');

const HOST = '192.168.1.1';
const PORT = 8080;
const PROBE_MS = 5000;
const STALE_MS = 45000;   // the device pings every 15 s: nothing for this long means the link is gone

let send = () => {};
let timer = null;
let probing = false;
// The one device: { address, host, via, req, buf, heardAt, info } while its stream is open.
let dev = null;
// Disconnected by hand: not opened again until its network goes away and comes back, or it is connected again.
let refused = false;

const addressOf = (host) => `hvnt3r:${host}`;
const isHvnt3r = (a) => String(a).startsWith('hvnt3r:');
const setState = (address, state, extra = {}) => send({ type: 'state', address, state, kind: 'usb', ...extra });
const line = (address, obj) => send({ type: 'line', address, kind: 'usb', line: JSON.stringify(obj) });

/** This computer's interface on the device's network, if any: its name says USB tethering or Wi-Fi. */
function localLink() {
  const prefix = HOST.split('.').slice(0, 3).join('.') + '.';
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === 'IPv4' && !a.internal && a.address.startsWith(prefix) && a.address !== HOST) {
        return { name, via: /^(wl|wifi|wi-fi|wlan)/i.test(name) ? 'Wi-Fi' : 'USB' };
      }
    }
  }
  return null;
}

function get(path, ms) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: HOST, port: PORT, path, timeout: ms }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 1 << 20) req.destroy(new Error('too big')); });
      res.on('end', () => (res.statusCode === 200 ? resolve(body) : reject(new Error(`HTTP ${res.statusCode}`))));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function infoLine(d, fw) {
  return {
    t: 'info', board: 'orbic', id: 'Orbic', fw, chip: 'MDM9207', screen: true, sd: false, gps: false, '5g': false,
    band: 'lte', role: 'cells', pair_open: false, hvnt3r: { host: d.host, via: d.via },
  };
}

function onLine(d, raw) {
  let j;
  try { j = JSON.parse(raw); } catch { return; }
  d.heardAt = Date.now();
  switch (j.t) {
    case 'info':
      d.info = infoLine(d, String(j.fw ?? 'sigil-hvnt3r/?'));
      line(d.address, d.info);
      break;
    case 'cell': line(d.address, j); break;
    case 'alert':
      if (j.kind === 'stingray') line(d.address, { t: 'stingray', severity: j.severity, msg: j.msg, at: j.at });
      break;
    default: break;   // gps echo, ping
  }
}

function close(state = 'lost') {
  const d = dev;
  if (!d) return;
  dev = null;
  try { d.req.destroy(); } catch { /* gone */ }
  setState(d.address, state);
}

function open(via) {
  const address = addressOf(HOST);
  const d = { address, host: HOST, via, req: null, buf: '', heardAt: Date.now(), info: null };
  dev = d;
  setState(address, 'connecting', { name: `Hvnt3r via ${via}` });
  d.req = http.get({ host: HOST, port: PORT, path: '/api/sigil/stream' }, (res) => {
    if (res.statusCode !== 200) { res.resume(); if (dev === d) close('error'); return; }
    setState(address, 'connected', { name: `Hvnt3r via ${via}` });
    res.setEncoding('utf8');
    res.on('data', (chunk) => {
      d.buf += chunk;
      let i;
      while ((i = d.buf.indexOf('\n')) >= 0) {
        const l = d.buf.slice(0, i).trim();
        d.buf = d.buf.slice(i + 1);
        if (l) onLine(d, l);
      }
      if (d.buf.length > 1 << 16) d.buf = '';
    });
    res.on('end', () => { if (dev === d) close('lost'); });
    res.on('error', () => { if (dev === d) close('lost'); });
  });
  d.req.on('error', () => { if (dev === d) close('lost'); });
}

// Every few seconds: is the device's network up, and is a Sigil-Hvnt3r answering on it?
async function probe() {
  if (probing) return;
  probing = true;
  try {
    const link = localLink();
    if (!link) { refused = false; if (dev) close('off'); return; }
    if (dev) { if (Date.now() - dev.heardAt > STALE_MS) close('lost'); return; }
    if (refused) return;
    const snap = JSON.parse(await get('/api/sigil/cells', 2000));
    if (typeof snap?.fw === 'string' && snap.fw.startsWith('sigil-hvnt3r/')) open(link.via);
  } catch { /* not a Sigil-Hvnt3r, or not there right now */ } finally { probing = false; }
}

function postGps(lat, lon) {
  const body = JSON.stringify({ latitude: lat, longitude: lon });
  return new Promise((resolve, reject) => {
    const req = http.request({ host: HOST, port: PORT, path: '/api/gps', method: 'POST', timeout: 3000,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
      res.resume();
      res.on('end', () => (res.statusCode < 300 ? resolve() : reject(new Error(`HTTP ${res.statusCode}`))));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(body);
  });
}

/** A command from the page. */
async function write(address, cmd) {
  const d = dev;
  if (!d || d.address !== address) throw new Error('Sigil-Hvnt3r is not connected');
  const s = String(cmd).trim();
  if (s === 'info') { if (d.info) line(address, d.info); return; }
  const m = /^gps (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)$/.exec(s);
  if (m) {
    const lat = Number(m[1]), lon = Number(m[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) await postGps(lat, lon);
  }
}

function connect() { refused = false; return probe(); }
function disconnect() { refused = true; close('off'); }

function setup({ sendToPage }) { send = sendToPage; }
function start() {
  if (!timer) timer = setInterval(() => { probe().catch(() => {}); }, PROBE_MS);
  probe().catch(() => {});
  // The page may have (re)loaded: tell it about a device already open.
  if (dev) { setState(dev.address, 'connected', { name: `Hvnt3r via ${dev.via}` }); if (dev.info) line(dev.address, dev.info); }
}

module.exports = { setup, start, write, connect, disconnect, isHvnt3r };
