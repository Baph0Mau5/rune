import test from 'node:test';
import assert from 'node:assert/strict';
import nf from './nofix.js';

// Golden bytes from the firmware (technomancer sim/test_nofixrow.cpp), with the boot set to 7 in every row.
const HEAD = '#umbravox-nofix,v1,boot=7\nMAC,SSID,AuthMode,Channel,Frequency,RSSI,first_ms,last_ms,boot\n';
const ROW_PLAIN = '02:00:00:00:00:01,"TESTNET-A",[WPA2-PSK-CCMP][ESS],4,2427,-88,1000,2000,7\n';
const ROW_QUOTED = '02:00:00:00:00:01,"a,""b""",[ESS],1,2412,-50,1,2,7\n';
const ROW_EMPTY = '02:00:00:00:00:01,"",[ESS],1,2412,-50,1,2,7\n';
const UTC = 1767225600;            // 2026-01-01 00:00:00 UTC
const T0 = UTC * 1000;

test('parseNofix reads the boot, anchors and rows; ssid unquoted', () => {
  const p = nf.parseNofix(HEAD + `#anchor,7,1000,${UTC},gnss\n` + ROW_PLAIN + ROW_QUOTED + ROW_EMPTY);
  assert.equal(p.boot, 7);
  assert.deepEqual(p.anchors, [{ boot: 7, ms: 1000, utc: UTC, from: 'gnss' }]);
  assert.equal(p.rows.length, 3);
  assert.deepEqual(
    { ...p.rows[0] },
    { raw: ROW_PLAIN.slice(0, -1), mac: '02:00:00:00:00:01', ssid: 'TESTNET-A', auth: '[WPA2-PSK-CCMP][ESS]',
      chan: 4, freq: 2427, rssi: -88, first: 1000, last: 2000, boot: 7 });
  assert.equal(p.rows[1].ssid, 'a,"b"');
  assert.equal(p.rows[2].ssid, '');
});

test('empty file and header-only file give no rows', () => {
  for (const t of ['', HEAD, '#umbravox-nofix,v1,boot=7\n']) {
    const p = nf.parseNofix(t);
    assert.deepEqual(p.rows, []);
    assert.deepEqual(p.anchors, []);
  }
  assert.equal(nf.parseNofix('').boot, null);
});

test('a quoted ssid holding a newline and #anchor cannot forge an anchor', () => {
  // The firmware never writes a line break in a field, so such a row is two malformed lines around the #anchor
  // line, which is ignored because a malformed line came before it. Nothing is dropped.
  const forged = '02:00:00:00:00:01,"x\n#anchor,7,0,1,gnss\n",[ESS],1,2412,-50,1,2,7\n';
  const p = nf.parseNofix(HEAD + forged);
  assert.deepEqual(p.anchors, []);
  assert.deepEqual(p.rows.map((r) => r.raw), ['02:00:00:00:00:01,"x', '",[ESS],1,2412,-50,1,2,7']);
  assert.ok(p.rows.every((r) => !Number.isFinite(r.first)));
});

test('anchor picks: gnss over rune', () => {
  const a = [{ boot: 7, ms: 100, utc: 1, from: 'gnss' }, { boot: 7, ms: 900, utc: 9, from: 'rune' }];
  assert.deepEqual(pick(a, 7), { ms: 100, utc: 1 });
});

test('anchor picks: the latest gnss, else the latest rune', () => {
  const g = [{ boot: 7, ms: 100, utc: 1, from: 'gnss' }, { boot: 7, ms: 500, utc: 5, from: 'gnss' }];
  assert.deepEqual(pick(g, 7), { ms: 500, utc: 5 });
  const r = [{ boot: 7, ms: 900, utc: 9, from: 'rune' }, { boot: 7, ms: 100, utc: 1, from: 'rune' }];
  assert.deepEqual(pick(r, 7), { ms: 900, utc: 9 });
});

test('anchor picks: hint only on a matching boot, and only without a file anchor', () => {
  const hint = { boot: 7, ms: 50, utc: 2 };
  assert.deepEqual(pick([], 7, hint), { ms: 50, utc: 2 });
  assert.equal(nf.pickAnchor([], 8, hint), null);
  assert.deepEqual(pick([{ boot: 7, ms: 100, utc: 1, from: 'rune' }], 7, hint), { ms: 100, utc: 1 });
});

test('anchor of another boot is ignored', () => {
  assert.equal(nf.pickAnchor([{ boot: 6, ms: 100, utc: 1, from: 'gnss' }], 7), null);
  assert.deepEqual(pick([{ boot: 6, ms: 100, utc: 1, from: 'gnss' }, { boot: 7, ms: 3, utc: 4, from: 'rune' }], 7),
    { ms: 3, utc: 4 });
});

const rowsOf = (...lines) => nf.parseNofix(HEAD + lines.join('')).rows;
function pick(anchors, boot, hint) {
  const a = nf.pickAnchor(anchors, boot, hint);
  return a && { ms: a.ms, utc: a.utc };
}

test('a row places at anchor utc + (mid - anchor ms)', () => {
  const [r] = rowsOf(ROW_PLAIN);                       // mid 1500
  const anchor = { boot: 7, ms: 1000, utc: UTC };
  const out = nf.place([r], anchor, [{ at: T0 + 500, lat: 1, lon: 2 }]);
  assert.deepEqual(out.placed, [{ row: r, at: T0 + 500, lat: 1, lon: 2 }]);
  assert.deepEqual(out.unplaced, []);
});

test('row before the anchor places earlier', () => {
  const [r] = rowsOf(ROW_PLAIN);                       // mid 1500
  const anchor = { boot: 7, ms: 5000, utc: UTC };
  const pts = [{ at: T0 - 3500, lat: 3, lon: 4 }, { at: T0, lat: 5, lon: 6 }];
  const out = nf.place([r], anchor, pts);
  assert.equal(out.placed.length, 1);
  assert.equal(out.placed[0].at, T0 - 3500);
  assert.equal(out.placed[0].lat, 3);
});

test('4000 ms away is placed, 4001 ms is not (no track)', () => {
  const [r] = rowsOf(ROW_PLAIN);                       // at = T0 + 500
  const anchor = { boot: 7, ms: 1000, utc: UTC };
  assert.equal(nf.place([r], anchor, [{ at: T0 + 4500, lat: 1, lon: 1 }]).placed.length, 1);
  assert.equal(nf.place([r], anchor, [{ at: T0 - 3500, lat: 1, lon: 1 }]).placed.length, 1);
  const out = nf.place([r], anchor, [{ at: T0 + 4501, lat: 1, lon: 1 }, { at: T0 - 3501, lat: 1, lon: 1 }]);
  assert.deepEqual(out.placed, []);
  assert.deepEqual(out.unplaced, [{ row: r, reason: 'no track' }]);
});

test('an equal distance ties to the earlier point', () => {
  const [r] = rowsOf(ROW_PLAIN);                       // at = T0 + 500
  const anchor = { boot: 7, ms: 1000, utc: UTC };
  const pts = [{ at: T0 + 1500, lat: 9, lon: 9 }, { at: T0 - 500, lat: 8, lon: 8 }];   // unsorted on purpose
  assert.equal(nf.place([r], anchor, pts).placed[0].lat, 8);
});

test('a gpx point wins when nearer than the track', () => {
  const [r] = rowsOf(ROW_PLAIN);                       // at = T0 + 500
  const anchor = { boot: 7, ms: 1000, utc: UTC };
  const track = nf.parseTrackCsv('time_utc,lat,lon,from\n2026-01-01 00:00:02,51.000000,-1.000000,"gps,usb"\n');
  assert.deepEqual(track, [{ at: T0 + 2000, lat: 51, lon: -1 }]);
  const gpx = nf.parseGpx('<?xml version="1.0"?><gpx><trk><trkseg>\n'
    + '<trkpt lat="52.500000" lon="-2.250000"><time>2026-01-01T00:00:01Z</time></trkpt>\n'
    + '<trkpt lat="53.000000" lon="-3.000000"/>\n'
    + '</trkseg></trk></gpx>\n');
  assert.deepEqual(gpx, [{ at: T0 + 1000, lat: 52.5, lon: -2.25 }]);
  const out = nf.place([r], anchor, [...track, ...gpx]);
  assert.equal(out.placed[0].lat, 52.5);
  assert.equal(out.placed[0].lon, -2.25);
});

test('no anchor: every row is unplaced with "no anchor"', () => {
  const rows = rowsOf(ROW_PLAIN, ROW_EMPTY);
  const out = nf.place(rows, null, [{ at: T0, lat: 1, lon: 1 }]);
  assert.deepEqual(out.placed, []);
  assert.deepEqual(out.unplaced.map((u) => u.reason), ['no anchor', 'no anchor']);
});

test('a malformed row is kept as unplaced (no anchor), never dropped', () => {
  const bad = '02:00:00:00:00:01,"X",[ESS],1,2412\n';
  const p = nf.parseNofix(HEAD + `#anchor,7,1000,${UTC},gnss\n` + bad + ROW_PLAIN);
  assert.equal(p.rows.length, 2);
  assert.equal(p.rows[0].raw, bad.slice(0, -1));
  const out = nf.place(p.rows, nf.pickAnchor(p.anchors, p.boot), [{ at: T0 + 500, lat: 1, lon: 1 }]);
  assert.equal(out.placed.length, 1);
  assert.deepEqual(out.unplaced, [{ row: p.rows[0], reason: 'no anchor' }]);
});

test('a row of another boot than the anchor is not placed', () => {
  const [r] = rowsOf('02:00:00:00:00:01,"X",[ESS],1,2412,-50,1000,2000,6\n');
  const out = nf.place([r], { boot: 7, ms: 1000, utc: UTC }, [{ at: T0 + 500, lat: 1, lon: 1 }]);
  assert.deepEqual(out.unplaced, [{ row: r, reason: 'no anchor' }]);
});

test('ssid with comma and quote round-trips into wigleRow', () => {
  const [r] = rowsOf(ROW_QUOTED);
  assert.equal(nf.wigleRow(r, T0 + 61000, 51.5, -0.1234567),
    '02:00:00:00:00:01,"a,""b""",[ESS],2026-01-01 00:01:01,1,2412,-50,51.500000,-0.123457,0,30,,,WIFI\n');
  const [e] = rowsOf(ROW_EMPTY);
  assert.match(nf.wigleRow(e, T0, 0, 0), /^02:00:00:00:00:01,"",\[ESS\],/);
});

test('WIGLE_HEADER is the handheld wifi.csv header', () => {
  assert.equal(nf.WIGLE_HEADER,
    'WigleWifi-1.6,appRelease=umbravox,model=NM-CYD-C5,release=1,device=esp32c5,display=,board=,brand=UMBRAVOX\n'
    + 'MAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,CurrentLatitude,CurrentLongitude,AltitudeMeters,AccuracyMeters,RCOIs,MfgrId,Type\n');
});

// A file cut mid-row (power cut, card pulled) leaves a partial row such as MAC,"TESTN with an open quote.
const PARTIAL = '02:00:00:00:00:09,"TESTN\n';
const FORGER = '02:00:00:00:00:01,"x\n#anchor,7,99999999,1,gnss\n",[ESS],1,2412,-50,1000,2000,7\n';

test('after a partial row, a quoted ssid still cannot forge an anchor', () => {
  for (const partial of [PARTIAL, '02:00:00:00:00:09,"TESTN']) {
    const p = nf.parseNofix(HEAD + `#anchor,7,1000,${UTC},gnss\n` + partial + FORGER);
    assert.deepEqual(p.anchors, [{ boot: 7, ms: 1000, utc: UTC, from: 'gnss' }], JSON.stringify(partial));
    assert.deepEqual(pick(p.anchors, 7), { ms: 1000, utc: UTC });
  }
});

test('a partial row does not merge with the valid row after it', () => {
  const p = nf.parseNofix(HEAD + `#anchor,7,1000,${UTC},gnss\n` + PARTIAL + ROW_PLAIN);
  assert.equal(p.rows.length, 2);
  assert.equal(p.rows[0].raw, PARTIAL.slice(0, -1));
  assert.equal(p.rows[1].raw, ROW_PLAIN.slice(0, -1));
  assert.equal(p.rows[1].ssid, 'TESTNET-A');
  const out = nf.place(p.rows, nf.pickAnchor(p.anchors, p.boot), [{ at: T0 + 500, lat: 1, lon: 1 }]);
  assert.deepEqual(out.placed.map((x) => x.row), [p.rows[1]]);
  assert.deepEqual(out.unplaced, [{ row: p.rows[0], reason: 'no anchor' }]);
});

test('a partial row cut into the next on the same line is malformed, not placed', () => {
  const p = nf.parseNofix(HEAD + `#anchor,7,1000,${UTC},gnss\n` + '02:00:00:00:00:09,"TESTN' + ROW_PLAIN + ROW_EMPTY);
  assert.equal(p.rows.length, 2);
  const out = nf.place(p.rows, nf.pickAnchor(p.anchors, p.boot), [{ at: T0 + 500, lat: 1, lon: 1 }]);
  assert.deepEqual(out.unplaced.map((u) => u.row.raw), ['02:00:00:00:00:09,"TESTN' + ROW_PLAIN.slice(0, -1)]);
  assert.equal(out.placed.length, 1);
  assert.equal(out.placed[0].row.raw, ROW_EMPTY.slice(0, -1));
});

test('a row cut before its ssid and run into the next row is not placed (bad mac)', () => {
  const p = nf.parseNofix(HEAD + `#anchor,7,1000,${UTC},gnss\n` + '02:00:00' + ROW_PLAIN);
  const out = nf.place(p.rows, nf.pickAnchor(p.anchors, p.boot), [{ at: T0 + 500, lat: 1, lon: 1 }]);
  assert.deepEqual(out.placed, []);
  assert.equal(out.unplaced[0].reason, 'no anchor');
});

test('a genuine anchor before a malformed row is used; anchors after it are not', () => {
  const p = nf.parseNofix(HEAD + `#anchor,7,1000,${UTC},rune\n` + PARTIAL
    + `#anchor,7,2000,${UTC + 5},gnss\n` + ROW_PLAIN);
  assert.deepEqual(p.anchors, [{ boot: 7, ms: 1000, utc: UTC, from: 'rune' }]);
  const out = nf.place(p.rows, nf.pickAnchor(p.anchors, p.boot), [{ at: T0 + 500, lat: 1, lon: 1 }]);
  assert.equal(out.placed.length, 1);
  assert.equal(out.placed[0].at, T0 + 500);
});

test('text after a closing quote, or a quote inside an unquoted field, is malformed', () => {
  const recs = nf.records('a,"b"c,d\ne,f"g,h\n"ok",1\n');
  assert.deepEqual(recs.map((r) => [r.raw, r.ok]), [['a,"b"c,d', false], ['e,f"g,h', false], ['"ok",1', true]]);
});

// Fix round 2: the firmware never writes CR or LF inside a field, so each physical line is one record.
test("after a partial row, an ssid starting with a line break cannot forge an anchor (LF and CRLF)", () => {
  for (const eol of ['\n', '\r\n']) {
    const forger = `02:00:00:00:00:01,"${eol}#anchor,7,99999999,1,gnss${eol}",[ESS],1,2412,-50,1000,2000,7${eol}`;
    for (const partial of ['02:00:00:00:00:09,"TESTN', '02:00:00:00:00:09,"TESTN' + eol]) {
      const p = nf.parseNofix(HEAD + `#anchor,7,1000,${UTC},gnss${eol}` + partial + forger);
      assert.deepEqual(p.anchors, [{ boot: 7, ms: 1000, utc: UTC, from: 'gnss' }], JSON.stringify(partial + forger));
    }
  }
});

test('a quoted field reaching the line end makes that line malformed; the next line still parses', () => {
  const recs = nf.records('a,"b\nc,d\r\n"e",1\r\n');
  assert.deepEqual(recs.map((r) => [r.raw, r.ok]), [['a,"b', false], ['c,d', true], ['"e",1', true]]);
  const p = nf.parseNofix(HEAD + '02:00:00:00:00:09,"open\n' + ROW_PLAIN);
  assert.deepEqual(p.rows.map((r) => [r.raw, Number.isFinite(r.first)]),
    [['02:00:00:00:00:09,"open', false], [ROW_PLAIN.slice(0, -1), true]]);
});

test('a bad-mac row taints later anchors', () => {
  const p = nf.parseNofix(HEAD + `#anchor,7,1000,${UTC},rune\n` + '02:00:00,"X",[ESS],1,2412,-50,1,2,7\n'
    + `#anchor,7,2000,${UTC + 5},gnss\n` + ROW_PLAIN);
  assert.deepEqual(p.anchors, [{ boot: 7, ms: 1000, utc: UTC, from: 'rune' }]);
});

test('a wrong field count or non-integer column taints later anchors too', () => {
  for (const bad of ['02:00:00:00:00:01,"X",[ESS],1,2412\n', '02:00:00:00:00:01,"X",[ESS],1,2412,-50,1,2x,7\n']) {
    const p = nf.parseNofix(HEAD + bad + `#anchor,7,2000,${UTC},gnss\n` + ROW_PLAIN);
    assert.deepEqual(p.anchors, []);
    assert.equal(p.rows.length, 2);
  }
});

// ---- placeAll: file IO (Task 10) ----
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const NF_HEAD = '#umbravox-nofix,v1,boot=7\nMAC,SSID,AuthMode,Channel,Frequency,RSSI,first_ms,last_ms,boot\n';
const ANCHOR = `#anchor,7,1000,${UTC},gnss\n`;
const TRACK_HEAD = 'time_utc,lat,lon,from\n';
// first_ms 1000 / last_ms 2000 -> mid 1500 -> 0.5 s after the anchor: 2026-01-01 00:00:00 (floored)
const TRACK_PT = TRACK_HEAD + '2026-01-01 00:00:00,51.500000,-0.120000,gps\n';

function rig(files) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nofix-'));
  const tracks = path.join(base, 'tracks');
  fs.mkdirSync(tracks);
  fs.mkdirSync(path.join(base, 'core1', 'nofix'), { recursive: true });
  for (const [rel, text] of Object.entries(files)) {
    const f = path.join(base, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  }
  return { base, tracks, core: path.join(base, 'core1') };
}
const rd = (p) => fs.readFileSync(p, 'utf8');

test('placeAll writes the placed and unplaced files with their headers', async () => {
  const bad = '02:00:00:00:00:02,"FAR",[ESS],1,2412,-50,600000,600001,7\n';
  const r = rig({ 'core1/nofix/WD-0001.csv': NF_HEAD + ANCHOR + ROW_PLAIN + bad, 'tracks/a.csv': TRACK_PT });
  const out = await nf.placeAll(r.base, 'core1', r.tracks);
  assert.deepEqual(out, { '0001': { placed: 1, unplaced: 1 } });
  const placed = rd(path.join(r.core, 'sessions', 'WD-0001-placed.csv'));
  assert.equal(placed, nf.WIGLE_HEADER + '02:00:00:00:00:01,"TESTNET-A",[WPA2-PSK-CCMP][ESS],2026-01-01 00:00:00,4,2427,-88,51.500000,-0.120000,0,30,,,WIFI\n');
  const un = rd(path.join(r.core, 'unplaced', 'WD-0001.csv'));
  assert.equal(un, 'MAC,SSID,AuthMode,Channel,Frequency,RSSI,first_ms,last_ms,boot,reason\n'
    + '"02:00:00:00:00:02","FAR","[ESS]",1,2412,-50,600000,600001,7,no track\n');
  assert.deepEqual(fs.readdirSync(path.join(r.core, 'sessions')), ['WD-0001-placed.csv']);   // no .tmp left, nothing unplaced here
});

test('placeAll: a rerun with a new track file moves rows to placed and drops the empty unplaced file', async () => {
  const r = rig({ 'core1/nofix/WD-0001.csv': NF_HEAD + ANCHOR + ROW_PLAIN });
  assert.deepEqual(await nf.placeAll(r.base, 'core1', r.tracks), { '0001': { placed: 0, unplaced: 1 } });
  assert.ok(fs.existsSync(path.join(r.core, 'unplaced', 'WD-0001.csv')));
  assert.ok(!fs.existsSync(path.join(r.core, 'sessions', 'WD-0001-placed.csv')));
  fs.writeFileSync(path.join(r.tracks, 'late.csv'), TRACK_PT);
  assert.deepEqual(await nf.placeAll(r.base, 'core1', r.tracks), { '0001': { placed: 1, unplaced: 0 } });
  assert.ok(!fs.existsSync(path.join(r.core, 'unplaced', 'WD-0001.csv')));
  assert.ok(fs.existsSync(path.join(r.core, 'sessions', 'WD-0001-placed.csv')));
});

test('placeAll: the session gpx counts as track points; the hint anchors a file without one', async () => {
  const gpx = '<gpx><trk><trkseg><trkpt lat="40.5" lon="-3.5"><time>2026-01-01T00:00:00Z</time></trkpt></trkseg></trk></gpx>';
  const r = rig({ 'core1/nofix/WD-0002.csv': NF_HEAD + ROW_PLAIN, 'core1/sessions/WD-0002.gpx': gpx });
  assert.deepEqual(await nf.placeAll(r.base, 'core1', r.tracks), { '0002': { placed: 0, unplaced: 1 } });   // no anchor
  assert.match(rd(path.join(r.core, 'unplaced', 'WD-0002.csv')), /,no anchor\n$/);
  assert.deepEqual(await nf.placeAll(r.base, 'core1', r.tracks, { boot: 7, ms: 1000, utc: UTC }), { '0002': { placed: 1, unplaced: 0 } });
  assert.match(rd(path.join(r.core, 'sessions', 'WD-0002-placed.csv')), /,40\.500000,-3\.500000,/);
});

test('placeAll never writes unplaced rows under sessions/', async () => {
  const r = rig({ 'core1/nofix/WD-0001.csv': NF_HEAD + ANCHOR + ROW_PLAIN });
  await nf.placeAll(r.base, 'core1', r.tracks);
  assert.ok(!fs.existsSync(path.join(r.core, 'sessions')) || fs.readdirSync(path.join(r.core, 'sessions')).length === 0);
  assert.ok(fs.existsSync(path.join(r.core, 'unplaced', 'WD-0001.csv')));
});

test('placeAll: a nofix file with no rows writes neither file', async () => {
  const r = rig({ 'core1/nofix/WD-0003.csv': NF_HEAD + ANCHOR });
  assert.deepEqual(await nf.placeAll(r.base, 'core1', r.tracks), { '0003': { placed: 0, unplaced: 0 } });
  assert.ok(!fs.existsSync(path.join(r.core, 'sessions')));
  assert.ok(!fs.existsSync(path.join(r.core, 'unplaced')));
});

test('placeAll: no nofix folder gives {}', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nofix-'));
  assert.deepEqual(await nf.placeAll(base, 'nobody', path.join(base, 'tracks')), {});
});

test('unplaced file guards formula SSIDs; the placed file keeps the SSID bytes', async () => {
  const mk = (s, last) => `02:00:00:00:00:0${last},"${s}",[ESS],1,2412,-50,1000,2000,7\n`;
  const ssids = ['=1+1', '+SUM(A1)', '-2', '@x', '\tx', '\rx'];
  // \r inside a quoted field cannot survive the line reader, so only the first five are real rows
  const rows = ssids.slice(0, 5).map((s, i) => mk(s, i)).join('') + mk('plain', 9);
  const r = rig({ 'core1/nofix/WD-0004.csv': NF_HEAD + rows });          // no anchor: all unplaced
  await nf.placeAll(r.base, 'core1', r.tracks);
  const lines = rd(path.join(r.core, 'unplaced', 'WD-0004.csv')).split('\n');
  assert.ok(lines[1].includes(',"\'=1+1",'));
  assert.ok(lines[2].includes(',"\'+SUM(A1)",'));
  assert.ok(lines[3].includes(',"\'-2",'));
  assert.ok(lines[4].includes(',"\'@x",'));
  assert.ok(lines[5].includes(',"\'\tx",'));
  assert.ok(lines[6].includes(',"plain",'));
  // placed rows go to WiGLE: bytes untouched
  const r2 = rig({ 'core1/nofix/WD-0004.csv': NF_HEAD + ANCHOR + mk('=1+1', 1), 'tracks/a.csv': TRACK_PT });
  await nf.placeAll(r2.base, 'core1', r2.tracks);
  assert.ok(rd(path.join(r2.core, 'sessions', 'WD-0004-placed.csv')).includes(',"=1+1",'));
  assert.ok(!fs.existsSync(path.join(r2.core, 'unplaced')));
});

test('unplaced guard also covers a CR-led SSID and an unquoted one', () => {
  assert.equal(nf.guardRaw('02:00:00:00:00:01,"\rx",[ESS]'), '"02:00:00:00:00:01","\'\rx","[ESS]"');
  assert.equal(nf.guardRaw('02:00:00:00:00:01,=cmd,[ESS]'), '"02:00:00:00:00:01","\'=cmd","[ESS]"');
  assert.equal(nf.guardRaw('02:00:00:00:00:01,"ok",[ESS]'), '"02:00:00:00:00:01","ok","[ESS]"');
});

// Final review F2: every field that is not a plain number is guarded and quoted.
test('F2: a formula in any field (auth, mac) is guarded; plain numbers stay bare', () => {
  assert.equal(nf.guardRaw('02:00:00:00:00:01,"x","=HYPERLINK(""a"")",1,2412,-71,1000,2000,7'),
    '"02:00:00:00:00:01","x","\'=HYPERLINK(""a"")",1,2412,-71,1000,2000,7');
  assert.equal(nf.guardRaw('@SUM(1),"x",+1,1,2412,-71,1,2,7'), '"\'@SUM(1)","x","\'+1",1,2412,-71,1,2,7');
  assert.equal(nf.guardRaw('a,"s",-71,-7x'), '"a","s",-71,"\'-7x"');
  assert.equal(nf.guardRaw('a,-2,1'), '"a","\'-2",1');   // the SSID column is text even when it looks like a number
});

test('F2: a malformed line becomes one quoted, guarded cell (no open quote left)', () => {
  assert.equal(nf.guardRaw('=cmd|"x,"open'), '"\'=cmd|""x,""open"');
  assert.equal(nf.guardRaw('02:00:00:00:00:09,"TESTN'), '"02:00:00:00:00:09,""TESTN"');
});

test('F2: unplaced file always has DEFAULT_COLUMNS + reason; formula auth and malformed lines guarded', async () => {
  const evil = '02:00:00:00:00:05,"x",=1+1,1,2412,-71,1000,2000,7\n';
  const cut = '=2+2,"open\n';
  const r = rig({ 'core1/nofix/WD-0005.csv': '#umbravox-nofix,v1,boot=7\n' + evil + cut });   // no column line
  assert.deepEqual(await nf.placeAll(r.base, 'core1', r.tracks), { '0005': { placed: 0, unplaced: 2 } });
  assert.equal(rd(path.join(r.core, 'unplaced', 'WD-0005.csv')),
    'MAC,SSID,AuthMode,Channel,Frequency,RSSI,first_ms,last_ms,boot,reason\n'
    + '"02:00:00:00:00:05","x","\'=1+1",1,2412,-71,1000,2000,7,no anchor\n'
    + '"\'=2+2,""open",no anchor\n');
});

test('F2: a file without its column line keeps its first row; only DEFAULT_COLUMNS is taken as the header', () => {
  const p = nf.parseNofix('#umbravox-nofix,v1,boot=7\n' + ROW_PLAIN + ROW_EMPTY);
  assert.equal(p.rows.length, 2);
  assert.equal(p.rows[0].ssid, 'TESTNET-A');
  const q = nf.parseNofix(HEAD + ROW_PLAIN);
  assert.equal(q.rows.length, 1);
});

// Final review F1: a hint that placed rows is saved under anchors/ and used on every later run.
test('F1: a placement made from a hint survives a later run with no hint', async () => {
  const r = rig({ 'core1/nofix/WD-0006.csv': NF_HEAD + ROW_PLAIN, 'tracks/a.csv': TRACK_PT });
  const hint = { boot: 7, ms: 1000, utc: UTC };
  assert.deepEqual(await nf.placeAll(r.base, 'core1', r.tracks, hint), { '0006': { placed: 1, unplaced: 0 } });
  assert.equal(rd(path.join(r.core, 'anchors', 'WD-0006.csv')), `#anchor,7,1000,${UTC},rune\n`);
  assert.deepEqual(await nf.placeAll(r.base, 'core1', r.tracks), { '0006': { placed: 1, unplaced: 0 } });
  assert.ok(fs.existsSync(path.join(r.core, 'sessions', 'WD-0006-placed.csv')));
  // a later hint for another boot (the next power-on) changes nothing either
  assert.deepEqual(await nf.placeAll(r.base, 'core1', r.tracks, { boot: 8, ms: 5, utc: UTC + 999 }), { '0006': { placed: 1, unplaced: 0 } });
  assert.deepEqual(fs.readdirSync(path.join(r.core, 'anchors')), ['WD-0006.csv']);
});

test('F1: a saved hint counts as a rune anchor: an in-file gnss anchor still wins', async () => {
  const r = rig({ 'core1/nofix/WD-0007.csv': NF_HEAD + ANCHOR + ROW_PLAIN, 'tracks/a.csv': TRACK_PT,
    'core1/anchors/WD-0007.csv': `#anchor,7,1000,${UTC + 3600},rune\n` });
  assert.deepEqual(await nf.placeAll(r.base, 'core1', r.tracks), { '0007': { placed: 1, unplaced: 0 } });
});

test('F1: a saved hint is used for a file without an anchor; it is not saved again when an anchor exists', async () => {
  const r = rig({ 'core1/nofix/WD-0008.csv': NF_HEAD + ANCHOR + ROW_PLAIN, 'tracks/a.csv': TRACK_PT });
  await nf.placeAll(r.base, 'core1', r.tracks, { boot: 7, ms: 1000, utc: UTC });
  assert.ok(!fs.existsSync(path.join(r.core, 'anchors')));   // the file's own anchor was used
});

test('F1: a hint with boot 0 is ignored', async () => {
  assert.equal(nf.pickAnchor([], 0, { boot: 0, ms: 1, utc: 2 }), null);
  const head0 = '#umbravox-nofix,v1,boot=0\n' + DEFAULT_COLS + '\n';
  const row0 = '02:00:00:00:00:01,"X",[ESS],4,2427,-88,1000,2000,0\n';
  const r = rig({ 'core1/nofix/WD-0009.csv': head0 + row0, 'tracks/a.csv': TRACK_PT });
  assert.deepEqual(await nf.placeAll(r.base, 'core1', r.tracks, { boot: 0, ms: 1000, utc: UTC }), { '0009': { placed: 0, unplaced: 1 } });
  assert.ok(!fs.existsSync(path.join(r.core, 'anchors')));
});
const DEFAULT_COLS = 'MAC,SSID,AuthMode,Channel,Frequency,RSSI,first_ms,last_ms,boot';

test('F1: a hint that is not whole numbers is ignored (it could not be saved and read back)', () => {
  assert.equal(nf.pickAnchor([], 7, { boot: 7, ms: 1.5, utc: 2 }), null);
  assert.equal(nf.pickAnchor([], 7, { boot: 7, ms: 1, utc: 2.5 }), null);
  assert.equal(nf.pickAnchor([], 7, { boot: '7', ms: 1, utc: 2 }), null);
});

test('parseGpx reads whole points, skips empty and cut ones', () => {
  const pt = (a, b, t) => `<trkpt lat="${a}" lon='${b}'><ele>1</ele><time> ${t} </time></trkpt>`;
  const got = nf.parseGpx(`<gpx><trk><trkseg><trkpt lat="9" lon="9"/>${pt(1, 2, '2026-12-29T18:00:00Z')}\n<trkpt lat="5" lon="5"></trkpt><trkpts/>${pt(3, 4, '2026-12-29T18:00:02Z')}<trkpt lat="7" lon="7"><time>2026-12`);
  assert.deepEqual(got.map((p) => [p.lat, p.lon, p.at]), [[1, 2, Date.UTC(2026, 11, 29, 18)], [3, 4, Date.UTC(2026, 11, 29, 18, 0, 2)]]);
  assert.deepEqual(nf.parseGpx(undefined), []);
});

test('parseGpx takes no longer than the file is long, whatever is in it', () => {
  const n = 60000;
  for (const s of ['<trkpt lat="1" lon="2">'.repeat(n), '<trkpt '.repeat(n), `<trkpt lat="1" lon="2"><time>${' '.repeat(n)}</trkpt>`, `<trkpt lat="1" lon="2">${'<time>'.repeat(n)}</trkpt>`]) {
    const t = Date.now();
    assert.deepEqual(nf.parseGpx(s), []);
    assert.ok(Date.now() - t < 500, `${s.slice(0, 30)}: ${Date.now() - t} ms`);
  }
});
