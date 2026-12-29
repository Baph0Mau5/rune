import test from 'node:test';
import assert from 'node:assert/strict';
import lf from './linkfail.js';

const ABORT = 'le-connection-abort-by-local';
const SERVICES = "Timed out waiting for the board's services.";

test('two fast aborts on a paired board mean it forgot the pairing', () => {
  let t = lf.fresh();
  let r = lf.noteFailure(t, { ms: 400, msg: ABORT, paired: true });
  assert.equal(r.lostBond, false);
  r = lf.noteFailure(r.track, { ms: 350, msg: ABORT, paired: true });
  assert.equal(r.lostBond, true);
});

test('a slow abort (BlueZ gave up after its 20 s connect timeout) is a board that is away, and resets the count', () => {
  let r = lf.noteFailure(lf.fresh(), { ms: 400, msg: ABORT, paired: true });
  r = lf.noteFailure(r.track, { ms: 20000, msg: ABORT, paired: true });
  assert.equal(r.lostBond, false);
  r = lf.noteFailure(r.track, { ms: 400, msg: ABORT, paired: true });
  assert.equal(r.lostBond, false);
});

test('a services timeout between fast aborts neither counts nor resets', () => {
  let r = lf.noteFailure(lf.fresh(), { ms: 400, msg: ABORT, paired: true });
  r = lf.noteFailure(r.track, { ms: 20000, msg: SERVICES, paired: true });
  assert.equal(r.lostBond, false);
  r = lf.noteFailure(r.track, { ms: 400, msg: ABORT, paired: true });
  assert.equal(r.lostBond, true);
});

test('fast aborts on a board that is not paired are not a lost pairing', () => {
  let r = lf.noteFailure(lf.fresh(), { ms: 400, msg: ABORT, paired: false });
  r = lf.noteFailure(r.track, { ms: 400, msg: ABORT, paired: false });
  assert.equal(r.lostBond, false);
});

test('a link that comes up clears the count', () => {
  let r = lf.noteFailure(lf.fresh(), { ms: 400, msg: ABORT, paired: true });
  r = lf.noteFailure(lf.noteSuccess(r.track), { ms: 400, msg: ABORT, paired: true });
  assert.equal(r.lostBond, false);
});

test('a stuck link is dropped after an abort or a services timeout, not after other errors', () => {
  assert.equal(lf.dropStuckLink(ABORT), true);
  assert.equal(lf.dropStuckLink(SERVICES), true);
  assert.equal(lf.dropStuckLink('page-timeout'), false);
  assert.equal(lf.dropStuckLink('Board not found. Scan again with the board switched on and near.'), false);
});

test('the lost-pairing message tells the person how to pair again', () => {
  assert.match(lf.LOST_BOND, /forgotten its pairing/);
  assert.match(lf.LOST_BOND, /Forget/);
  assert.match(lf.LOST_BOND, /BOOT/);
});
