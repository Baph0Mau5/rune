// SIGINT (main process): everything past wardrives logged, read once and handed to the SIGINT map as
// compact columns (typed arrays), so the page can draw a few hundred thousand points itself.
//
// Sources, in order:
//   the master log: <master-log>/master.csv and its pending-upload/*.csv (rows still waiting for a
//     service: real sightings all the same). WiGLE CSV: Wi-Fi and Bluetooth.
//   Rune's own drive logs not yet merged: Documents/Rune/drives/*.csv (WiGLE CSV, Biscuits / this PC).
//   Sub-GHz: Documents/Rune/subghz/*.csv (Rune) and subghz/flipper/<flipper>/*.csv (pulled off Flippers).
//   Routes: Documents/Rune/tracks/*.csv, plus routes rebuilt from the log rows' own positions in time order.
//   UMBRAVOX: logs pulled off a handheld over its link (app/src/umbravox/pull.ts, desktop/vfiles.js) into
//     Documents/Rune/umbravox/<core>/sessions: WD-*.csv (WiGLE CSV, and WD-*-placed.csv, the scans without GPS that
//     desktop/nofix.js put on Rune's tracks) and WD-*.gpx (the handheld's own track, a route). Its nofix/ and
//     unplaced/ rows have no position and its captures/ are pcaps: none of them are map rows.
//   LoRa: nodes with a position in LoRa Tunnel's status file (data_dir/rune-status.json), where it runs.
//   ADS-B: <master-log>/adsb.csv (desktop/adsb.js writes every row there and to a session file in
//     Documents/Rune/adsb/); the session files only when no master log is found, so no row counts twice.
//   Cells: Rune's cell logs, Documents/Rune/cells/*.csv and the copies handed over from other machines in
//     its subfolders (not upload/: the same rows again as WiGLE CSV). WiGLE CSV rows of Type LTE/GSM/WCDMA/NR
//     (cells merged into the master log) count as cells too; a row in both counts once.
// Master log location: $RUNE_MASTER_LOG (a folder), else the first of ~/Work/sigil/master-log,
// ~/Documents/Rune/master-log and the SIGIL drive's Sigil/master-log that has a master.csv.
const fs = require('fs');
const os = require('os');
const path = require('path');

const KIND = { wifi: 0, ble: 1, subghz: 2, lora: 3, adsb: 4, cell: 5 };
const CELL_TYPES = new Set(['LTE', 'GSM', 'WCDMA', 'NR', 'CDMA']);
const ROUTE_GAP_MS = 5 * 60 * 1000;   // a new route after this long without a row
const ROUTE_JUMP_M = 3000;            // ... or a jump this far (two boards' GPS disagreeing, a new drive)
const ROUTE_STEP_M = 25;              // keep a route point at most every 25 m

function masterDirs(documents) {
  const user = os.userInfo().username;
  return [process.env.RUNE_MASTER_LOG, path.join(os.homedir(), 'Work', 'sigil', 'master-log'), path.join(documents, 'Rune', 'master-log'),
    `/run/media/${user}/SIGIL/Sigil/master-log`].filter(Boolean);
}
const findMaster = (documents) => masterDirs(documents).find((d) => { try { return fs.statSync(path.join(d, 'master.csv')).isFile(); } catch { return false; } }) || null;

// One CSV line into fields (quotes and "" inside them).
function splitCsv(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}
const utcMs = (s) => { const t = Date.parse(String(s).trim().replace(' ', 'T') + 'Z'); return Number.isFinite(t) ? t : 0; };
const localMs = (s) => { const t = Date.parse(String(s).trim().replace(' ', 'T')); return Number.isFinite(t) ? t : 0; };
const okPos = (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
function metres(a, b) {
  const k = Math.PI / 180, x = (b[1] - a[1]) * k * Math.cos(((a[0] + b[0]) / 2) * k), y = (b[0] - a[0]) * k;
  return Math.sqrt(x * x + y * y) * 6371000;
}

class Cols {
  constructor() { this.kind = []; this.lat = []; this.lon = []; this.t = []; this.rssi = []; this.src = []; this.id = []; this.name = []; this.extra = []; }
  push(kind, lat, lon, t, rssi, src, id, name, extra) {
    this.kind.push(kind); this.lat.push(lat); this.lon.push(lon); this.t.push(t); this.rssi.push(rssi); this.src.push(src);
    this.id.push(id); this.name.push(name); this.extra.push(extra);
  }
}

const readText = (f) => fs.readFileSync(f).toString('utf8'); // bad bytes in SSIDs become U+FFFD
const csvFiles = (dir) => { try { return fs.readdirSync(dir).filter((n) => n.endsWith('.csv')).sort().map((n) => path.join(dir, n)); } catch { return []; } };

// WiGLE CSV (master log, pending-upload, Rune's drive logs). Returns rows read; adds the route it implies.
function readWigle(file, srcIdx, cols, routes, timed, cellSeen) {
  const lines = readText(file).split(/\r?\n/);
  let hdr = -1;
  for (let i = 0; i < Math.min(lines.length, 3); i++) if (lines[i].startsWith('MAC,')) { hdr = i; break; }
  if (hdr < 0) return 0;
  const h = splitCsv(lines[hdr]); const at = (n) => h.indexOf(n);
  const iMac = at('MAC'), iSsid = at('SSID'), iAuth = at('AuthMode'), iT = at('FirstSeen'), iCh = at('Channel'), iRssi = at('RSSI'),
    iLat = at('CurrentLatitude'), iLon = at('CurrentLongitude'), iType = at('Type');
  let n = 0; const trail = [];
  for (let i = hdr + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l) continue;
    const f = splitCsv(l);
    const lat = Number(f[iLat]), lon = Number(f[iLon]);
    if (!okPos(lat, lon)) continue;
    const type = String(f[iType] || '').toUpperCase();
    const ble = type === 'BLE' || type === 'BT';
    const t = utcMs(f[iT]);
    if (CELL_TYPES.has(type)) {
      // A cell tower as WiGLE writes it: MAC = <MCC><MNC>_<TAC>_<cell id>, Channel = the EARFCN.
      const id = String(f[iMac] || '');
      if (cellSeen && !cellSeen.has(`${id}|${t}`)) {
        cellSeen.add(`${id}|${t}`);
        const [plmn = '', tac = '', ci = ''] = id.split('_');
        cols.push(KIND.cell, lat, lon, t, Number(f[iRssi]) || 0, srcIdx, id, `${type} ${plmnText(plmn)}`.trim(),
          [f[iCh] ? `EARFCN ${f[iCh]}` : '', tac ? `TAC ${tac}` : '', ci ? `cell ${ci}` : ''].filter(Boolean).join(' · '));
        if (t) trail.push([t, lat, lon]);
        n++;
      }
      continue;
    }
    cols.push(ble ? KIND.ble : KIND.wifi, lat, lon, t, Number(f[iRssi]) || 0, srcIdx, String(f[iMac] || '').toUpperCase(), f[iSsid] || '',
      ble ? `${type}` : `${f[iAuth] || ''} ch${f[iCh] || ''}`);
    if (t) trail.push([t, lat, lon]);
    n++;
  }
  addRoutes(trail, routes, timed);
  return n;
}

// Rows in time order to route lines: split on gaps and jumps, thinned to one point per ROUTE_STEP_M.
// timed (optional) gets the same lines with times kept, thinned to TIMED_STEP_M, as flat
// Float64Arrays of lat, lon, t: the street coverage (streets.js) needs to know when a street was driven.
const TIMED_STEP_M = 8;
function addRoutes(trail, routes, timed) {
  trail.sort((a, b) => a[0] - b[0]);
  let cur = [], tcur = [], lastT = 0;
  const close = () => {
    if (cur.length > 1) routes.push(cur);
    if (timed && tcur.length > 5) timed.push(Float64Array.from(tcur));
    cur = []; tcur = [];
  };
  for (const [t, lat, lon] of trail) {
    const p = [lat, lon];
    const prev = cur[cur.length - 1];
    if (prev && (t - lastT > ROUTE_GAP_MS || metres(prev, p) > ROUTE_JUMP_M)) close();
    if (!cur.length || metres(cur[cur.length - 1], p) >= ROUTE_STEP_M) cur.push(p);
    if (timed && (!tcur.length || metres([tcur[tcur.length - 3], tcur[tcur.length - 2]], p) >= TIMED_STEP_M)) tcur.push(lat, lon, t);
    lastT = t;
  }
  close();
}

// Sub-GHz CSVs: Rune's (time_utc ... source) and the Flipper's own (time_local ... radio[, time_utc]).
function readSubGhz(file, srcIdx, cols) {
  const lines = readText(file).split(/\r?\n/);
  if (!lines[0]) return 0;
  const h = splitCsv(lines[0]); const at = (n) => h.indexOf(n);
  const iU = at('time_utc'), iL = at('time_local'), iLat = at('lat'), iLon = at('lon'), iKind = at('kind'), iProto = at('protocol'),
    iId = at('id'), iMhz = at('mhz'), iMod = at('mod'), iRssi = at('rssi'), iInfo = at('info');
  if (iLat < 0 || iLon < 0) return 0;
  let n = 0;
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const f = splitCsv(lines[i]);
    const lat = Number(f[iLat]), lon = Number(f[iLon]);
    if (!okPos(lat, lon)) continue;
    const t = (iU >= 0 && f[iU] ? utcMs(f[iU]) : 0) || (iL >= 0 ? localMs(f[iL]) : 0);
    const kind = f[iKind] || '';
    cols.push(KIND.subghz, lat, lon, t, Number(f[iRssi]) || 0, srcIdx, f[iId] || '', [kind, f[iProto]].filter(Boolean).join(' '),
      `${f[iMhz] || ''} MHz ${f[iMod] || ''}${f[iInfo] ? ` · ${f[iInfo]}` : ''}`);
    n++;
  }
  return n;
}

// LoRa sightings from boards (app/src/lora/boards.ts): the node's own position when it reported one,
// else where we were when we heard it. The header line can repeat mid-file (one per Rune session).
function readLoraCsv(file, srcIdx, cols) {
  const lines = readText(file).split(/\r?\n/);
  if (!lines[0]) return 0;
  const h = splitCsv(lines[0]); const at = (n) => h.indexOf(n);
  const iU = at('time_utc'), iNet = at('net'), iId = at('id'), iName = at('name'), iNLat = at('node_lat'), iNLon = at('node_lon'),
    iHLat = at('heard_lat'), iHLon = at('heard_lon'), iRssi = at('rssi'), iHops = at('hops'), iPreset = at('preset');
  if (iNLat < 0 || iHLat < 0) return 0;
  const NET = { mt: 'Meshtastic', mc: 'MeshCore', lw: 'LoRaWAN' };
  let n = 0;
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i] || lines[i].startsWith('time_utc,')) continue;
    const f = splitCsv(lines[i]);
    let lat = Number(f[iNLat]), lon = Number(f[iNLon]), own = true;
    if (!f[iNLat] || !okPos(lat, lon)) { lat = Number(f[iHLat]); lon = Number(f[iHLon]); own = false; }
    if (!f[iHLat] && !own) continue;
    if (!okPos(lat, lon)) continue;
    cols.push(KIND.lora, lat, lon, utcMs(f[iU]) || 0, Number(f[iRssi]) || 0, srcIdx, f[iId] || '', f[iName] || f[iId] || '',
      `${NET[f[iNet]] || f[iNet] || ''} ${f[iPreset] || ''} · ${f[iHops] || 0} hops${own ? '' : ' · heard here (no position)'}`);
    n++;
  }
  return n;
}

// "310260" -> "310/260": North American MNCs have three digits, most others two.
const plmnText = (s) => (/^\d{5,6}$/.test(s) ? `${s.slice(0, 3)}/${s.slice(3)}` : s);
const mncText = (mcc, mnc) => String(mnc).padStart(mcc >= 310 && mcc <= 316 ? 3 : 2, '0');

// Rune's cell logs (app/src/cells/store.ts): one row per sighting. A cell that gave its SIB1 has its
// full identity and gets the same ID as its WiGLE row (<MCC><MNC>_<TAC>_<cell id>), so the two count
// once; without one it is its frequency and PCI. Only rows with a position.
// Cells with a full identity heard without a position (for an OpenCelliD lookup): id -> { name, extra }.
let unplacedCells = new Map();
function readCells(file, srcIdx, cols, cellSeen) {
  const lines = readText(file).split(/\r?\n/);
  if (!lines[0] || !lines[0].startsWith('time_utc,')) return 0;
  const h = splitCsv(lines[0]); const at = (n) => h.indexOf(n);
  const iT = at('time_utc'), iLat = at('lat'), iLon = at('lon'), iRat = at('rat'), iMhz = at('mhz'), iBand = at('band'), iE = at('earfcn'),
    iPci = at('pci'), iMcc = at('mcc'), iMnc = at('mnc'), iTac = at('tac'), iCi = at('cell_id'), iSig = at('signal_db_rel'), iSrc = at('source');
  let n = 0;
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const f = splitCsv(lines[i]);
    const lat = Number(f[iLat]), lon = Number(f[iLon]);
    if (!f[iLat] || !okPos(lat, lon)) {
      const mcc = Number(f[iMcc]);
      if (f[iMcc] && f[iMnc] !== '' && f[iTac] && f[iCi]) {
        const plmn = `${String(mcc).padStart(3, '0')}${mncText(mcc, f[iMnc])}`;
        unplacedCells.set(`${plmn}_${f[iTac]}_${f[iCi]}`, { name: `${String(f[iRat] || 'lte').toUpperCase()} ${plmnText(plmn)} PCI ${f[iPci]}`,
          extra: [`band ${f[iBand]}`, `${f[iMhz]} MHz`, `EARFCN ${f[iE]}`, `TAC ${f[iTac]} · cell ${f[iCi]}`, f[iSrc] ? `by ${f[iSrc]}` : ''].filter(Boolean).join(' · '), t: utcMs(f[iT]) });
      }
      continue;
    }
    const t = utcMs(f[iT]);
    const rat = String(f[iRat] || 'lte').toUpperCase();
    const mcc = Number(f[iMcc]), full = f[iMcc] && f[iMnc] !== '' && f[iTac] && f[iCi];
    const plmn = full ? `${String(mcc).padStart(3, '0')}${mncText(mcc, f[iMnc])}` : '';
    const id = full ? `${plmn}_${f[iTac]}_${f[iCi]}` : `${Number(f[iMhz]).toFixed(1)}MHz_PCI${f[iPci]}`;
    // The same row in a copy handed over from another machine counts once.
    if (cellSeen.has(`${id}|${t}`)) continue;
    cellSeen.add(`${id}|${t}`);
    cols.push(KIND.cell, lat, lon, t, Math.round(Number(f[iSig]) || 0), srcIdx, id,
      `${rat}${plmn ? ` ${plmnText(plmn)}` : ''} PCI ${f[iPci]}`,
      [`band ${f[iBand]}`, `${f[iMhz]} MHz`, `EARFCN ${f[iE]}`, full ? `TAC ${f[iTac]} · cell ${f[iCi]}` : '', f[iSrc] ? `by ${f[iSrc]}` : ''].filter(Boolean).join(' · '));
    n++;
  }
  return n;
}

// ADS-B log rows (desktop/adsb.js): one per aircraft position, every 30 s or 300 m.
function readAdsb(file, srcIdx, cols) {
  const lines = readText(file).split(/\r?\n/);
  if (!lines[0]) return 0;
  const h = splitCsv(lines[0]); const at = (n) => h.indexOf(n);
  const iT = at('time_utc'), iHex = at('hex'), iF = at('flight'), iR = at('registration'), iTy = at('type'), iD = at('type_desc'),
    iLat = at('lat'), iLon = at('lon'), iAlt = at('alt_baro_ft'), iGs = at('gs_kt'), iRssi = at('rssi_dbfs');
  let n = 0;
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const f = splitCsv(lines[i]);
    const lat = Number(f[iLat]), lon = Number(f[iLon]);
    if (!okPos(lat, lon)) continue;
    const alt = f[iAlt] === 'ground' ? 'on the ground' : f[iAlt] ? `${f[iAlt]} ft` : '';
    cols.push(KIND.adsb, lat, lon, utcMs(f[iT]), Math.round(Number(f[iRssi]) || 0), srcIdx, String(f[iHex] || '').toUpperCase(),
      [f[iF], f[iR]].filter(Boolean).join(' · '), [f[iTy], f[iD], alt, f[iGs] ? `${f[iGs]} kt` : ''].filter(Boolean).join(' · '));
    n++;
  }
  return n;
}

// The handheld's GPX track (sessions/WD-*.gpx): trkpt lat/lon with a <time>. Same reader as nofix.js uses.
function readGpx(file, routes, timed) {
  const trail = [];
  for (const p of require('./nofix').parseGpx(readText(file))) if (okPos(p.lat, p.lon)) trail.push([p.at, p.lat, p.lon]);
  addRoutes(trail, routes, timed);
  return trail.length;
}

// Each handheld's folder (its core id) under Documents/Rune/umbravox, and the files in its sessions/ with this ending.
function umbravoxFiles(runeDir, ext) {
  const base = path.join(runeDir, 'umbravox');
  let cores = [];
  try { cores = fs.readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort(); } catch { return []; }
  return cores.flatMap((c) => {
    const dir = path.join(base, c, 'sessions');
    try { return fs.readdirSync(dir).filter((n) => n.endsWith(ext)).sort().map((n) => ({ core: c, file: path.join(dir, n) })); } catch { return []; }
  });
}

function readTrack(file, routes, timed) {
  const trail = [];
  for (const l of readText(file).split(/\r?\n/).slice(1)) {
    if (!l) continue;
    const f = splitCsv(l); const lat = Number(f[1]), lon = Number(f[2]);
    if (okPos(lat, lon)) trail.push([utcMs(f[0]), lat, lon]);
  }
  addRoutes(trail, routes, timed);
  return trail.length;
}

// LoRa Tunnel status nodes with a position (Meshtastic/MeshCore nodes heard by this computer's radio).
function readLora(srcIdx, cols) {
  let dir = path.join(os.homedir(), 'LoRaTunnel');
  try {
    const cfg = JSON.parse(fs.readFileSync(process.env.LORA_TUNNEL_CONFIG || path.join(os.homedir(), '.config', 'lora-tunnel', 'config.json'), 'utf8'));
    if (typeof cfg.data_dir === 'string' && cfg.data_dir.startsWith('/')) dir = cfg.data_dir;
  } catch { /* defaults */ }
  let st;
  try { st = JSON.parse(fs.readFileSync(path.join(dir, 'rune-status.json'), 'utf8')); } catch { return { n: 0, file: null }; }
  let n = 0;
  for (const nd of Array.isArray(st.nodes) ? st.nodes : []) {
    const p = nd.position || {}; const lat = Number(p.latitude ?? (nd.best_fix || [])[0]), lon = Number(p.longitude ?? (nd.best_fix || [])[1]);
    if (!okPos(lat, lon)) continue;
    cols.push(KIND.lora, lat, lon, Number(nd.last_heard ? nd.last_heard * 1000 : 0) || 0, Number(nd.rssi) || 0, srcIdx,
      String(nd.id ?? nd.node_id ?? ''), String(nd.long_name ?? nd.name ?? nd.short_name ?? ''), String(nd.protocol ?? nd.profile ?? ''));
    n++;
  }
  return { n, file: path.join(dir, 'rune-status.json') };
}

let cache = null; // { key, data, timed }

function load(documents) {
  const master = findMaster(documents);
  const runeDir = path.join(documents, 'Rune');
  const files = {
    master: master ? [path.join(master, 'master.csv'), ...csvFiles(path.join(master, 'pending-upload'))] : [],
    drives: csvFiles(path.join(runeDir, 'drives')),
    subghz: [...csvFiles(path.join(runeDir, 'subghz')), ...(() => { try { return fs.readdirSync(path.join(runeDir, 'subghz', 'flipper')).flatMap((d) => csvFiles(path.join(runeDir, 'subghz', 'flipper', d))); } catch { return []; } })()],
    tracks: csvFiles(path.join(runeDir, 'tracks')),
    lora: csvFiles(path.join(runeDir, 'lora')),
    cells: [...csvFiles(path.join(runeDir, 'cells')), ...(() => { try { return fs.readdirSync(path.join(runeDir, 'cells'), { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== 'upload').flatMap((d) => csvFiles(path.join(runeDir, 'cells', d.name))); } catch { return []; } })()],
    umbravox: umbravoxFiles(runeDir, '.csv'),
    umbravoxTracks: umbravoxFiles(runeDir, '.gpx'),
    adsb: master && fs.existsSync(path.join(master, 'adsb.csv')) ? [path.join(master, 'adsb.csv')] : master ? [] : csvFiles(path.join(runeDir, 'adsb')),
  };
  const all = [...files.master, ...files.drives, ...files.subghz, ...files.tracks, ...files.adsb, ...files.lora,
    ...files.umbravox.map((x) => x.file), ...files.umbravoxTracks.map((x) => x.file), ...files.cells];
  const key = all.map((f) => { try { const s = fs.statSync(f); return `${f}:${s.size}:${s.mtimeMs}`; } catch { return f; } }).join('|');
  if (cache && cache.key === key) return cache.data;

  const cols = new Cols(), routes = [], sources = [], timed = [];
  const src = (label, file) => { sources.push({ label, file, rows: 0 }); return sources.length - 1; };
  const cellSeen = new Set();
  unplacedCells = new Map();
  for (const f of files.master) { const i = src(path.basename(f) === 'master.csv' ? 'master log' : `master log (pending upload) ${path.basename(f)}`, f); sources[i].rows = readWigle(f, i, cols, routes, timed, cellSeen); }
  for (const f of files.drives) { const i = src(`Rune drive ${path.basename(f)}`, f); sources[i].rows = readWigle(f, i, cols, routes, timed, cellSeen); }
  for (const f of files.cells) {
    const i = src(`cells ${path.relative(path.join(runeDir, 'cells'), f)}`, f);
    // A handed-over copy may be the WiGLE CSV version (the upload copy): its cell rows count all the same.
    sources[i].rows = readText(f).startsWith('WigleWifi') ? readWigle(f, i, cols, routes, timed, cellSeen) : readCells(f, i, cols, cellSeen);
  }
  for (const f of files.subghz) { const i = src(`Sub-GHz ${path.relative(path.join(runeDir, 'subghz'), f)}`, f); sources[i].rows = readSubGhz(f, i, cols); }
  for (const f of files.adsb) { const i = src(`ADS-B ${path.basename(f)}`, f); sources[i].rows = readAdsb(f, i, cols); }
  for (const f of files.tracks) { const i = src(`track ${path.basename(f)}`, f); sources[i].rows = readTrack(f, routes, timed); }
  for (const x of files.umbravox) { const i = src(`UMBRAVOX ${x.core}/${path.basename(x.file)}`, x.file); sources[i].rows = readWigle(x.file, i, cols, routes, timed); }
  for (const x of files.umbravoxTracks) { const i = src(`UMBRAVOX track ${x.core}/${path.basename(x.file)}`, x.file); sources[i].rows = readGpx(x.file, routes, timed); }
  for (const f of files.lora) { const i = src(`LoRa ${path.basename(f)}`, f); sources[i].rows = readLoraCsv(f, i, cols); }
  const li = src('LoRa nodes (LoRa Tunnel)', null);
  const lr = readLora(li, cols); sources[li].rows = lr.n; sources[li].file = lr.file;

  const data = {
    master, loadedAt: Date.now(), sources, routes,
    kind: Uint8Array.from(cols.kind), lat: Float64Array.from(cols.lat), lon: Float64Array.from(cols.lon), t: Float64Array.from(cols.t),
    rssi: Int16Array.from(cols.rssi), src: Uint16Array.from(cols.src), id: cols.id, name: cols.name, extra: cols.extra,
  };
  cache = { key, data, timed };
  return data;
}

/** Every driven path with times (for street coverage): flat Float64Arrays of lat, lon, t. Not sent to the page. */
function trails(documents) { load(documents); return cache.timed; }

// Places you stay (home, work), from every log row: no tower is placed near one, and the sightings there
// are left out of the estimates (app/src/cells/towers.ts stayPlaces: the same rule, for this session).
// A 250 m square where Rune sat for 20 minutes in all (gaps under 15 minutes between rows there), or
// one that at least 3 drives, and a third of them, passed through (30 minutes without a row: next drive).
const STAY_GRID_M = 250, DWELL_MS = 20 * 60000, DWELL_GAP_MS = 15 * 60000, DRIVE_GAP_MS = 30 * 60000;
let staysFor = null, staysCached = [];
function stays(d) {
  if (d === staysFor) return staysCached;
  const ord = [];
  for (let i = 0; i < d.t.length; i++) if (d.t[i] > 0 && d.kind[i] !== KIND.adsb && d.kind[i] !== KIND.lora) ord.push(i);
  ord.sort((a, b) => d.t[a] - d.t[b]);
  const dLat = STAY_GRID_M / 111320;
  const acc = new Map();
  let drive = 0, prevT = 0, prevC = null;
  for (const i of ord) {
    const lat = d.lat[i], lon = d.lon[i];
    const c = `${Math.floor(lat / dLat)}:${Math.floor(lon / (dLat / Math.max(0.05, Math.cos((lat * Math.PI) / 180))))}`;
    if (prevC !== null && d.t[i] - prevT > DRIVE_GAP_MS) drive++;
    let a = acc.get(c);
    if (!a) acc.set(c, (a = { dwell: 0, drives: new Set(), lat: 0, lon: 0, n: 0 }));
    a.drives.add(drive); a.lat += lat; a.lon += lon; a.n++;
    if (prevC === c && d.t[i] - prevT < DWELL_GAP_MS) a.dwell += d.t[i] - prevT;
    prevT = d.t[i]; prevC = c;
  }
  const drives = drive + 1, out = [];
  for (const a of acc.values()) if (a.dwell >= DWELL_MS || (a.drives.size >= 3 && a.drives.size >= drives / 3)) out.push([a.lat / a.n, a.lon / a.n]);
  staysFor = d; staysCached = out;
  return out;
}

function setup({ ipcMain, allowed, documents }) {
  ipcMain.handle('osint-load', (e) => {
    if (!allowed(e)) throw new Error('not allowed');
    return load(documents);
  });
  // Only the cell sightings (the tower estimates on every map, app/src/cells/towers.ts): small, unlike the whole load.
  ipcMain.handle('cells-history', (e) => {
    if (!allowed(e)) throw new Error('not allowed');
    const d = load(documents);
    const out = { id: [], name: [], extra: [], lat: [], lon: [], t: [], rssi: [] };
    for (let i = 0; i < d.kind.length; i++) {
      if (d.kind[i] !== KIND.cell) continue;
      out.id.push(d.id[i]); out.name.push(d.name[i]); out.extra.push(d.extra[i]);
      out.lat.push(d.lat[i]); out.lon.push(d.lon[i]); out.t.push(d.t[i]); out.rssi.push(d.rssi[i]);
    }
    out.stays = stays(d);
    // The same row with a position counts there instead.
    const placed = new Set(out.id);
    out.unplaced = [...unplacedCells].filter(([id]) => !placed.has(id)).map(([id, u]) => ({ id, ...u }));
    return out;
  });
}

module.exports = { setup, load, trails, KIND };
