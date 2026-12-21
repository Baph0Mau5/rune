import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A home of our own: osint.js looks for the master log under the home folder, and must not find the real one.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'osint-test-'));
process.env.HOME = home;
delete process.env.RUNE_MASTER_LOG;
const { default: osint } = await import('./osint.js');

const WIGLE = 'WigleWifi-1.6,appRelease=umbravox,model=NM-CYD-C5,release=1,device=esp32c5,display=,board=,brand=UMBRAVOX\n' +
  'MAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,CurrentLatitude,CurrentLongitude,AltitudeMeters,AccuracyMeters,RCOIs,MfgrId,Type\n';
const row = (mac, ssid, t, lat, lon, type = 'WIFI') => `${mac},${ssid},[WPA2-PSK-CCMP][ESS],${t},6,2437,-60,${lat},${lon},10,5,,,${type}\n`;
const gpx = (pts) => '<?xml version="1.0"?><gpx><trk><trkseg>\n' +
  pts.map(([lat, lon, t]) => `<trkpt lat="${lat}" lon="${lon}"><time>${t}</time></trkpt>`).join('\n') + '\n</trkseg></trk></gpx>\n';

function docsWithHandheld() {
  const docs = fs.mkdtempSync(path.join(home, 'docs-'));
  const core = path.join(docs, 'Rune', 'umbravox', '180E');
  for (const d of ['sessions', 'nofix', 'unplaced', 'captures']) fs.mkdirSync(path.join(core, d), { recursive: true });
  fs.writeFileSync(path.join(core, 'sessions', 'WD-0001.csv'), WIGLE +
    row('AA:BB:CC:00:00:01', 'HOMENET', '2026-01-19 12:00:00', 37.7749, -122.4194) +
    row('aa:bb:cc:00:00:02', '', '2026-01-19 12:00:30', 37.7752, -122.4190, 'BLE'));
  // Scans placed on Rune's tracks afterwards (desktop/nofix.js): WiGLE rows too.
  fs.writeFileSync(path.join(core, 'sessions', 'WD-0002-placed.csv'), WIGLE + row('AA:BB:CC:00:00:03', 'NOFIXNET', '2026-01-19 12:01:00', 37.7760, -122.4180));
  fs.writeFileSync(path.join(core, 'sessions', 'WD-0001.gpx'), gpx([
    [37.7749, -122.4194, '2026-01-19T12:00:00Z'], [37.7760, -122.4194, '2026-01-19T12:00:20Z'], [37.7771, -122.4194, '2026-01-19T12:00:40Z']]));
  fs.writeFileSync(path.join(core, 'sessions', 'uploads.json'), '{"files":{}}');
  // No position in these: not map rows.
  fs.writeFileSync(path.join(core, 'nofix', 'WD-0002.csv'), '#umbravox-nofix,v1,boot=1\nMAC,SSID,AuthMode,Channel,Frequency,RSSI,first_ms,last_ms,boot\n');
  fs.writeFileSync(path.join(core, 'unplaced', 'WD-0002.csv'), 'MAC,SSID,AuthMode,Channel,Frequency,RSSI,first_ms,last_ms,boot,reason\n');
  return docs;
}

test('UMBRAVOX session logs pulled off the handheld are SIGINT sources, with their rows on the map', () => {
  const d = osint.load(docsWithHandheld());
  const um = d.sources.filter((s) => s.label.startsWith('UMBRAVOX'));
  assert.deepEqual(um.map((s) => [s.label, s.rows]), [
    ['UMBRAVOX 180E/WD-0001.csv', 2],
    ['UMBRAVOX 180E/WD-0002-placed.csv', 1],
    ['UMBRAVOX track 180E/WD-0001.gpx', 3],
  ]);
  const ids = d.id.filter((_, i) => d.sources[d.src[i]].label.startsWith('UMBRAVOX'));
  assert.deepEqual(ids, ['AA:BB:CC:00:00:01', 'AA:BB:CC:00:00:02', 'AA:BB:CC:00:00:03']);
  const kinds = [...d.kind].filter((_, i) => d.sources[d.src[i]].label.startsWith('UMBRAVOX'));
  assert.deepEqual(kinds, [osint.KIND.wifi, osint.KIND.ble, osint.KIND.wifi]);
});

test("the handheld's GPX track is a route", () => {
  const d = osint.load(docsWithHandheld());
  assert.ok(d.routes.some((r) => r.length === 3 && r[0][0] === 37.7749 && r[2][0] === 37.7771), JSON.stringify(d.routes));
});

test('a new file pulled off the handheld is read on the next load (not served from the cache)', () => {
  const docs = docsWithHandheld();
  assert.equal(osint.load(docs).sources.filter((s) => s.label.startsWith('UMBRAVOX 180E/')).length, 2);
  fs.writeFileSync(path.join(docs, 'Rune', 'umbravox', '180E', 'sessions', 'WD-0003.csv'), WIGLE + row('AA:BB:CC:00:00:04', 'X', '2026-01-20 09:00:00', 37.78, -122.41));
  assert.equal(osint.load(docs).sources.filter((s) => s.label.startsWith('UMBRAVOX 180E/')).length, 3);
});

test('no UMBRAVOX folder: no UMBRAVOX sources, and the rest loads as before', () => {
  const docs = fs.mkdtempSync(path.join(home, 'docs-'));
  const d = osint.load(docs);
  assert.equal(d.sources.filter((s) => s.label.startsWith('UMBRAVOX')).length, 0);
  assert.equal(d.sources.at(-1).label, 'LoRa nodes (LoRa Tunnel)');
});
