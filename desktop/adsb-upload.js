// ADS-B uploads (main process): the aircraft in <master-log>/adsb.csv (or, without a master log,
// Documents/Rune/adsb/*.csv) to WDGWars, WarDrift and any
// custom endpoint set to "ADS-B JSON" (Settings > API Keys). Keys come from the keyring (keys.js).
//
// Each service gets every aircraft's first sighting per UTC day, once: receipts in
// adsb-uploads.json beside the log (<master-log>/ or Documents/Rune/adsb/) ({ service: ["HEX|YYYY-MM-DD", ...] }). Neither site documents its
// ADS-B ingest; the formats follow the community uploaders that work with them (Muninn / gungnir for
// WDGWars, biscuit-adsb-export and RocketGod's wardrive-uploader for WarDrift).
//   WDGWars:  POST https://wdgwars.pl/endpoint/upload/  {data: base64(json), nonce, sig: HMAC-SHA256(key, nonce + data)}
//             json = {networks: [], aircraft: [{icao, callsign, lat, lon, alt_ft, speed_kt, heading, first_seen, type: "ADSB"}], meshcore_nodes: []}
//   WarDrift: POST https://wardrift.net/v1/ingest/signals  gzip of {now, messages, aircraft: [dump1090 aircraft.json records]}
//             credits one aircraft per UTC day, and only sightings under 72 hours old.
const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');
const zlib = require('zlib');
const keys = require('./keys');

const UA = 'Rune/0.1 (+sigil)';
const WDG_URL = 'https://wdgwars.pl/endpoint/upload/';
const WDR_URL = 'https://wardrift.net/v1/ingest/signals';
const WDG_BATCH = 400, WDR_BATCH = 5000, WDR_MAX_AGE_MS = 72 * 3600 * 1000;

let masterDir = () => null, sessionDir = () => null, onState = () => {};
let busy = false;
const last = {}; // service -> { at, ok, text, sent, credited }

function splitCsv(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out;
}
const utcMs = (s) => { const t = Date.parse(String(s).trim().replace(' ', 'T') + 'Z'); return Number.isFinite(t) ? t : 0; };

// The log's rows, reduced to each aircraft's first sighting per UTC day (with a callsign when the
// day has one: later rows of the same day fill it in).
// Without a master log (a computer without the SIGIL drive), Rune's own session files in
// Documents/Rune/adsb are read instead, with their receipts in that folder.
function sightings() {
  const md = masterDir(), sd = sessionDir();
  const dir = md || sd;
  if (!dir) return { dir: null, list: [] };
  let files = [];
  if (md) files = [path.join(md, 'adsb.csv')];
  else { try { files = fs.readdirSync(sd).filter((n) => /\.csv$/i.test(n)).sort().map((n) => path.join(sd, n)); } catch { /* none yet */ } }
  const first = new Map();
  for (const file of files) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }
  const lines = text.split(/\r?\n/); const h = splitCsv(lines[0] || ''); const at = (n) => h.indexOf(n);
  const I = { t: at('time_utc'), hex: at('hex'), f: at('flight'), lat: at('lat'), lon: at('lon'), alt: at('alt_baro_ft'), gs: at('gs_kt'), tr: at('track_deg'), sq: at('squawk'), rssi: at('rssi_dbfs') };
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const f = splitCsv(lines[i]);
    const hex = String(f[I.hex] || '').toUpperCase(), t = utcMs(f[I.t]), lat = Number(f[I.lat]), lon = Number(f[I.lon]);
    if (!/^[0-9A-F]{6}$/.test(hex) || !t || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) continue;
    const day = new Date(t).toISOString().slice(0, 10), key = `${hex}|${day}`;
    const flight = String(f[I.f] || '').trim();
    const prev = first.get(key);
    if (prev) { if (!prev.flight && flight) prev.flight = flight; continue; }
    first.set(key, { key, hex, t, day, flight, lat, lon, alt: f[I.alt] === 'ground' ? 0 : Number(f[I.alt]) || 0, gs: Number(f[I.gs]) || 0, track: Number(f[I.tr]) || 0, squawk: f[I.sq] || '', rssi: Number(f[I.rssi]) || null });
  }
  }
  return { dir, list: [...first.values()].sort((a, b) => a.t - b.t) };
}

function readReceipts(dir) { try { return JSON.parse(fs.readFileSync(path.join(dir, 'adsb-uploads.json'), 'utf8')); } catch { return {}; } }
function writeReceipts(dir, r) {
  const f = path.join(dir, 'adsb-uploads.json');
  fs.writeFileSync(f + '.tmp', JSON.stringify(r)); fs.renameSync(f + '.tmp', f);
}

function post(url, body, headers) {
  return new Promise((resolve) => {
    const r = https.request(url, { method: 'POST', headers: { 'User-Agent': UA, Accept: 'application/json', 'Content-Length': body.length, ...headers }, timeout: 60000 }, (res) => {
      let data = ''; res.on('data', (b) => { if (data.length < 100000) data += b; });
      res.on('end', () => { let json = null; try { json = JSON.parse(data); } catch { /* html or text */ } resolve({ status: res.statusCode, json, text: data.slice(0, 300), headers: res.headers }); });
    });
    r.on('timeout', () => r.destroy(new Error('timed out')));
    r.on('error', (e) => resolve({ status: 0, json: null, text: e.message }));
    r.end(body);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const n = (x) => Number(x) || 0;

// ---------- WDGWars ----------
function wdgRecord(s) {
  return { icao: s.hex, callsign: s.flight, lat: +s.lat.toFixed(6), lon: +s.lon.toFixed(6), alt_ft: Math.round(s.alt), speed_kt: Math.round(s.gs), heading: Math.round(s.track), first_seen: new Date(s.t).toISOString().replace('T', ' ').slice(0, 19), type: 'ADSB' };
}
async function wdgSend(key, batch) {
  const data = Buffer.from(JSON.stringify({ networks: [], aircraft: batch.map(wdgRecord), meshcore_nodes: [] })).toString('base64');
  const nonce = crypto.randomBytes(8).toString('hex');
  const sig = crypto.createHmac('sha256', key).update(nonce + data).digest('hex');
  return post(WDG_URL, Buffer.from(JSON.stringify({ data, nonce, sig })), { 'Content-Type': 'application/json', 'X-API-Key': key });
}
async function uploadWdg(todo) {
  const key = await keys.get('wdgwars');
  if (!key) return { ok: false, text: 'No WDGWars key (Settings > API Keys).', done: [] };
  const done = []; let imported = 0, seen = 0, size = WDG_BATCH;
  for (let i = 0; i < todo.length;) {
    const batch = todo.slice(i, i + size);
    const r = await wdgSend(key, batch);
    const j = r.json || {};
    if (r.status === 413 && size > 25) { size = Math.max(25, Math.floor(size / 2)); continue; }
    if (r.status === 429) return { ok: false, text: `WDGWars asked to wait ${j.retry_after ?? 60} s (rate limit); ${done.length} sent so far.`, done };
    if (r.status === 401 || r.status === 403) return { ok: false, text: 'WDGWars refused the key.', done };
    if (r.status !== 200) return { ok: false, text: `WDGWars answered ${r.status || r.text}${j.error ? `: ${j.error}` : ''}.`, done };
    const imp = n(j.aircraft_imported ?? j.imported), already = n(j.aircraft_already_seen ?? j.already_seen);
    const skipped = /already uploaded recently|no new processing/i.test(JSON.stringify(j));
    // 200 with nothing counted and no reason: the server dropped it. Do not mark those as sent.
    if (!imp && !already && !skipped) return { ok: false, text: `WDGWars took the upload but counted no aircraft (${JSON.stringify(j).slice(0, 160)}).`, done };
    imported += imp; seen += already; done.push(...batch); i += batch.length;
    if (i < todo.length) await sleep(1000);
  }
  return { ok: true, text: `${imported} new aircraft, ${seen} already on WDGWars.`, done, credited: imported };
}

// ---------- WarDrift ----------
function wdrBody(batch) {
  const now = Date.now() / 1000;
  const aircraft = batch.map((s) => {
    const age = Math.max(0, now - s.t / 1000);
    return { hex: s.hex.toLowerCase(), ...(s.flight ? { flight: s.flight } : {}), lat: +s.lat.toFixed(6), lon: +s.lon.toFixed(6), seen_pos: +age.toFixed(1),
      alt_baro: Math.round(s.alt), gs: +s.gs.toFixed(1), track: +s.track.toFixed(1), ...(s.squawk ? { squawk: s.squawk } : {}), ...(s.rssi != null ? { rssi: s.rssi } : {}), seen: +age.toFixed(1) };
  });
  return zlib.gzipSync(Buffer.from(JSON.stringify({ now: +now.toFixed(1), messages: 0, aircraft })));
}
async function uploadWdr(todo) {
  const key = await keys.get('wardrift');
  if (!key) return { ok: false, text: 'No WarDrift key (Settings > API Keys).', done: [] };
  const fresh = todo.filter((s) => Date.now() - s.t < WDR_MAX_AGE_MS);
  const stale = todo.length - fresh.length;
  const done = [...todo.filter((s) => Date.now() - s.t >= WDR_MAX_AGE_MS)]; // too old to earn anything: never retried
  let credited = 0;
  for (let i = 0; i < fresh.length; i += WDR_BATCH) {
    const batch = fresh.slice(i, i + WDR_BATCH);
    let r;
    for (let attempt = 0; attempt < 3; attempt++) {
      r = await post(WDR_URL, wdrBody(batch), { 'Content-Type': 'application/gzip', 'X-File-Name': 'aircraft.json.gz', 'X-API-Key': key });
      if (r.status !== 409) break;
      await sleep(1000 + attempt * 1000);
    }
    const j = r.json || {};
    if (r.status === 401 || r.status === 403) return { ok: false, text: 'WarDrift refused the key.', done };
    if (r.status !== 200) return { ok: false, text: `WarDrift answered ${r.status || r.text}${j.error ? `: ${j.error}` : j.message ? `: ${j.message}` : ''}.`, done };
    credited += n(j.adsb_count);
    done.push(...batch);
    if (i + WDR_BATCH < fresh.length) await sleep(1000);
  }
  return { ok: true, text: `${credited} aircraft credited${stale ? `; ${stale} older than 72 h skipped (WarDrift takes no older sightings)` : ''}.`, done, credited };
}

// ---------- custom endpoints set to ADS-B JSON ----------
async function uploadCustom(ep, todo) {
  const key = await keys.get(ep.id);
  const body = zlib.gunzipSync(wdrBody(todo)); // the same dump1090-shaped JSON, not compressed
  const auth = !key ? {} : ep.header === 'bearer' ? { Authorization: `Bearer ${key}` } : { 'X-API-Key': key };
  const r = await post(ep.url, body, { 'Content-Type': 'application/json', ...auth });
  return r.status >= 200 && r.status < 300 ? { ok: true, text: `${todo.length} aircraft sent (HTTP ${r.status}).`, done: todo } : { ok: false, text: `${ep.name} answered ${r.status || r.text}.`, done: [] };
}

/** Upload what each service still lacks. Returns the per-service results. */
async function run() {
  if (busy) return state();
  busy = true; onState(state());
  try {
    const { dir, list } = sightings();
    if (!dir) { last.all = { at: Date.now(), ok: false, text: 'No ADS-B log found: nothing to upload from.' }; return state(); }
    const receipts = readReceipts(dir);
    const services = [['wdgwars', uploadWdg], ['wardrift', uploadWdr],
      ...keys.readEndpoints().custom.filter((e) => e.sends === 'adsb-json').map((e) => [e.id, (todo) => uploadCustom(e, todo)])];
    for (const [svc, fn] of services) {
      const sent = new Set(receipts[svc] || []);
      const todo = list.filter((s) => !sent.has(s.key));
      if (!todo.length) { last[svc] = { at: Date.now(), ok: true, text: 'Nothing new to send.', sent: 0 }; continue; }
      let res;
      try { res = await fn(todo); } catch (e) { res = { ok: false, text: e.message, done: [] }; }
      if (res.done.length) { for (const s of res.done) sent.add(s.key); receipts[svc] = [...sent]; writeReceipts(dir, receipts); }
      last[svc] = { at: Date.now(), ok: res.ok, text: res.text, sent: res.done.length, credited: res.credited };
      onState(state());
    }
  } finally { busy = false; }
  return state();
}

function state() {
  const { dir, list } = sightings();
  const receipts = dir ? readReceipts(dir) : {};
  const pending = {};
  for (const svc of ['wdgwars', 'wardrift', ...keys.readEndpoints().custom.filter((e) => e.sends === 'adsb-json').map((e) => e.id)]) {
    const sent = new Set(receipts[svc] || []);
    pending[svc] = list.filter((s) => !sent.has(s.key) && (svc !== 'wardrift' || Date.now() - s.t < WDR_MAX_AGE_MS)).length;
  }
  return { busy, last: { ...last }, pending, sightings: list.length };
}

function setup({ ipcMain, allowed, masterDir: md, sessionDir: sd, onState: os }) {
  masterDir = md; sessionDir = sd || sessionDir; onState = os || onState;
  ipcMain.handle('adsb-upload', async (e) => { if (!allowed(e)) throw new Error('not allowed'); return run(); });
  ipcMain.handle('adsb-upload-state', (e) => { if (!allowed(e)) throw new Error('not allowed'); return state(); });
}

module.exports = { setup, run, state };
