import test from 'node:test';
import assert from 'node:assert/strict';
import { heatStep, heatTarget, heatTick, RISE_MS, FALL_MS } from './heat.ts';

test('heatTarget: data per minute to 0..1, full at the given rate, square-root curve', () => {
  assert.equal(heatTarget(0, 120), 0);
  assert.equal(heatTarget(30, 120), 0.5);
  assert.equal(heatTarget(120, 120), 1);
  assert.equal(heatTarget(500, 120), 1);
  assert.equal(heatTarget(NaN, 120), 0);
});

test('heatStep: heat builds toward the target, more and more, never past it', () => {
  let h = 0; const seen = [];
  for (let i = 0; i < 5; i++) { h = heatStep(h, 1, 1000); seen.push(h); }
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] > seen[i - 1]);
  assert.ok(seen.at(-1) < 1);
  assert.ok(Math.abs(heatStep(0, 1, RISE_MS) - (1 - Math.exp(-1))) < 1e-9);
});

test('heatStep: it cools slower than it heats', () => {
  const up = heatStep(0, 1, 1000), down = 1 - heatStep(1, 0, 1000);
  assert.ok(up > down);
  assert.ok(Math.abs(heatStep(1, 0, FALL_MS) - Math.exp(-1)) < 1e-9);
});

test('heatStep: a long gap (or a bad clock) stays in 0..1', () => {
  assert.equal(heatStep(0.5, 0, 1e9), 0);
  assert.equal(heatStep(0.5, 1, -5), 0.5);
  assert.equal(heatStep(NaN, 1, 1000) >= 0, true);
});

test('heatTick: a stated rate sets the target', () => {
  const { heats } = heatTick({}, {}, [{ key: 'a', perMin: 120 }], 1000, 120);
  assert.equal(heats.a, heatStep(0, 1, 1000));
});

test('heatTick: a running count becomes a rate (reports since the last tick)', () => {
  const one = heatTick({}, {}, [{ key: 'n', count: 10 }], 1000, 60);
  assert.equal(one.heats.n, 0); // no previous count yet: nothing to compare
  const two = heatTick(one.heats, one.marks, [{ key: 'n', count: 11 }], 1000, 60); // 1 a second = 60 a minute
  assert.equal(two.heats.n, heatStep(0, 1, 1000));
});

test('heatTick: a last-heard time counts as data when it moves', () => {
  const one = heatTick({}, {}, [{ key: 'd', mark: 5 }], 1000, 60);
  const moved = heatTick(one.heats, one.marks, [{ key: 'd', mark: 6 }], 1000, 60);
  const still = heatTick(one.heats, one.marks, [{ key: 'd', mark: 5 }], 1000, 60);
  assert.ok(moved.heats.d > 0);
  assert.equal(still.heats.d, 0);
});

test('heatTick: a device that left is forgotten', () => {
  const { heats, marks } = heatTick({ gone: 0.8 }, { gone: 3 }, [], 1000, 60);
  assert.deepEqual([heats, marks], [{}, {}]);
});

test('heatTick: redraws closer than a second apart change nothing (a count moving by one in 50 ms is not a flood)', () => {
  const one = heatTick({}, {}, [{ key: 'n', count: 10 }], 1000, 60);
  const soon = heatTick(one.heats, one.marks, [{ key: 'n', count: 10 }], 50, 60);
  assert.equal(soon.advanced, false);
  assert.deepEqual([soon.heats, soon.marks], [one.heats, one.marks]);
  assert.equal(heatTick(one.heats, one.marks, [{ key: 'n', count: 11 }], 1000, 60).advanced, true);
});
