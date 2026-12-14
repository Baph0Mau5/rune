// ADS-B (main process): aircraft on 1090 MHz from this computer's SDRs, decoded by dump1090-fa
// (FlightAware), one instance per SDR: an RTL-SDR (--device-type rtlsdr) and a HackRF, including a
// PortaPack in HackRF mode (--device-type hackrf). Each writes aircraft.json to its own folder every
// second; Rune merges them by ICAO address, adds registration and type from the aircraft database,
// sends the list to the page, and logs sightings.
//
// Log rows: one when an aircraft is first positioned, then at most every 30 s while it moves, to
//   Documents/Rune/adsb/adsb_<start>.csv, and to adsb.csv beside the master log (master.csv itself is
//   WiGLE CSV for upload services, which take no aircraft).
// dump1090-fa: $RUNE_DUMP1090, else dump1090-fa on PATH or in ~/.local/bin.
// Aircraft database (dump1090-fa's public_html/db): $RUNE_ADSB_DB, else ~/.local/share/rune/adsb-db.
// Both come from setup/install-adsb.sh (a prebuilt dump1090-fa, the same on every distro and the
// Steam Deck); the page shows the command that runs it (an AppImage: ~/.local/share/rune/setup).
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const radios = require('./radios');
const uploads = require('./adsb-upload');
const sdrRole = require('./sdrrole');
const terminal = require('./terminal');

const UPLOAD_EVERY_MS = 30 * 60 * 1000; // while running; and once when stopped (WarDrift only credits < 72 h)
let uploadTimer = null;
const uploadSoon = () => { flush().finally(() => uploads.run().catch(() => {})); };

const POLL_MS = 1000;
const STALE_S = 60;             // dump1090 keeps aircraft this long after the last message; so do we
// One row per aircraft at most every 30 s (an airliner covers ~6 km in that time; the upload sites
// credit an aircraft once, so more rows only make the log bigger).
const LOG_EVERY_MS = 30000;
const HEADER = 'time_utc,hex,flight,registration,type,type_desc,category,lat,lon,alt_baro_ft,gs_kt,track_deg,squawk,rssi_dbfs,source\n';

let send = () => {}, documents = '', timer = null;
const decoders = new Map(); // kind -> { kind, name, proc, dir, state, error, startedAt, messages }
const aircraft = new Map(); // hex -> merged aircraft
const logged = new Map();   // hex -> { at, lat, lon }
let sessionFile = null, pending = '', masterPending = '', writing = false;

const exists = (f) => { try { fs.accessSync(f, fs.constants.X_OK); return true; } catch { return false; } };
function binary() {
  if (process.env.RUNE_DUMP1090) return process.env.RUNE_DUMP1090;
  for (const d of [...String(process.env.PATH || '').split(':'), path.join(os.homedir(), '.local', 'bin')]) {
    const f = path.join(d, 'dump1090-fa');
    if (d && exists(f)) return f;
  }
  return null;
}
// The command that installs dump1090-fa, as the page shows it (the page can open it in a terminal).
let installCmd = 'bash setup/install-adsb.sh';
function prepareInstaller() { installCmd = terminal.command('install-adsb'); }
const dbDir = () => process.env.RUNE_ADSB_DB || path.join(os.homedir(), '.local', 'share', 'rune', 'adsb-db');

// ---------- aircraft database (registration, type) ----------
const dbFiles = new Map(); // prefix -> parsed json | null
let types = null;
function dbFile(prefix) {
  if (!dbFiles.has(prefix)) {
    let j = null;
    try { j = JSON.parse(fs.readFileSync(path.join(dbDir(), `${prefix}.json`), 'utf8')); } catch { /* not there */ }
    dbFiles.set(prefix, j);
  }
  return dbFiles.get(prefix);
}
// Same walk as dump1090's dbloader.js: 1-char file, then into "children" files while they exist.
const lookups = new Map();
function lookup(hex) {
  hex = hex.toUpperCase();
  if (lookups.has(hex)) return lookups.get(hex);
  let out = null;
  for (let level = 1; level <= hex.length; level++) {
    const d = dbFile(hex.slice(0, level));
    if (!d) break;
    const rest = hex.slice(level);
    if (d[rest]) { out = { ...d[rest] }; break; }
    if (!(Array.isArray(d.children) && d.children.includes(hex.slice(0, level + 1)))) break;
  }
  if (out && out.t) {
    if (types === null) { try { types = JSON.parse(fs.readFileSync(path.join(dbDir(), 'aircraft_types', 'icao_aircraft_types.json'), 'utf8')); } catch { types = {}; } }
    const ty = types[String(out.t).toUpperCase()];
    if (ty) { if (!out.desc && ty.desc) out.desc = ty.desc; if (!out.wtc && ty.wtc) out.wtc = ty.wtc; }
  }
  lookups.set(hex, out);
  return out;
}
// US registrations: the FAA hands out ICAO addresses A00001..ADF7C7 in N-number order, so the
// N-number follows from the address (the scheme the FAA registry uses; no database needed).
const NL = 'ABCDEFGHJKLMNPQRSTUVWXYZ', ALL = NL + '0123456789';
const SUF = 1 + NL.length * (1 + NL.length), B4 = 1 + NL.length + 10, B3 = 10 * B4 + SUF, B2 = 10 * B3 + SUF, B1 = 10 * B2 + SUF;
const suffix = (o) => { if (!o) return ''; const c = NL[Math.floor((o - 1) / (NL.length + 1))], r = (o - 1) % (NL.length + 1); return r ? c + NL[r - 1] : c; };
function nNumber(hex) {
  let i = parseInt(hex, 16) - 0xA00001;
  if (!(i >= 0 && i < 915399)) return '';
  let out = `N${Math.floor(i / B1) + 1}`; i %= B1;
  if (i < SUF) return out + suffix(i);
  i -= SUF; out += Math.floor(i / B2); i %= B2;
  if (i < SUF) return out + suffix(i);
  i -= SUF; out += Math.floor(i / B3); i %= B3;
  if (i < SUF) return out + suffix(i);
  i -= SUF; out += Math.floor(i / B4); i %= B4;
  return i === 0 ? out : out + ALL[i - 1];
}

// "L2J" -> "land plane, 2 jets"; wake "M" -> "medium".
const KIND = { L: 'land plane', S: 'seaplane', A: 'amphibian', H: 'helicopter', G: 'gyrocopter', T: 'tiltrotor' };
const ENG = { J: 'jet', T: 'turboprop', P: 'piston', E: 'electric', R: 'rocket' };
const WTC = { L: 'light', M: 'medium', H: 'heavy', J: 'super' };
function describe(desc, wtc) {
  if (!desc || desc.length !== 3) return wtc ? WTC[wtc] || '' : '';
  const n = Number(desc[1]), e = ENG[desc[2]] || 'engine';
  return [KIND[desc[0]] || '', Number.isFinite(n) && n > 0 ? `${n} ${e}${n > 1 ? 's' : ''}` : '', wtc ? WTC[wtc] || '' : ''].filter(Boolean).join(', ');
}
// ADS-B emitter category (sent by the aircraft itself).
const CATEGORY = { A1: 'light', A2: 'small', A3: 'large', A4: 'high vortex large', A5: 'heavy', A6: 'high performance', A7: 'rotorcraft',
  B1: 'glider', B2: 'balloon', B4: 'ultralight', B6: 'drone', B7: 'spacecraft', C1: 'emergency vehicle', C2: 'service vehicle', C3: 'obstacle' };

// ---------- the SDRs ----------
function present() {
  const out = [];
  for (const s of radios.sdrs()) {
    if (/RTL-SDR/.test(s.name)) out.push({ kind: 'rtlsdr', name: `${s.name}${s.serial ? ` ${s.serial}` : ''}`, serial: s.serial });
    else if (/HackRF/.test(s.name)) out.push({ kind: 'hackrf', name: `${s.name}${s.serial ? ` ${s.serial.slice(-8)}` : ''}`, serial: s.serial });
    else if (/PortaPack/.test(s.name)) out.push({ kind: 'portapack', name: s.name, serial: s.serial });
  }
  return out;
}

function startOne(dev) {
  const bin = binary();
  const dir = path.join(os.tmpdir(), `rune-adsb-${dev.kind}`);
  fs.mkdirSync(dir, { recursive: true });
  try { fs.unlinkSync(path.join(dir, 'aircraft.json')); } catch { /* none */ }
  const d = { kind: dev.kind, name: dev.name, dir, state: 'starting', error: null, startedAt: Date.now(), tail: '' };
  decoders.set(dev.kind, d);
  if (!bin) { d.state = 'error'; d.error = 'dump1090-fa is not installed'; return; }
  // HackRF: its own gain stages (LNA 32 dB, VGA 40 dB). Antenna power and the amp stay off: a
  // strong nearby signal with the amp on can damage the front end.
  const args = ['--device-type', dev.kind, '--write-json', dir, '--write-json-every', '1', '--quiet',
    ...(dev.kind === 'hackrf' ? ['--lna-gain', '32', '--vga-gain', '40'] : [])];
  const p = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  d.proc = p;
  p.stderr.on('data', (b) => { d.tail = (d.tail + b.toString()).slice(-2000); });
  p.on('error', (e) => { d.state = 'error'; d.error = e.message; });
  p.on('exit', (code, sig) => {
    d.proc = null;
    if (d.state === 'stopping') { d.state = 'off'; push(); return; }
    d.state = 'error';
    const last = d.tail.split('\n').map((x) => x.trim()).filter(Boolean).pop() || '';
    d.error = /usb_claim_interface|busy|-6|LIBUSB_ERROR_BUSY/i.test(d.tail) ? 'the SDR is in use by another program (rtl_433 for Sub-GHz?)'
      : /No supported|No .* devices|not found|NOT_FOUND/i.test(d.tail) ? 'the SDR was not found (unplugged, or a PortaPack not in HackRF mode)'
      : /ACCESS|permission/i.test(d.tail) ? `no permission for the SDR: run ${installCmd} (it sets up SDR access), then replug it`
      : `dump1090-fa stopped (${sig || code})${last ? `: ${last}` : ''}`;
    push();
  });
}

// The RTL-SDR does ADS-B only while its role is ADS-B (sdrrole.js); on Sub-GHz it is left to rtl_433.
const rtlBusy = (d) => d.kind === 'rtlsdr' && (sdrRole.get() !== 'adsb' || sdrRole.borrowed());
let resumeRtl = false;   // dump1090 had the RTL-SDR when Spectrum borrowed it
function stopOne(kind) {
  const d = decoders.get(kind);
  if (!d) return;
  if (d.proc) { d.state = 'stopping'; d.proc.kill('SIGTERM'); } else decoders.delete(kind);
}
function start() {
  const devs = present();
  const usable = devs.filter((x) => x.kind !== 'portapack' && !rtlBusy(x));
  for (const dev of usable) if (!decoders.get(dev.kind)?.proc) startOne(dev);
  // Spectrum has it: pick it up when Spectrum lets go (only when it would do ADS-B at all).
  if (sdrRole.borrowed() && sdrRole.get() === 'adsb' && devs.some((x) => x.kind === 'rtlsdr')) resumeRtl = true;
  for (const dev of devs.filter(rtlBusy))
    if (!decoders.get('rtlsdr')?.proc) decoders.set('rtlsdr', { kind: 'rtlsdr', name: dev.name, state: 'idle', error: sdrRole.borrowed() ? 'SIGINT > Spectrum has the RTL-SDR: ADS-B picks it up again when it stops' : 'The RTL-SDR is doing Sub-GHz: switch it to ADS-B to use it here' });
  for (const dev of devs.filter((x) => x.kind === 'portapack'))
    decoders.set('portapack', { kind: 'portapack', name: dev.name, state: 'error', error: 'PortaPack is in Mayhem mode: switch it to HackRF mode (Mayhem menu > HackRF) and press Start again' });
  if (!devs.length) decoders.set('none', { kind: 'none', name: 'no SDR', state: 'error', error: 'No RTL-SDR or HackRF plugged in' });
  else decoders.delete('none');
  if (!sessionFile) { const t = new Date(); const p2 = (n) => String(n).padStart(2, '0'); sessionFile = `adsb_${t.getFullYear()}-${p2(t.getMonth() + 1)}-${p2(t.getDate())}_${p2(t.getHours())}-${p2(t.getMinutes())}-${p2(t.getSeconds())}.csv`; }
  if (!timer) timer = setInterval(poll, POLL_MS);
  if (!uploadTimer) uploadTimer = setInterval(uploadSoon, UPLOAD_EVERY_MS);
  push();
  return status();
}

function stop() {
  resumeRtl = false;   // stopped by hand: don't come back after Spectrum
  for (const d of decoders.values()) if (d.proc) { d.state = 'stopping'; d.proc.kill('SIGTERM'); }
  for (const [k, d] of decoders) if (!d.proc) decoders.delete(k);
  clearInterval(uploadTimer); uploadTimer = null;
  setTimeout(uploadSoon, 2000); // after the last rows are written
  push();
  return status();
}

// ---------- reading, merging, logging ----------
function metres(a, b) {
  const k = Math.PI / 180, x = (b.lon - a.lon) * k * Math.cos(((a.lat + b.lat) / 2) * k), y = (b.lat - a.lat) * k;
  return Math.sqrt(x * x + y * y) * 6371000;
}
const csv = (s) => { s = String(s ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const utc = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);

function poll() {
  const now = Date.now();
  for (const d of decoders.values()) {
    if (!d.dir || !d.proc) continue;
    let j;
    try { j = JSON.parse(fs.readFileSync(path.join(d.dir, 'aircraft.json'), 'utf8')); } catch { continue; }
    if (d.state === 'starting') d.state = 'running';
    d.messages = j.messages; d.count = (j.aircraft || []).length;
    const at = (j.now || now / 1000) * 1000;
    for (const a of j.aircraft || []) {
      if (!a.hex || a.hex.startsWith('~')) continue; // ~ = a TIS-B address, not an airframe
      const hex = a.hex.toUpperCase();
      const seenAt = at - (a.seen ?? 0) * 1000;
      const prev = aircraft.get(hex);
      if (prev && prev.seenAt > seenAt && prev.source !== d.kind) continue; // the other SDR heard it more recently
      const db = lookup(hex) || {};
      const m = {
        hex, flight: (a.flight || prev?.flight || '').trim(), reg: db.r || nNumber(hex), type: db.t || '', typeDesc: describe(db.desc, db.wtc),
        category: a.category || prev?.category || '', categoryText: CATEGORY[a.category || prev?.category] || '',
        lat: a.lat ?? prev?.lat ?? null, lon: a.lon ?? prev?.lon ?? null,
        posAt: a.lat != null ? at - (a.seen_pos ?? 0) * 1000 : prev?.posAt ?? 0,
        alt: a.alt_baro ?? prev?.alt ?? null, gs: a.gs ?? prev?.gs ?? null, track: a.track ?? prev?.track ?? null,
        vrate: a.baro_rate ?? prev?.vrate ?? null, squawk: a.squawk || prev?.squawk || '', rssi: a.rssi ?? null,
        seenAt, source: d.kind, sources: [...new Set([...(prev?.sources || []), d.kind])],
        firstAt: prev?.firstAt ?? seenAt, emergency: a.emergency && a.emergency !== 'none' ? a.emergency : '',
      };
      aircraft.set(hex, m);
      logIf(m);
    }
  }
  for (const [hex, a] of aircraft) if (now - a.seenAt > STALE_S * 1000) aircraft.delete(hex);
  flush();
  push();
}

function logIf(a) {
  if (a.lat == null || a.lon == null || !a.posAt) return;
  // Its callsign often comes a few seconds after its first position: wait for it (up to 15 s).
  if (!a.flight && !logged.has(a.hex) && a.posAt - a.firstAt < 15000) return;
  const last = logged.get(a.hex);
  if (last && a.posAt - last.at < LOG_EVERY_MS) return;
  if (last && last.lat === a.lat && last.lon === a.lon) return; // no new position
  logged.set(a.hex, { at: a.posAt, lat: a.lat, lon: a.lon });
  const row = [utc(a.posAt), a.hex, csv(a.flight), csv(a.reg), csv(a.type), csv(a.typeDesc), a.category, a.lat.toFixed(6), a.lon.toFixed(6),
    a.alt ?? '', a.gs != null ? Math.round(a.gs) : '', a.track != null ? Math.round(a.track) : '', a.squawk, a.rssi != null ? a.rssi.toFixed(1) : '', a.source].join(',') + '\n';
  pending += row; masterPending += row;
  status.logged = (status.logged || 0) + 1;
}

// The master log folder (same places SIGINT looks).
function masterDir() {
  const user = os.userInfo().username;
  const dirs = [process.env.RUNE_MASTER_LOG, path.join(os.homedir(), 'Work', 'sigil', 'master-log'), path.join(documents, 'Rune', 'master-log'), `/run/media/${user}/SIGIL/Sigil/master-log`].filter(Boolean);
  return dirs.find((d) => { try { return fs.statSync(path.join(d, 'master.csv')).isFile(); } catch { return false; } }) || null;
}
async function appendWithHeader(file, text) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  let fresh = false;
  try { await fs.promises.access(file); } catch { fresh = true; }
  await fs.promises.appendFile(file, (fresh ? HEADER : '') + text, 'utf8');
}
async function flush() {
  if (writing || (!pending && !masterPending)) return;
  writing = true;
  const a = pending, b = masterPending; pending = ''; masterPending = '';
  try {
    if (a && sessionFile) await appendWithHeader(path.join(documents, 'Rune', 'adsb', sessionFile), a);
    const m = masterDir();
    if (b && m) await appendWithHeader(path.join(m, 'adsb.csv'), b);
    else if (b) masterPending = b + masterPending; // no master log reachable (drive unplugged): keep it for later
  } catch (e) { pending = a + pending; status.writeError = e.message; }
  finally { writing = false; }
}

function status() {
  return {
    installed: !!binary(), installCmd, db: fs.existsSync(path.join(dbDir(), 'A.json')), present: present(),
    decoders: [...decoders.values()].map(({ kind, name, state, error, startedAt, messages, count }) => ({ kind, name, state, error, startedAt, messages, count })),
    running: [...decoders.values()].some((d) => d.proc), logged: status.logged || 0, file: sessionFile, master: masterDir(), writeError: status.writeError,
  };
}
function push() { send({ t: 'adsb', status: status(), aircraft: [...aircraft.values()] }); }

function setup({ ipcMain, allowed, sendToPage, documents: docs }) {
  send = sendToPage; documents = docs;
  prepareInstaller();
  uploads.setup({ ipcMain, allowed, masterDir, sessionDir: () => path.join(documents, 'Rune', 'adsb'), onState: (st) => send({ t: 'adsbup', state: st }) });
  ipcMain.handle('adsb-run', (e, on) => { if (!allowed(e)) throw new Error('not allowed'); return on ? start() : stop(); });
  // The RTL-SDR moved to Sub-GHz: free it (a HackRF carries on).
  sdrRole.onChange((r) => { if (r !== 'adsb') { stopOne('rtlsdr'); push(); } });
  sdrRole.onBorrow((on) => {
    if (on) { if (decoders.get('rtlsdr')?.proc) { resumeRtl = true; stopOne('rtlsdr'); push(); } }
    else if (resumeRtl) { resumeRtl = false; if (timer) setTimeout(() => { start(); push(); }, 800); }
  });
  ipcMain.handle('adsb-status', (e) => { if (!allowed(e)) throw new Error('not allowed'); return { status: status(), aircraft: [...aircraft.values()] }; });
}
function shutdown() { for (const d of decoders.values()) if (d.proc) { d.state = 'stopping'; d.proc.kill('SIGTERM'); } flush(); }

module.exports = { setup, shutdown, lookup, describe, nNumber };
