// What the RTL-SDR is used for: Sub-GHz (rtl_433, capture.js) or ADS-B (dump1090, adsb.js).
// One dongle cannot tune both at once, so it has one job at a time. Starting either one from its
// page takes the dongle (the other stops), and "Start everything" follows the saved choice.
// A HackRF (the PortaPack in HackRF mode) is not affected: it only ever does ADS-B here.
const fs = require('fs');
const path = require('path');

let file = null;
let role = 'adsb';                   // what Rune did before this choice existed
const listeners = new Set();

function load(userData) {
  file = path.join(userData, 'sdr-role.json');
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (j.role === 'subghz' || j.role === 'adsb') role = j.role; } catch { /* first run */ }
}
const get = () => role;
function set(r) {
  if (r !== 'subghz' && r !== 'adsb') throw new Error('bad SDR role');
  if (r === role) return role;
  role = r;
  if (file) try { fs.writeFileSync(file, JSON.stringify({ role })); } catch { /* kept for this session */ }
  for (const l of listeners) { try { l(role); } catch { /* a listener's own problem */ } }
  return role;
}
const onChange = (cb) => { listeners.add(cb); return () => listeners.delete(cb); };

// SIGINT > Spectrum borrows the RTL-SDR for its waterfall and tuner, whatever the role: rtl_433 and
// dump1090 let go of it while borrowed and pick it up again (if they were running) when it is handed
// back. Not saved: a restart of Rune hands it back.
let borrowedNow = false;
const borrowListeners = new Set();
const borrowed = () => borrowedNow;
function borrow(on) {
  if (!!on === borrowedNow) return;
  borrowedNow = !!on;
  for (const l of borrowListeners) { try { l(borrowedNow); } catch { /* a listener's own problem */ } }
}
const onBorrow = (cb) => { borrowListeners.add(cb); return () => borrowListeners.delete(cb); };

module.exports = { load, get, set, onChange, borrow, borrowed, onBorrow };
