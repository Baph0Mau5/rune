// Rune's own capture on this computer (main process), no Kismet needed:
//   Wi-Fi  monitor: the rune-wifi@<user> helper (uconsole/install-wifi.sh) streams beacons over a socket
//          scan:    otherwise NetworkManager scans with the USB adapter (no root; like the WiGLE app)
//   SDR    rtl_433 hopping 315 / 433.92 / 915 MHz, JSON out (no root on the uConsole: uaccess)
//   BLE    Bluetooth discovery on the adapter chosen for scanning (bluescan.js), or off
// Rows go to the page ('capture-event'), which stamps them with the GPS fix and logs them.
// Kismet (the optional Sigil stack) owns the same radios while it runs, so starting one stops the other.
const { execFile, spawn } = require('child_process');
const terminal = require('./terminal');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const dbus = require('dbus-next');
const ble = require('./ble');
const bluescan = require('./bluescan');
const sdrRole = require('./sdrrole');

const USER = os.userInfo().username;
const WIFI_UNIT = `rune-wifi@${USER}.service`;
const WIFI_SOCK = '/run/rune-wifi/wifi.sock';
const SDR_FREQS = ['315M', '433.92M', '915M'];
const SDR_HOP_S = 30;

let send = () => {};
let lastAdapters = null;
const state = {
  wifi: { running: false, mode: null, iface: null, aps: 0, error: null, status: null, helper: null },
  sdr: { running: false, error: null, freq: null, finds: 0, device: null },
  ble: { running: false, error: null, adapter: null, name: null, devices: 0, off: false },
};
const emit = (m) => send(m);
const pushState = () => emit({ t: 'state', state });

const run = (cmd, args, timeout = 20000) => new Promise((resolve) =>
  execFile(cmd, args, { timeout }, (err, out, errOut) => resolve({ ok: !err, out: String(out || '').trim(), err: String(errOut || (err && err.message) || '').trim() })));
const systemctl = (...a) => run('systemctl', ['--no-ask-password', ...a]);
const unitActive = async (u) => (await systemctl('is-active', u)).out === 'active';
const unitInstalled = async (u) => (await systemctl('show', u, '-p', 'LoadState', '--value')).out === 'loaded';
// Kismet starting counts too: its Conflicts= is what stopped the helper.
const kismetOwnsWifi = async () => ['active', 'activating', 'reloading'].includes((await systemctl('is-active', 'sigil-kismet.service')).out);

// The USB adapter Rune captures with: monitor-capable, USB, not the network link (radios.js does the same).
function captureIface() {
  let link = null;
  try { const r = fs.readFileSync('/proc/net/route', 'utf8').split('\n').slice(1).map((l) => l.split('\t')).find((f) => f[1] === '00000000'); link = r && r[0]; } catch { /* none */ }
  for (const n of fs.readdirSync('/sys/class/net')) {
    if (!fs.existsSync(`/sys/class/net/${n}/phy80211`) || n === link || /mon\d*$/.test(n)) continue;
    if (/\/usb\d/.test(fs.realpathSync(`/sys/class/net/${n}/device`))) return n;
  }
  return null;
}

function captureUsbDevice() {
  const n = captureIface();
  if (!n) return null;
  try { return path.basename(path.dirname(fs.realpathSync(`/sys/class/net/${n}/device`))); } catch { return null; }
}

// ------------------------------------------------------------------ Wi-Fi: monitor helper
let helperSock = null;
function connectHelper(tries = 40) {
  return new Promise((resolve, reject) => {
    const attempt = (left) => {
      const s = net.connect(WIFI_SOCK);
      let buf = '';
      s.once('connect', () => { helperSock = s; resolve(); });
      s.on('data', (d) => {
        buf += d.toString('utf8');
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          let j; try { j = JSON.parse(line); } catch { continue; }
          if (j.t === 'ap') { state.wifi.aps++; emit({ t: 'wifi', ap: { bssid: j.bssid, ssid: j.ssid, auth: j.auth, ch: j.ch, mhz: j.mhz, rssi: j.rssi } }); }
          else if (j.t === 'status') { state.wifi.status = j; state.wifi.iface = j.iface; pushState(); }
        }
      });
      s.on('error', (e) => {
        if (helperSock === s) return;
        if (left > 0) setTimeout(() => attempt(left - 1), 250); else reject(new Error(`helper socket: ${e.message}`));
      });
      s.on('close', () => {
        if (helperSock !== s) return;
        helperSock = null;
        if (state.wifi.running && state.wifi.mode === 'monitor') recoverHelper();
      });
    };
    attempt(tries);
  });
}

// The adapter can drop out (a USB reset takes its interface away for a few seconds): restart the
// helper and reconnect, a few times, before giving up.
let recovering = false;
async function recoverHelper() {
  if (recovering) return;
  // Starting Kismet (This PC) stops the helper through the units' Conflicts=. That is a hand-over,
  // not a reset: restarting the helper here stopped Kismet again a second later (2026-12-24, three
  // tries in a row), so let Kismet keep the adapter.
  if (await kismetOwnsWifi()) { handOverToKismet(); return; }
  recovering = true;
  state.wifi.error = 'adapter reset: reconnecting…';
  pushState();
  // Scanning Bluetooth on the same chip while Wi-Fi comes back sets off the next reset: pause it.
  const shared = state.ble.running && (lastAdapters || []).some((a) => a.address === state.ble.adapter && a.usbDevice && a.usbDevice === captureUsbDevice());
  if (shared) await bluescan.pause();
  const resumeBle = () => { if (shared) setTimeout(() => bluescan.resume(), 5000); };
  // Restart at once (systemd would wait RestartSec); the card is usually back within ~1 s.
  for (let i = 0; i < 8 && state.wifi.running; i++) {
    await new Promise((r) => setTimeout(r, i === 0 ? 1000 : 2000));
    if (!state.wifi.running) break;
    if (await kismetOwnsWifi()) { recovering = false; resumeBle(); handOverToKismet(); return; }
    const r = await systemctl('restart', WIFI_UNIT);
    if (r.ok) {
      try { await connectHelper(); state.wifi.error = null; state.wifi.resets = (state.wifi.resets || 0) + 1; pushState(); recovering = false; resumeBle(); return; } catch { /* try again */ }
    }
  }
  recovering = false;
  resumeBle();
  if (state.wifi.running) { state.wifi.running = false; state.wifi.error = 'the Wi-Fi helper stopped and did not come back (journalctl -u rune-wifi@*)'; pushState(); }
}

function handOverToKismet() {
  state.wifi = { ...state.wifi, running: false, error: 'Kismet took the Wi-Fi adapter (This PC): stop Kismet to capture with Rune again', status: null };
  pushState();
}

// ------------------------------------------------------------------ Wi-Fi: NetworkManager scans
let bus = null, scanTimer = null, nmDev = null, restoreManaged = false;
const seenAt = new Map(); // ap path -> LastSeen already reported
// NetworkManager reports Strength as 0-100 %. Its own conversion from dBm is linear between
// -100 (0 %) and -40 dBm (100 %), so invert that: an approximation, marked as such in the UI.
const pctToDbm = (p) => Math.round(-100 + (Math.max(0, Math.min(100, p)) * 60) / 100);
function nmAuth(flags, wpa, rsn) {
  const out = [];
  const akm = (f) => (f & 0x200 ? 'EAP' : f & 0x400 ? 'SAE' : f & 0x800 ? 'OWE' : 'PSK');
  const cip = (f) => [f & 0x8 ? 'CCMP' : null, f & 0x4 ? 'TKIP' : null].filter(Boolean).join('+');
  if (wpa) out.push(`[WPA-${akm(wpa)}${cip(wpa) ? '-' + cip(wpa) : ''}]`);
  if (rsn) { const a = akm(rsn); out.push(a === 'OWE' ? '[OWE]' : `[${a === 'SAE' ? 'WPA3' : 'WPA2'}-${a}${cip(rsn) ? '-' + cip(rsn) : ''}]`); }
  if (!out.length && flags & 0x1) out.push('[WEP]');
  out.push('[ESS]');
  return out.join('');
}
const mhzToCh = (f) => (f === 2484 ? 14 : f >= 2412 && f <= 2472 ? (f - 2407) / 5 : f >= 5925 ? (f - 5950) / 5 : f >= 5000 ? (f - 5000) / 5 : 0);

async function startScan(iface) {
  bus = bus || dbus.systemBus();
  const nmObj = await bus.getProxyObject('org.freedesktop.NetworkManager', '/org/freedesktop/NetworkManager');
  const nm = nmObj.getInterface('org.freedesktop.NetworkManager');
  const path = await nm.GetDeviceByIpIface(iface);
  const devObj = await bus.getProxyObject('org.freedesktop.NetworkManager', path);
  const props = devObj.getInterface('org.freedesktop.DBus.Properties');
  const managed = (await props.Get('org.freedesktop.NetworkManager.Device', 'Managed')).value;
  if (!managed) {
    // Kismet's install marks USB adapters unmanaged; manage it for scanning only, never connect.
    await props.Set('org.freedesktop.NetworkManager.Device', 'Autoconnect', new dbus.Variant('b', false)).catch(() => {});
    await props.Set('org.freedesktop.NetworkManager.Device', 'Managed', new dbus.Variant('b', true));
    restoreManaged = true;
    await new Promise((r) => setTimeout(r, 2500));
    if (!(await props.Get('org.freedesktop.NetworkManager.Device', 'Managed')).value) {
      restoreManaged = false;
      throw new Error(`NetworkManager will not scan with ${iface} (a settings rule keeps it unmanaged): run ${terminal.command('install-wifi')}`);
    }
  }
  await props.Set('org.freedesktop.NetworkManager.Device', 'Autoconnect', new dbus.Variant('b', false)).catch(() => {});
  nmDev = { obj: devObj, props, wl: devObj.getInterface('org.freedesktop.NetworkManager.Device.Wireless') };
  seenAt.clear();
  const tick = async () => {
    if (!nmDev) return;
    try { await nmDev.wl.RequestScan({}); } catch { /* "scanning not allowed immediately": fine */ }
    try {
      const aps = await nmDev.wl.GetAllAccessPoints();
      for (const ap of aps) {
        const o = await bus.getProxyObject('org.freedesktop.NetworkManager', ap);
        const all = await o.getInterface('org.freedesktop.DBus.Properties').GetAll('org.freedesktop.NetworkManager.AccessPoint');
        const v = (k) => (all[k] ? all[k].value : undefined);
        const last = v('LastSeen');
        if (seenAt.get(ap) === last) continue;
        seenAt.set(ap, last);
        const mhz = v('Frequency');
        if (seenAt.size > 0 && last !== undefined) state.wifi.aps = seenAt.size;
        emit({ t: 'wifi', ap: { bssid: String(v('HwAddress') || '').toUpperCase(), ssid: Buffer.from(v('Ssid') || []).toString('utf8'), auth: nmAuth(v('Flags'), v('WpaFlags'), v('RsnFlags')), ch: mhzToCh(mhz), mhz, rssi: pctToDbm(v('Strength')), approx: true } });
      }
      state.wifi.status = { iface, aps: seenAt.size, at: Date.now() };
      pushState();
    } catch (e) { state.wifi.error = String(e.message || e); pushState(); }
  };
  await tick();
  scanTimer = setInterval(tick, 6000);
}

async function stopScan() {
  clearInterval(scanTimer); scanTimer = null;
  const dev = nmDev; nmDev = null;
  if (dev && restoreManaged) { await dev.props.Set('org.freedesktop.NetworkManager.Device', 'Managed', new dbus.Variant('b', false)).catch(() => {}); restoreManaged = false; }
}

async function startWifi() {
  if (state.wifi.running) return;
  state.wifi = { ...state.wifi, error: null, aps: 0, status: null };
  if (await unitActive('sigil-kismet.service')) throw new Error('Kismet is using the Wi-Fi adapter: stop it on This PC first');
  if (await unitInstalled(WIFI_UNIT)) {
    const r = await systemctl('start', WIFI_UNIT);
    if (!r.ok) throw new Error(r.err || 'could not start the Wi-Fi helper');
    await connectHelper();
    state.wifi = { ...state.wifi, running: true, mode: 'monitor' };
  } else {
    const iface = captureIface();
    if (!iface) throw new Error('no USB Wi-Fi adapter (is the AIO USB rail on?)');
    await startScan(iface);
    state.wifi = { ...state.wifi, running: true, mode: 'scan', iface };
  }
  pushState();
}

async function stopWifi() {
  const mode = state.wifi.mode;
  state.wifi = { ...state.wifi, running: false };
  if (mode === 'monitor') { const s = helperSock; helperSock = null; if (s) s.destroy(); await systemctl('stop', WIFI_UNIT); }
  else await stopScan();
  pushState();
}

// ------------------------------------------------------------------ SDR: rtl_433
let rtl = null;
let resumeSdr = false;   // rtl_433 was running when Spectrum borrowed the dongle
function startSdr() {
  if (rtl) return;
  if (sdrRole.borrowed()) { resumeSdr = true; state.sdr = { ...state.sdr, running: false, error: 'SIGINT > Spectrum has the RTL-SDR: rtl_433 starts again when it stops' }; pushState(); return; }
  state.sdr = { ...state.sdr, error: null, finds: 0, freq: `${SDR_FREQS.map((f) => f.replace('M', '')).join(' / ')} MHz, ${SDR_HOP_S} s each` };
  const args = ['-F', 'json', '-M', 'level', '-M', 'time:unix', '-H', String(SDR_HOP_S), ...SDR_FREQS.flatMap((f) => ['-f', f])];
  rtl = spawn('rtl_433', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', errTail = '';
  rtl.stdout.on('data', (d) => {
    out += d.toString('utf8');
    let i;
    while ((i = out.indexOf('\n')) >= 0) {
      const line = out.slice(0, i); out = out.slice(i + 1);
      let j; try { j = JSON.parse(line); } catch { continue; }
      if (!j.model) continue;
      state.sdr.finds++;
      emit({ t: 'sdr', find: j });
    }
  });
  rtl.stderr.on('data', (d) => {
    const s = d.toString('utf8');
    errTail = (errTail + s).slice(-600);
    const tuner = s.match(/Found (.+ tuner)/); if (tuner) { state.sdr.device = tuner[1].trim(); pushState(); }
  });
  rtl.on('error', (e) => { state.sdr.error = e.code === 'ENOENT' ? 'rtl_433 is not installed' : e.message; });
  rtl.on('exit', (code) => {
    rtl = null;
    if (state.sdr.running) {
      state.sdr.running = false;
      state.sdr.error = state.sdr.error || (/usb_claim_interface|busy|-6/i.test(errTail) ? 'the SDR is in use (Kismet running?)'
        : /No supported devices/i.test(errTail) ? 'no RTL-SDR found (is the AIO SDR rail on?)' : `rtl_433 stopped (${code}): ${errTail.split('\n').filter(Boolean).pop() || ''}`);
    }
    pushState();
  });
  state.sdr.running = true;
  pushState();
}
function stopSdr() { state.sdr.running = false; if (rtl) rtl.kill('SIGTERM'); pushState(); }

// ------------------------------------------------------------------ Bluetooth scanning
/** Adapters and roles, with the scan adapter resolved: 'off', or an address (default: an
 *  adapter that is not carrying the board links, else the only one). */
async function btRoles() {
  const info = await ble.adapters();
  // Defaults: boards on the built-in adapter (ble.js), wardrive scanning on the USB card.
  // Combo chips (the MT7921AU: Wi-Fi + Bluetooth on one USB device) reset every 30-50 s when their
  // Bluetooth scans while their Wi-Fi captures, a few seconds lost each time. Adapters sharing the
  // capture card are flagged, and `avoidReset` (default on) moves scanning to another adapter while Wi-Fi runs.
  const wifiDev = captureUsbDevice();
  const adapters = info.adapters.map((a) => ({ ...a, sharesWifiCapture: !!wifiDev && a.usbDevice === wifiDev }));
  let scan = info.scanAdapter;
  if (scan !== 'off' && !adapters.some((a) => a.address === scan)) {
    const pick = adapters.find((a) => a.usb && a.address !== info.boardAdapterInUse) || adapters.find((a) => a.address !== info.boardAdapterInUse) || adapters[0];
    scan = (pick || {}).address || 'off';
  }
  return { ...info, adapters, scanAdapter: scan, scanChosen: info.scanAdapter != null };
}

/** The adapter to scan with right now: the chosen one, or (avoidReset, Wi-Fi capturing on the
 *  same chip) another adapter, the built-in first. */
function scanTarget(r) {
  if (r.scanAdapter === 'off') return { address: 'off', fallback: false };
  const chosen = r.adapters.find((a) => a.address === r.scanAdapter);
  if (r.avoidReset && state.wifi.running && chosen && chosen.sharesWifiCapture) {
    const alt = r.adapters.find((a) => !a.usb) || r.adapters.find((a) => !a.sharesWifiCapture);
    if (alt) return { address: alt.address, fallback: true };
  }
  return { address: r.scanAdapter, fallback: false };
}

async function startBle() {
  const r = await btRoles();
  const target = scanTarget(r);
  state.ble = { ...state.ble, error: null, devices: 0, off: target.address === 'off', fallback: target.fallback };
  if (target.address === 'off') { pushState(); return; }
  await bluescan.start(target.address, r.adapters);
  Object.assign(state.ble, { running: true, adapter: bluescan.state.adapter, name: bluescan.state.name });
  pushState();
}

/** Scanning but on the wrong adapter now (Wi-Fi started/stopped, or a setting changed): move it. */
async function retargetBle() {
  if (!state.ble.running) return;
  const target = scanTarget(await btRoles());
  if (target.address === state.ble.adapter) return;
  await stopBle();
  await startBle().catch((err) => { state.ble.error = String(err.message || err); pushState(); });
}
async function stopBle() { await bluescan.stop(); state.ble.running = false; pushState(); }

// ------------------------------------------------------------------ IPC
async function setRunning(on, which = { wifi: true, sdr: true, ble: true }) {
  const errors = [];
  const doBle = async () => { if (which.ble) { try { on ? await startBle() : await stopBle(); } catch (e) { state.ble.error = String(e.message || e); state.ble.running = false; errors.push(`Bluetooth: ${state.ble.error}`); } } };
  if (!on) await doBle(); // stopping: Bluetooth first; starting: after Wi-Fi (below)
  if (which.wifi) { try { on ? await startWifi() : await stopWifi(); } catch (e) { state.wifi.error = String(e.message || e); state.wifi.running = false; errors.push(`Wi-Fi: ${state.wifi.error}`); } }
  if (on) await doBle();
  else if (which.wifi && !which.ble) await retargetBle(); // Wi-Fi stopped alone: scanning may move back
  if (on && which.wifi && !which.ble) await retargetBle();
  if (which.sdr) {
    if (on && sdrRole.get() !== 'subghz') { state.sdr.error = 'The RTL-SDR is doing ADS-B: switch it to Sub-GHz to use it here'; }   // not a failure of the rest
    else if (on && await unitActive('sigil-kismet.service')) { state.sdr.error = 'Kismet is using the SDR: stop it on This PC first'; errors.push(`SDR: ${state.sdr.error}`); }
    else { try { if (!on) resumeSdr = false; on ? startSdr() : stopSdr(); } catch (e) { state.sdr.error = String(e.message || e); errors.push(`SDR: ${state.sdr.error}`); } }
  }
  pushState();
  return { ok: !errors.length, errors };
}

function setup({ ipcMain, allowed, sendToPage }) {
  send = sendToPage;
  // The RTL-SDR moved to ADS-B: free it.
  sdrRole.onChange((r) => { if (r !== 'subghz' && rtl) stopSdr(); });
  sdrRole.onBorrow((on) => {
    if (on) { if (rtl || state.sdr.running) { resumeSdr = true; stopSdr(); state.sdr.error = 'SIGINT > Spectrum has the RTL-SDR: rtl_433 starts again when it stops'; pushState(); } }
    else if (resumeSdr) { resumeSdr = false; state.sdr.error = null; setTimeout(startSdr, 800); }
  });
  // Never log this computer's own adapters or the boards Rune is linked to.
  bluescan.setup({
    onDevice: (dev) => { state.ble.devices = bluescan.state.devices; emit({ t: 'ble', dev }); },
    ownAddresses: () => [...ble.boardAddresses(), ...(lastAdapters || []).map((a) => a.address)],
  });
  // The scanner recovers by itself; mirror what it reports (adapter gone, discovery restarted).
  setInterval(() => {
    if (!state.ble.running) return;
    const e = bluescan.state.error || null, n = bluescan.state.restarts || 0;
    if (e !== state.ble.error || n !== state.ble.restarts) { state.ble.error = e; state.ble.restarts = n; pushState(); }
  }, 3000);
  ipcMain.handle('bt-roles-get', async (e) => { if (!allowed(e)) return null; const r = await btRoles(); lastAdapters = r.adapters; return r; });
  ipcMain.handle('bt-roles-set', async (e, roles) => {
    if (!allowed(e)) throw new Error('not allowed');
    const ok = (v) => v === 'off' || /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(String(v));
    const patch = {};
    if (roles && roles.board !== undefined) { if (!ok(roles.board) || roles.board === 'off') throw new Error('bad adapter'); patch.board = roles.board; }
    if (roles && roles.scan !== undefined) { if (!ok(roles.scan)) throw new Error('bad adapter'); patch.scan = roles.scan; }
    if (roles && roles.avoidReset !== undefined) patch.avoidReset = !!roles.avoidReset;
    ble.setRoles(patch);
    // A new scan adapter takes effect at once if scanning; the board adapter on the next start.
    if (patch.scan === 'off' && state.ble.running) await stopBle();
    else if ((patch.scan !== undefined || patch.avoidReset !== undefined) && state.ble.running) await retargetBle();
    const r = await btRoles(); lastAdapters = r.adapters; return r;
  });
  ipcMain.handle('capture-get', async (e) => (allowed(e) ? { ...state, helperInstalled: await unitInstalled(WIFI_UNIT) } : null));
  ipcMain.handle('capture-run', async (e, on, which) => { if (!allowed(e)) throw new Error('not allowed'); if (!lastAdapters) lastAdapters = (await btRoles()).adapters; return setRunning(!!on, which || undefined); });
}
async function shutdown() { await setRunning(false).catch(() => {}); }

module.exports = { setup, shutdown };
