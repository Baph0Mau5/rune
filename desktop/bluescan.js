// Bluetooth wardrive scanning (main process): continuous discovery on the adapter chosen for
// scanning, through BlueZ over D-Bus (no root). Every device heard (LE and classic) goes to the
// page as {address, name, rssi, classic}; the page stamps it with the GPS fix and logs it.
//
// It uses its own D-Bus connection: BlueZ keeps one discovery session per client, so the board
// scan in ble.js starting/stopping discovery never stops this one, even on the same adapter.
const dbus = require('dbus-next');
const { Variant } = dbus;

const POLL_MS = 2000;
const RESEND_MS = 30000;   // the drive log keeps one row per address per drive anyway
const val = (v) => (v && typeof v === 'object' && 'value' in v ? v.value : v);

let bus = null, adapterPath = null, timer = null, onDevice = () => {}, ownAddrs = () => [], paused = false;
const sent = new Map();    // address -> last sent ms
const state = { running: false, adapter: null, name: null, devices: 0, error: null };

async function objects() {
  const root = await bus.getProxyObject('org.bluez', '/');
  return root.getInterface('org.freedesktop.DBus.ObjectManager').GetManagedObjects();
}

// Discovery can stop under us (the adapter reset, or BlueZ ended it): start it again.
async function keepDiscovering(objs) {
  const ad = objs[adapterPath] && objs[adapterPath]['org.bluez.Adapter1'];
  if (!ad) { state.error = 'adapter went away: waiting for it'; return; }
  if (paused) return;
  if (val(ad.Discovering)) { state.error = null; return; }
  try {
    const a = (await bus.getProxyObject('org.bluez', adapterPath)).getInterface('org.bluez.Adapter1');
    try { await a.SetDiscoveryFilter({ Transport: new Variant('s', 'auto'), DuplicateData: new Variant('b', true) }); } catch { /* older BlueZ */ }
    await a.StartDiscovery();
    state.restarts = (state.restarts || 0) + 1;
    state.error = null;
  } catch (e) { if (!/InProgress/.test(e.type || e.message)) state.error = `discovery: ${e.message || e}`; }
}

async function poll() {
  if (!adapterPath) return;
  let objs;
  try { objs = await objects(); } catch (e) { state.error = String(e.message || e); return; }
  await keepDiscovering(objs);
  const own = new Set(ownAddrs().map((a) => a.toUpperCase()));
  const now = Date.now();
  for (const [p, ifs] of Object.entries(objs)) {
    const d = ifs['org.bluez.Device1'];
    if (!d || !p.startsWith(adapterPath + '/')) continue;
    const rssi = val(d.RSSI);
    if (rssi === undefined || rssi === null) continue;          // cached, not heard this session
    const address = String(val(d.Address) || '').toUpperCase();
    if (!address || own.has(address)) continue;
    if (now - (sent.get(address) || 0) < RESEND_MS) continue;
    sent.set(address, now);
    const mfg = val(d.ManufacturerData);
    onDevice({
      // Name only: BlueZ's Alias falls back to the address for devices that send no name.
      address, name: val(d.Name) || '', rssi,
      // A Class of Device only comes from classic (BR/EDR) inquiry; LE adverts never carry one.
      classic: val(d.Class) !== undefined,
      addressType: val(d.AddressType) || null,
      mfgr: mfg && typeof mfg === 'object' ? Number(Object.keys(mfg)[0]) : null,
    });
  }
  state.devices = sent.size;
}

/** Start scanning on the adapter with this address. */
async function start(address, adaptersInfo) {
  if (state.running) return;
  const a = adaptersInfo.find((x) => x.address === address);
  if (!a) throw new Error(`Bluetooth adapter ${address} is not present`);
  bus = bus || dbus.systemBus();
  const o = await bus.getProxyObject('org.bluez', a.path);
  const ad = o.getInterface('org.bluez.Adapter1');
  const props = o.getInterface('org.freedesktop.DBus.Properties');
  if (!val(await props.Get('org.bluez.Adapter1', 'Powered'))) {
    try { await props.Set('org.bluez.Adapter1', 'Powered', new Variant('b', true)); }
    catch (e) { throw new Error(`${a.name} is off and could not be powered on (rfkill?): ${e.message || e}`); }
  }
  try { await ad.SetDiscoveryFilter({ Transport: new Variant('s', 'auto'), DuplicateData: new Variant('b', true) }); } catch { /* older BlueZ */ }
  try { await ad.StartDiscovery(); } catch (e) { if (!/InProgress/.test(e.type || e.message)) throw e; }
  adapterPath = a.path;
  sent.clear();
  Object.assign(state, { running: true, adapter: a.address, name: a.name, devices: 0, error: null });
  timer = setInterval(poll, POLL_MS);
  poll();
}

async function stop() {
  clearInterval(timer); timer = null;
  paused = false;
  if (bus && adapterPath) {
    try { await (await bus.getProxyObject('org.bluez', adapterPath)).getInterface('org.bluez.Adapter1').StopDiscovery(); } catch { /* not scanning */ }
  }
  adapterPath = null;
  state.running = false;
}

/** Pause discovery (keep the session) while the shared Wi-Fi card recovers; resume restarts it. */
async function pause() {
  if (!state.running || paused) return;
  paused = true;
  try { await (await bus.getProxyObject('org.bluez', adapterPath)).getInterface('org.bluez.Adapter1').StopDiscovery(); } catch { /* gone */ }
}
function resume() { paused = false; } // the next poll starts discovery again

function setup({ onDevice: cb, ownAddresses }) { onDevice = cb; ownAddrs = ownAddresses || (() => []); }

module.exports = { setup, start, stop, pause, resume, state, isPaused: () => paused };
