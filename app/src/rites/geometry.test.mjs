// node --test app/src/rites/geometry.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RUNES, runeCells, heptagram, starPath, sigilAngle, activityOf, bssidKey, bssidAngle, rssiRadius, bandOf, spectrum } from './geometry.ts';

test('16 runes, each 5 rows of 5 bits', () => {
  assert.equal(RUNES.length, 16);
  for (const r of RUNES) { assert.equal(r.length, 5); for (const row of r) assert.ok(row >= 0 && row < 32); }
});

test('runeCells wraps and reads bit 4 as the left column', () => {
  assert.deepEqual(runeCells(16), runeCells(0));
  assert.deepEqual(runeCells(-1), runeCells(15));
  // rune 0 (eye) row 0 is 0b00100: only the middle column
  assert.deepEqual(runeCells(0).filter(([, y]) => y === 0), [[2, 0]]);
});

test('heptagram is a {7/3} star: 7 vertices, first one north', () => {
  const d = heptagram(100, 50, 60);
  const pts = [...d.matchAll(/[ML]\s*(-?[\d.]+)[ ,](-?[\d.]+)/g)].map((m) => [+m[1], +m[2]]);
  assert.equal(pts.length, 7);
  assert.deepEqual(pts[0].map((v) => Math.round(v)), [50, -40]);
  assert.match(d, /Z\s*$/);
  // every vertex is on the circle
  for (const [x, y] of pts) assert.ok(Math.abs(Math.hypot(x - 50, y - 60) - 100) < 0.01);
});

test('a BSSID lands at the same angle whatever its spelling', () => {
  assert.equal(bssidKey('AA:BB:CC:00:11:22'), 'aabbcc001122');
  assert.equal(bssidAngle('AA:BB:CC:00:11:22', 7), bssidAngle('aa-bb-cc-00-11-22', 7));
  const a = bssidAngle('AA:BB:CC:00:11:22', 7);
  assert.ok(a >= 0 && a < 360);
  assert.notEqual(bssidAngle('AA:BB:CC:00:11:22', 8), a);
});

test('rssiRadius: -90 at the outer ring, -30 near the centre, clamped', () => {
  assert.equal(rssiRadius(-90, 100), 100);
  assert.equal(rssiRadius(-120, 100), 100);
  assert.equal(rssiRadius(-30, 100), 15);
  assert.equal(rssiRadius(-10, 100), 15);
  assert.ok(Math.abs(rssiRadius(-60, 100) - 57.5) < 1e-9);
});

test('bandOf and spectrum bin channels, ignoring the unknown', () => {
  assert.equal(bandOf(1), '2.4'); assert.equal(bandOf(14), '2.4'); assert.equal(bandOf(36), '5');
  assert.equal(bandOf(0), null); assert.equal(bandOf(200), null); assert.equal(bandOf(NaN), null);
  const s = spectrum([{ ch: 1 }, { ch: 1 }, { ch: 13 }, { ch: 36 }, { ch: 0 }, { ch: 200 }, { ch: 14 }, { ch: 165 }, { ch: 36 }]);
  assert.equal(s.g24.length, 13);
  assert.equal(s.g24[0], 2); assert.equal(s.g24[12], 1);
  assert.equal(s.g24.reduce((a, b) => a + b, 0), 3);
  assert.deepEqual(s.g5, [{ ch: 36, n: 2 }, { ch: 165, n: 1 }]);
});

const verts = (d) => [...d.matchAll(/[ML]\s*(-?[\d.]+)[ ,](-?[\d.]+)/g)].map((m) => [+m[1], +m[2]]);
const pointIndex = ([x, y]) => Math.round((((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360) / (360 / 7)) % 7;

test('starPath draws {7/2} and {7/3}: seven points, visited in their order', () => {
  const two = verts(starPath(100, 0, 0, 2)), three = verts(starPath(100, 0, 0, 3));
  assert.deepEqual(two.map(pointIndex), [0, 2, 4, 6, 1, 3, 5]);
  assert.deepEqual(three.map(pointIndex), [0, 3, 6, 2, 5, 1, 4]);
  assert.equal(starPath(100, 50, 60, 3), heptagram(100, 50, 60));
});

test('sigilAngle: the node sigils sit at the heptagram points', () => {
  assert.equal(sigilAngle(0), 0);
  assert.ok(Math.abs(sigilAngle(1) - 360 / 7) < 1e-9);
  assert.equal(new Set(Array.from({ length: 7 }, (_, k) => sigilAngle(k))).size, 7);
});

test('activityOf: rows per minute to 0..1, full at 400', () => {
  assert.equal(activityOf(0), 0);
  assert.equal(activityOf(100), 0.5);
  assert.equal(activityOf(400), 1);
  assert.equal(activityOf(900), 1);
  assert.equal(activityOf(NaN), 0);
  assert.equal(activityOf(-5), 0);
});
