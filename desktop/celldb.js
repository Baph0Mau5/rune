// Known cell tower positions from OpenCelliD (main process), for the tower marks on the maps
// (app/src/cells/towers.ts). Off until an OpenCelliD key is set in Settings > API Keys: each lookup tells
// OpenCelliD a cell you heard, which says roughly where you were. Only cells with a full identity
// (MCC, MNC, TAC and cell id: <MCC><MNC>_<TAC>_<cell id>) can be looked up.
//
// Answers are kept in <userData>/celldb-cache.json, a found tower for good and "not in OpenCelliD" for
// 30 days, so a cell is asked about once. One request at a time, a second apart: the free key allows
// 5,000 a day.
const fs = require('fs');
const path = require('path');
const https = require('https');

const MISS_DAYS = 30;
const GAP_MS = 1000;
const MAX_PER_CALL = 200;

let userData = '', keys = null, cache = null;
const cacheFile = () => path.join(userData, 'celldb-cache.json');
function readCache() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(cacheFile(), 'utf8')) || {}; } catch { cache = {}; }
  return cache;
}
function writeCache() {
  try { fs.writeFileSync(cacheFile() + '.tmp', JSON.stringify(cache)); fs.renameSync(cacheFile() + '.tmp', cacheFile()); } catch { /* kept in memory */ }
}

function getJson(url) {
  return new Promise((resolve) => {
    const r = https.request(url, { method: 'GET', headers: { 'User-Agent': 'Rune/0.1', Accept: 'application/json' }, timeout: 15000 }, (res) => {
      let body = ''; res.on('data', (b) => { body += b; if (body.length > 20000) res.destroy(); });
      res.on('end', () => { let json = null; try { json = JSON.parse(body); } catch { /* not json */ } resolve({ status: res.statusCode, json, body }); });
    });
    r.on('timeout', () => r.destroy(new Error('timed out')));
    r.on('error', (e) => resolve({ status: 0, json: null, body: e.message }));
    r.end();
  });
}

// "310260_15401_24425485" -> the request's fields; null when it is not a full identity.
function parseId(id) {
  const m = /^(\d{3})(\d{2,3})_(\d+)_(\d+)$/.exec(String(id));
  return m ? { mcc: m[1], mnc: String(Number(m[2])), lac: m[3], cellid: m[4] } : null;
}

/** One cell: { lat, lon, range } (found), null (not in OpenCelliD), or throws (no key, refused, offline). */
async function ask(key, id) {
  const p = parseId(id);
  if (!p) return null;
  const q = new URLSearchParams({ key, mcc: p.mcc, mnc: p.mnc, lac: p.lac, cellid: p.cellid, radio: 'LTE', format: 'json' });
  const r = await getJson(`https://opencellid.org/cell/get?${q}`);
  const j = r.json;
  if (r.status === 200 && j && Number.isFinite(Number(j.lat)) && Number.isFinite(Number(j.lon)) && !(Number(j.lat) === 0 && Number(j.lon) === 0)) {
    return { lat: Number(j.lat), lon: Number(j.lon), range: Number(j.range) || 0, samples: Number(j.samples) || 0 };
  }
  const why = String((j && (j.error || j.message)) || r.body || '').toLowerCase();
  if (r.status === 0) throw new Error('offline');
  if (/key|token|auth|limit|exceed/.test(why) || r.status === 401 || r.status === 403 || r.status === 429) throw new Error(`OpenCelliD refused the lookup: ${why.slice(0, 120) || r.status}`);
  return null;   // not found
}

let busy = false;
/** Cached answers for these IDs, asking OpenCelliD about the ones not cached yet (when a key is set). */
async function lookup(ids) {
  const c = readCache();
  const now = Date.now();
  const out = {};
  const todo = [];
  for (const id of new Set((Array.isArray(ids) ? ids : []).map(String))) {
    if (!parseId(id)) continue;
    const e = c[id];
    if (e && (e.lat != null || now - e.at < MISS_DAYS * 86400000)) out[id] = e.lat != null ? e : null;
    else todo.push(id);
  }
  const key = keys ? await keys.get('opencellid', 'key') : null;
  if (!key || busy || !todo.length) return { towers: out, enabled: !!key, pending: key ? todo.length : 0 };
  busy = true;
  let error = '';
  try {
    for (const id of todo.slice(0, MAX_PER_CALL)) {
      try {
        const t = await ask(key, id);
        c[id] = t ? { ...t, at: Date.now() } : { at: Date.now() };
        out[id] = t ? c[id] : null;
      } catch (e) { error = String(e.message || e); break; }
      await new Promise((r) => setTimeout(r, GAP_MS));
    }
    writeCache();
  } finally { busy = false; }
  return { towers: out, enabled: true, pending: todo.filter((id) => !(id in out)).length, error };
}

/** Settings > API Keys "Test": a lookup of one cell. */
async function testKey(key) {
  try { await ask(key, '310260_1_1'); return { ok: true, text: 'Key works.' }; }
  catch (e) { return { ok: false, text: String(e.message || e) }; }
}

function setup({ ipcMain, allowed, userData: dir, keys: k }) {
  userData = dir; keys = k;
  ipcMain.handle('celldb-lookup', async (e, ids) => {
    if (!allowed(e)) throw new Error('not allowed');
    return lookup(ids);
  });
}

module.exports = { setup, lookup, testKey };
