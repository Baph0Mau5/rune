// node --test app/src/rites/events.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRiteWatch, enqueue, GRACE_MS, QUIET_MS } from './events.ts';

const board = (nodes = {}, more = {}) => ({ name: 'UMBRAVOX-7C2A', connected: true, run: false, nodes, ...more });
const titles = (evs) => evs.map((e) => e.title);

test('the numbers the spec sets', () => {
  assert.equal(GRACE_MS, 10_000);
  assert.equal(QUIET_MS, 60_000);
});

test('a node joining an attuned core is one rite', () => {
  const w = createRiteWatch();
  w.step({ a: board() }, 0);
  assert.deepEqual(titles(w.step({ a: board() }, 11_000)), []);
  const ev = w.step({ a: board({ '3': 11_500 }) }, 12_000);
  assert.deepEqual(titles(ev), ['NODE 3 JOINED']);
  assert.equal(ev[0].detail, 'UMBRAVOX-7C2A');
  assert.equal(ev[0].tone, 'identity');
  assert.deepEqual(titles(w.step({ a: board({ '3': 12_500 }) }, 13_000)), []);
});

test('eight nodes on connect roll into one rite when the grace ends', () => {
  const w = createRiteWatch();
  const eight = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [String(i + 1), 500]));
  assert.deepEqual(titles(w.step({ a: board(eight) }, 1_000)), []);
  assert.deepEqual(titles(w.step({ a: board(eight) }, 9_000)), []);
  assert.deepEqual(titles(w.step({ a: board(eight) }, 11_000)), ['8 NODES ATTUNED']);
  assert.deepEqual(titles(w.step({ a: board(eight) }, 12_000)), []);
});

test('one node in the grace is named, not counted', () => {
  const w = createRiteWatch();
  w.step({ a: board({ '5': 500 }) }, 1_000);
  assert.deepEqual(titles(w.step({ a: board({ '5': 10_500 }) }, 11_000)), ['NODE 5 JOINED']);
});

test('a reconnect starts a new grace (no rite per node)', () => {
  const w = createRiteWatch();
  const two = { '1': 500, '2': 500 };
  w.step({ a: board(two) }, 1_000);
  w.step({ a: board(two) }, 11_500);
  w.step({ a: board(two, { connected: false }) }, 20_000);
  assert.deepEqual(titles(w.step({ a: board({ '1': 20_500, '2': 20_500 }) }, 21_000)), []);
  assert.deepEqual(titles(w.step({ a: board({ '1': 30_500, '2': 30_500 }) }, 31_500)), ['2 NODES ATTUNED']);
});

test('a node silent past 60 s goes quiet once, and is welcomed back', () => {
  const w = createRiteWatch();
  w.step({ a: board({ '4': 500 }) }, 1_000);
  w.step({ a: board({ '4': 10_000 }) }, 11_000);
  assert.deepEqual(titles(w.step({ a: board({ '4': 10_000 }) }, 70_000)), []);
  const q = w.step({ a: board({ '4': 10_000 }) }, 71_000);
  assert.deepEqual(titles(q), ['NODE 4 WENT QUIET']);
  assert.equal(q[0].tone, 'alert');
  assert.deepEqual(titles(w.step({ a: board({ '4': 10_000 }) }, 90_000)), []);
  assert.deepEqual(titles(w.step({ a: board({ '4': 95_000 }) }, 95_500)), ['NODE 4 RETURNED']);
});

test('the drive beginning and ending are rites; the first look at a board is not', () => {
  const w = createRiteWatch();
  assert.deepEqual(titles(w.step({ a: board({}, { run: true }) }, 1_000)), []);
  assert.deepEqual(titles(w.step({ a: board({}, { run: false }) }, 2_000)), ['DRIVE ENDED']);
  assert.deepEqual(titles(w.step({ a: board({}, { run: true }) }, 3_000)), ['DRIVE BEGUN']);
});

test('a disconnected board raises nothing', () => {
  const w = createRiteWatch();
  assert.deepEqual(titles(w.step({ a: board({ '1': 0 }, { connected: false, run: true }) }, 1_000)), []);
  assert.deepEqual(titles(w.step({ a: board({ '1': 0, '2': 0 }, { connected: false, run: false }) }, 80_000)), []);
});

test('the waiting line keeps the newest three', () => {
  const e = (n) => ({ key: String(n), title: String(n), tone: 'identity' });
  let q = [];
  q = enqueue(q, [e(1), e(2)]);
  q = enqueue(q, [e(3), e(4), e(5)]);
  assert.deepEqual(q.map((x) => x.key), ['3', '4', '5']);
});

test('a reconnect with stale nodes: only the fresh ones are attuned, and nothing goes quiet in the same breath', () => {
  const w = createRiteWatch();
  const nodes = { 1: 95_000, 2: 95_000, 3: 95_000, 4: 95_000, 5: 95_000, 6: 95_000, 7: 10_000, 8: 10_000 };
  w.step({ a: board(nodes) }, 95_500);
  assert.deepEqual(titles(w.step({ a: board(nodes) }, 105_600)), ['6 NODES ATTUNED']);
  assert.deepEqual(titles(w.step({ a: board(nodes) }, 106_600)), []);
});

test('a node first heard after the grace (stale at connect) joins, it does not "return"', () => {
  const w = createRiteWatch();
  w.step({ a: board({ 9: 1_000 }) }, 100_000);
  assert.deepEqual(titles(w.step({ a: board({ 9: 1_000 }) }, 110_000)), []);
  assert.deepEqual(titles(w.step({ a: board({ 9: 115_000 }) }, 115_500)), ['NODE 9 JOINED']);
});
