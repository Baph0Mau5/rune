// This computer's own GPS through gpsd (main process). On the uConsole that is the AIO v2 board's
// receiver: uconsole-gpsd.service runs gpsd on its UART while the GPS rail is on. gpsd owns the
// port, so Rune reads it over gpsd's local socket instead of opening the serial device itself.
const net = require('net');

const HOST = '127.0.0.1', PORT = 2947, RETRY_MS = 5000;
let send = () => {}, sock = null, timer = null;
// What the page sees. status: 'connecting' | 'nodevice' (gpsd up, no receiver) | 'ok' | 'down' (no gpsd).
let state = { status: 'connecting', device: null, mode: 0, lat: null, lon: null, alt: null, speed: null, time: null, at: 0, seen: null, used: null, hdop: null };

function emit(p) { state = { ...state, ...p }; send(state); }

function onReport(j) {
  if (j.class === 'DEVICES') emit({ status: j.devices && j.devices.length ? 'ok' : 'nodevice', device: j.devices && j.devices[0] ? j.devices[0].path : null });
  else if (j.class === 'DEVICE' && j.path) emit({ status: j.activated === 0 ? 'nodevice' : 'ok', device: j.activated === 0 ? null : j.path });
  else if (j.class === 'TPV') {
    const mode = Number(j.mode) || 0;
    const ok = mode >= 2 && Number.isFinite(j.lat) && Number.isFinite(j.lon);
    emit({
      status: 'ok', device: j.device || state.device, mode,
      lat: ok ? j.lat : null, lon: ok ? j.lon : null,
      alt: ok ? (Number.isFinite(j.altMSL) ? j.altMSL : Number.isFinite(j.alt) ? j.alt : 0) : null,
      speed: ok && Number.isFinite(j.speed) ? j.speed : null, time: j.time || null, at: Date.now(),
    });
  } else if (j.class === 'SKY') {
    // gpsd 3.2x sends nSat/uSat; older ones only the satellites list.
    const sats = Array.isArray(j.satellites) ? j.satellites : null;
    const seen = Number.isFinite(j.nSat) ? j.nSat : sats ? sats.length : state.seen;
    const used = Number.isFinite(j.uSat) ? j.uSat : sats ? sats.filter((s) => s.used).length : state.used;
    emit({ seen, used, hdop: Number.isFinite(j.hdop) ? j.hdop : state.hdop });
  }
}

function connect() {
  clearTimeout(timer);
  let buf = '';
  sock = net.connect(PORT, HOST, () => sock.write('?WATCH={"enable":true,"json":true};\n'));
  sock.setEncoding('utf8');
  sock.on('data', (d) => {
    buf += d;
    if (buf.length > 1 << 20) buf = ''; // never grow without bound on garbage
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (line.startsWith('{')) { try { onReport(JSON.parse(line)); } catch { /* partial or bad line */ } }
    }
  });
  sock.on('error', () => {});
  sock.on('close', () => {
    sock = null;
    emit({ status: 'down', device: null, mode: 0, lat: null, lon: null, seen: null, used: null });
    timer = setTimeout(connect, RETRY_MS);
  });
}

function setup({ ipcMain, allowed, sendToPage }) {
  send = sendToPage;
  ipcMain.handle('gpsd-get', (e) => (allowed(e) ? state : null));
  connect();
}

module.exports = { setup };
