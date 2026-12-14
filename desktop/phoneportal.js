// Phone portal (main process): a phone sends Rune a photo of a camera, or "no camera here", during an
// Avicide run, with no app on the phone.
//
// First choice: a Rune Link dongle (0.4.0+) raises a short-lived hotspot with a captive portal
// (firmware/rune-link/main/portal.c); the photo comes back over the dongle's USB link in chunks,
// checked here (length + CRC-32) and acknowledged. The computer's own Wi-Fi is untouched.
// Fallback, with no such dongle: this computer's Wi-Fi becomes the hotspot (NetworkManager, needs
// dnsmasq) and Rune serves the same page on the hotspot's address (10.42.0.1):47872, on that network only. The phone is shown a second QR for
// the page, since nothing redirects it there. The laptop leaves its usual Wi-Fi while it runs.
//
// Avicide's records (cameras confirmed or flagged, with photos) live in Documents/Rune/avicide.
//
// The same hotspot has a second page: Settings > API Keys > Add API keys (mode 'keys'). The phone
// types or pastes keys for the upload services, presses Save, and Rune puts them in the keyring
// (keys.js) and turns the hotspot off. The page's URL carries a one-time code (?k=), checked here,
// so only the phone that scanned Rune's QR can save. The phone never sees a saved key. On a dongle
// this needs Rune Link 0.5.0 (the page is in its firmware); older dongles: the laptop hotspot.
const fs = require('fs');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { dialog } = require('electron');
const runelink = require('./runelink');
const keys = require('./keys');

const FALLBACK_PORT = 47872;
let send = () => {}, dir = null;
let state = { on: false, mode: 'photo', via: null, ssid: '', pass: '', sta: 0, url: '', error: null, heap: null, port: null };
let title = '', sub = '', target = null;
let code = '', slots = [];    // keys mode: the one-time code in the page's URL, and what the page lists
const KEYS_DONGLE = '0.5.0';
const uploads = new Map(); // n -> { kind, note, size, parts, got }
let fb = null;             // fallback: { server, con }

const ensure = (d) => { fs.mkdirSync(d, { recursive: true }); return d; };
const status = () => send({ t: 'status', ...state });
const set = (p) => { state = { ...state, ...p }; status(); };
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const safe = (s) => String(s || '').replace(/[^a-z0-9_-]+/gi, '_').slice(0, 40);

// An easy-to-type password: no 0/O, 1/l.
function words(n) { const a = 'abcdefghjkmnpqrstuvwxyz23456789'; let s = ''; for (const b of crypto.randomBytes(n)) s += a[b % a.length]; return s; }

// One password per hotspot name, kept in Documents/Rune/avicide/portal.json, so a phone that joined
// once rejoins without a new QR (a new password each time broke phones that had saved the old one).
function passFor(ssid) {
  const f = path.join(dir || '.', 'portal.json');
  let all = {}; try { all = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* first time */ }
  if (typeof all[ssid] !== 'string' || all[ssid].length < 8) { all[ssid] = words(10); try { fs.writeFileSync(f, JSON.stringify(all, null, 1)); } catch { /* read-only */ } }
  return all[ssid];
}

/** Save what the phone sent; returns the message the phone shows. */
function received(kind, note, buf) {
  // Only while Rune is asking for a camera photo (not while the keys page is up).
  if (state.mode !== 'photo') throw new Error('Rune is not waiting for a photo: press the camera button in Rune again.');
  const at = Date.now();
  let file = null;
  if (kind === 'photo' && buf && buf.length) {
    file = `${stamp()}_${safe(target?.name || target?.id || 'camera')}.jpg`;
    fs.writeFileSync(path.join(ensure(path.join(dir, 'photos')), file), buf);
  }
  send({ t: 'upload', kind, note: String(note || '').slice(0, 200), file, bytes: buf ? buf.length : 0, at, target: target?.key ?? null });
  return kind === 'photo' ? 'Saved in Rune. Check the laptop for the next camera.' : 'Flagged as a false flag in Rune.';
}

// ---------- keys mode ----------

/** The phone pressed Save: body is the page's JSON. Returns the answer the phone shows. */
async function keysReceived(body) {
  if (state.mode !== 'keys') return { ok: false, msg: 'Rune is not waiting for keys: press Add API keys in Rune again.' };
  let j; try { j = JSON.parse(String(body)); } catch { return { ok: false, msg: 'Rune could not read that: try again.' }; }
  if (!code || typeof j?.k !== 'string' || j.k.length !== code.length || !crypto.timingSafeEqual(Buffer.from(j.k), Buffer.from(code))) {
    return { ok: false, msg: 'This page is out of date: scan the second code in Rune again.' };
  }
  let saved;
  try { saved = await keys.saveMany(j.keys); } catch (e) { return { ok: false, msg: `Rune could not save them: ${e.message}` }; }
  if (!saved.length) return { ok: false, msg: 'Nothing to save: type or paste a key first.' };
  send({ t: 'keys', saved });
  code = '';                                  // one save per QR
  setTimeout(() => { if (state.mode === 'keys') stop().catch(() => {}); }, 4000); // after the phone has its answer
  return { ok: true, msg: `Saved: ${saved.join(', ')}.` };
}

// ---------- dongle ----------

function onDongle(m, from) {
  if (m.t === 'portal') {
    if (state.via === 'dongle' && from === state.port) set({ on: !!m.on, sta: m.sta || 0, heap: m.heap ?? null, error: null });
    if (m.heap != null) console.warn(`[portal] ${m.on ? 'on' : 'off'}, ${m.sta || 0} phone(s), free RAM ${m.heap} (min ${m.heap_min})${m.psram != null ? `, PSRAM ${m.psram}` : ''}`);
  } else if (m.t === 'portal_page') console.warn(`[portal] page sent: ${m.err} (free RAM ${m.heap})`);
  else if (m.t === 'portal_req') console.warn(`[portal] phone asked for http://${m.host || '?'}${m.uri}`);
  else if (m.t === 'portal_http_err') { console.warn(`[portal] web server did not start: ${m.err}`); set({ error: `The Rune Link's web page did not start (${m.err}).` }); }
  else if (m.t === 'portal_sta') {
    // A phone joined, or left / gave up joining. Reason codes are 802.11's (ESP-IDF wifi_err_reason_t).
    const why = { 2: 'authentication expired', 4: 'idle too long', 8: 'the phone left', 14: 'wrong password (MIC failure)', 15: 'the WPA2 handshake timed out', 23: 'too many tries', 200: 'beacon timeout', 204: 'handshake timed out', 205: 'connection failed' }[m.reason];
    console.warn(`[portal] phone ${m.ev}${m.ip ? ` got ${m.ip}` : ''}${m.reason != null ? ` (reason ${m.reason}${why ? `: ${why}` : ''})` : ''}`);
    if (m.ev === 'badpass') set({ error: 'A phone tried the wrong password. If it saved this network before, forget it on the phone and scan the QR again.' });
    else if (m.ev === 'leave' && m.reason != null && m.reason !== 8 && state.sta === 0) set({ error: `A phone could not join: ${why || `reason ${m.reason}`}.` });
    else if (m.ev === 'join') set({ error: null });
  } else if (m.t === 'portal_keys') {
    keysReceived(m.body).then((r) => runelink.sendTo(from, { c: 'portal_ack', n: m.n, ok: r.ok, msg: r.msg.slice(0, 150) }));
  } else if (m.t === 'portal_err') set({ on: false, error: 'The Rune Link could not start its hotspot.' });
  else if (m.t === 'portal_up') uploads.set(m.n, { kind: m.kind, note: m.note, size: m.size, parts: [], got: 0, from });
  else if (m.t === 'portal_data') {
    const u = uploads.get(m.n);
    if (!u || m.off !== u.got) { if (u) u.bad = true; return; }
    const b = Buffer.from(m.b, 'base64'); u.parts.push(b); u.got += b.length;
    send({ t: 'progress', got: u.got, size: u.size });
  } else if (m.t === 'portal_end') {
    const u = uploads.get(m.n); uploads.delete(m.n);
    const ack = (ok, msg) => runelink.sendTo(from, { c: 'portal_ack', n: m.n, ok, msg });
    if (!u) return ack(false, 'Rune missed the start: send it again.');
    const buf = Buffer.concat(u.parts);
    if (!m.ok || u.bad || buf.length !== m.len || (zlib.crc32(buf) >>> 0) !== (m.crc >>> 0)) return ack(false, 'The photo arrived damaged: send it again.');
    try { ack(true, received(u.kind, u.note, buf)); } catch (e) { ack(false, `Rune could not save it: ${e.message}`); }
  }
}

// ---------- laptop fallback ----------

const run = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, { timeout: 20000 }, (e, out, err) => (e ? rej(new Error((err || e.message).trim())) : res(out))));

function page() {
  // The same pages as the dongle's (firmware/rune-link/main/portal.c), minus the captive-portal tricks.
  return fs.readFileSync(path.join(__dirname, state.mode === 'keys' ? 'keys-page.html' : 'portal-page.html'), 'utf8');
}

// The hotspot interface's IPv4 address once NetworkManager has brought it up (a few seconds).
async function hotspotAddress(ifname) {
  for (let i = 0; i < 20; i++) {
    const a = (require('os').networkInterfaces()[ifname] || []).find((x) => x.family === 'IPv4' && !x.internal);
    if (a) return a.address;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`The hotspot on ${ifname} came up without an address: try again.`);
}

async function startLaptop() {
  try { await run('which', ['dnsmasq']); } catch { throw new Error(`No Rune Link ${state.mode === 'keys' ? KEYS_DONGLE : '0.4'} dongle is plugged in, and this computer's hotspot needs dnsmasq: sudo pacman -S dnsmasq`); }
  const devs = (await run('nmcli', ['-t', '-f', 'DEVICE,TYPE', 'dev'])).split('\n').map((l) => l.split(':')).filter(([, t]) => t === 'wifi');
  if (!devs.length) throw new Error('This computer has no Wi-Fi device NetworkManager can use.');
  const ssid = `Rune-${words(4).toUpperCase()}`, pass = words(8);
  const ifname = devs[0][0];
  await run('nmcli', ['dev', 'wifi', 'hotspot', 'ifname', ifname, 'con-name', 'rune-portal', 'ssid', ssid, 'password', pass]);
  // Served on the hotspot's own address only (NetworkManager's shared network, usually 10.42.0.1),
  // never on the other networks this computer is on.
  const ip = await hotspotAddress(ifname);
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.method === 'GET' && u.pathname === '/info') return json(state.mode === 'keys' ? { title, sub, mode: 'keys', slots } : { title, sub });
    if (req.method === 'POST' && u.pathname === '/keys') {
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 16384) req.destroy(); });
      req.on('end', () => { keysReceived(body).then(json); });
      return;
    }
    if (req.method === 'GET' && u.pathname === '/bg.jpg') { try { const b = fs.readFileSync(path.join(__dirname, 'portal-bg.jpg')); res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=86400' }); return res.end(b); } catch { res.writeHead(404); return res.end(); } }
    if (req.method === 'POST' && (u.pathname === '/photo' || u.pathname === '/flag')) {
      const parts = []; let n = 0;
      req.on('data', (d) => { n += d.length; if (n > 8 * 1024 * 1024) req.destroy(); else parts.push(d); });
      req.on('end', () => { try { json({ ok: true, msg: received(u.pathname === '/photo' ? 'photo' : 'flag', u.searchParams.get('note'), Buffer.concat(parts)) }); } catch (e) { json({ ok: false, msg: e.message }); } });
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }); res.end(page());
  });
  await new Promise((res, rej) => { server.once('error', rej); server.listen(FALLBACK_PORT, ip, res); });
  fb = { server, ip };
  set({ on: true, via: 'laptop', ssid, pass, sta: 0, url: pageUrl(`http://${ip}:${FALLBACK_PORT}/`), error: null, port: null });
}
async function stopLaptop() {
  if (!fb) return;
  fb.server.close(); fb = null;
  try { await run('nmcli', ['con', 'down', 'rune-portal']); } catch { /* already down */ }
  try { await run('nmcli', ['con', 'delete', 'rune-portal']); } catch { /* gone */ }
}

// ---------- start / stop ----------

// The page's address: in keys mode with the one-time code.
const pageUrl = (base) => (state.mode === 'keys' ? `${base}?k=${code}` : base);

async function start(o) {
  const mode = o?.mode === 'keys' ? 'keys' : 'photo';
  if (mode === 'keys') {
    title = 'API keys'; sub = ''; target = null;
    code = words(16);
    slots = await keys.portalSlots();
    // One 2 KB line to a dongle: a long list of your own endpoints is cut short.
    while (slots.length > 5 && JSON.stringify(slots).length > 1500) slots.pop();
  } else {
    title = String(o?.title || 'Camera check').slice(0, 60);
    sub = String(o?.sub || '').slice(0, 90);
    target = o?.target ?? null;
    code = ''; slots = [];
  }
  const dongles = runelink.portalDongles().filter((x) => mode !== 'keys' || x.keys);
  // Up on a dongle that has no keys page: start again on another dongle, or the laptop.
  if (state.on && state.via === 'dongle' && mode === 'keys' && !dongles.some((x) => x.port === state.port)) await stop();
  state = { ...state, mode };
  const d = dongles[0];
  if (state.on) { // already up: only the page changes
    if (state.via === 'dongle') runelink.sendTo(state.port, { c: 'portal', title, sub, mode, slots: mode === 'keys' ? slots : undefined });
    set({ url: pageUrl(state.via === 'dongle' ? 'http://192.168.4.1/' : `http://${fb?.ip || '10.42.0.1'}:${FALLBACK_PORT}/`) });
    return state;
  }
  if (d) {
    const ssid = `Rune-${(d.mac || '').replace(/:/g, '').slice(-4).toUpperCase() || words(4).toUpperCase()}`, pass = passFor(ssid);
    state = { ...state, via: 'dongle', port: d.port, ssid, pass, sta: 0, url: pageUrl('http://192.168.4.1/'), error: null };
    runelink.sendTo(d.port, { c: 'portal', on: true, ssid, pass, title, sub, mode, slots: mode === 'keys' ? slots : undefined });
    status();
    return state;
  }
  await startLaptop();
  return state;
}
async function stop() {
  if (state.via === 'dongle' && state.port) runelink.sendTo(state.port, { c: 'portal', on: false });
  if (state.via === 'laptop') await stopLaptop();
  code = ''; slots = [];
  set({ on: false, via: null, sta: 0, mode: 'photo' });
  return state;
}

function setup({ ipcMain, allowed, documents, sendToPage }) {
  dir = ensure(path.join(documents, 'Rune', 'avicide'));
  send = sendToPage;
  runelink.setPortalHook(onDongle);
  const h = (name, fn) => ipcMain.handle(name, async (e, ...a) => { if (!allowed(e)) throw new Error('not allowed'); return fn(...a); });
  h('portal-start', (o) => start(o));
  h('portal-stop', () => stop());
  h('portal-status', () => ({ ...state, dongles: runelink.portalDongles().length }));
  // Avicide's records.
  const file = path.join(dir, 'cameras.json');
  h('avicide-load', () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } });
  h('avicide-save', (j) => { fs.writeFileSync(`${file}.tmp`, JSON.stringify(j, null, 1)); fs.renameSync(`${file}.tmp`, file); return true; });
  h('avicide-photo', (name) => {
    const f = path.join(dir, 'photos', path.basename(String(name)));
    return `data:image/jpeg;base64,${fs.readFileSync(f).toString('base64')}`;
  });
  h('avicide-export', async (text) => {
    const r = await dialog.showSaveDialog({ defaultPath: path.join(dir, `avicide_${stamp()}.geojson`), filters: [{ name: 'GeoJSON', extensions: ['geojson'] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, String(text));
    return r.filePath;
  });
}

// Never leave a hotspot running when Rune quits.
function shutdown() { try { if (state.via === 'dongle' && state.port) runelink.sendTo(state.port, { c: 'portal', on: false }); } catch { /* gone */ } if (fb) stopLaptop(); }

module.exports = { setup, shutdown };
