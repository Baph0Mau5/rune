// Placing an UMBRAVOX handheld's nofix.csv (Wi-Fi rows heard while its GNSS had no fix) on Rune's tracks.
// Pure: text in, rows out. Format: technomancer device/nofixrow.h; rules: the nofix-scans design,
// "What Rune does at import". A row's time is anchor utc + (mid - anchor ms), mid = (first_ms + last_ms) / 2;
// its place is the nearest track point within 4 s (no interpolation, ties to the earlier point).
// Nothing is dropped: a row that cannot be read or timed is returned as unplaced.

const WINDOW_MS = 4000;
const WIGLE_HEADER =
  'WigleWifi-1.6,appRelease=umbravox,model=NM-CYD-C5,release=1,device=esp32c5,display=,board=,brand=UMBRAVOX\n'
  + 'MAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,CurrentLatitude,CurrentLongitude,AltitudeMeters,AccuracyMeters,RCOIs,MfgrId,Type\n';

/**
 * Records: [{ raw, fields, ok }], one per physical line (LF, with an optional CR before it). Within a line,
 * fields are split the RFC 4180 way: a quoted field may hold commas and doubled quotes. A field never holds a
 * line break: the firmware maps every non-printable SSID byte to '.', so a quote still open at the end of a line
 * means the line was cut (a power cut, a card pulled) and it is malformed. That keeps one cut row from shifting
 * the quote parity of the rest of the file, so an SSID can never put a line of its own at a record start.
 * Strict: a closing quote must be followed by a comma or the line end, and a quote may not appear inside an
 * unquoted field. A malformed line comes back with ok: false and fields: []. Blank lines are skipped.
 */
function records(text) {
  const out = [];
  for (let raw of String(text ?? '').split('\n')) {
    if (raw.endsWith('\r')) raw = raw.slice(0, -1);
    if (raw === '') continue;
    const fields = split(raw);
    out.push(fields ? { raw, fields, ok: true } : { raw, fields: [], ok: false });
  }
  return out;
}

// One line's fields, or null if the line is malformed.
function split(line) {
  const fields = [];
  let field = '', i = 0;
  for (;;) {
    if (line[i] === '"') {
      for (i++; ; i++) {
        if (i >= line.length) return null;                  // quote still open at the line end
        if (line[i] === '"') {
          if (line[i + 1] === '"') { field += '"'; i++; continue; }
          i++;
          break;
        }
        field += line[i];
      }
      if (i < line.length && line[i] !== ',') return null;  // text after a closing quote
    } else {
      for (; i < line.length && line[i] !== ','; i++) {
        if (line[i] === '"') return null;                   // a quote inside an unquoted field
        field += line[i];
      }
    }
    fields.push(field);
    field = '';
    if (i >= line.length) return fields;
    i++;                                                    // past the comma
  }
}

const INT = /^-?\d+$/;
// The column line the firmware writes. Only this exact line is taken as the header: any other first line is a row.
const DEFAULT_COLUMNS = 'MAC,SSID,AuthMode,Channel,Frequency,RSSI,first_ms,last_ms,boot';
const MAC = /^[0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){5}$/;
const int = (f) => (INT.test(f) ? Number(f) : NaN);

/**
 * nofix.csv text -> { boot, anchors, rows }. `#` lines are comments (only at the start of a record).
 * Once a record has been seen that is malformed or not a good row (field count, MAC, integer columns), later
 * #anchor lines are ignored: a cut row may have joined an SSID's bytes, and an SSID must never set the clock.
 * Anchors before it still count.
 */
function parseNofix(text) {
  let boot = null, sawHeader = false, tainted = false;
  const anchors = [], rows = [];
  for (const rec of records(text)) {
    if (!rec.ok) tainted = true;
    if (rec.ok && rec.raw[0] === '#') {
      const f = rec.fields;
      if (f[0] === '#anchor') {
        const a = { boot: int(f[1] ?? ''), ms: int(f[2] ?? ''), utc: int(f[3] ?? ''), from: f[4] };
        if (!tainted && f.length === 5 && [a.boot, a.ms, a.utc].every(Number.isFinite) && (a.from === 'gnss' || a.from === 'rune')) anchors.push(a);
      } else if (boot === null) {
        const m = /^#umbravox-nofix,v\d+,boot=(\d+)$/.exec(rec.raw);
        if (m) boot = Number(m[1]);
      }
      continue;
    }
    if (!sawHeader && rec.ok && rec.raw === DEFAULT_COLUMNS) { sawHeader = true; continue; }   // a file that lost its column line keeps its first row
    const r = row(rec);
    if (!r.good) tainted = true;                             // any record that is not a good row distrusts later anchors
    delete r.good;
    rows.push(r);
  }
  return { boot, anchors, rows };
}

function row(rec) {
  const f = rec.fields;
  const good = rec.ok && f.length === 9 && MAC.test(f[0]) && [3, 4, 5, 6, 7, 8].every((k) => INT.test(f[k]));
  if (!good) {
    // Kept, so it ends up in unplaced/ with its bytes, never lost. NaN times mean place() cannot time it.
    return { raw: rec.raw, mac: f[0] ?? '', ssid: f[1] ?? '', auth: f[2] ?? '',
      chan: NaN, freq: NaN, rssi: NaN, first: NaN, last: NaN, boot: null, good: false };
  }
  return { raw: rec.raw, mac: f[0], ssid: f[1], auth: f[2], chan: int(f[3]), freq: int(f[4]), rssi: int(f[5]),
    first: int(f[6]), last: int(f[7]), boot: int(f[8]), good: true };
}

/**
 * The anchor for `boot`: its latest `gnss`, else its latest `rune` (latest = highest ms, then later in the file),
 * else `hint` (the current connection's `time` reply) when hint.boot === boot. A hint with boot 0 is ignored: the
 * firmware falls back to boot 0 when its NVS is unusable, so every power-on would share it. Returns { boot, ms, utc } or null.
 */
function pickAnchor(anchors, boot, hint) {
  const latest = (from) => {
    let best = null;
    for (const a of anchors || []) if (a.boot === boot && a.from === from && (!best || a.ms >= best.ms)) best = a;
    return best;
  };
  const a = latest('gnss') || latest('rune');
  if (a) return { boot: a.boot, ms: a.ms, utc: a.utc };
  if (hint && hint.boot === boot && hint.boot !== 0 && Number.isInteger(hint.ms) && Number.isInteger(hint.utc)) return { boot, ms: hint.ms, utc: hint.utc };
  return null;
}

const finitePt = (p) => Number.isFinite(p.at) && Number.isFinite(p.lat) && Number.isFinite(p.lon);

/** Rune's track CSV (time_utc,lat,lon,from; time_utc "YYYY-MM-DD HH:MM:SS" in UTC) -> [{ at, lat, lon }]. */
function parseTrackCsv(text) {
  const out = [];
  for (const { fields: f } of records(text)) {
    const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(f[0] || '');
    if (!m) continue;                              // the header, or a line we cannot read
    const p = { at: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]), lat: parseFloat(f[1]), lon: parseFloat(f[2]) };
    if (finitePt(p)) out.push(p);
  }
  return out;
}

/** The handheld's session GPX -> [{ at, lat, lon }] for each <trkpt lat lon> that has a <time>. */
function parseGpx(text) {
  const out = [];
  const attr = (s, n) => { const m = new RegExp(`\\b${n}\\s*=\\s*["']([^"']*)["']`).exec(s); return m ? parseFloat(m[1]) : NaN; };
  // Forward only, never back: the file comes from a device, and a pattern that backtracks can be made to take minutes.
  const s = String(text ?? '');
  for (let at = s.indexOf('<trkpt'); at >= 0; at = s.indexOf('<trkpt', at)) {
    const gt = s.indexOf('>', at);
    if (gt < 0) break;
    const tag = s.slice(at + 6, gt);
    at = gt + 1;
    if (!/^\s/.test(tag) || tag.endsWith('/')) continue;   // another element, or a point with nothing in it
    const end = s.indexOf('</trkpt>', at);
    if (end < 0) break;
    const body = s.slice(at, end);
    at = end + 8;
    const t0 = body.indexOf('<time>'), t1 = t0 < 0 ? -1 : body.indexOf('</time>', t0);
    if (t1 < 0) continue;
    const p = { at: Date.parse(body.slice(t0 + 6, t1).trim()), lat: attr(tag, 'lat'), lon: attr(tag, 'lon') };
    if (finitePt(p)) out.push(p);
  }
  return out;
}

/** Rows -> { placed: [{ row, at, lat, lon }], unplaced: [{ row, reason: 'no anchor' | 'no track' }] }. */
function place(rows, anchor, points) {
  const placed = [], unplaced = [];
  const pts = (points || []).filter(finitePt).slice().sort((a, b) => a.at - b.at);
  for (const r of rows || []) {
    const timed = anchor && Number.isFinite(r.first) && Number.isFinite(r.last)
      && (anchor.boot === undefined || r.boot === anchor.boot);
    if (!timed) { unplaced.push({ row: r, reason: 'no anchor' }); continue; }
    const at = anchor.utc * 1000 + ((r.first + r.last) / 2 - anchor.ms);
    const p = nearest(pts, at);
    if (!p) { unplaced.push({ row: r, reason: 'no track' }); continue; }
    placed.push({ row: r, at, lat: p.lat, lon: p.lon });
  }
  return { placed, unplaced };
}

// The point of `pts` (sorted by at) nearest `at` within the window; ties to the earlier.
function nearest(pts, at) {
  let lo = 0, hi = pts.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (pts[mid].at < at) lo = mid + 1; else hi = mid; }
  const before = pts[lo - 1], after = pts[lo];   // before.at < at <= after.at
  let best = null;
  if (before && at - before.at <= WINDOW_MS) best = before;
  if (after && after.at - at <= WINDOW_MS && (!best || after.at - at < at - best.at)) best = after;
  return best;
}

const pad = (n) => String(n).padStart(2, '0');
const stamp = (ms) => {
  const d = new Date(Math.floor(ms / 1000) * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
};
// As the firmware's csv::quote: always quoted, inner quotes doubled.
const quote = (s) => `"${String(s).replace(/"/g, '""')}"`;

/** One WiGLE CSV row, as the handheld's wifi.csv writes it. */
function wigleRow(r, at, lat, lon) {
  return `${r.mac},${quote(r.ssid)},${r.auth},${stamp(at)},${r.chan},${r.freq},${r.rssi},${lat.toFixed(6)},${lon.toFixed(6)},0,30,,,WIFI\n`;
}


// ---- file IO ----------------------------------------------------------------------------------------------
// <base>/<core>/nofix/WD-<stamp>.csv  ->  <base>/<core>/sessions/WD-<stamp>-placed.csv (WiGLE rows, goes to Uploads)
//                                         <base>/<core>/unplaced/WD-<stamp>.csv       (for the owner; never under sessions/)
//                                         <base>/<core>/anchors/WD-<stamp>.csv        (a used time hint, kept: see below)
const fs = require('fs');
const path = require('path');
const { coreDir } = require('./vfiles');

/**
 * A raw nofix row for the human-facing unplaced file. Every field that is not a plain integer (RSSI "-71", ms, boot,
 * channel stay bare numbers) is quoted, and gets a leading ' when a spreadsheet would read it as a formula (starts
 * with = + - @ tab CR). The SSID (field 1) is text, so it is always treated that way. A malformed line is kept
 * whole as one quoted, guarded cell, so it can never leave an open quote in the file.
 */
const FORMULA = /^[=+\-@\t\r]/;
const guardCell = (s) => quote(FORMULA.test(s) ? `'${s}` : s);
function guardRaw(raw) {
  const f = split(String(raw));
  if (!f) return guardCell(String(raw));
  return f.map((x, i) => (i !== 1 && INT.test(x) ? x : guardCell(x))).join(',');
}

async function writeAtomic(file, text) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(file + '.tmp', text);
  await fs.promises.rename(file + '.tmp', file);
}
const remove = (file) => fs.promises.rm(file, { force: true });
const readText = (file) => fs.promises.readFile(file, 'utf8').catch(() => '');

async function trackPoints(tracksDir) {
  let names = [];
  try { names = (await fs.promises.readdir(tracksDir)).filter((n) => n.endsWith('.csv')).sort(); } catch { /* no tracks yet */ }
  const pts = [];
  for (const n of names) for (const p of parseTrackCsv(await readText(path.join(tracksDir, n)))) pts.push(p);
  return pts;
}

const chains = new Map();   // one placeAll at a time per core: two overlapping runs would race on the same files

/**
 * Rebuild the placed and unplaced files for every nofix/WD-*.csv of `core`. `hint` is { boot, ms, utc } from the
 * current connection's `time` reply (used only when a file has no anchor of its own).
 * Returns { <stamp>: { placed, unplaced } }.
 */
function placeAll(base, core, tracksDir, hint) {
  const key = path.join(String(base), coreDir(core));
  const run = (chains.get(key) || Promise.resolve()).catch(() => {}).then(() => placeAllNow(base, core, tracksDir, hint));
  chains.set(key, run);
  return run;
}

async function placeAllNow(base, core, tracksDir, hint) {
  const root = path.join(base, coreDir(core));
  let names = [];
  try { names = await fs.promises.readdir(path.join(root, 'nofix')); } catch (err) { if (err.code === 'ENOENT') return {}; throw err; }
  const out = {};
  const stamps = names.map((n) => /^WD-([A-Za-z0-9_-]+)\.csv$/.exec(n)).filter(Boolean).sort((a, b) => (a[1] < b[1] ? -1 : 1));
  if (stamps.length === 0) return out;
  const tracks = await trackPoints(tracksDir);
  for (const [name, stampId] of stamps) {
    const text = await readText(path.join(root, 'nofix', name));
    const parsed = parseNofix(text);
    const points = tracks.concat(parseGpx(await readText(path.join(root, 'sessions', `WD-${stampId}.gpx`))));
    // A time hint lasts one connection, so one that timed this file is saved next to it (keyed by stamp, so it can
    // never apply to another file) and read back on every run as a rune anchor. Without it the next connect would
    // undo the placement.
    const anchorFile = path.join(root, 'anchors', `WD-${stampId}.csv`);
    const anchors = parsed.anchors.concat(parseNofix(await readText(anchorFile)).anchors.filter((a) => a.from === 'rune'));
    const anchor = pickAnchor(anchors, parsed.boot, hint);
    if (anchor && !pickAnchor(anchors, parsed.boot)) await writeAtomic(anchorFile, `#anchor,${anchor.boot},${anchor.ms},${anchor.utc},rune\n`);
    const { placed, unplaced } = place(parsed.rows, anchor, points);
    const placedFile = path.join(root, 'sessions', `WD-${stampId}-placed.csv`);
    const unplacedFile = path.join(root, 'unplaced', `WD-${stampId}.csv`);
    if (placed.length) await writeAtomic(placedFile, WIGLE_HEADER + placed.map((p) => wigleRow(p.row, p.at, p.lat, p.lon)).join(''));
    else await remove(placedFile);
    if (unplaced.length) {
      await writeAtomic(unplacedFile, `${DEFAULT_COLUMNS},reason\n` + unplaced.map((u) => `${guardRaw(u.row.raw)},${u.reason}\n`).join(''));
    } else await remove(unplacedFile);
    out[stampId] = { placed: placed.length, unplaced: unplaced.length };
  }
  return out;
}

module.exports = { parseNofix, pickAnchor, parseTrackCsv, parseGpx, place, wigleRow, WIGLE_HEADER, records, placeAll, guardRaw };
