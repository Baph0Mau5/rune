// Rune Link (main process): board links through the Rune Link USB dongle (sigil-sense/firmware/rune-link)
// instead of this computer's Bluetooth, so its adapters stay free for wardrive scanning.
//
// The dongle is a plain BLE relay over USB serial ("@L {json}" lines): it scans, holds the links,
// pairs and relays GATT. Everything that knows about Sigil boards, Biscuits and Flippers is here,
// mirroring ble.js, and the page sees the same 'boards' / 'state' / 'line' / 'passkey' events.
// serial.js finds the dongle (an Espressif USB port that answers in @L lines) and attaches it here.
//
// Several dongles can be plugged in at once (e.g. a T-Dongle C5 and a T-Dongle S3): each holds up
// to its own "max" links. A board stays on the dongle it last linked through (each dongle keeps its
// own bonds, so moving a Sigil board means pairing it again); a new board goes to the dongle with
// the most free slots. If a dongle is unplugged, its boards move to another one when there is room.
const fs = require('fs');
const path = require('path');
const { nodeLog } = require('./nodelog');
const gl = require('./ghostlink');

const SVC = '53494749-4c53-454e-5345-000000000000';
const CMD = '53494749-4c53-454e-5345-000000000001';
const EVT = '53494749-4c53-454e-5345-000000000002';
const OTA = '53494749-4c53-454e-5345-000000000003';   // firmware update chunks (sigil-sense ota.c)
const B_SVC = '4fafc201-1fb5-459e-8fcc-c5c9c331914b';
const B_CMD = 'beb5483e-36e1-4688-b7f5-ea07361b26a8';
const B_RSP = 'beb5483e-36e1-4688-b7f5-ea07361b26a9';
const B_STATUS = 'beb5483e-36e1-4688-b7f5-ea07361b26aa';
const F_SVC = '8fe5b3d5-2e7f-4a98-2a48-7acc60fe0000';
const F_RX = '19ed82ae-ed21-4c9d-4145-228e62fe0000';
const F_TX = '19ed82ae-ed21-4c9d-4145-228e61fe0000';
const DIS_MODEL = '00002a24-0000-1000-8000-00805f9b34fb';
const DIS_FW = '00002a26-0000-1000-8000-00805f9b34fb';
const DIS_SW = '00002a28-0000-1000-8000-00805f9b34fb';
const DIS_MFR = '00002a29-0000-1000-8000-00805f9b34fb';
const isFlipperAd = (u) => u.includes(F_SVC) || u.some((x) => /^0000308[0-9a-f]-0000-1000-8000-00805f9b34fb$/.test(x));
const ADV_KEEP_MS = 60000;
const WINDOW_CLOSED = 'This board refused the pairing: it only accepts new pairings in the first 2 minutes after it powers on. Restart it, then pair again within 2 minutes.';

function isoLocal(d = new Date()) {
  const p = (n) => String(Math.abs(n)).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${off >= 0 ? '+' : '-'}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`;
}

let send = () => {}, prefsFile = null, remembered = () => [], onAttach = () => {}, onDetach = () => {};
const dongles = new Map(); // port address -> { port: { address, write(line) } from serial.js, hello, ping }
let nextId = 1, scanOn = false, scanStop = null, firstReadyAt = 0;
const HOME_WAIT_MS = 10000; // after the first dongle answers, how long a board waits for its own dongle to answer too
const adverts = new Map(); // address -> { name, rssi, uuids, at, seen, by: Set of dongle port addresses that heard it }
const links = new Map();   // address -> { d (dongle port address), want, state, kind, chars:Set, buf, poll, heard, svcs }
const waiting = new Map(); // id -> { resolve, reject, timer, d }
let passkeyFor = null;

// runelink.json: address types (public/random) for boards seen through a dongle, needed to
// reconnect them, "home": the dongle (by its MAC) each board last linked through, and "pin": boards
// assigned to one dongle by hand (Auto when absent).
function readPrefs() { try { const j = JSON.parse(fs.readFileSync(prefsFile, 'utf8')); return { types: j.types || {}, home: j.home || {}, pin: j.pin || {} }; } catch { return { types: {}, home: {}, pin: {} }; } }
function writePrefs(pr) { try { fs.mkdirSync(path.dirname(prefsFile), { recursive: true }); fs.writeFileSync(prefsFile, JSON.stringify(pr)); } catch { /* best effort */ } }
const readTypes = () => readPrefs().types;
function saveType(a, t) {
  if (!prefsFile) return;
  const pr = readPrefs();
  if (pr.types[a] === t) return;
  pr.types[a] = t; writePrefs(pr);
}
function saveHome(a, d) {
  const dg = dongles.get(d);
  if (!prefsFile || !dg || !dg.hello || !dg.hello.mac) return;
  const pr = readPrefs();
  if (pr.home[a] === dg.hello.mac) return;
  pr.home[a] = dg.hello.mac; writePrefs(pr);
}

const ready = () => [...dongles.entries()].filter(([, dg]) => dg.hello);
const outTo = (d, obj) => { const dg = dongles.get(d); if (dg) dg.port.write(JSON.stringify(obj)); };
const outAll = (obj) => { for (const [d] of dongles) outTo(d, obj); };
const used = (d) => [...links.values()].filter((l) => l.want && l.d === d).length;
const maxOf = (dg) => (dg.hello && dg.hello.max) || 6;
const tailOf = (mac) => String(mac || '').replace(/:/g, '').slice(-4).toUpperCase();
const portOfMac = (mac) => { const r = ready().find(([, dg]) => dg.hello.mac === mac); return r ? r[0] : null; };
const pinWait = new Set();   // boards waiting for the dongle they are assigned to
const nameOfDongle = (d) => { const dg = dongles.get(d); return dg && dg.hello ? `${dg.hello.board || 'Rune Link'} ${String(dg.hello.mac || '').replace(/:/g, '').slice(-4)}` : 'Rune Link'; };
// Which dongle a board should link through: its home dongle if that one is here and has room,
// otherwise the one with the most free slots (null when every dongle is full).
function pick(address, except) {
  const home = readPrefs().home[address];
  const free = ready().filter(([d, dg]) => d !== except && used(d) < maxOf(dg));
  const h = free.find(([, dg]) => dg.hello.mac === home);
  if (h) return h[0];
  free.sort((x, y) => (maxOf(y[1]) - used(y[0])) - (maxOf(x[1]) - used(x[0])));
  return free.length ? free[0][0] : null;
}
function request(d, obj, ms = 15000) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error('Rune Link did not answer.')); }, ms);
    waiting.set(id, { resolve, reject, timer, d });
    outTo(d, { ...obj, id });
  });
}
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
// The Link runs one write/subscribe per board at a time: queue them per board.
function queued(address, obj, ms) {
  const l = links.get(address);
  if (!l) return Promise.reject(new Error('Board not connected.'));
  const run = l.q.then(() => request(l.d, obj, ms));
  l.q = run.catch(() => {});
  return run;
}

function kindOf(address, svcs) {
  const ad = adverts.get(address) || {};
  const u = [...(ad.uuids || []), ...(svcs || [])];
  const name = ad.name || '';
  if (/^(Sigil|Scope)-/.test(name) || u.includes(SVC)) return 'sigil';
  if (u.includes(B_SVC) || name === 'Biscuit') return 'biscuit';
  if (gl.isAd(u, name)) return 'biscuit'; // GhostLink, through the Biscuit path (ghostlink.js)
  if (isFlipperAd(u)) return 'flipper';
  return 'sigil';
}
const chars = (k) => (k === 'biscuit' ? { cmd: B_CMD, evt: B_RSP } : k === 'flipper' ? { cmd: F_RX, evt: F_TX } : { cmd: CMD, evt: EVT });
const charsOf = (l) => (l.ghost ? { cmd: gl.RX, evt: gl.TX } : chars(l.kind));

function setState(address, state, extra = {}) {
  const l = links.get(address);
  if (l) l.state = state;
  send({ type: 'state', address, state, via: 'rune-link', ...(l && l.noApp && state !== 'connected' ? { hint: NOAPP } : {}), ...extra });
  infoSoon();
}

// Boards that do not answer: the dongle retries a saved board on its own (about once a minute),
// forever. After REST_AFTER failed tries in a row Rune takes the board off the dongle and asks again
// later, waiting longer each time (1, 2, 4, then every 5 minutes). Any good connect starts over.
// A Flipper counts only while its Sigil app answers: with the app closed its stock Bluetooth still
// takes the link, so Rune would hold a Flipper that bridges nothing (and park the board on its
// header, which then had no link at all: drives of 2026-12-16 and -17). It is let go and checked
// every 2 minutes instead, and the page sees it as connected only once the app has answered.
const REST_AFTER = 3, REST_MAX = 5 * 60 * 1000, NOAPP_MS = 2 * 60 * 1000, NOAPP_WAIT = 6000;
const NOAPP = 'The Flipper is in range, but its Sigil app is not running, so Rune leaves it alone and checks again every 2 minutes. Open Apps > GPIO > Sigil on the Flipper to use it.';
function rest(address, l, ms) {
  l.resting = true; clearTimeout(l.restTimer); clearInterval(l.poll); l.poll = null;
  console.warn(`[rune-link] ${address} ${l.noApp ? 'Flipper without its Sigil app' : `no answer ${l.fails} times`}: trying again in ${Math.round(ms / 1000)} s`);
  outTo(l.d, { c: 'disconnect', a: address, forget: false });
  setState(address, 'waiting');
  l.restTimer = setTimeout(() => {
    if (links.get(address) !== l || !l.want) return;   // disconnected, forgotten or reconnected meanwhile
    l.resting = false; l.heard = false;
    const ad = adverts.get(address);
    outTo(l.d, { c: 'connect', a: address, at: ad ? ad.at : readTypes()[address] ?? 0, n: ad && ad.name ? ad.name : undefined });
  }, ms);
}
/** A Flipper that has subscribed: connected for the page only once its Sigil app answers. */
function checkFlipperApp(address, l) {
  setTimeout(() => {
    if (links.get(address) !== l || l.resting || l.state !== 'connected' || l.heard) return;
    if (l.pairing) { checkFlipperApp(address, l); return; }   // the code is still being typed
    l.noApp = true;
    rest(address, l, NOAPP_MS);
  }, NOAPP_WAIT);
}
// The page's Rune Link panel lists each dongle's boards: resend the summary when links change
// (coalesced, a burst of state changes sends it once).
let infoTimer = null;
function infoSoon() { if (!infoTimer) infoTimer = setTimeout(() => { infoTimer = null; send({ type: 'runelink', link: info() }); }, 300); }
// A status line for the page without changing the state (errors, hints).
const note = (address, error) => { const l = links.get(address); send({ type: 'state', address, state: l ? l.state : 'off', via: 'rune-link', error }); };

function listBoards() {
  const now = Date.now(), outl = [];
  for (const [address, a] of adverts) {
    if (now - a.seen > ADV_KEEP_MS && !links.has(address)) continue;
    const sigil = /^(Sigil|Scope)-/.test(a.name || '') || a.uuids.includes(SVC);
    const biscuit = !sigil && (a.uuids.includes(B_SVC) || a.name === 'Biscuit');
    const ghost = !sigil && !biscuit && gl.isAd(a.uuids, a.name);
    const flipper = !sigil && !biscuit && !ghost && isFlipperAd(a.uuids);
    if (!sigil && !biscuit && !ghost && !flipper && !links.has(address)) continue;
    const kind = sigil ? 'sigil' : biscuit || ghost ? 'biscuit' : flipper ? 'flipper' : (links.get(address) || {}).kind || 'sigil';
    outl.push({ address, kind, ...(ghost ? { flavor: 'ghostlink', maker: gl.maker(a.name) } : {}),
      name: ghost ? a.name || `GhostLink ${address.replace(/:/g, '').slice(-4)}` : biscuit ? `Biscuit ${address.replace(/:/g, '').slice(-4)}` : flipper ? `Flipper ${a.name || address.slice(-5)}` : a.name || address,
      rssi: a.rssi, paired: true, connected: (links.get(address) || {}).state === 'connected', link: (links.get(address) || {}).state || 'off', via: 'rune-link' });
  }
  return outl.sort((x, y) => (y.rssi ?? -200) - (x.rssi ?? -200));
}

// ---------------------------------------------------------------- events from the dongle
async function onGatt(address, m) {
  const l = links.get(address);
  if (!l) return;
  l.svcs = m.svcs.map((s) => s.u);
  l.chars = new Set(m.svcs.flatMap((s) => s.c.map((c) => c.u)));
  l.kind = kindOf(address, l.svcs);
  l.ghost = l.kind === 'biscuit' && !l.chars.has(B_CMD) && l.chars.has(gl.RX);
  const { cmd, evt } = charsOf(l);
  if (!l.chars.has(cmd) || !l.chars.has(evt)) {
    // A Sigil board (it advertises as one) reported without its control service: an older Rune Link
    // ended a discovery that failed half way as if it were done. Reconnect it, a few times, before
    // calling it old firmware.
    const ad = adverts.get(address) || {};
    const sigilAd = /^(Sigil|Scope)-/.test(ad.name || '') || (ad.uuids || []).includes(SVC);
    if (l.kind === 'sigil' && sigilAd && (l.gattRetries ?? 0) < 3) {
      const tries = (l.gattRetries ?? 0) + 1;
      console.warn(`[rune-link] ${address} service list incomplete, reconnecting (${tries}/3)`);
      outTo(l.d, { c: 'disconnect', a: address, forget: false });
      setTimeout(() => {
        const cur = links.get(address);
        if (!cur || !cur.want) return;            // disconnected or forgotten meanwhile
        clearInterval(cur.poll); links.delete(address); connect(address);
        const nl = links.get(address); if (nl) nl.gattRetries = tries;
      }, 2000);
      return;
    }
    setState(address, 'error', { error: l.kind === 'biscuit' ? 'This Biscuit has no control service.' : l.kind === 'flipper' ? 'This Flipper has no serial service.' : 'This board has no Sigil control service (old firmware?).' });
    return;
  }
  l.buf = ''; l.rx = new gl.Rx(); l.heard = false; l.q = Promise.resolve();
  try {
    // Subscribing to EVT is where a Sigil board asks for pairing: allow time for the code.
    const r = await queued(address, { c: 'sub', a: address, ch: evt, on: true }, 100000);
    if (!r.ok) {
      // 7 = the link went away, 13 = timed out. At this step that is a pairing the board turned down:
      // it only takes a new pairing (or replaces an old bond, e.g. after Forget) in the 2 minutes
      // after it powers on.
      if (l.kind === 'sigil' && (r.e === 7 || r.e === 13)) {
        throw new Error('the board dropped the link while pairing. Restart it, then press Connect within 2 minutes of it powering on' + ` (${r.e})`);
      }
      throw new Error(`could not subscribe (${r.e})`);
    }
  } catch (e) { setState(address, 'error', { error: `Rune Link: ${e.message}` }); return; }
  if (l.kind === 'flipper' && !l.heard) {
    // Held, but shown as connecting until the Sigil app answers (onNotify), see checkFlipperApp.
    l.state = 'connected';
    send({ type: 'state', address, state: 'connecting', via: 'rune-link', kind: l.kind, ...(l.noApp ? { hint: NOAPP } : {}) });
    infoSoon();
    checkFlipperApp(address, l);
  } else { l.fails = 0; setState(address, 'connected', { kind: l.kind, via: 'rune-link', link: nameOfDongle(l.d) }); }
  saveHome(address, l.d);
  if (l.ghost) {
    const ad = adverts.get(address) || {};
    send({ type: 'line', address, kind: 'biscuit', line: JSON.stringify({ t: 'binfo', model: ad.name || 'GhostLink board', mfr: gl.maker(ad.name), link: 'ghostlink' }) });
    return;
  }
  if (l.kind !== 'biscuit') { for (const c of ['info', 'gps', 'batt', 'sd', 'cluster']) write(address, c).catch(() => {}); return; }
  const readStr = async (uuid) => {
    if (!l.chars.has(uuid)) return undefined;
    const r = await queued(address, { c: 'read', a: address, ch: uuid });
    return r.ok && r.d ? Buffer.from(r.d, 'base64').toString('utf8').replace(/\0+$/, '') : undefined;
  };
  const info = { t: 'binfo', model: await readStr(DIS_MODEL).catch(() => undefined), fw: await readStr(DIS_FW).catch(() => undefined), sw: await readStr(DIS_SW).catch(() => undefined), mfr: await readStr(DIS_MFR).catch(() => undefined), link: 'biscuit' };
  send({ type: 'line', address, kind: 'biscuit', line: JSON.stringify(info) });
  const status = async () => {
    try { const j = await readStr(B_STATUS); if (j) send({ type: 'line', address, kind: 'biscuit', line: JSON.stringify({ t: 'bstatus', ...JSON.parse(j) }) }); } catch { /* next time */ }
  };
  status();
  clearInterval(l.poll); l.poll = setInterval(status, 15000);
}

function onNotify(address, m) {
  const l = links.get(address);
  if (!l || m.ch !== charsOf(l).evt) return;
  if (l.ghost) {
    for (const raw of l.rx.push(Buffer.from(m.d, 'base64'))) {
      nodeLog('<', address, raw);
      l.heard = true;
      for (const line of gl.toBiscuit(raw)) send({ type: 'line', address, kind: 'biscuit', line });
    }
    return;
  }
  l.buf += Buffer.from(m.d, 'base64').toString('utf8');
  let i;
  while ((i = l.buf.indexOf('\n')) >= 0) {
    const line = l.buf.slice(0, i).trim(); l.buf = l.buf.slice(i + 1);
    if (!line) continue;
    if (l.kind === 'biscuit' && line.startsWith('TIME:REQUEST')) write(address, `TIME:SYNC:${isoLocal()}`).catch(() => {});
    if (l.kind === 'biscuit') nodeLog('<', address, line);
    const first = !l.heard;
    l.heard = true;
    send({ type: 'line', address, kind: l.kind, line });
    // A Flipper's Sigil app answered: now it is connected (see checkFlipperApp).
    if (first && l.kind === 'flipper' && l.state === 'connected') { l.noApp = false; l.fails = 0; setState(address, 'connected', { kind: l.kind, via: 'rune-link', link: nameOfDongle(l.d) }); }
  }
  if (l.buf.length > 8192) l.buf = '';
}

/** One "@L" line from the dongle on port `from` (serial.js strips nothing: the raw line). */
function onLine(raw, from) {
  const at = raw.indexOf('@L ');
  if (at < 0) return;   // serial.js logs a Link's non-protocol lines (boot ROM, crash report) itself
  const dg = dongles.get(from);
  if (!dg) return;
  let m;
  try { m = JSON.parse(raw.slice(at + 3)); } catch { return; }
  if (m.id && waiting.has(m.id) && waiting.get(m.id).d === from) { const w = waiting.get(m.id); waiting.delete(m.id); clearTimeout(w.timer); w.resolve(m); }
  // Link events for a board another dongle holds (or no longer wants from this one): not ours.
  if (m.a && m.t !== 'adv' && links.has(m.a) && links.get(m.a).d !== from) return;
  // Pairing and link changes go to Rune's log with the dongle's reason: why a board dropped is
  // otherwise lost (the page shows 'not in range' for every drop).
  if ((m.t === 'state' && m.s !== 'connected') || m.t === 'passkey' || m.t === 'secure') console.warn(`[rune-link] ${m.a} ${m.t} ${m.s ?? (m.ok === false ? 'failed' : '')} ${m.e ?? ''}`.trim());
  // The dongle leaves out the address when the link was already gone by the time it reported it.
  if (m.t === 'drop') console.warn(`[rune-link] ${m.a ?? 'a board (link already gone)'} dropped by the Link: ${m.why}${m.e ? ` (${m.e})` : ''}`);
  if (typeof m.t === 'string' && m.t.startsWith('portal')) { if (portalHook) portalHook(m, from); return; } // phone portal (phoneportal.js)
  switch (m.t) {
    case 'hello': {
      const first = !dg.hello;
      // Rune asks hello more than once when it opens the port (serial.js probe, then attach), so a
      // second hello is a restart only if the dongle's uptime went backwards.
      const restarted = !first && typeof m.up === 'number' && typeof dg.hello.up === 'number' && m.up < dg.hello.up;
      if (first) console.warn(`Rune Link ${m.ver || '?'} on ${m.board || '?'} (${m.mac || '?'}): up ${m.up} s, last reset ${m.rst || 'unknown'}, up to ${m.max} boards`);
      if (restarted) console.warn(`Rune Link ${m.board || ''} restarted (reset: ${m.rst || 'unknown'}, up ${m.up} s)`);
      const firstOverall = first && ready().length === 0;
      if (firstOverall) firstReadyAt = Date.now();
      dg.hello = m;
      send({ type: 'runelink', link: info() });
      // The first dongle takes the links from this computer's Bluetooth (ble.js hands them over);
      // a later one picks up boards that are waiting for room. A restarted one holds no links.
      if (firstOverall) onAttach();
      else if (first) { for (const a of remembered()) if (!links.has(a)) connect(a); }
      else if (restarted) reconnectAll(from);
      break;
    }
    case 'adv': {
      const prev = adverts.get(m.a);
      const by = (prev && prev.by) || new Set(); by.add(from);
      adverts.set(m.a, { name: m.n || (prev && prev.name) || '', rssi: m.r, uuids: (m.u || []).map((u) => u.toLowerCase()), at: m.at, seen: Date.now(), by });
      if (prev === undefined || prev.at !== m.at) saveType(m.a, m.at);
      break;
    }
    case 'state': {
      const l = links.get(m.a);
      if (!l) break;
      if (l.resting) break;                               // taken off the dongle on purpose (rest)
      if (m.s === 'connected') break;                     // 'connected' is sent after subscribing (onGatt)
      if (m.s === 'off') { if (!l.want) { clearInterval(l.poll); links.delete(m.a); setState(m.a, 'off'); } break; }
      clearInterval(l.poll); l.poll = null;
      // A Sigil board that drops the link (0x13, its own choice) right after pairing went through
      // refused the bond: its pairing window (2 min after power-on) is closed (sigil-sense ble_ctl.c).
      const refused = m.s === 'waiting' && /0x213/.test(m.e || '') && l.securedAt && Date.now() - l.securedAt < 4000;
      if (refused) l.windowClosed = true;
      // The link dropped while it waited for a code: take the prompt down (the next try asks again).
      if (passkeyFor === m.a && m.s === 'waiting') { passkeyFor = null; send({ type: 'passkey', address: null }); }
      l.pairing = false; l.held = [];
      if (m.s === 'waiting' && !refused && !passkeyFor) {
        l.fails = (l.fails ?? 0) + 1;
        if (l.fails >= REST_AFTER) { rest(m.a, l, Math.min(REST_MAX, 60000 * 2 ** (l.fails - REST_AFTER))); break; }
      }
      setState(m.a, m.s === 'waiting' ? 'waiting' : 'connecting', m.e && m.s !== 'waiting' ? { error: m.e } : {});
      if (refused) note(m.a, WINDOW_CLOSED);
      break;
    }
    case 'gatt': onGatt(m.a, m); break;
    case 'ntf': onNotify(m.a, m); break;
    case 'passkey': {
      // A code to type ("m" absent), or a number to compare and confirm ("m":"confirm", "n").
      passkeyFor = m.a;
      const l = links.get(m.a);
      const confirm = m.m === 'confirm';
      if (l) { l.pairing = true; l.held = l.held || []; l.numcmp = confirm; }
      send({ type: 'passkey', address: m.a, hint: l && l.windowClosed ? WINDOW_CLOSED : undefined, ...(confirm ? { mode: 'confirm', number: m.n } : {}) });
      break;
    }
    case 'secure': {
      if (passkeyFor === m.a) { passkeyFor = null; send({ type: 'passkey', address: null }); }
      const l = links.get(m.a);
      // Pairing failed or timed out. The Link drops the connection and connects again, and the
      // board asks for a new code then. The commands held for this attempt are dropped (onGatt resends them).
      if (m.ok === false) {
        if (l) { l.pairing = false; l.held = []; l.pairFailAt = Date.now(); }
        note(m.a, m.e === 13 ? 'Pairing timed out: answer within 30 seconds (confirm the number, or type the code the board shows). Rune asks again when it reconnects.'
          : `Pairing failed (${m.e}). Restart the board, then pair within 2 minutes of it powering on.`);
        break;
      }
      // A pairing the board keeps: still up 5 s later, so the "window closed" hint no longer applies.
      if (l) { const at = l.securedAt = Date.now(); setTimeout(() => { if (l.securedAt === at && l.state === 'connected') l.windowClosed = false; }, 5000); }
      if (l && l.pairing) {
        l.pairing = false;
        const held = l.held.splice(0);
        // The commands Rune sent while pairing (info, gps, ...), now that the board accepts them.
        for (const c of held.length ? held : (l.kind !== 'biscuit' ? ['info', 'gps', 'batt', 'sd', 'cluster'] : [])) write(m.a, c).catch(() => {});
      }
      break;
    }
    case 'scan': {
      // Each dongle ends its own scan: the scan is over when the last one has.
      scanning.delete(from);
      if (scanning.size) break;
      scanOn = false; clearInterval(boardsTimer); boardsTimer = null; send({ type: 'scan', on: false }); send({ type: 'boards', boards: listBoards() });
      break;
    }
    default: break;
  }
}

// ---------------------------------------------------------------- page-facing calls (as ble.js)
let boardsTimer = null;
const scanning = new Set(); // dongles with a scan running
function scan(on) {
  clearTimeout(scanStop); scanStop = null;
  scanOn = !!on;
  // While scanning, refresh the page's board list like ble.js does (every 1.5 s).
  clearInterval(boardsTimer); boardsTimer = scanOn ? setInterval(() => send({ type: 'boards', boards: listBoards() }), 1500) : null;
  if (scanOn) scanStop = setTimeout(() => scan(false), 120000);
  scanning.clear(); if (scanOn) for (const [d] of ready()) scanning.add(d);
  outAll({ c: 'scan', on: scanOn, ms: scanOn ? 120000 : 0 });
  send({ type: 'scan', on: scanOn });
  send({ type: 'boards', boards: listBoards() });
}

function connect(address) {
  let l = links.get(address);
  if (l && l.want) {
    // Already held (the page reloaded): tell the new page where it stands, and refill its card.
    const shown = l.resting ? 'waiting' : l.kind === 'flipper' && l.state === 'connected' && !l.heard ? 'connecting' : l.state;
    send({ type: 'state', address, state: shown, via: 'rune-link', ...(l.kind ? { kind: l.kind } : {}), ...(l.noApp && shown !== 'connected' ? { hint: NOAPP } : {}) });
    if (l.state === 'connected' && l.kind !== 'biscuit') for (const c of ['info', 'gps', 'batt', 'sd', 'cluster']) write(address, c).catch(() => {});
    return;
  }
  // Its own dongle is not here yet, just after startup (both plugged in, the other still opening):
  // wait for it rather than link through another dongle, which would mean pairing again.
  const home = readPrefs().home[address];
  if (home && !ready().some(([, dg]) => dg.hello.mac === home) && Date.now() - firstReadyAt < HOME_WAIT_MS) {
    send({ type: 'state', address, state: 'connecting', via: 'rune-link' });
    setTimeout(() => { if (!links.has(address) && remembered().includes(address)) connect(address); }, 1500);
    return;
  }
  // Assigned by hand: that dongle or nothing.
  const pin = readPrefs().pin[address];
  let d;
  if (pin) {
    d = portOfMac(pin);
    if (!d) {
      pinWait.add(address);
      send({ type: 'state', address, state: 'waiting', via: 'rune-link', error: `Assigned to Rune Link ${tailOf(pin)}, which is not plugged in. Plug it in, or set this board to Auto.` });
      infoSoon();
      return;
    }
    if (used(d) >= maxOf(dongles.get(d))) {
      send({ type: 'state', address, state: 'error', via: 'rune-link', error: `Rune Link ${tailOf(pin)} is full (${maxOf(dongles.get(d))} boards): assign this board to another Link, or set it to Auto.` });
      return;
    }
  } else d = pick(address);
  pinWait.delete(address);
  if (!d) {
    const n = ready().reduce((a, [, dg]) => a + maxOf(dg), 0);
    send({ type: 'state', address, state: 'error', via: 'rune-link', error: `Every Rune Link is full (${n} board${n === 1 ? '' : 's'}): plug in another Link or disconnect a board.` });
    return;
  }
  l = { d, want: true, state: 'connecting', kind: null, chars: new Set(), buf: '', poll: null, heard: false, q: Promise.resolve(), pairing: false, held: [] };
  links.set(address, l);
  const ad = adverts.get(address);
  const at = ad ? ad.at : readTypes()[address] ?? 0;
  outTo(d, { c: 'connect', a: address, at, n: ad && ad.name ? ad.name : undefined });
  setState(address, 'connecting', { link: nameOfDongle(d) });
}

function disconnect(address, forget) {
  console.warn(`[rune-link] ${address} disconnect asked${forget ? ' (forget)' : ''}`);
  const l = links.get(address);
  if (l) { l.want = false; clearInterval(l.poll); clearTimeout(l.restTimer); }
  // Forget clears the bond on every dongle (each keeps its own); a plain disconnect goes to the holder.
  if (forget || !l) outAll({ c: 'disconnect', a: address, forget: !!forget });
  else outTo(l.d, { c: 'disconnect', a: address, forget: false });
  if (forget) { const pr = readPrefs(); if (pr.home[address] || pr.pin[address]) { delete pr.home[address]; delete pr.pin[address]; writePrefs(pr); } }
  // A plain disconnect stops waiting for an assigned Link too.
  if (pinWait.delete(address)) infoSoon();
  if (!l) setState(address, 'off');
}

function write(address, line) {
  const l = links.get(address);
  if (l && l.ghost) { line = gl.fromBiscuit(line); if (line == null) return Promise.resolve(); }
  nodeLog('>', address, line);
  if (!l || l.state !== 'connected') return Promise.reject(new Error('Board not connected.'));
  if (l.pairing) { l.held.push(line); return Promise.resolve(); }   // sent once the board is paired
  const data = String(line).slice(0, 500) + '\n';
  return queued(address, { c: 'write', a: address, ch: charsOf(l).cmd, d: b64(data), rsp: true }, 100000)
    .then((r) => { if (!r.ok) throw new Error(`write failed (${r.e})`); })
    .catch((e) => {
      // Commands queued behind a pairing that just failed fail too (13 timeout, 7 link gone): the
      // pairing hint already says why, so don't cover it with those.
      if (l.pairFailAt && Date.now() - l.pairFailAt < 5000 && /\((7|13)\)$/.test(e.message)) return;
      note(address, 'Command failed: ' + e.message);
    });
}

/** One firmware chunk to a board's OTA characteristic (ota.js). Rejects on any failure. */
function writeOta(address, buf) {
  const l = links.get(address);
  if (!l || l.state !== 'connected') return Promise.reject(new Error('Board not connected.'));
  if (!l.chars.has(OTA)) return Promise.reject(new Error('This board has no update service (it needs one USB flash first).'));
  return queued(address, { c: 'write', a: address, ch: OTA, d: b64(buf), rsp: true }, 20000)
    .then((r) => { if (!r.ok) throw new Error(`write failed (${r.e})`); });
}

function passkey(code) {
  if (!passkeyFor) return false;
  const a = passkeyFor; passkeyFor = null;
  const l = links.get(a);
  if (l && l.numcmp) {
    // Numeric comparison: the page sends 'confirm' to pair; anything else refuses.
    l.numcmp = false;
    outTo(l.d, { c: 'passkey', a, ok: code === 'confirm' });
    console.warn(`[rune-link] ${a} pairing ${code === 'confirm' ? 'confirmed' : 'refused'} on Rune`);
    return true;
  }
  if (l) outTo(l.d, { c: 'passkey', a, code: code == null || code === '' ? null : Number(code) });
  console.warn(`[rune-link] ${a} passkey sent (${code == null || code === '' ? 'cancel' : String(code).length + ' digits'})`);
  return true;
}

// A dongle restarted (its uptime went back): it holds no links any more, so ask for them again.
// Work on a copy: connect() re-adds each entry, and a Map iteration would visit it again forever.
function reconnectAll(d) {
  const want = [...links.entries()].filter(([, l]) => l.want && l.d === d).map(([a]) => a);
  for (const a of want) { const l = links.get(a); clearInterval(l && l.poll); links.delete(a); connect(a); }
}
function auto() { const list = remembered(); for (const a of list) connect(a); return list; }

// ---------------------------------------------------------------- attach / detach (serial.js)
function attach(p) {
  if (dongles.has(p.address)) return;
  const dg = { port: p, hello: null, ping: setInterval(() => outTo(p.address, { c: 'ping' }), 2000) };
  dongles.set(p.address, dg);
  outTo(p.address, { c: 'hello' });
}
function detach(address) {
  const dg = dongles.get(address);
  if (!dg) return;
  clearInterval(dg.ping);
  dongles.delete(address);
  scanning.delete(address);
  for (const [id, w] of waiting) if (w.d === address) { clearTimeout(w.timer); w.reject(new Error('Rune Link unplugged.')); waiting.delete(id); }
  const mine = [...links.entries()].filter(([, l]) => l.d === address);
  const had = mine.filter(([, l]) => l.want).map(([a]) => a);
  for (const [a, l] of mine) { clearInterval(l.poll); links.delete(a); setState(a, 'off'); }
  send({ type: 'runelink', link: info() });
  // Another dongle is still here: its free slots take the boards. None left: this computer's Bluetooth does.
  if (ready().length) { for (const a of had) connect(a); }
  else onDetach(had);
}

const active = () => ready().length > 0;
// What the page shows: one entry per dongle, plus totals (board/max/port kept for the single-Link page).
function info() {
  const r = ready();
  if (!r.length) return null;
  const pins = readPrefs().pin;
  const list = r.map(([d, dg]) => ({ port: d, board: dg.hello.board, ver: dg.hello.ver, chip: dg.hello.chip, mac: dg.hello.mac, max: maxOf(dg), used: used(d), up: dg.hello.up, rst: dg.hello.rst, bundle: !!dg.hello.bundle,
    boards: [...links.entries()].filter(([, l]) => l.want && l.d === d).map(([address, l]) => ({ address, state: l.state, kind: l.kind, pinned: !!pins[address] })) }));
  // Boards assigned to a dongle that is not plugged in.
  const waitingFor = [...pinWait].filter((a) => pins[a] && !portOfMac(pins[a])).map((address) => ({ address, mac: pins[address] }));
  return { ...list[0], board: list.map((x) => x.board).join(' + '), max: list.reduce((a, x) => a + x.max, 0), ports: list.map((x) => x.port), links: list, waitingFor };
}
// ---------------------------------------------------------------- assigning boards to dongles
// Keep in step with app/src/boards/linkdongle.ts.
/** Move a held board to dongle port `to` (it reconnects through it; a Sigil board pairs again there). */
function move(address, to) {
  const l = links.get(address);
  if (!l || l.d === to) return;
  outTo(l.d, { c: 'disconnect', a: address, forget: false });
  clearInterval(l.poll);
  links.delete(address);
  send({ type: 'state', address, state: 'connecting', via: 'rune-link', link: nameOfDongle(to) });
  // Give the old dongle a moment to let go before the new one connects.
  setTimeout(() => { if (!links.has(address) && remembered().includes(address)) connect(address); }, 1200);
}

/** Assign a board to the dongle with this MAC, or back to Auto (mac null). Moves it now if it is held elsewhere. */
function assign(address, mac) {
  const pr = readPrefs();
  if (mac) pr.pin[address] = String(mac); else delete pr.pin[address];
  if (prefsFile) writePrefs(pr);
  const l = links.get(address);
  const to = mac ? portOfMac(mac) : null;
  if (l && l.want && to && l.d !== to) move(address, to);
  else if (!l && remembered().includes(address)) connect(address);   // waiting, or now Auto: try again
  infoSoon();
}

/** Spread the Auto boards evenly over the dongles (boards assigned by hand stay and count).
 *  Biscuits and Flippers move first: a Sigil board moved to another dongle has to pair again. Returns how many moved. */
function balance() {
  const r = ready();
  if (r.length < 2) return 0;
  const pr = readPrefs();
  const count = new Map(r.map(([d]) => [d, used(d)]));
  const total = [...count.values()].reduce((a, b) => a + b, 0);
  const share = (d) => Math.min(maxOf(dongles.get(d)), Math.ceil(total / r.length));
  const cost = (l) => (l.kind === 'sigil' || !l.kind ? 1 : 0);
  const movable = [...links.entries()].filter(([a, l]) => l.want && !pr.pin[a]).sort(([, x], [, y]) => cost(x) - cost(y));
  let moved = 0;
  for (const [a, l] of movable) {
    if (count.get(l.d) <= share(l.d)) continue;
    const to = ([...count.entries()].filter(([d]) => d !== l.d && count.get(d) < share(d)).sort((x, y) => x[1] - y[1])[0] || [])[0];
    if (!to) continue;
    count.set(l.d, count.get(l.d) - 1); count.set(to, count.get(to) + 1);
    // Its new home, so Auto keeps it there after this.
    const mac = dongles.get(to).hello.mac; if (mac) pr.home[a] = mac;
    move(a, to); moved++;
  }
  if (moved && prefsFile) writePrefs(pr);
  infoSoon();
  return moved;
}

function linksList() { return [...links.entries()].map(([address, l]) => ({ address, state: l.state, kind: l.kind, via: 'rune-link', link: nameOfDongle(l.d) })); }

function setup(o) {
  send = o.sendToPage;
  prefsFile = path.join(o.userData, 'runelink.json');
  remembered = o.remembered;
  onAttach = o.onAttach;
  onDetach = o.onDetach;
}

/** T-Dongle bundle: restart this dongle as sigil-sense (a Wi-Fi/Bluetooth node). Its boards move to
 *  another Rune Link if one has room, else to this computer's Bluetooth (detach does that). */
function setMode(port, to) {
  const dg = dongles.get(port);
  if (!dg) throw new Error('That Rune Link is not plugged in.');
  if (!dg.hello || !dg.hello.bundle) throw new Error('This Rune Link has no sigil-sense beside it: flash the T-Dongle bundle first.');
  if (to !== 'node') throw new Error('unknown mode');
  console.warn(`[rune-link] ${nameOfDongle(port)}: switching to sigil-sense`);
  outTo(port, { c: 'mode', to: 'node' });
}

// Phone portal (phoneportal.js): its lines from the dongle, and commands to one dongle.
let portalHook = null;
const setPortalHook = (f) => { portalHook = f; };
const sendTo = (port, obj) => outTo(port, obj);
/** Dongles that can run the phone portal (Rune Link 0.4.0 and later); keys: has the API keys page (0.5.0). */
const portalDongles = () => ready().filter(([, dg]) => verAtLeast(dg.hello.ver, '0.4.0')).map(([d, dg]) => ({ port: d, board: dg.hello.board, mac: dg.hello.mac, keys: verAtLeast(dg.hello.ver, '0.5.0') }));
function verAtLeast(v, want) {
  const a = String(v || '0').split('.').map(Number), b = want.split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== b[i]) return (a[i] || 0) > b[i]; }
  return true;
}

module.exports = { setPortalHook, sendTo, portalDongles, setup, attach, detach, onLine, active, info, scan, listBoards, connect, disconnect, write, passkey, auto, linksList, setMode, writeOta, assign, balance, isScanning: () => scanOn };
