// Final review F3: Rune's track writer saves a point on every 2 s tick while a fix exists, so a scan heard while
// parked still has a track point within 4 s. Parked jitter is not saved: the last saved position is repeated.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pointToSave } from '../app/src/drive/tracksave.ts';

const require = createRequire(import.meta.url);
const { trackCsv } = require('./profile.js');

const A = { lat: 51.5, lon: -0.12, at: 0 };
const east = (p, m, at) => ({ lat: p.lat, lon: p.lon + m / (111320 * Math.cos(p.lat * Math.PI / 180)), at });

test('the first fix is saved as it is', () => {
  assert.deepEqual(pointToSave(null, A), A);
});

test('parked (moved under 5 m): the last saved position is saved again with the new time', () => {
  assert.deepEqual(pointToSave(A, east(A, 3, 2000)), { lat: A.lat, lon: A.lon, at: 2000 });
  assert.deepEqual(pointToSave(A, east(A, 4.9, 4000)), { lat: A.lat, lon: A.lon, at: 4000 });
});

test('moved 5 m or more: the new fix is saved', () => {
  const p = east(A, 6, 2000);
  assert.deepEqual(pointToSave(A, p), p);
});

test('profile.js: repeated identical track points add 0 m', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'track-'));
  const f = path.join(dir, 'track.csv');
  fs.writeFileSync(f, 'time_utc,lat,lon,from\n'
    + '2026-01-01 00:00:00,51.500000,-0.120000,gps\n'
    + '2026-01-01 00:00:02,51.500000,-0.120000,gps\n'
    + '2026-01-01 00:00:04,51.500000,-0.120000,gps\n'
    + '2026-01-01 00:00:06,51.500000,-0.120000,gps\n');
  assert.equal(await trackCsv(f), 0);
  fs.appendFileSync(f, '2026-01-01 00:00:08,51.500100,-0.120000,gps\n');   // ~11 m north
  const m = await trackCsv(f);
  assert.ok(m > 10 && m < 12, String(m));
});
