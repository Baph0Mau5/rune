// SIGINT > Mesh: Meshtastic and MeshCore channel messages through this computer's LoRa radio.
// The rune-lora service (setup/uconsole/lora/rune_lora.py, LoRa Tunnel's engine) does the radio
// work; this module talks to it over its local control socket (<data dir>/rune-control.sock):
// send a message, read and change the messaging settings (identity, channels, transmit).
// It also keeps the message history, since the engine only remembers its last 60 messages and
// forgets them when it restarts: ~/Documents/Rune/mesh/messages.json, with what was read where.
const fs = require('fs');
const net = require('net');
const path = require('path');
const lora = require('./lora');

const POLL_MS = 1000;
const MAX_KEEP = 3000;
let send = () => {}, file = null, saveTimer = null, settings = null, live = false, controlError = null;
let messages = [];          // oldest first
let read = {};              // "protocol|channel" -> time of the newest message read there
const byKey = new Map();

const msgKey = (m) => `${m.protocol}|${m.channel}|${m.from}|${Math.round(Number(m.time) * 1000)}|${m.text}`;
const chanKey = (protocol, channel) => `${protocol}|${channel}`;

function load(documents) {
  const dir = path.join(documents, 'Rune', 'mesh');
  file = path.join(dir, 'messages.json');
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(j.messages)) messages = j.messages.filter((m) => m && typeof m.text === 'string');
    if (j.read && typeof j.read === 'object') read = j.read;
  } catch { /* first run */ }
  for (const m of messages) byKey.set(msgKey(m), m);
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, messages, read }), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch { /* kept in memory */ }
  }, 1500);
}

// The engine's text for a few refusals points at LoRa Tunnel's own screens; say it Rune's way.
function friendly(err) {
  const e = String(err || '');
  if (/Transmit is off/i.test(e)) return 'Transmit is off: turn it on under Radio first';
  if (/Start the radio first/i.test(e)) return 'The LoRa radio is not running: start it under Radio';
  if (/Settings first/i.test(e)) return 'Set your node name under Radio first';
  if (/ENOENT|ECONNREFUSED/.test(e)) return 'The LoRa service is not running (or is an older version without messaging)';
  return e;
}

function controlPath() { return path.join(path.dirname(lora.statusPath()), 'rune-control.sock'); }
function control(req) {
  return new Promise((resolve, reject) => {
    const s = net.connect(controlPath());
    let buf = '';
    const done = (fn) => { clearTimeout(t); s.destroy(); fn(); };
    const t = setTimeout(() => done(() => reject(new Error('The LoRa service did not answer'))), 8000);
    s.on('connect', () => s.write(JSON.stringify(req) + '\n'));
    s.on('data', (d) => {
      buf += d.toString('utf8');
      const i = buf.indexOf('\n');
      if (i < 0) return;
      let r; try { r = JSON.parse(buf.slice(0, i)); } catch { return done(() => reject(new Error('Bad reply from the LoRa service'))); }
      done(() => (r.ok ? resolve(r) : reject(new Error(friendly(r.error)))));
    });
    s.on('error', (e) => done(() => reject(new Error(friendly(e.code || e.message)))));
  });
}

// Fold the engine's recent messages into the history. Outgoing ones change after they are sent
// (queued → sent → relayed, heard N times), so a known message is updated in place.
function merge(list) {
  const changed = [];
  for (const raw of [...list].reverse()) {
    if (!raw || typeof raw.text !== 'string') continue;
    const m = { time: Number(raw.time), protocol: raw.protocol, channel: raw.channel, from: raw.from, text: raw.text,
      rssi: raw.rssi ?? null, outgoing: !!raw.outgoing, status: raw.status ?? null, heard: raw.heard ?? 0, error: raw.error ?? null };
    const k = msgKey(m);
    const old = byKey.get(k);
    if (!old) { messages.push(m); byKey.set(k, m); changed.push(m); continue; }
    let diff = false;
    for (const f of ['rssi', 'status', 'heard', 'error']) if (old[f] !== m[f]) { old[f] = m[f]; diff = true; }
    if (diff) changed.push(old);
  }
  if (!changed.length) return;
  messages.sort((a, b) => a.time - b.time);
  let trimmed = false;
  if (messages.length > MAX_KEEP) { trimmed = true; for (const m of messages.splice(0, messages.length - MAX_KEEP)) byKey.delete(msgKey(m)); }
  save();
  // Only what is new or changed goes to the page (the history can be thousands of messages);
  // the whole list only when old ones were dropped.
  send(trimmed ? { t: 'messages', messages } : { t: 'changed', messages: changed });
}

let lastUpdated = 0;
function poll() {
  let st = null;
  try { st = JSON.parse(fs.readFileSync(lora.statusPath(), 'utf8')); } catch { /* not running yet */ }
  const fresh = !!st && st.state === 'capturing' && Date.now() / 1000 - (st.updated || 0) < 10;
  if (fresh !== live) { live = fresh; send({ t: 'live', live }); if (live) refreshSettings(); }
  if (st && st.updated !== lastUpdated) { lastUpdated = st.updated; if (Array.isArray(st.messages)) merge(st.messages); }
}
async function refreshSettings() {
  try { settings = (await control({ cmd: 'settings' })).settings; controlError = null; send({ t: 'settings', settings }); }
  catch (e) { controlError = e.message; send({ t: 'control', error: controlError }); }
  return settings;
}

function setup({ ipcMain, allowed, sendToPage, documents }) {
  send = sendToPage;
  load(documents);
  const guard = (fn) => async (e, ...a) => { if (!allowed(e)) throw new Error('not allowed'); return fn(...a); };
  ipcMain.handle('mesh-state', guard(async () => ({ messages, read, live, settings: (await refreshSettings()) || settings, controlError })));
  ipcMain.handle('mesh-send', guard(async (protocol, channel, text) => {
    const r = await control({ cmd: 'send', protocol: String(protocol), channel: String(channel), text: String(text) });
    setTimeout(poll, 300);
    return r.message;
  }));
  ipcMain.handle('mesh-set', guard(async (patch) => {
    if (!patch || typeof patch !== 'object') throw new Error('Nothing to change');
    settings = (await control({ cmd: 'set', patch })).settings;
    send({ t: 'settings', settings });
    return settings;
  }));
  ipcMain.handle('mesh-read', guard(async (protocol, channel, time) => {
    const k = chanKey(String(protocol), String(channel));
    const t = Number(time) || Date.now() / 1000;
    if (!(read[k] >= t)) { read[k] = t; save(); }
    return read;
  }));
  ipcMain.handle('mesh-clear', guard(async (protocol, channel) => {
    messages = messages.filter((m) => !(m.protocol === protocol && m.channel === channel));
    byKey.clear(); for (const m of messages) byKey.set(msgKey(m), m);
    save(); send({ t: 'messages', messages });
    return true;
  }));
  poll();
  setInterval(poll, POLL_MS);
}

module.exports = { setup };
