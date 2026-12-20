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
 * RFC 4180 records: [{ raw, fields, ok }]. Quote-aware, so a quoted field may hold commas, doubled quotes and
 * line breaks; a record ends only at a line break outside quotes. `raw` is the record's text without its line
 * ending. Blank records are skipped.
 *
 * Strict, because a file cut mid-row (MAC,"TESTN) leaves an open quote that would flip the quote parity of
 * everything after it. A closing quote must be followed by a comma, a line end or the end of the text; a quote
 * may not appear inside an unquoted field; the text may not end inside quotes. A record that breaks any of these
 * is cut back to its first physical line, returned with ok: false, and parsing resyncs at the next line, so it
 * never swallows or merges the well-formed record after it.
 */
function records(text) {
  const out = [];
  const s = String(text ?? '');
  let i = 0;
  while (i < s.length) {
    const start = i, fields = [];
    let field = '', inQ = false, ok = true, atFieldStart = true;
    for (; i < s.length && ok; i++) {
      const c = s[i];
      if (inQ) {
        if (c === '"') {
          if (s[i + 1] === '"') { field += '"'; i++; continue; }
          inQ = false;
          const n = s[i + 1];
          if (!(n === undefined || n === ',' || n === '\n' || (n === '\r' && (s[i + 2] === '\n' || s[i + 2] === undefined)))) ok = false;
        } else field += c;
      } else if (c === '"') {
        if (atFieldStart) { inQ = true; atFieldStart = false; } else ok = false;
      } else if (c === ',') { fields.push(field); field = ''; atFieldStart = true; }
      else if (c === '\n') break;
      else { field += c; atFieldStart = false; }
    }
    if (inQ) ok = false;
    if (!ok) {
      // Malformed: keep only its first physical line and resync at the next one.
      const nl = s.indexOf('\n', start);
      const end = nl < 0 ? s.length : nl;
      i = end + 1;
      const raw = s.slice(start, end).replace(/\r$/, '');
      if (raw !== '') out.push({ raw, fields: [], ok: false });
      continue;
    }
    let raw = s.slice(start, i);
    i++;                                          // past the \n (or the end)
    if (raw.endsWith('\r')) { raw = raw.slice(0, -1); if (field.endsWith('\r')) field = field.slice(0, -1); }
    fields.push(field);
    if (raw === '') continue;
    out.push({ raw, fields, ok });
  }
  return out;
}

const INT = /^-?\d+$/;
const MAC = /^[0-9A-Fa-f]{2}(?::[0-9A-Fa-f]{2}){5}$/;
const int = (f) => (INT.test(f) ? Number(f) : NaN);

/**
 * nofix.csv text -> { boot, anchors, rows }. `#` lines are comments (only at the start of a record).
 * Once a malformed record has been seen, later #anchor lines are ignored: the resync after it may land inside a
 * quoted SSID, and an SSID must never set the clock. Anchors before it still count.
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
    if (!sawHeader && rec.ok) { sawHeader = true; continue; }   // the column header (a malformed line is never taken for it)
    rows.push(row(rec));
  }
  return { boot, anchors, rows };
}

function row(rec) {
  const f = rec.fields;
  const good = rec.ok && f.length === 9 && MAC.test(f[0]) && [3, 4, 5, 6, 7, 8].every((k) => INT.test(f[k]));
  if (!good) {
    // Kept, so it ends up in unplaced/ with its bytes, never lost. NaN times mean place() cannot time it.
    return { raw: rec.raw, mac: f[0] ?? '', ssid: f[1] ?? '', auth: f[2] ?? '',
      chan: NaN, freq: NaN, rssi: NaN, first: NaN, last: NaN, boot: null };
  }
  return { raw: rec.raw, mac: f[0], ssid: f[1], auth: f[2], chan: int(f[3]), freq: int(f[4]), rssi: int(f[5]),
    first: int(f[6]), last: int(f[7]), boot: int(f[8]) };
}

/**
 * The anchor for `boot`: its latest `gnss`, else its latest `rune` (latest = highest ms, then later in the file),
 * else `hint` (the current connection's `time` reply) when hint.boot === boot. Returns { boot, ms, utc } or null.
 */
function pickAnchor(anchors, boot, hint) {
  const latest = (from) => {
    let best = null;
    for (const a of anchors || []) if (a.boot === boot && a.from === from && (!best || a.ms >= best.ms)) best = a;
    return best;
  };
  const a = latest('gnss') || latest('rune');
  if (a) return { boot: a.boot, ms: a.ms, utc: a.utc };
  if (hint && hint.boot === boot && Number.isFinite(hint.ms) && Number.isFinite(hint.utc)) return { boot, ms: hint.ms, utc: hint.utc };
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
  const re = /<trkpt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/trkpt>)/g;
  const attr = (s, n) => { const m = new RegExp(`\\b${n}\\s*=\\s*["']([^"']*)["']`).exec(s); return m ? parseFloat(m[1]) : NaN; };
  let m;
  while ((m = re.exec(String(text ?? '')))) {
    const t = /<time>\s*([^<]+?)\s*<\/time>/.exec(m[2] || '');
    if (!t) continue;
    const p = { at: Date.parse(t[1]), lat: attr(m[1], 'lat'), lon: attr(m[1], 'lon') };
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

module.exports = { parseNofix, pickAnchor, parseTrackCsv, parseGpx, place, wigleRow, WIGLE_HEADER, records };
