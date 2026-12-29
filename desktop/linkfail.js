// Why a board link keeps failing, for ble.js. BlueZ 5.72 gives no reason, so it goes by timing:
// a board that is off or away fails only after BlueZ's 20 s LE connect timeout, while a board that
// has forgotten its pairing (a 5 s BOOT hold on an UMBRAVOX core, or a reflash) answers, refuses
// the old key ("PIN or Key Missing") and drops the link within a second. BlueZ reports both as
// le-connection-abort-by-local, and the dropped link can leave Device1.Connected stuck at true
// with no services, which the next try would wait on forever: that link is dropped first.
const FAST_MS = 5000;
const LOST_AFTER = 2;
const ABORT = /abort-by-local/i;
const SERVICES = /Timed out waiting for the board's services/i;

const LOST_BOND = 'This board has forgotten its pairing with this computer, so it refuses the link. '
  + 'Forget it on War Rig > Rune Link, then pair again: short-press BOOT on an UMBRAVOX core first '
  + '(its LED blinks fast), or restart a Sigil board and pair within 2 minutes.';

const fresh = () => ({ fast: 0 });
const noteSuccess = () => fresh();

/** One failed try: `ms` from the start of the connect, BlueZ's message, whether BlueZ has the board paired. */
function noteFailure(track, { ms, msg, paired }) {
  let fast = track.fast;
  if (ABORT.test(msg)) fast = paired && ms < FAST_MS ? fast + 1 : 0;
  // A services timeout (a stuck link from the try before) neither counts nor resets.
  return { track: { fast }, lostBond: fast >= LOST_AFTER };
}

/** Drop the link before the next try: an abort or a services timeout can leave BlueZ's link stuck. */
const dropStuckLink = (msg) => ABORT.test(msg) || SERVICES.test(msg);

module.exports = { fresh, noteSuccess, noteFailure, dropStuckLink, LOST_BOND, FAST_MS };
