// Profile (main process): the username, what Rune and your boards have logged (for XP and levels),
// each site's own stats, and your own board pictures for the unlocks. The page does the XP sums
// (app/src/profile/xp.ts); this file only counts.
//
// Counted once each, across everything ever logged:
//   Wi-Fi and Bluetooth: the master log (master.csv, every board's SD logs merged) and Rune's runs
//     (Documents/Rune/runs, their captures). Only ones logged with a GPS position.
//   Aircraft: adsb.csv beside the master log and Documents/Rune/adsb/*.csv, by ICAO hex.
//   Distance: Rune's GPS tracks (Documents/Rune/tracks), without jumps (a lost fix that comes back elsewhere).
//   Uploads: the receipts the uploaders keep (adsb-uploads.json beside the master log).
//   Avicide: Documents/Rune/avicide/cameras.json: cameras confirmed with a photo, and false flags.
// The big files are read again only when they change (size + mtime).
const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const readline = require('readline');
const keys = require('./keys');

let documents = '', userData = '';
const profileFile = () => path.join(userData, 'profile.json');
const rune = (...p) => path.join(documents, 'Rune', ...p);

function masterDir() {
  const user = os.userInfo().username;
  const dirs = [process.env.RUNE_MASTER_LOG, path.join(os.homedir(), 'Work', 'sigil', 'master-log'), rune('master-log'), `/run/media/${user}/SIGIL/Sigil/master-log`].filter(Boolean);
  return dirs.find((d) => { try { return fs.statSync(path.join(d, 'master.csv')).isFile(); } catch { return false; } }) || null;
}

// ---------- the profile itself ----------
function readProfile() {
  try { const j = JSON.parse(fs.readFileSync(profileFile(), 'utf8')); return { username: String(j.username || ''), equipped: j.equipped && typeof j.equipped === 'object' ? j.equipped : {} }; }
  catch { return { username: '', equipped: {} }; }
}
function writeProfile(p) {
  const cur = readProfile();
  const next = { ...cur };
  if (p && typeof p.username === 'string') {
    const u = p.username.trim().replace(/[\r\n\t]/g, ' ').slice(0, 32);
    next.username = u;
  }
  if (p && p.equipped && typeof p.equipped === 'object') {
    const eq = {};
    for (const [k, v] of Object.entries(p.equipped)) if (/^[a-z0-9-]{1,40}$/.test(k) && /^[a-z0-9-]{1,20}$/.test(String(v))) eq[k] = String(v);
    next.equipped = eq;
  }
  fs.mkdirSync(path.dirname(profileFile()), { recursive: true });
  fs.writeFileSync(profileFile() + '.tmp', JSON.stringify(next, null, 1));
  fs.renameSync(profileFile() + '.tmp', profileFile());
  return next;
}

// ---------- counting ----------
const cache = new Map(); // file -> { sig, value }
const sig = (f) => { try { const s = fs.statSync(f); return `${s.size}:${s.mtimeMs}`; } catch { return null; } };
const list = (dir, re) => { try { return fs.readdirSync(dir).filter((n) => re.test(n)).map((n) => path.join(dir, n)); } catch { return []; } };

/** Read a file once per change: fn(file) -> value (sets of keys, numbers). */
async function cached(file, fn) {
  const s = sig(file);
  if (!s) return null;
  const c = cache.get(file);
  if (c && c.sig === s) return c.value;
  const value = await fn(file);
  cache.set(file, { sig: s, value });
  return value;
}
const lines = (file) => readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
const gpsOk = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

// A WiGLE CSV (the master log): MAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,CurrentLatitude,CurrentLongitude,...,Type
async function wigleCsv(file) {
  const wifi = new Set(), ble = new Set();
  let cols = null;
  for await (const line of lines(file)) {
    if (!cols) { if (/^MAC,/i.test(line)) cols = line.split(','); continue; }
    const f = line.split(',');
    if (f.length < 9) continue;
    // SSIDs can hold commas; the last columns are counted from the end.
    const type = f[f.length - 1].trim().toUpperCase();
    const lat = parseFloat(f[f.length - 7]), lon = parseFloat(f[f.length - 6]);
    if (!gpsOk(lat, lon)) continue;
    const mac = f[0].trim().toLowerCase();
    if (!mac) continue;
    if (type === 'WIFI') wifi.add(mac); else if (type === 'BLE' || type === 'BT') ble.add(mac);
  }
  return { wifi, ble };
}
// An ADS-B log: the hex is the second column.
async function adsbCsv(file) {
  const hex = new Set();
  let first = true;
  for await (const line of lines(file)) {
    if (first) { first = false; if (!/^\d/.test(line)) continue; }
    const h = (line.split(',')[1] || '').trim().toLowerCase();
    if (/^[0-9a-f~]{6,7}$/.test(h)) hex.add(h);
  }
  return hex;
}
// A Rune run: captures by kind, with a position.
async function runFile(file) {
  const wifi = new Set(), ble = new Set();
  try {
    const r = JSON.parse(await fs.promises.readFile(file, 'utf8'));
    for (const c of Object.values(r.captures || {})) {
      if (!c || !gpsOk(c.lat, c.lon)) continue;
      const id = String(c.id || '').toLowerCase();
      if (c.k === 'wifi') wifi.add(id); else if (c.k === 'ble') ble.add(id);
    }
  } catch { /* a run being written */ }
  return { wifi, ble };
}
// A track: time_utc,lat,lon,from. Metres driven, without jumps over 1 km or faster than 70 m/s.
async function trackCsv(file) {
  let prev = null, m = 0;
  for await (const line of lines(file)) {
    const [ts, a, b] = line.split(',');
    const lat = parseFloat(a), lon = parseFloat(b), t = Date.parse(`${ts}Z`.replace(' ', 'T'));
    if (!gpsOk(lat, lon)) continue;
    if (prev) {
      const k = Math.PI / 180, x = (lon - prev.lon) * k * Math.cos(((lat + prev.lat) / 2) * k), y = (lat - prev.lat) * k;
      const d = Math.sqrt(x * x + y * y) * 6371000;
      const dt = Number.isFinite(t) && Number.isFinite(prev.t) ? Math.abs(t - prev.t) / 1000 : 0;
      if (d < 1000 && (!dt || d / dt < 70)) m += d;
    }
    prev = { lat, lon, t };
  }
  return m;
}

let counting = null;
async function count() {
  const md = masterDir();
  const wifi = new Set(), ble = new Set(), aircraft = new Set();
  const add = (into, from) => { if (from) for (const x of from) into.add(x); };
  if (md) { const w = await cached(path.join(md, 'master.csv'), wigleCsv); if (w) { add(wifi, w.wifi); add(ble, w.ble); } }
  for (const f of list(rune('runs'), /^run_.*\.json$/)) { const r = await cached(f, runFile); if (r) { add(wifi, r.wifi); add(ble, r.ble); } }
  if (md) add(aircraft, await cached(path.join(md, 'adsb.csv'), adsbCsv));
  for (const f of list(rune('adsb'), /\.csv$/)) add(aircraft, await cached(f, adsbCsv));
  let metres = 0;
  for (const f of list(rune('tracks'), /\.csv$/)) metres += (await cached(f, trackCsv)) || 0;
  // Uploads: receipts per service.
  // ADS-B: aircraft receipts beside the master log, or beside Rune's own ADS-B logs without one
  // (adsb-upload.js). Wi-Fi and Bluetooth: files accepted, from SIGINT > Uploads (uploads.js).
  const uploads = {};
  for (const dir of md ? [md] : [rune('adsb')]) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir, 'adsb-uploads.json'), 'utf8'));
      for (const [svc, arr] of Object.entries(j)) if (Array.isArray(arr)) uploads[svc] = (uploads[svc] || 0) + arr.length;
    } catch { /* none yet */ }
  }
  for (const [svc, c] of Object.entries(require('./uploads').receiptCounts())) uploads[svc] = (uploads[svc] || 0) + c;
  // Avicide.
  let confirmed = 0, flagged = 0, photos = 0;
  try {
    const recs = JSON.parse(fs.readFileSync(rune('avicide', 'cameras.json'), 'utf8'));
    for (const r of Object.values(recs || {})) {
      if (r?.status === 'confirmed') confirmed++; else if (r?.status === 'flagged') flagged++;
      photos += Array.isArray(r?.photos) ? r.photos.length : 0;
    }
  } catch { /* none yet */ }
  return {
    wifi: wifi.size, ble: ble.size, aircraft: aircraft.size, km: Math.round(metres / 100) / 10,
    uploads, avicide: { confirmed, flagged, photos },
    sources: { masterLog: md, runs: list(rune('runs'), /^run_.*\.json$/).length },
    at: Date.now(),
  };
}
/** One count at a time: a second caller waits for the first. */
function stats() { if (!counting) counting = count().finally(() => { counting = null; }); return counting; }

// ---------- each site's own stats ----------
function getJson(url, headers) {
  return new Promise((resolve) => {
    const r = https.request(url, { method: 'GET', headers: { 'User-Agent': 'Rune', Accept: 'application/json', ...headers }, timeout: 15000 }, (res) => {
      let body = ''; res.on('data', (b) => { body += b; if (body.length > 200000) res.destroy(); });
      res.on('end', () => { let j = null; try { j = JSON.parse(body); } catch { /* not json */ } resolve({ status: res.statusCode, json: j }); });
    });
    r.on('timeout', () => r.destroy(new Error('timed out')));
    r.on('error', (e) => resolve({ status: 0, error: e.message }));
    r.end();
  });
}
// Plain numbers and short strings from an answer, for sites whose fields are not documented.
function flat(o, prefix = '', out = {}, depth = 0) {
  if (!o || typeof o !== 'object' || depth > 2) return out;
  for (const [k, v] of Object.entries(o)) {
    if (/key|token|secret|pass|email|mail/i.test(k)) continue;   // never show credentials back
    if (typeof v === 'number' || (typeof v === 'string' && v.length <= 60)) out[prefix + k] = v;
    else if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, `${prefix}${k}.`, out, depth + 1);
  }
  return out;
}
let siteCache = { at: 0, value: null };
async function sites(force) {
  if (!force && siteCache.value && Date.now() - siteCache.at < 10 * 60 * 1000) return siteCache.value;
  const out = {};
  // WiGLE: the user stats API.
  const n = await keys.get('wigle', 'name'), t = await keys.get('wigle', 'token');
  if (n && t) {
    const r = await getJson('https://api.wigle.net/api/v2/stats/user', { Authorization: `Basic ${Buffer.from(`${n}:${t}`).toString('base64')}` });
    if (r.status === 200 && r.json) {
      const s = r.json.statistics || {};
      out.wigle = { ok: true, user: r.json.user || s.userName || '', fields: {
        Rank: s.rank, 'Rank this month': s.monthRank, 'Wi-Fi with GPS': s.discoveredWiFiGPS, 'Wi-Fi': s.discoveredWiFi,
        'Bluetooth with GPS': s.discoveredBtGPS, Bluetooth: s.discoveredBt, 'Cell with GPS': s.discoveredCellGPS,
        'Wi-Fi locations': s.totalWiFiLocations, 'This month': s.eventMonthCount, 'Last upload': s.last,
      } };
      for (const k of Object.keys(out.wigle.fields)) if (out.wigle.fields[k] == null) delete out.wigle.fields[k];
    } else out.wigle = { ok: false, text: r.status === 401 ? 'WiGLE refused the API name and token.' : `WiGLE answered ${r.status || r.error}.` };
  } else out.wigle = { ok: false, text: 'No WiGLE key: Settings > API Keys.' };
  // WDGWars: /api/me (the same request the key check uses). Its fields are not documented.
  const wk = await keys.get('wdgwars', 'key');
  if (wk) {
    const r = await getJson('https://wdgwars.pl/api/me', { 'X-API-Key': wk });
    if (r.status === 200 && r.json) {
      // Its fields are not documented: the known ones get names, and anything else that is a plain
      // top-level number is shown as it comes. IDs, pictures and nested parts are left out.
      const f = flat(r.json);
      const NAMES = { wifi: 'Wi-Fi', ble: 'Bluetooth', aircraft: 'Aircraft', mesh: 'Mesh nodes', notes: 'Notes', cracked: 'Cracked', country: 'Country', joined: 'Joined', rank: 'Rank', points: 'Points', level: 'Level' };
      const fields = {};
      for (const [k, val] of Object.entries(f)) {
        if (k.includes('.') || /(^|_)(id|url)$/.test(k) || k === 'username' || k === 'avatar_url') continue;
        if (NAMES[k]) fields[NAMES[k]] = val;
        else if (typeof val === 'number') fields[k.replace(/_/g, ' ')] = val;
      }
      out.wdgwars = { ok: true, user: typeof r.json.username === 'string' ? r.json.username : '', fields };
    } else out.wdgwars = { ok: false, text: r.status === 401 || r.status === 403 ? 'WDGWars refused the key.' : `WDGWars answered ${r.status || r.error}.` };
  } else out.wdgwars = { ok: false, text: 'No WDGWars key: Settings > API Keys.' };
  // WarDrift: the character from the WarDrift sign-in (Settings > API Keys), as SIGINT > Uploads reads it.
  const wd = await require('./uploads').accounts(force).then((a) => a.wardrift).catch((e) => ({ ok: false, text: e.message }));
  out.wardrift = wd?.ok ? { ok: true, user: wd.user, card: wd.card } : { ok: false, text: wd?.text || 'WarDrift did not answer.' };
  out.dronemapper = { ok: false, text: 'DroneMapper has no stats API: Rune shows its own upload counts.' };
  siteCache = { at: Date.now(), value: out };
  return out;
}

// ---------- your own board pictures ----------
// Documents/Rune/board-art/<board>/<tier>.jpg|png (e.g. awok-dual-c5-touch/stock.jpg) replace
// the drawn placeholders.
function art() {
  const dir = rune('board-art');
  const out = {};
  let boards = [];
  try { boards = fs.readdirSync(dir).filter((b) => /^[a-z0-9-]{1,40}$/.test(b)); } catch { return out; }
  for (const b of boards) {
    for (const f of list(path.join(dir, b), /^[a-z0-9-]{1,20}\.(jpe?g|png)$/i)) {
      try {
        const st = fs.statSync(f);
        if (st.size > 3 * 1024 * 1024) continue;
        const tier = path.basename(f).replace(/\.[^.]+$/, '').toLowerCase();
        const type = /\.png$/i.test(f) ? 'image/png' : 'image/jpeg';
        (out[b] ||= {})[tier] = `data:${type};base64,${fs.readFileSync(f).toString('base64')}`;
      } catch { /* unreadable */ }
    }
  }
  return out;
}

function setup({ ipcMain, allowed, documents: docs, userData: ud }) {
  documents = docs; userData = ud;
  const h = (name, fn) => ipcMain.handle(name, async (e, ...a) => { if (!allowed(e)) throw new Error('not allowed'); return fn(...a); });
  h('profile-get', () => readProfile());
  h('profile-set', (p) => writeProfile(p));
  h('profile-stats', () => stats());
  h('profile-sites', (force) => sites(!!force));
  h('profile-art', () => art());
  h('profile-art-open', () => { const d = rune('board-art'); fs.mkdirSync(d, { recursive: true }); return require('electron').shell.openPath(d); });
}

module.exports = { setup, stats, trackCsv };
