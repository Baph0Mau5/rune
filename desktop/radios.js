// This computer's own radios (main process): Wi-Fi adapters and RTL-SDR dongles, read from
// sysfs and `iw` (no root). Capture itself is done by Kismet (the local Sigil OS stack); this
// only shows what is plugged in, which card is the network link, and what each can do.
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { chipName } = require('./chips');

const POLL_MS = 4000;
const SDRS = { '0bda:2838': 'RTL-SDR (RTL2838)', '0bda:2832': 'RTL-SDR (RTL2832U)', '1d50:6089': 'HackRF One', '1d50:6018': 'PortaPack (Mayhem mode)', '1d50:60a1': 'Airspy' };

const read = (p) => { try { return fs.readFileSync(p, 'utf8').trim(); } catch { return null; } };
const iw = (args) => new Promise((resolve) => execFile('iw', args, { timeout: 4000 }, (err, out) => resolve(err ? '' : String(out))));

function usbIds(dev) {
  // Walk up from the interface to the USB device that has idVendor/idProduct.
  for (let d = dev, i = 0; d && d !== '/' && i < 6; d = path.dirname(d), i++) {
    const v = read(path.join(d, 'idVendor')), p = read(path.join(d, 'idProduct'));
    if (v && p) return { id: `${v}:${p}`, product: read(path.join(d, 'product')), maker: read(path.join(d, 'manufacturer')) };
  }
  return null;
}

async function wifi() {
  let names = [];
  try { names = fs.readdirSync('/sys/class/net').filter((n) => fs.existsSync(`/sys/class/net/${n}/phy80211`)); } catch { return []; }
  const defaultIf = (read('/proc/net/route') || '').split('\n').slice(1).map((l) => l.split('\t')).find((f) => f[1] === '00000000');
  // Kismet and the Wi-Fi helper add and remove monitor interfaces (…mon) at any moment: one that
  // is gone by the time it is read is skipped, not an error for the whole snapshot.
  const all = await Promise.all(names.map(async (name) => {
    const base = `/sys/class/net/${name}`;
    let dev, phy;
    try { dev = fs.realpathSync(path.join(base, 'device')); phy = path.basename(fs.realpathSync(path.join(base, 'phy80211'))); } catch { return null; }
    const usb = /\/usb\d/.test(dev);
    const ids = usb ? usbIds(dev) : null;
    let driver = null;
    try { driver = path.basename(fs.realpathSync(path.join(dev, 'driver'))); } catch { /* none */ }
    const info = await iw(['phy', phy, 'info']);
    const modes = (info.split('Supported interface modes:')[1] || '').split(/\n\s*(?:Band|valid|Supported commands)/)[0];
    const bands = (info.match(/^\s*Band (\d):/gm) || []).map((b) => ({ 1: '2.4', 2: '5', 4: '6' }[b.match(/\d/)[0]] || '?'));
    const type = ((await iw(['dev', name, 'info'])).match(/\btype (\S+)/) || [])[1] || null;
    return {
      name, phy, driver, usb, mac: read(`${base}/address`), state: read(`${base}/operstate`), type,
      chip: chipName(dev, 'wifi') || (ids ? ids.id : driver || 'Wi-Fi adapter'),
      usbId: ids ? ids.id : null, monitor: /\* monitor/.test(modes), bands: [...new Set(bands)],
      // The card carrying the default route is the network link: never offered for capture.
      link: !!defaultIf && defaultIf[0] === name,
    };
  }));
  return all.filter(Boolean);
}

function sdrs() {
  const out = [];
  let devs = [];
  try { devs = fs.readdirSync('/sys/bus/usb/devices'); } catch { return out; }
  for (const d of devs) {
    const v = read(`/sys/bus/usb/devices/${d}/idVendor`), p = read(`/sys/bus/usb/devices/${d}/idProduct`);
    const id = v && p ? `${v}:${p}` : null;
    // 1d50:6018 is shared (a Black Magic Debug Probe uses it too): only a PortaPack says so in its name.
    if (id === '1d50:6018' && !/portapack/i.test(read(`/sys/bus/usb/devices/${d}/product`) || '')) continue;
    if (id && SDRS[id]) out.push({ id, name: SDRS[id], serial: read(`/sys/bus/usb/devices/${d}/serial`), port: d });
  }
  return out;
}

// The local Sigil OS stack (uconsole/install-kismet.sh): address + key, then sigil-api's status.
const os = require('os');
function localSigil() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.config', 'rune', 'local-sigil.json'), 'utf8'));
    return typeof j.host === 'string' && typeof j.key === 'string' ? { host: j.host, key: j.key } : null;
  } catch { return null; }
}
async function sigilApi(method, p, timeoutMs = 4000) {
  const c = localSigil();
  if (!c) return null;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`http://${c.host}${p}`, { method, headers: { Authorization: `Bearer ${c.key}` }, signal: ctl.signal });
    return r.ok ? await r.json() : { error: `HTTP ${r.status}` };
  } catch (e) { return { error: String(e && e.message || e) }; } finally { clearTimeout(t); }
}
async function kismet() {
  const installed = fs.existsSync('/usr/bin/kismet');
  const local = !!localSigil();
  if (!local) return { installed, local, api: false };
  const st = await sigilApi('GET', '/api/status');
  if (!st || st.error) return { installed, local, api: false, error: st && st.error };
  return {
    installed, local, api: true, running: !!(st.kismet && st.kismet.ok), devices: st.kismet && st.kismet.devices,
    sources: (st.sources || []).map((x) => ({ name: x.name, iface: x.iface, type: x.type, running: x.running, packets: x.packets, channel: x.channel, hopping: x.hopping, error: x.error })),
  };
}

let send = () => {}, last = '';
async function snapshot() { return { wifi: await wifi(), sdr: sdrs(), kismet: await kismet(), at: Date.now() }; }
async function poll() {
  let s;
  try { s = await snapshot(); } catch (e) { console.error(`[radios] ${e && e.message || e}`); return; }
  const key = JSON.stringify({ ...s, at: 0 });
  if (key !== last) { last = key; send(s); }
}

function setup({ ipcMain, allowed, sendToPage }) {
  send = sendToPage;
  ipcMain.handle('radios-get', async (e) => (allowed(e) ? snapshot() : null));
  ipcMain.handle('local-sigil', (e) => (allowed(e) ? localSigil() : null));
  ipcMain.handle('kismet-run', async (e, on) => {
    if (!allowed(e)) throw new Error('not allowed');
    const r = await sigilApi('POST', `/api/kismet/${on ? 'start' : 'stop'}`, 45000);
    if (!r || r.error) throw new Error((r && r.error) || 'the local Sigil stack is not installed');
    setTimeout(poll, 1500);
    return r;
  });
  poll();
  setInterval(poll, POLL_MS);
}

module.exports = { setup, snapshot, sdrs };
