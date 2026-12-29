import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIVE_MS, MAX_NODES, DIM, EMBER_N, SLOTS, sigilGlyph, power, stepPower, flickerOdds, flickerRoll, calmLevel,
  FINAL0, finalStep, ringRates, sparkPlan, emberPlan, coreNodes, coreOf, sealCountParam, sealOpacity,
} from './power.ts';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);

// The coordinator's ember PRNG shape (LCG), seeded, so plans are repeatable.
const lcg = (seed = 0x2545f491) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 8) / 0x1000000; };

test('consts', () => {
  assert.equal(LIVE_MS, 75_000);
  assert.equal(MAX_NODES, 12);
  assert.equal(DIM, 0.25);
  assert.equal(EMBER_N, 48);
});

test('power: 2/3 from live nodes, 1/3 from activity, clamped, matches the coordinator', () => {
  assert.equal(power(0, 0), 0);
  near(power(12, 0), 2 / 3);
  near(power(6, 0), 1 / 3);
  assert.equal(power(12, 1), 1);
  assert.equal(power(20, 1), 1);
  assert.equal(power(-3, NaN), 0);
  assert.equal(power(5, 2), power(5, 1));
  for (let n = 0; n <= 12; n++) for (const a of [0, 128, 255]) {
    const coord = Math.min(255, Math.floor(n * 170 / 12) + Math.floor(a * 85 / 255)) / 255;
    assert.ok(Math.abs(power(n, a / 255) - coord) < 2 / 255, `n ${n} a ${a}`);
  }
});

test('stepPower: eight steps', () => {
  assert.equal(stepPower(0), 0);
  assert.equal(stepPower(1 / 3), 0.375);
  assert.equal(stepPower(2 / 3), 0.625);
  assert.equal(stepPower(1), 1);
  const seen = new Set();
  for (let i = 0; i <= 1000; i++) seen.add(stepPower(i / 1000));
  assert.ok(seen.size <= 9, `${seen.size} distinct`);
});

test('flickerOdds: 0.86 at none live, 5% per missing node, 0 at twelve', () => {
  assert.equal(flickerOdds(0), 0.86);
  near(flickerOdds(1), 0.55);
  near(flickerOdds(11), 0.05);
  assert.equal(flickerOdds(12), 0);
  assert.equal(flickerOdds(13), 0);
});

test('flickerRoll: dim below the odds, span 60..199 ms', () => {
  assert.deepEqual(flickerRoll(1, 0.54, 0), { dim: true, ms: 60 });
  assert.deepEqual(flickerRoll(1, 0.55, 0.9999), { dim: false, ms: 199 });
  assert.equal(flickerRoll(0, 0.859, 0).dim, true);
  assert.equal(flickerRoll(0, 0.86, 0).dim, false);
  assert.equal(flickerRoll(12, 0, 0).dim, false);
  let dim = 0;
  for (let i = 0; i < 10_000; i++) {
    const r = flickerRoll(0, Math.random(), Math.random());
    if (r.dim) dim++;
    assert.ok(r.ms >= 60 && r.ms <= 199 && Number.isInteger(r.ms), `ms ${r.ms}`);
  }
  assert.ok(dim / 10_000 >= 0.78 && dim / 10_000 <= 0.95, `dim fraction ${dim / 10_000}`);
});

test('calmLevel: the steady level stands in for the flicker and still reads the count', () => {
  assert.equal(calmLevel(12), 1);
  near(calmLevel(0), 1 - 0.75 * 0.86);
  for (let n = 1; n <= 12; n++) assert.ok(calmLevel(n) > calmLevel(n - 1), `n ${n}`);
});

test('finalStep: final form at twelve live, held 5 s after a drop, re-armed by a new drop', () => {
  const t = 1000;
  let s = finalStep(FINAL0, 11, t);
  assert.equal(s.on, false);
  s = finalStep(s, 12, t + 100);
  assert.equal(s.on, true);
  s = finalStep(s, 11, t + 200);
  assert.deepEqual(s, { on: true, belowSince: t + 200 });
  s = finalStep(s, 11, t + 200 + 4999);
  assert.equal(s.on, true);
  s = finalStep(s, 11, t + 200 + 5000);
  assert.deepEqual(s, { on: false, belowSince: null });
  s = finalStep(s, 12, t + 6000);
  s = finalStep(s, 11, t + 6100);
  s = finalStep(s, 12, t + 9000);
  assert.deepEqual(s, { on: true, belowSince: null });
  s = finalStep(s, 11, t + 9100);
  s = finalStep(s, 11, t + 9100 + 4999);
  assert.equal(s.on, true);
});

test('SLOTS and sigilGlyph: the coordinator layout, mirrored pairs, all outside the ring, 12 distinct runes', () => {
  assert.equal(SLOTS.length, 12);
  assert.deepEqual(SLOTS[0], [-143, -63]);
  assert.deepEqual(SLOTS[1], [143, -63]);
  assert.deepEqual(SLOTS[8], [-112, 0]);
  assert.deepEqual(SLOTS[11], [100, 47]);
  for (let k = 1; k < 12; k += 2) assert.deepEqual(SLOTS[k], [-SLOTS[k - 1][0], SLOTS[k - 1][1]], `slot ${k}`);
  for (const [x, y] of SLOTS) assert.ok(Math.hypot(x, y) >= 80 + 11, `${x},${y}`);
  for (let k = 0; k < 7; k++) assert.equal(sigilGlyph(k), 2 * k);
  const glyphs = SLOTS.map((_, k) => sigilGlyph(k));
  assert.equal(new Set(glyphs).size, 12);
  for (const g of glyphs) assert.ok(g >= 0 && g <= 15);
});

test('ringRates: today without a core; 1x..5x with one; outer 3x more in final form', () => {
  assert.deepEqual(ringRates(false, 0.4, false), { outer: 180 / (180 - 0.4 * 90), inner: 240 / (240 - 0.4 * 120) });
  assert.deepEqual(ringRates(true, 0, false), { outer: 1, inner: 1 });
  assert.deepEqual(ringRates(true, 1, false), { outer: 5, inner: 5 });
  assert.deepEqual(ringRates(true, 1, true), { outer: 15, inner: 5 });
});

test('sparkPlan: up to 10 a second, shared round the live slots, spread over a second', () => {
  const full = sparkPlan(1, [0, 1, 2]);
  assert.equal(full.length, 10);
  assert.deepEqual(full.map((s) => s.slot), [0, 1, 2, 0, 1, 2, 0, 1, 2, 0]);
  const half = sparkPlan(0.5, [3]);
  assert.equal(half.length, 5);
  assert.ok(half.every((s) => s.slot === 3));
  assert.deepEqual(sparkPlan(1, []), []);
  assert.deepEqual(sparkPlan(0, [1]), []);
  for (const plan of [full, half]) {
    assert.equal(new Set(plan.map((s) => s.delayMs)).size, plan.length);
    for (const s of plan) assert.ok(s.delayMs > -1000 && s.delayMs <= 0, `delay ${s.delayMs}`);
  }
});

test('emberPlan: up to 48, about 1 in 4 big and slower, in the spawn box', () => {
  const rand = lcg();
  assert.equal(emberPlan(1, rand).length, 48);
  assert.equal(emberPlan(0.5, rand).length, 24);
  assert.equal(emberPlan(0, rand).length, 0);
  let big = 0, all = 0;
  for (let i = 0; i < 100; i++) for (const e of emberPlan(1, rand)) {
    all++;
    if (e.size > 1) { big++; assert.equal(e.lifeMs, 3000); assert.equal(e.rise, 21); assert.ok(e.size === 2 || e.size === 3); }
    else { assert.equal(e.size, 1); assert.equal(e.lifeMs, 2000); assert.equal(e.rise, 24); }
    assert.ok(e.x >= -60 && e.x <= 60, `x ${e.x}`);
    assert.ok(e.y >= 25 && e.y <= 45, `y ${e.y}`);
    assert.ok(e.delayMs > -e.lifeMs && e.delayMs <= 0, `delay ${e.delayMs}`);
  }
  assert.ok(big / all >= 0.2 && big / all <= 0.3, `big share ${big / all}`);
});

test('coreNodes: sorted by id, at most twelve, live if heard within 75 s', () => {
  assert.deepEqual(coreNodes(undefined, 0), []);
  const now = 1_000_000;
  const cn = {};
  for (let i = 14; i >= 1; i--) { const id = `n${String(i).padStart(2, '0')}`; cn[id] = { id, rx: i * 10, lastAt: now - 1000 * i }; }
  const nodes = coreNodes(cn, now);
  assert.equal(nodes.length, 12);
  assert.deepEqual(nodes.map((n) => n.key), Array.from({ length: 12 }, (_, i) => `n${String(i + 1).padStart(2, '0')}`));
  assert.deepEqual(nodes[0], { key: 'n01', live: true, flareAt: now - 1000, rx: 10 });
  const edge = coreNodes({ a: { id: 'a', rx: 1, lastAt: now - 74_999 }, b: { id: 'b', rx: 2, lastAt: now - 75_000 } }, now);
  assert.deepEqual(edge.map((n) => n.live), [true, false]);
  assert.deepEqual(edge.map((n) => [n.flareAt, n.rx]), [[now - 74_999, 1], [now - 75_000, 2]]);
});

test('coreOf: the connected UMBRAVOX core with the lowest address, or null', () => {
  const now = 100_000;
  const cnodes = { x: { id: 'x', rx: 3, lastAt: now - 10 }, y: { id: 'y', rx: 4, lastAt: now - 80_000 } };
  const core = { address: 'B', status: 'connected', name: 'Sigil', cluster: { role: 'core' }, info: { fw: 'umbravox/1.4' }, cnodes };
  assert.equal(coreOf([], now), null);
  const got = coreOf([core], now);
  assert.equal(got.board, core);
  assert.deepEqual(got.nodes.map((n) => n.key), ['x', 'y']);
  assert.equal(got.liveN, 1);
  assert.equal(coreOf([{ ...core, status: 'lost' }], now), null);
  assert.equal(coreOf([{ ...core, cluster: { role: 'node' } }], now), null);
  assert.equal(coreOf([{ ...core, info: { fw: 'sigil/2' }, name: 'RUNE-1' }], now), null);
  const byName = { address: 'C', status: 'connected', name: 'UMBRAVOX-7C2A', cluster: { role: 'core' } };
  assert.equal(coreOf([byName], now).board, byName);
  assert.equal(coreOf([{ ...core, kind: 'biscuit' }], now), null);
  const lower = { ...core, address: 'A' };
  assert.equal(coreOf([core, lower], now).board, lower);
  const bare = coreOf([{ ...core, cnodes: undefined }], now);
  assert.deepEqual([bare.nodes, bare.liveN], [[], 0]);
});

test('sealCountParam: ?seal=N for the sampler, 0..12, default 6', () => {
  assert.equal(sealCountParam('?rites=1&seal=12'), 12);
  assert.equal(sealCountParam('?seal=13'), 12);
  assert.equal(sealCountParam('?seal=-1'), 0);
  assert.equal(sealCountParam('?rites=1'), 6);
  assert.equal(sealCountParam('?seal=x'), 6);
});

test('coreNodes: a node behind a coordinator takes its share of what the coordinator delivered', () => {
  const now = 100000;
  const cnodes = { A: { id: 'A', rx: 50, lastAt: now }, B: { id: 'B', rx: 0, lastAt: now, via: 'C0' }, D: { id: 'D', rx: 0, lastAt: now, via: 'C0' }, E: { id: 'E', rx: 0, lastAt: now, via: 'GONE' } };
  const ccoords = { C0: { id: 'C0', nodes: 4, rx: 1000, lastAt: now } };
  const n = Object.fromEntries(coreNodes(cnodes, now, ccoords).map((x) => [x.key, x.rx]));
  assert.deepEqual(n, { A: 50, B: 250, D: 250, E: 0 });   // the coordinator's own count (4), not how many are listed
  // No coordinator map (older firmware): unchanged.
  assert.deepEqual(coreNodes(cnodes, now).map((x) => x.rx), [50, 0, 0, 0]);
  // A coordinator with no nodes yet does not divide by zero.
  assert.equal(coreNodes({ B: { id: 'B', rx: 0, lastAt: now, via: 'C0' } }, now, { C0: { id: 'C0', nodes: 0, rx: 9, lastAt: now } })[0].rx, 9);
});

test('coreOf passes the core\'s coordinators to coreNodes', () => {
  const now = 100000;
  const b = { address: 'x', status: 'connected', kind: 'sigil', info: { fw: 'umbravox/2' }, cluster: { role: 'core' },
    cnodes: { B: { id: 'B', rx: 0, lastAt: now, via: 'C0' } }, ccoords: { C0: { id: 'C0', nodes: 1, rx: 30, lastAt: now } } };
  assert.equal(coreOf([b], now).nodes[0].rx, 30);
});

test('sealOpacity: faint behind most pages, stronger behind the drive pages', () => {
  assert.equal(sealOpacity(0, false), 0.16);
  assert.equal(sealOpacity(1, false), 0.28);
  assert.equal(sealOpacity(0, true), 0.6);
  assert.ok(Math.abs(sealOpacity(1, true) - 0.9) < 1e-9);
  assert.ok(Math.abs(sealOpacity(5, true) - 0.9) < 1e-9);    // heat past full does not overshoot
  assert.equal(sealOpacity(-1, false), 0.16);
});
