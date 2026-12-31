// SIGINT > Uploads (main process): Wi-Fi and Bluetooth logs (WiGLE CSV) that a service still lacks,
// sent to WiGLE, WDGWars, WarDrift and your own endpoints set to "Wi-Fi + Bluetooth (WiGLE CSV)".
// Cell tower logs (sigil-scope boards, written by cells/store.ts to Documents/Rune/cells/upload) go
// to WiGLE, WDGWars and WarDrift, which all take cell rows in WiGLE's format (WarDrift credited a
// test upload on 2026-12-27). Your own endpoints are sent Wi-Fi and Bluetooth only.
// Keys come from the keyring (keys.js). ADS-B goes through adsb-upload.js; this page shows both.
//
// The logs: Rune's own drives (Documents/Rune/drives), logs pulled off UMBRAVOX handhelds, and, when the master log is found, the board
// logs still waiting in its pending-upload/ folder. A drive written to in the last 3 minutes is
// still going, and waits.
//
// Receipts: an uploads.json in each log folder, in the shape sigil-sense's tools/sdmerge.py reads
// ({ files: { "<name, lower case>": { wigle|wdg|wardrift|<endpoint id>: { uploaded: ISO time } } } }),
// so a merge after an upload knows those rows reached the service. Marker files beside a log
// (sigil_N.csv.wigle, .wdg, .wardrift: the boards' own receipts) count too.
// An UMBRAVOX import can grow after it was sent (the handheld was still writing it, or more of its scans
// without GPS got a place): a copy of what each service got is kept in umbravox/<core>/uploaded/<service>/,
// and the rows that are not in it are sent on their own.
//
// Formats and answers follow sigil-sense (main/upload.c, upload_fmt.c), which uploads the same files:
//   WiGLE:    POST https://api.wigle.net/api/v2/file/upload  multipart "file", HTTP Basic (API name : token)
//   WDGWars:  POST https://wdgwars.pl/api/v2/upload-csv      multipart "file", X-API-Key (the service takes 40 MB)
//   WarDrift: POST https://wardrift.net/v1/ingest/signals    the CSV as the body (text/csv), X-API-Key, X-File-Name (50 MB)
// Both get the same files, with one cap of 39 MB: Rune's own logs are written in parts under it
// (app/src/boards/logparts.ts), and a bigger file from elsewhere (a board's SD log) shows TOO BIG for
// both and goes to neither, so the two services always hold the same logs.
const fs = require('fs');
const https = require('https');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const keys = require('./keys');
const adsbUpload = require('./adsb-upload');

const UA = 'Rune/0.1 (+sigil)';
const STILL_WRITING_MS = 3 * 60 * 1000;
// One cap for WDGWars and WarDrift (decimal MB), the same as a log part's (logparts.ts PART_MAX_BYTES).
const SHARED_MAX = 39 * 1000 * 1000;
const MAX_BYTES = { wdg: SHARED_MAX, wardrift: SHARED_MAX };
const tooBig = (svc, log) => MAX_BYTES[svc.id] != null && log.size > MAX_BYTES[svc.id];
const capText = (svc) => `over ${MAX_BYTES[svc.id] / 1e6} MB`;
const CELL_SERVICES = new Set(['wigle', 'wdg', 'wardrift']);
/** Whether this service takes this log at all (cell logs: the three services, not your own endpoints). */
const takes = (svc, log) => log.kind !== 'cells' || CELL_SERVICES.has(svc.id);
const BUILTIN = [
  { id: 'wigle', slot: 'wigle', name: 'WiGLE', url: 'https://api.wigle.net/api/v2/file/upload' },
  { id: 'wdg', slot: 'wdgwars', name: 'WDGWars', url: 'https://wdgwars.pl/api/v2/upload-csv' },
  { id: 'wardrift', slot: 'wardrift', name: 'WarDrift', url: 'https://wardrift.net/v1/ingest/signals' },
];

let documents = '', send = () => {};
let busy = false, progress = null;     // progress: { service, file, done, total }
const last = {};                       // "<service>|<file path>" -> { at, ok, text }
const lastRun = {};                    // service -> { at, ok, text }

// ---------- the logs ----------
function masterDir() {
  const user = os.userInfo().username;
  const dirs = [process.env.RUNE_MASTER_LOG, path.join(os.homedir(), 'Work', 'sigil', 'master-log'), path.join(documents, 'Rune', 'master-log'), `/run/media/${user}/SIGIL/Sigil/master-log`].filter(Boolean);
  return dirs.find((d) => { try { return fs.statSync(path.join(d, 'master.csv')).isFile(); } catch { return false; } }) || null;
}
const csvFiles = (dir) => { try { return fs.readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.csv')).sort().map((n) => path.join(dir, n)); } catch { return []; } };

// Data rows of a WiGLE CSV (its two header lines left out).
// Counted once per version of the file (size and time): the page and automatic uploads ask often.
const rowCache = new Map();   // file -> { size, mtime, rows }
function rowCount(file, st) {
  const c = rowCache.get(file);
  if (c && st && c.size === st.size && c.mtime === st.mtimeMs) return c.rows;
  try {
    const t = fs.readFileSync(file, 'utf8');
    let n = 0;
    for (const l of t.split(/\r?\n/).slice(2)) if (l.trim()) n++;
    if (st) rowCache.set(file, { size: st.size, mtime: st.mtimeMs, rows: n });
    return n;
  } catch { return 0; }
}
const isWigle = (file) => { try { const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(16); fs.readSync(fd, b, 0, 16, 0); fs.closeSync(fd); return b.toString('utf8').startsWith('WigleWifi'); } catch { return false; } };

// Session logs pulled off UMBRAVOX handhelds (vfiles.js): Documents/Rune/umbravox/<core>/sessions.
const umbravoxDirs = () => { const base = path.join(documents, 'Rune', 'umbravox'); try { return fs.readdirSync(base).map((c) => path.join(base, c, 'sessions')); } catch { return []; } };

function logs() {
  const out = [];
  // live: Rune's own drive logs grow while a run goes, so a recent one counts as still being written.
  // Board SD upload copies are written whole at once: they can go up in the same send as the drive.
  const add = (dir, source, live = false, kind = 'wifi', sentRoot = null) => {
    for (const f of csvFiles(dir)) {
      let st; try { st = fs.statSync(f); } catch { continue; }
      if (!isWigle(f)) continue;
      out.push({ file: f, name: path.basename(f), dir, source, kind, sentRoot, size: st.size, mtime: st.mtimeMs, rows: rowCount(f, st), writing: live && Date.now() - st.mtimeMs < STILL_WRITING_MS });
    }
  };
  add(path.join(documents, 'Rune', 'drives'), 'Rune drive', true);
  add(path.join(documents, 'Rune', 'cells', 'upload'), 'Rune cell towers', true, 'cells');
  for (const d of umbravoxDirs()) add(d, 'UMBRAVOX import', false, 'wifi', path.join(path.dirname(d), 'uploaded'));
  const md = masterDir();
  if (md) add(path.join(md, 'pending-upload'), 'Master log, waiting');
  for (const d of boardUploadDirs()) add(d, `${path.basename(path.dirname(d))} SD log`);
  return out;
}

// Upload files made from a board's SD log copied at the end of a run (boards/sdpull.ts), only when
// the user said yes: Documents/Rune/board-logs/<board>/pending-upload/. Receipts go in the
// uploads.json there, where sdmerge looks for them when that board's folder is merged.
function boardUploadDirs() {
  const root = path.join(documents, 'Rune', 'board-logs');
  try { return fs.readdirSync(root).map((b) => path.join(root, b, 'pending-upload')).filter((d) => fs.existsSync(d)); } catch { return []; }
}

// ---------- receipts ----------
function readDb(dir) { try { const j = JSON.parse(fs.readFileSync(path.join(dir, 'uploads.json'), 'utf8')); return j && typeof j === 'object' ? j : {}; } catch { return {}; } }
function hasReceipt(log, svc, db) {
  const e = db.files?.[log.name.toLowerCase()]?.[svc];
  if (e && e.uploaded) return !(log.sentRoot && Number.isFinite(e.size) && e.size !== log.size && newRows(log, svc));
  return fs.existsSync(`${log.file}.${svc}`);
}
const sentCopy = (log, svc) => path.join(log.sentRoot, String(svc).replace(/[^A-Za-z0-9_-]/g, '_'), log.name);
/** The rows of an imported log that `svc` has not had, under the log's own header; null when there are none. */
function newRows(log, svc) {
  let had; try { had = fs.readFileSync(sentCopy(log, svc), 'utf8'); } catch { return null; }
  const rows = (t) => t.split(/\r?\n/).slice(2).filter((l) => l.trim());
  const count = new Map();
  for (const l of rows(had)) count.set(l, (count.get(l) || 0) + 1);
  const text = fs.readFileSync(log.file, 'utf8');
  const more = rows(text).filter((l) => { const n = count.get(l) || 0; if (n) count.set(l, n - 1); return !n; });
  return more.length ? `${text.split(/\r?\n/).slice(0, 2).concat(more).join('\n')}\n` : null;
}
/** Keep what a service now has of an imported log; the size goes in its receipt. */
function keepSent(log, svc, data) {
  if (!log.sentRoot || !data) return {};
  try {
    const f = sentCopy(log, svc);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f + '.tmp', data);
    fs.renameSync(f + '.tmp', f);
    return { size: data.length };
  } catch { return {}; }   // no copy: the receipt counts for the whole file, as for any other log
}
function addReceipt(log, svc, extra) {
  const db = readDb(log.dir);   // read again: sdmerge or another upload may have written it since
  db.files = db.files || {};
  const k = log.name.toLowerCase();
  db.files[k] = db.files[k] || {};
  db.files[k][svc] = { uploaded: new Date().toISOString(), ...extra };
  const f = path.join(log.dir, 'uploads.json');
  fs.writeFileSync(f + '.tmp', JSON.stringify(db, null, 1));
  fs.renameSync(f + '.tmp', f);
}

// ---------- the services ----------
async function services() {
  const out = [];
  for (const b of BUILTIN) {
    const ready = b.id === 'wigle' ? !!((await keys.get('wigle', 'name')) && (await keys.get('wigle', 'token'))) : !!(await keys.get(b.slot));
    out.push({ ...b, ready });
  }
  for (const e of keys.readEndpoints().custom.filter((c) => c.sends === 'wigle-csv')) out.push({ id: e.id, slot: e.id, name: e.name, url: e.url, header: e.header, custom: true, ready: true });
  return out;
}

function post(url, body, headers) {
  return new Promise((resolve) => {
    const r = https.request(url, { method: 'POST', headers: { 'User-Agent': UA, Accept: 'application/json', 'Content-Length': body.length, ...headers }, timeout: 120000 }, (res) => {
      let data = ''; res.on('data', (b) => { if (data.length < 100000) data += b; });
      res.on('end', () => { let json = null; try { json = JSON.parse(data); } catch { /* html or text */ } resolve({ status: res.statusCode, json, text: data.slice(0, 300) }); });
    });
    r.on('timeout', () => r.destroy(new Error('timed out')));
    r.on('error', (e) => resolve({ status: 0, json: null, text: e.message }));
    r.end(body);
  });
}
function multipart(name, data) {
  const boundary = `----RuneUpload${crypto.randomBytes(8).toString('hex')}`;
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name.replace(/"/g, '')}"\r\nContent-Type: text/csv\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { body: Buffer.concat([head, data, tail]), type: `multipart/form-data; boundary=${boundary}` };
}
const reason = (j, text) => (j && (j.message || j.error) ? String(j.message || j.error) : String(text || '').replace(/\s+/g, ' ').trim().slice(0, 160));

// One file to one service: { result: 'ok' | 'dup' | 'auth' | 'wait' | 'big' | 'fail', text, wait }.
async function sendOne(svc, log) {
  const whole = fs.readFileSync(log.file);
  const more = log.sentRoot && readDb(log.dir).files?.[log.name.toLowerCase()]?.[svc.id]?.uploaded ? newRows(log, svc.id) : null;
  const data = more ? Buffer.from(more) : whole;
  log.sent = whole;                    // kept once the service has taken it (keepSent)
  let r;
  if (MAX_BYTES[svc.id] != null && data.length > MAX_BYTES[svc.id]) return { result: 'big', text: `${capText(svc)}: too big to send to ${svc.name}` };
  if (svc.id === 'wardrift') {
    r = await post(svc.url, data, { 'Content-Type': 'text/csv', 'X-API-Key': await keys.get('wardrift'), 'X-File-Name': log.name });
  } else {
    const m = multipart(log.name, data);
    const h = { 'Content-Type': m.type };
    if (svc.id === 'wigle') h.Authorization = `Basic ${Buffer.from(`${await keys.get('wigle', 'name')}:${await keys.get('wigle', 'token')}`).toString('base64')}`;
    else if (svc.custom) { const k = await keys.get(svc.slot); if (k) { if (svc.header === 'bearer') h.Authorization = `Bearer ${k}`; else h['X-API-Key'] = k; } }
    else h['X-API-Key'] = await keys.get(svc.slot);
    r = await post(svc.url, m.body, h);
  }
  const j = r.json || {};
  if (r.status === 401 || r.status === 403) return { result: 'auth', text: `${svc.name} refused the key` };
  if (r.status === 413) return { result: 'big', text: `${svc.name} says the file is too big` };
  if (r.status === 429) return { result: 'wait', text: `${svc.name} asked to wait (rate limit)`, wait: Number(j.retry_after) || 60 };
  if (r.status === 0) return { result: 'fail', text: `could not reach ${svc.name}: ${r.text}` };
  if (svc.id === 'wigle') return r.status === 200 && j.success !== false ? { result: 'ok', text: 'uploaded' } : { result: 'fail', text: `WiGLE answered ${r.status}: ${reason(r.json, r.text)}` };
  if (svc.id === 'wdg') {
    if ((r.status === 200 || r.status === 202) && j.ok !== false) return { result: 'ok', text: 'uploaded' };
    if (r.status === 409 && /duplicate/i.test(r.text)) return { result: 'dup', text: 'WDGWars already had it' };
    return { result: 'fail', text: `WDGWars answered ${r.status}: ${reason(r.json, r.text)}` };
  }
  if (svc.id === 'wardrift') {
    if (r.status === 200) return j.duplicate === true ? { result: 'dup', text: 'WarDrift already had it' } : { result: 'ok', text: 'uploaded' };
    if (r.status === 202) return { result: 'ok', text: 'uploaded' };
    return { result: 'fail', text: `WarDrift answered ${r.status}: ${reason(r.json, r.text)}` };
  }
  return r.status >= 200 && r.status < 300 ? { result: 'ok', text: `uploaded (HTTP ${r.status})` } : { result: 'fail', text: `${svc.name} answered ${r.status}: ${reason(r.json, r.text)}` };
}

// ---------- state for the page ----------
async function state() {
  const svcs = await services();
  const ls = logs();
  const dbs = new Map();
  const db = (dir) => { if (!dbs.has(dir)) dbs.set(dir, readDb(dir)); return dbs.get(dir); };
  const files = ls.map((l) => {
    const per = {};
    for (const s of svcs) {
      const k = `${s.id}|${l.file}`;
      if (!takes(s, l)) per[s.id] = { status: 'na', text: `${s.name} is sent Wi-Fi and Bluetooth only` };
      else if (hasReceipt(l, s.id, db(l.dir))) per[s.id] = { status: 'done' };
      else if (!l.rows) per[s.id] = { status: 'empty' };
      else if (l.writing) per[s.id] = { status: 'writing' };
      else if (tooBig(s, l)) per[s.id] = { status: 'big', text: capText(s) };
      else per[s.id] = { status: last[k] && !last[k].ok ? 'failed' : 'waiting', text: last[k]?.text };
    }
    return { file: l.file, name: l.name, source: l.source, rows: l.rows, size: l.size, mtime: l.mtime, writing: l.writing, per };
  }).sort((a, b) => b.mtime - a.mtime);
  const pending = {};
  for (const s of svcs) pending[s.id] = files.filter((f) => ['waiting', 'failed'].includes(f.per[s.id].status)).length;
  return {
    busy, progress, master: masterDir(), drives: path.join(documents, 'Rune', 'drives'),
    services: svcs.map(({ id, name, ready, custom, url }) => ({ id, name, ready, custom: !!custom, url: custom ? url : undefined })),
    files, pending, lastRun: { ...lastRun }, adsb: adsbUpload.state(),
  };
}
const push = async () => { try { send({ t: 'state', state: await state() }); } catch { /* window gone */ } };

/** Upload what each service still lacks. only: one service id, a list of them, or every service with a key. */
const picked = (only, id) => !only || (Array.isArray(only) ? only.includes(id) : id === only);
async function run(only, withAdsb = true, skip = null) {
  if (busy) return state();
  busy = true; progress = null;
  let totalSent = 0;
  try {
    const svcs = (await services()).filter((s) => s.ready && picked(only, s.id));
    for (const s of svcs) {
      const todo = logs().filter((l) => takes(s, l) && l.rows && !l.writing && !(skip && skip(s, l)) && !hasReceipt(l, s.id, readDb(l.dir)) && !tooBig(s, l));
      if (!todo.length) { lastRun[s.id] = { at: Date.now(), ok: true, text: 'Nothing new to send.' }; continue; }
      let sent = 0, dup = 0, stop = null;
      for (let i = 0; i < todo.length; i++) {
        const l = todo[i];
        progress = { service: s.name, file: l.name, done: i, total: todo.length };
        await push();
        let r;
        try { r = await sendOne(s, l); } catch (e) { r = { result: 'fail', text: e.message }; }
        const k = `${s.id}|${l.file}`;
        if (r.result === 'ok' || r.result === 'dup') { addReceipt(l, s.id, { ...(r.result === 'dup' ? { duplicate: true } : {}), ...keepSent(l, s.id, l.sent) }); delete last[k]; if (r.result === 'ok') sent++; else dup++; }
        else last[k] = { at: Date.now(), ok: false, text: r.text, fails: (last[k]?.fails || 0) + 1 };
        if (r.result === 'auth') { stop = `${r.text}: check it in Settings > API Keys.`; break; }
        if (r.result === 'wait') { stop = `${r.text}: try again in ${r.wait} s.`; break; }
        if (i + 1 < todo.length) await new Promise((res) => setTimeout(res, 1000));
      }
      totalSent += sent;
      const failed = todo.filter((l) => last[`${s.id}|${l.file}`]).length;
      lastRun[s.id] = { at: Date.now(), ok: !stop && !failed, text: stop || `${sent} log${sent === 1 ? '' : 's'} sent${dup ? `, ${dup} already there` : ''}${failed ? `, ${failed} failed` : ''}.` };
    }
    if (withAdsb && (!only || Array.isArray(only))) { progress = { service: 'ADS-B', file: 'aircraft', done: 0, total: 1 }; await push(); await adsbUpload.run(); }
  } finally { busy = false; progress = null; }
  await push();
  if (totalSent) send({ t: 'done', sent: totalSent });
  return state();
}

// ---------- automatic uploads (Settings > Uploads) ----------
// Off by default. When on, every minute: any finished log (not written to for 3 minutes, so a
// drive that has ended) that an enabled service still lacks is sent. After a run with failures it
// waits half an hour before trying again, so a missing connection or a bad key isn't hammered.
const AUTO_EVERY_MS = 60 * 1000, AUTO_BACKOFF_MS = 30 * 60 * 1000, AUTO_MAX_FAILS = 3;
let autoFile = null, autoTimer = null;
let auto = { auto: false, services: {}, adsb: true };
let autoLast = null;          // { at, ok, text }
let autoBackoffUntil = 0;
function loadAuto(userData) {
  autoFile = path.join(userData, 'uploads-settings.json');
  try { const j = JSON.parse(fs.readFileSync(autoFile, 'utf8')); auto = { auto: !!j.auto, services: j.services && typeof j.services === 'object' ? j.services : {}, adsb: j.adsb !== false }; } catch { /* defaults */ }
}
const autoOn = (id) => auto.services[id] !== false;     // every service is on until turned off
async function autoSettings() {
  const svcs = await services();
  return { ...auto, list: svcs.map((s) => ({ id: s.id, name: s.name, ready: s.ready, on: autoOn(s.id) })), last: autoLast, backoffUntil: autoBackoffUntil };
}
async function setAuto(patch) {
  if (typeof patch.auto === 'boolean') { auto.auto = patch.auto; autoBackoffUntil = 0; }
  if (typeof patch.adsb === 'boolean') auto.adsb = patch.adsb;
  if (patch.services && typeof patch.services === 'object') for (const [k, v] of Object.entries(patch.services)) if (typeof v === 'boolean') auto.services[String(k)] = v;
  try { fs.writeFileSync(autoFile, JSON.stringify(auto)); } catch { /* kept for this session */ }
  schedule();
  return autoSettings();
}
async function autoTick() {
  if (!auto.auto || busy || Date.now() < autoBackoffUntil) return;
  const svcs = (await services()).filter((s) => s.ready && autoOn(s.id));
  if (!svcs.length) return;
  const ls = logs();
  // A file a service turned down 3 times is left for sending by hand (SIGINT > Uploads shows why).
  const skip = (s, l) => (last[`${s.id}|${l.file}`]?.fails || 0) >= AUTO_MAX_FAILS;
  const due = svcs.some((s) => ls.some((l) => takes(s, l) && l.rows && !l.writing && !skip(s, l) && !hasReceipt(l, s.id, readDb(l.dir)) && !tooBig(s, l)));
  if (!due) return;
  await run(svcs.map((s) => s.id), auto.adsb, skip);
  const bad = svcs.filter((s) => lastRun[s.id] && !lastRun[s.id].ok);
  autoLast = { at: Date.now(), ok: !bad.length, text: svcs.map((s) => `${s.name}: ${lastRun[s.id]?.text || '—'}`).join(' ') };
  if (bad.length) autoBackoffUntil = Date.now() + AUTO_BACKOFF_MS;
  send({ t: 'auto', last: autoLast });
}
function schedule() {
  clearInterval(autoTimer); autoTimer = null;
  if (auto.auto) { autoTimer = setInterval(() => { autoTick().catch(() => {}); }, AUTO_EVERY_MS); setTimeout(() => autoTick().catch(() => {}), 5000); }
}

// ---------- your accounts: WDGWars gang, WarDrift character ----------
function get(url, headers, binary, hops = 0) {
  return new Promise((resolve) => {
    const r = https.request(url, { method: 'GET', headers: { 'User-Agent': UA, Accept: binary ? 'image/*' : 'application/json', ...headers }, timeout: 15000 }, (res) => {
      // A picture may redirect: follow up to 3 times, keeping the key only while it stays on the same site.
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && binary && hops < 3) {
        res.resume();
        let next; try { next = new URL(res.headers.location, url); } catch { resolve({ status: 0, error: 'bad redirect' }); return; }
        if (next.protocol !== 'https:') { resolve({ status: 0, error: 'redirect off https' }); return; }
        resolve(get(next.href, next.origin === new URL(url).origin ? headers : {}, binary, hops + 1));
        return;
      }
      const parts = []; let n = 0;
      res.on('data', (b) => { n += b.length; if (n > 2 * 1024 * 1024) res.destroy(); else parts.push(b); });
      res.on('end', () => {
        const buf = Buffer.concat(parts);
        let json = null; if (!binary) { try { json = JSON.parse(buf.toString('utf8')); } catch { /* not json */ } }
        resolve({ status: res.statusCode, json, buf, type: String(res.headers['content-type'] || '') });
      });
    });
    r.on('timeout', () => r.destroy(new Error('timed out')));
    r.on('error', (e) => resolve({ status: 0, error: e.message }));
    r.end();
  });
}
// A picture as a data: URL, so the page shows it without loading anything from the site itself.
// The account's key goes only to the account's own site (origin): a picture hosted anywhere else
// is fetched without it.
async function picture(url, headers, origin) {
  if (!url || typeof url !== 'string') return undefined;
  if (url.startsWith('data:image/')) return url;
  let u; try { u = new URL(url); } catch { return undefined; }
  if (u.protocol !== 'https:') return undefined;
  const r = await get(u.href, origin && u.origin === origin ? headers : {}, true);
  if (r.status !== 200 || !/^image\//.test(r.type) || !r.buf?.length) return undefined;
  return `data:${r.type.split(';')[0]};base64,${r.buf.toString('base64')}`;
}
const SECRET = /key|token|secret|pass|mail|session|cookie/i;
// Plain numbers and short strings, named for people: "wifi_count" -> "wifi count".
function plain(o, skip = /(^|_)(id|url)$|^(ok|avatar|logo|icon|image|emblem|username|name)$/i) {
  const out = {};
  for (const [k, v] of Object.entries(o || {})) {
    if (SECRET.test(k) || skip.test(k)) continue;
    if (typeof v === 'number' || (typeof v === 'string' && v.length <= 60 && v)) out[k.replace(/_/g, ' ')] = v;
    else if (typeof v === 'boolean') continue;
    else if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k2, v2] of Object.entries(v)) if (!SECRET.test(k2) && typeof v2 === 'number') out[`${k} ${k2}`.replace(/_/g, ' ')] = v2;
  }
  return out;
}
const imageField = (o) => { for (const [k, v] of Object.entries(o || {})) if (/logo|icon|emblem|avatar|image|picture|badge_url/i.test(k) && typeof v === 'string' && v) return v; return null; };

async function wdgwars() {
  const key = await keys.get('wdgwars');
  if (!key) return { ok: false, text: 'No WDGWars key: Settings > API Keys.' };
  const base = 'https://wdgwars.pl', h = { 'X-API-Key': key };
  const r = await get(`${base}/api/me`, h);
  if (r.status === 401 || r.status === 403) return { ok: false, text: 'WDGWars refused the key.' };
  if (r.status !== 200 || !r.json) return { ok: false, text: `WDGWars answered ${r.status || r.error}.` };
  const j = r.json;
  const abs = (u) => (u ? new URL(u, base).href : null);
  const fields = {};
  const put = (label, val) => { if (val != null && val !== '') fields[label] = val; };
  put('Country', j.country); put('Total', j.total); put('Wi-Fi', j.wifi); put('Bluetooth', j.ble); put('Aircraft', j.aircraft); put('Mesh nodes', j.mesh);
  put('Reinforced', j.reinforce_total); put('Cracked', j.cracked);
  put('Credits', j.credits?.balance); put('Credits earned', j.credits?.lifetime_earned); put('Bounties', j.credits?.bounties_completed);
  put('Rank (all time)', j.your_rank?.all_time); put('Rank (week)', j.your_rank?.week); put('Rank (today)', j.your_rank?.today);
  put('Today', j.recent_today); put('Last 7 days', j.recent_7d); put('Joined', j.joined);
  const out = {
    ok: true, user: j.username || '', avatar: await picture(abs(j.avatar_url), h, base), fields,
    devices: (Array.isArray(j.devices) ? j.devices : []).map((d) => ({ name: String(d.device_name || '?'), total: Number(d.total) || 0, uploads: Number(d.uploads) || 0, last: String(d.last_upload || '') })),
    badges: Object.values(j.badge_labels || {}).map(String),
  };
  if (j.gang) {
    const gang = { name: String(j.gang), role: j.gang_role ? String(j.gang_role) : undefined, fields: {} };
    // The team endpoint (the portal says "team" for gang; the API kept both names).
    const t = await get(`${base}/api/team/me`, h);
    const tj = t.status === 200 && t.json ? (t.json.team || t.json.gang || t.json) : null;
    if (tj) {
      const g = {}, at = (label, val) => { if (val != null && val !== '') g[label] = val; };
      const T = tj.totals || {}, C = tj.credits || {};
      at('Gang rank', tj.rank); at('Members', Array.isArray(tj.members) ? tj.members.length : undefined);
      at('Total', T.total); at('Wi-Fi', T.wifi); at('Bluetooth', T.ble); at('Aircraft', T.aircraft); at('Mesh nodes', T.mesh);
      at('Reinforced', T.reinforced); at('Captured', T.captured); at('Lost', T.lost);
      at('Gang credits', C.balance); at('Credits locked', C.locked);
      at('Bounties posted', tj.open_bounties_created); at('Bounties against us', tj.open_bounties_against); at('Founded', tj.created_at);
      gang.fields = Object.keys(g).length ? g : plain(tj);
      if (/^#[0-9a-f]{6}$/i.test(String(tj.color || ''))) gang.color = tj.color;
    }
    let icon = imageField(tj) || imageField(j.gang_info || {});
    if (icon) gang.icon = await picture(abs(icon), h, base);
    // The logo itself: /gang-logo/<gang id> (a WebP; found 2026-12-06), when the team says it has one.
    const gid = tj?.id ?? j.gang_id;
    if (!gang.icon && gid && tj?.has_logo !== false) gang.icon = await picture(`${base}/gang-logo/${encodeURIComponent(gid)}`, h, base);
    out.gang = gang;
  }
  return out;
}

// WarDrift: the same requests its site makes (found in its scripts 2026-12-06), with the session
// from Settings > API Keys > WarDrift sign-in (keys.js). The API key does not open these (401).
//   GET /v1/characters/me  [character]           name, level, class_name, faction_id, title, stats
//   GET /v1/inventory/me   { equipment: [{ slot, label, is_available, item: { name, rarity, armor_type, stat_modifiers } }] }
//   GET /v1/guilds/me      { guild_id, guild_name, role, is_privateer } (null: no guild); /v1/guilds/<id>/overview
//   GET /v1/factions       (public) faction names and colours
//   GET /v1/races, /v1/classes   [{ id, slug }] (or { items | races | classes: [...] }): the sprite is
//     /assets/classes/<race slug>/<class slug>/south.png (how Biscuit Manager 1.1.0 finds it, 2026-12-09)
const RARITY = { common: '', uncommon: 'uncommon', rare: 'rare', epic: 'epic', legendary: 'legendary', mythic: 'mythic' };
function mods(m) {
  // Stat bonuses, in whichever shape they come: [{ stat, value }] or { stat: value }.
  const out = [];
  if (Array.isArray(m)) for (const x of m) { const k = x?.stat ?? x?.key ?? x?.name ?? x?.attribute; const val = x?.value ?? x?.amount ?? x?.modifier; if (k != null && typeof val === 'number') out.push(`${val > 0 ? '+' : ''}${val} ${String(k).replace(/_/g, ' ')}`); }
  else if (m && typeof m === 'object') for (const [k, val] of Object.entries(m)) if (typeof val === 'number') out.push(`${val > 0 ? '+' : ''}${val} ${k.replace(/_/g, ' ')}`);
  return out.join(', ');
}
async function wardrift() {
  const token = await keys.get('wardrift', 'session');
  if (!token) return { ok: false, text: 'Sign in to WarDrift in Settings > API Keys (WarDrift card) to show your character, armor and guild. Its API key only uploads.' };
  const base = 'https://wardrift.net', h = { Authorization: `Bearer ${token}` };
  const [c, inv, g, f, races, classes] = await Promise.all([get(`${base}/v1/characters/me`, h), get(`${base}/v1/inventory/me`, h), get(`${base}/v1/guilds/me`, h), get(`${base}/v1/factions`, {}),
    get(`${base}/v1/races`, h), get(`${base}/v1/classes`, h)]);
  if (c.status === 401) return { ok: false, text: 'The WarDrift session ended: sign in again in Settings > API Keys.' };
  if (c.status !== 200) return { ok: false, text: `WarDrift answered ${c.status || c.error}.` };
  const ch = Array.isArray(c.json) ? c.json[0] : c.json?.character ?? c.json;
  if (!ch) return { ok: false, text: 'WarDrift has no character on this account yet.' };
  const factions = Array.isArray(f.json) ? f.json : f.json?.factions ?? [];
  const fac = factions.find((x) => String(x.id) === String(ch.faction_id ?? ch.factionId));
  const fields = {};
  const put = (label, val) => { if (val != null && val !== '' && !(typeof val === 'number' && Number.isNaN(val))) fields[label] = val; };
  put('Level', ch.level); put('Class', ch.class_name ?? ch.className); put('Faction', fac?.name);
  put('Title', ch.title?.label ?? ch.title?.name ?? (typeof ch.title === 'string' ? ch.title : undefined));
  put('XP to next level', ch.exp_to_next_level ?? ch.expToNextLevel); put('Currency', ch.currency);
  put('HP', ch.max_hp ?? ch.maxHp); put('Attack', ch.attack); put('Armor', ch.armor); put('Speed', ch.speed);
  // Crit comes as a fraction (0.136), a percent (13.6) or hundredths of a percent (1360: seen 2026-12-07).
  const crit = ch.crit_chance ?? ch.critChance; if (typeof crit === 'number') put('Crit', `${Math.round((crit <= 1 ? crit * 100 : crit > 100 ? crit / 100 : crit) * 10) / 10}%`);
  put('Strength', ch.strength); put('Constitution', ch.constitution); put('Dexterity', ch.dexterity); put('Quickness', ch.quickness); put('Acuity', ch.acuity);
  // The character's picture, as WarDrift draws it (facing south), fetched here and passed on as data.
  const slug = (r, key, id) => {
    const list = Array.isArray(r.json) ? r.json : r.json?.items ?? r.json?.[key] ?? [];
    const x = Array.isArray(list) ? list.find((o) => o && String(o.id) === String(id)) : null;
    return x && typeof x.slug === 'string' && /^[a-z0-9-]+$/.test(x.slug) ? x.slug : null;
  };
  const rs = slug(races, 'races', ch.race_id ?? ch.raceId), cs = slug(classes, 'classes', ch.class_id ?? ch.classId);
  const sprite = rs && cs ? await picture(`${base}/assets/classes/${rs}/${cs}/south.png`, {}, base).catch(() => undefined) : undefined;
  const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
  const out = { ok: true, user: String(ch.name || ''), character: { name: String(ch.name || ''), fields, color: fac?.color, icon: sprite },
    // Profile > Stats shows this as WarDrift's character card.
    card: { name: String(ch.name || ''), level: num(ch.level), className: String(ch.class_name ?? ch.className ?? ''), faction: fac?.name, color: fac?.color, sprite,
      hp: num(ch.max_hp ?? ch.maxHp), attack: num(ch.attack), armor: num(ch.armor), speed: num(ch.speed) } };
  // The armor loadout: every equipment slot, with what is in it.
  if (inv.status === 200 && Array.isArray(inv.json?.equipment)) {
    out.armor = inv.json.equipment.filter((s) => s.item || s.is_available !== false).map((s) => {
      const it = s.item;
      if (!it) return { slot: String(s.label || s.slot), name: 'empty' };
      const r = RARITY[String(it.rarity || '').toLowerCase()] ?? String(it.rarity || '');
      const extra = {};
      const m = mods(it.stat_modifiers ?? it.statModifiers); if (m) extra.Bonuses = m;
      const rl = it.required_level ?? it.requiredLevel; if (rl) extra['Needs level'] = rl;
      return { slot: String(s.label || s.slot), name: `${it.name}${r ? ` (${r})` : ''}`, fields: Object.keys(extra).length ? extra : undefined };
    });
  }
  // The guild: WarDrift's team.
  if (g.status === 200 && g.json && (g.json.guild_id || g.json.guildId)) {
    const gid = g.json.guild_id ?? g.json.guildId;
    const team = { name: String(g.json.guild_name ?? g.json.guildName ?? 'Guild'), fields: {} };
    const role = g.json.role; if (role) team.fields.Role = String(role).replace(/_/g, ' ');
    if (g.json.is_privateer) team.fields.Privateer = 'yes';
    const o = await get(`${base}/v1/guilds/${encodeURIComponent(gid)}/overview`, h);
    if (o.status === 200 && o.json) Object.assign(team.fields, plain(o.json.guild ?? o.json));
    out.team = team;
  }
  return out;
}

let accountCache = { at: 0, value: null };
async function accounts(force) {
  if (!force && accountCache.value && Date.now() - accountCache.at < 5 * 60 * 1000) return accountCache.value;
  const [w, d] = await Promise.all([wdgwars().catch((e) => ({ ok: false, text: e.message })), wardrift().catch((e) => ({ ok: false, text: e.message }))]);
  accountCache = { at: Date.now(), value: { wdgwars: w, wardrift: d, at: Date.now() } };
  return accountCache.value;
}

function setup({ ipcMain, allowed, documents: docs, sendToPage, userData }) {
  documents = docs; send = sendToPage || send;
  if (userData) { loadAuto(userData); schedule(); }
  const guard = (fn) => async (e, ...a) => { if (!allowed(e)) throw new Error('not allowed'); return fn(...a); };
  ipcMain.handle('uploads-state', guard(() => state()));
  ipcMain.handle('uploads-run', guard((only) => run(only ? String(only) : null)));
  ipcMain.handle('uploads-adsb', guard(async () => { await adsbUpload.run(); await push(); return state(); }));
  ipcMain.handle('uploads-accounts', guard((force) => accounts(!!force)));
  ipcMain.handle('uploads-auto-get', guard(() => autoSettings()));
  ipcMain.handle('uploads-auto-set', guard((patch) => setAuto(patch && typeof patch === 'object' ? patch : {})));
}

/** Files each service has accepted, for Profile > Stats (service ids as the Profile names them). */
function receiptCounts() {
  const out = {};
  const name = (svc) => (svc === 'wdg' ? 'wdgwars' : svc);
  const md = masterDir();
  for (const dir of [path.join(documents, 'Rune', 'drives'), path.join(documents, 'Rune', 'cells', 'upload'), ...umbravoxDirs(), ...(md ? [path.join(md, 'pending-upload')] : []), ...boardUploadDirs()]) {
    for (const per of Object.values(readDb(dir).files || {})) for (const [svc, e] of Object.entries(per || {})) if (e?.uploaded && !e.duplicate) out[name(svc)] = (out[name(svc)] || 0) + 1;
  }
  return out;
}

module.exports = { setup, run, state, accounts, receiptCounts };
