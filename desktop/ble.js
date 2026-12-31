// Bluetooth link to Sigil boards on Linux, through BlueZ over D-Bus (main process).
// Boards advertise "Sigil-<ID>" with the SIGILSENSE service. CMD takes the same text commands
// as the serial console; EVT notifies status JSON lines ending in '\n'.
// Pairing: screen boards show a 6-digit code (entered in Rune); screenless boards just work.
// A board only accepts NEW bonds in the first 2 minutes after it powers on.
// Biscuits (Biscuit Shop, protocol per codehedge.github.io/Biscuit-Wiki/3rd-party-integration):
// open characteristics, CMD:/RSP:/STATUS:/DATA: text lines, TIME:REQUEST answered with TIME:SYNC.
const fs = require('fs');
const { chipName } = require('./chips');
const runelink = require('./runelink');
const hvnt3r = require('./hvnt3r');
const path = require('path');
const { nodeLog } = require('./nodelog');
const gl = require('./ghostlink');
const lf = require('./linkfail');
const dbus = require('dbus-next');
const { Interface } = dbus.interface;
const { Variant, DBusError } = dbus;

const SVC = '53494749-4c53-454e-5345-000000000000';
const CMD = '53494749-4c53-454e-5345-000000000001';
const EVT = '53494749-4c53-454e-5345-000000000002';
const OTA = '53494749-4c53-454e-5345-000000000003';   // firmware update chunks (sigil-sense ota.c)
const B_SVC = '4fafc201-1fb5-459e-8fcc-c5c9c331914b';
const B_CMD = 'beb5483e-36e1-4688-b7f5-ea07361b26a8';
const B_RSP = 'beb5483e-36e1-4688-b7f5-ea07361b26a9';
const B_STATUS = 'beb5483e-36e1-4688-b7f5-ea07361b26aa';
// Flipper Zero running the Sigil app (sigil-sense/flipper): its serial service bridges to the
// Sigil board on the Flipper's GPIO header (e.g. the BFFB v2). Same text commands and JSON lines
// as a Sigil board. Flipper ads carry a 0x308x service UUID; the serial service shows after connect.
const F_SVC = '8fe5b3d5-2e7f-4a98-2a48-7acc60fe0000';
const F_RX = '19ed82ae-ed21-4c9d-4145-228e62fe0000';  // host writes (to the board)
const F_TX = '19ed82ae-ed21-4c9d-4145-228e61fe0000';  // Flipper indicates (from the board)
const isFlipperAd = (uuids) => uuids.includes(F_SVC) || uuids.some((u) => /^0000308[0-9a-f]-0000-1000-8000-00805f9b34fb$/.test(u));
const DIS_MODEL = '00002a24-0000-1000-8000-00805f9b34fb';
const DIS_FW = '00002a26-0000-1000-8000-00805f9b34fb';
const DIS_SW = '00002a28-0000-1000-8000-00805f9b34fb';
const DIS_MFR = '00002a29-0000-1000-8000-00805f9b34fb'; // "Umbravox" on an Umbravox in its Biscuit bridge mode
const AGENT_PATH = '/com/rune/agent';
// "2026-05-01T14:30:00-04:00": local time with its offset, as TIME:SYNC wants.
function isoLocal(d = new Date()) {
  const p = (n) => String(Math.abs(n)).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${off >= 0 ? '+' : '-'}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const val = (v) => (v && typeof v === 'object' && 'value' in v ? v.value : v);

let bus = null, adapterPath = null, send = () => {}, prefsFile = null;
let scanning = false, scanTimer = null, scanStop = null, wantScanUntil = 0, connecting = 0, passkeyWait = null;
const links = new Map(); // address -> { want, state, cmd, evt, buf, devProps, queue }

// ---------- pairing agent (Rune asks the person for the code on the board's screen, or to confirm
// the number both show: numeric comparison, for boards with a screen and buttons) ----------
class Agent extends Interface {
  Release() {}
  RequestPasskey(device) {
    const address = addrOf(device);
    send({ type: 'passkey', address });
    return new Promise((resolve, reject) => {
      passkeyWait = { address, resolve, reject };
      setTimeout(() => { if (passkeyWait && passkeyWait.address === address) { passkeyWait = null; reject(new DBusError('org.bluez.Error.Canceled', 'no code entered')); } }, 90000);
    });
  }
  RequestPinCode() { throw new DBusError('org.bluez.Error.Rejected', 'Sigil boards use a 6-digit passkey'); }
  DisplayPasskey() {}
  DisplayPinCode() {}
  // Numeric comparison: the board shows the same number and waits for OK there too. Rune asks the
  // person to confirm (page answers with passkey('confirm')); never accepted on its own.
  RequestConfirmation(device, passkey) {
    const address = addrOf(device);
    send({ type: 'passkey', address, mode: 'confirm', number: Number(passkey) });
    return new Promise((resolve, reject) => {
      passkeyWait = { address, resolve, reject, confirm: true };
      setTimeout(() => { if (passkeyWait && passkeyWait.address === address) { passkeyWait = null; send({ type: 'passkey', address: null }); reject(new DBusError('org.bluez.Error.Canceled', 'not confirmed')); } }, 30000);
    });
  }
  RequestAuthorization() {}
  AuthorizeService() {}
  Cancel() { if (passkeyWait) { passkeyWait.reject(new DBusError('org.bluez.Error.Canceled', 'canceled')); passkeyWait = null; } send({ type: 'passkey', address: null }); }
}
Agent.configureMembers({ methods: {
  Release: {}, RequestPasskey: { inSignature: 'o', outSignature: 'u' }, RequestPinCode: { inSignature: 'o', outSignature: 's' },
  DisplayPasskey: { inSignature: 'ouq' }, DisplayPinCode: { inSignature: 'os' }, RequestConfirmation: { inSignature: 'ou' },
  RequestAuthorization: { inSignature: 'o' }, AuthorizeService: { inSignature: 'os' }, Cancel: {},
} });

const addrOf = (p) => String(p).split('/dev_')[1]?.split('/')[0]?.replace(/_/g, ':') ?? '';
const devPath = (a) => `${adapterPath}/dev_${a.replace(/:/g, '_')}`;

// Windows: no BlueZ. Boards link through a Rune Link dongle (runelink.js) or plug in by USB (serial.js);
// Windows' own Bluetooth is not used yet.
const WIN = process.platform === 'win32';
const WIN_NO_BT = 'On Windows, boards connect through a Rune Link USB dongle, or plugged in by USB. Plug in a Rune Link to pair and connect Bluetooth boards.';
async function init() {
  if (WIN) throw new Error(WIN_NO_BT);
  if (bus) return;
  bus = dbus.systemBus();
  const root = await bus.getProxyObject('org.bluez', '/');
  const objs = await root.getInterface('org.freedesktop.DBus.ObjectManager').GetManagedObjects();
  // The adapter for board links: the one chosen on Wi-Fi > This PC, else the built-in one when
  // there are several (a USB dongle is better left for wardrive scanning), else the only one.
  const list = adapterList(objs);
  if (!list.length) throw new Error('No Bluetooth adapter found. Is Bluetooth switched on?');
  const want = readPrefs().boardAdapter;
  const pick = list.find((x) => x.address === want) || (list.length > 1 && list.find((x) => !x.usb)) || list[0];
  adapterPath = pick.path;
  bus.export(AGENT_PATH, new Agent('org.bluez.Agent1'));
  const mgr = (await bus.getProxyObject('org.bluez', '/org/bluez')).getInterface('org.bluez.AgentManager1');
  try { await mgr.RegisterAgent(AGENT_PATH, 'KeyboardDisplay'); } catch (e) { if (!/AlreadyExists/.test(e.type || e.message)) throw e; }
}

/** Bluetooth adapters BlueZ has: path, address, name, and whether it is a USB dongle. */
function adapterList(objs) {
  return Object.keys(objs).filter((p) => objs[p]['org.bluez.Adapter1']).sort().map((p) => {
    const a = objs[p]['org.bluez.Adapter1'];
    const hci = p.split('/').pop();
    let usb = false, usbDevice = null, chip = null;
    try {
      const dev = fs.realpathSync(`/sys/class/bluetooth/${hci}/device`);
      usb = /\/usb\d/.test(dev);
      if (usb) usbDevice = path.basename(path.dirname(dev)); // "1-1.4.4": the USB device, not the interface
      chip = chipName(dev, 'bt');
    } catch { /* no sysfs */ }
    // Named after the chip (BlueZ's own name is just the hostname: "Tank", "Tank #2").
    const alias = val(a.Alias) || val(a.Name) || hci;
    return { path: p, hci, address: String(val(a.Address) || '').toUpperCase(), name: chip || alias, alias, powered: !!val(a.Powered), usb, usbDevice };
  });
}

async function managed() {
  const root = await bus.getProxyObject('org.bluez', '/');
  return root.getInterface('org.freedesktop.DBus.ObjectManager').GetManagedObjects();
}

async function adapter() {
  const o = await bus.getProxyObject('org.bluez', adapterPath);
  return { a: o.getInterface('org.bluez.Adapter1'), p: o.getInterface('org.freedesktop.DBus.Properties') };
}

/** Sigil boards BlueZ knows about: advertising now, or paired before. */
async function listBoards() {
  const objs = await managed();
  const out = [];
  for (const [p, ifs] of Object.entries(objs)) {
    const d = ifs['org.bluez.Device1'];
    if (!d || !p.startsWith(adapterPath + '/')) continue;
    const name = val(d.Name) || val(d.Alias) || '';
    const uuids = (val(d.UUIDs) || []).map((u) => String(u).toLowerCase());
    const sigil = /^(Sigil|Scope)-/.test(name) || uuids.includes(SVC);
    const biscuit = !sigil && (uuids.includes(B_SVC) || name === 'Biscuit');
    // GhostLink boards (Umbravox's WarDriveGo mode, MochiBridge) run through the Biscuit path (ghostlink.js).
    const ghost = !sigil && !biscuit && gl.isAd(uuids, name);
    const flipper = !sigil && !biscuit && !ghost && isFlipperAd(uuids);
    if (!sigil && !biscuit && !ghost && !flipper) continue;
    const address = val(d.Address);
    out.push({ address, kind: sigil ? 'sigil' : biscuit || ghost ? 'biscuit' : 'flipper', ...(ghost ? { flavor: 'ghostlink', maker: gl.maker(name) } : {}),
      name: ghost ? name || `GhostLink ${address.replace(/:/g, '').slice(-4)}` : biscuit ? `Biscuit ${address.replace(/:/g, '').slice(-4)}` : flipper ? `Flipper ${name || address.slice(-5)}` : name,
      rssi: d.RSSI ? val(d.RSSI) : null, paired: !!val(d.Paired), connected: !!val(d.Connected), link: links.get(address)?.state ?? 'off' });
  }
  return out.sort((x, y) => (y.rssi ?? -200) - (x.rssi ?? -200));
}

// The person's scan lasts 2 minutes. Discovery pauses while a board is connecting (it makes
// connections unreliable) and resumes afterwards, so the next board keeps showing up.
const SCAN_MS = 120000;
async function discovery(on) {
  const { a } = await adapter();
  if (on) {
    try { await a.SetDiscoveryFilter({ Transport: new Variant('s', 'le'), DuplicateData: new Variant('b', true) }); } catch { /* older BlueZ */ }
    try { await a.StartDiscovery(); } catch (e) { if (!/InProgress/.test(e.type || e.message)) throw e; }
  } else {
    try { await a.StopDiscovery(); } catch { /* not scanning */ }
  }
  scanning = on;
}
const tick = async () => { try { send({ type: 'boards', boards: await listBoards() }); } catch { /* adapter gone */ } };

async function scan(on) {
  await init();
  clearTimeout(scanStop); scanStop = null;
  if (on) {
    wantScanUntil = Date.now() + SCAN_MS;
    if (!connecting) await discovery(true);
    if (!scanTimer) scanTimer = setInterval(tick, 1500);
    scanStop = setTimeout(() => scan(false).catch(() => {}), SCAN_MS);
  } else {
    wantScanUntil = 0;
    clearInterval(scanTimer); scanTimer = null;
    await discovery(false);
  }
  send({ type: 'scan', on: !!on });
  tick();
}

async function pauseScan() {
  connecting++;
  if (scanning) await discovery(false).catch(() => {});
}
async function resumeScan() {
  connecting = Math.max(0, connecting - 1);
  if (!connecting && Date.now() < wantScanUntil && !scanning) await discovery(true).catch(() => {});
}

function setState(address, state, extra = {}) {
  const l = links.get(address);
  if (l) l.state = state;
  // While a Rune Link holds the boards, this path's own links are only winding down (handToLink):
  // their last 'off' would land after the Link's 'connected' and mark a live board as off.
  if (runelink.active()) return;
  send({ type: 'state', address, state, ...(l && l.noApp && state !== 'connected' ? { hint: NOAPP } : {}), ...extra });
}

async function waitFor(fn, ms, what) {
  const t0 = Date.now();
  for (;;) { if (await fn()) return; if (Date.now() - t0 > ms) throw new Error(`Timed out waiting for ${what}.`); await sleep(250); }
}

/** Connect (pairing first if needed), subscribe to EVT, and keep the link up until disconnect(). */
async function connect(address) {
  await init();
  let l = links.get(address);
  if (l && l.want) return;
  l = { want: true, state: 'connecting', buf: '', queue: Promise.resolve(), cmd: null, evt: null, devProps: null, kind: null, poll: null };
  links.set(address, l);
  remember(address, true);
  loop(address, l);
}

// A Flipper counts only while its Sigil app answers (as in runelink.js): with the app closed its
// stock Bluetooth still takes the link. Rune drops it and checks again every 2 minutes.
const NOAPP_MS = 2 * 60 * 1000, NOAPP_WAIT = 6000;
const NOAPP = 'The Flipper is in range, but its Sigil app is not running, so Rune leaves it alone and checks again every 2 minutes. Open Apps > GPIO > Sigil on the Flipper to use it.';

// BlueZ errors that mean nothing answered (board switched off or out of range).
const AWAY = /InProgress|In Progress|abort-by-local|page-timeout|Page Timeout|connection-timeout|Board not found|NotAvailable|Host is down|Software caused connection abort|Timed out waiting for the board's services/i;

// Drop a link BlueZ may hold stuck (Connected with no services) so the next try connects afresh.
// Bounded: BlueZ can sit on a Disconnect for a link the controller no longer has.
async function dropStuck(address) {
  const done = (async () => { await (await bus.getProxyObject('org.bluez', devPath(address))).getInterface('org.bluez.Device1').Disconnect(); })().catch(() => {});
  await Promise.race([done, sleep(3000)]);
}

async function loop(address, l) {
  let tries = 0;
  l.fail = lf.fresh();
  while (l.want) {
    const t0 = Date.now();
    try {
      await pauseScan();
      try { await linkUp(address, l); } finally { await resumeScan(); }
      tick();
      if (!l.noApp) tries = 0;
      l.fail = lf.noteSuccess();
      await waitFor(async () => !l.want || l.state !== 'connected', 1e12, 'disconnect');
      clearInterval(l.poll); l.poll = null;
      if (l.want && l.noApp && !l.heard) { setState(address, 'waiting'); await sleep(NOAPP_MS); continue; }
    } catch (e) {
      const msg = e.text || e.message || String(e);
      if (!l.want) break;
      clearInterval(l.poll); l.poll = null;
      if (lf.dropStuckLink(msg)) await dropStuck(address);
      const seen = lf.noteFailure(l.fail, { ms: Date.now() - t0, msg, paired: !!l.paired });
      l.fail = seen.track;
      const auth = l.kind !== 'biscuit' && /Authentication|Rejected|Canceled|AuthenticationFailed/i.test(e.type || msg);
      // Nothing answered: the board is off or out of range. Not an error; keep trying quietly.
      if (!auth && AWAY.test(msg)) {
        tries++;
        // A board that answers and drops the link at once has forgotten its pairing: say so, it will not fix itself.
        setState(address, 'waiting', seen.lostBond ? { error: lf.LOST_BOND } : {});
        // Off or away: try again soon at first, then less and less often (up to every 5 minutes).
        await sleep(tries < 3 ? 5000 : Math.min(5 * 60 * 1000, 20000 * 2 ** (tries - 3)));
        continue;
      }
      const pairMsg = l.kind === 'flipper' ? 'Pairing failed. Enter the 6-digit code the Flipper shows, and keep its screen awake.' : 'Pairing was refused. Restart the board, then pair within 2 minutes of it powering on.';
      setState(address, 'error', { error: auth ? pairMsg : msg });
      if (auth && !l.paired) { l.want = false; remember(address, false); break; }
    }
    if (!l.want) break;
    tries++;
    setState(address, 'reconnecting', { tries });
    await sleep(Math.min(10000, 2000 * tries));
  }
  dropListeners(l);
  setState(address, 'off');
  links.delete(address);
}

async function linkUp(address, l) {
  const p = devPath(address);
  const obj = await bus.getProxyObject('org.bluez', p).catch(() => null);
  if (!obj) throw new Error('Board not found. Scan again with the board switched on and near.');
  const dev = obj.getInterface('org.bluez.Device1');
  const props = obj.getInterface('org.freedesktop.DBus.Properties');
  const get = async (k) => val(await props.Get('org.bluez.Device1', k));
  const uuids = ((await get('UUIDs').catch(() => [])) || []).map((u) => String(u).toLowerCase());
  const name = (await get('Name').catch(() => '')) || '';
  if (!l.kind) {
    const sigil = /^(Sigil|Scope)-/.test(name) || uuids.includes(SVC);
    const bisc = !sigil && (uuids.includes(B_SVC) || name === 'Biscuit');
    l.ghost = !sigil && !bisc && gl.isAd(uuids, name);
    l.kind = bisc || l.ghost ? 'biscuit' : !sigil && isFlipperAd(uuids) ? 'flipper' : 'sigil';
  }
  l.paired = await get('Paired');
  if (!l.paired && l.kind !== 'biscuit') {
    setState(address, 'pairing');
    await dev.Pair();
    l.paired = true;
  }
  try { await props.Set('org.bluez.Device1', 'Trusted', new Variant('b', true)); } catch { /* fine */ }
  if (l.state !== 'waiting') setState(address, 'connecting');
  if (!(await get('Connected'))) await dev.Connect();
  await waitFor(async () => (await get('ServicesResolved')) === true, 20000, 'the board\'s services');

  const objs = await managed();
  const charPath = (uuid) => Object.keys(objs).find((k) => k.startsWith(p + '/') && objs[k]['org.bluez.GattCharacteristic1'] && val(objs[k]['org.bluez.GattCharacteristic1'].UUID) === uuid);
  const biscuit = l.kind === 'biscuit', flipper = l.kind === 'flipper';
  // A board that advertised as GhostLink can also be found by its services once connected.
  if (!l.ghost && biscuit && !charPath(B_CMD) && charPath(gl.RX)) l.ghost = true;
  const ghost = l.ghost;
  const cp = charPath(ghost ? gl.RX : biscuit ? B_CMD : flipper ? F_RX : CMD), ep = charPath(ghost ? gl.TX : biscuit ? B_RSP : flipper ? F_TX : EVT);
  if (!cp || !ep) throw new Error(ghost ? 'This board has no GhostLink service: turn its BRIDGE on.' : biscuit ? 'This Biscuit has no control service.' : flipper ? 'This Flipper has no serial service.' : 'This board has no Sigil control service (old firmware?).');
  l.cmd = (await bus.getProxyObject('org.bluez', cp)).getInterface('org.bluez.GattCharacteristic1');
  const op = !biscuit && !flipper ? charPath(OTA) : null;   // boards with over-the-air updates
  l.ota = op ? (await bus.getProxyObject('org.bluez', op)).getInterface('org.bluez.GattCharacteristic1') : null;
  const evtObj = await bus.getProxyObject('org.bluez', ep);
  l.evt = evtObj.getInterface('org.bluez.GattCharacteristic1');
  const evtProps = evtObj.getInterface('org.freedesktop.DBus.Properties');
  l.buf = ''; l.rx = new gl.Rx();
  // dbus-next hands out a new proxy on every connect, so clearing the new one is not enough:
  // drop the listeners of the previous connection too, or every line arrives once per
  // reconnect (seen on a drive: 19 copies of each Flipper line after the link kept dropping).
  dropListeners(l);
  l.evtProps = evtProps;
  evtProps.removeAllListeners('PropertiesChanged');
  evtProps.on('PropertiesChanged', (iface, changed) => {
    if (iface !== 'org.bluez.GattCharacteristic1' || !changed.Value) return;
    if (ghost) {
      for (const raw of l.rx.push(val(changed.Value))) {
        nodeLog('<', address, raw);
        l.heard = true;
        for (const line of gl.toBiscuit(raw)) send({ type: 'line', address, kind: 'biscuit', line });
      }
      return;
    }
    l.buf += Buffer.from(val(changed.Value)).toString('utf8');
    let i;
    while ((i = l.buf.indexOf('\n')) >= 0) {
      const line = l.buf.slice(0, i).trim(); l.buf = l.buf.slice(i + 1);
      if (!line) continue;
      if (biscuit && line.startsWith('TIME:REQUEST')) write(address, `TIME:SYNC:${isoLocal()}`);
      if (l.kind === 'biscuit') nodeLog('<', address, line);
      const first = !l.heard;
      l.heard = true;
      send({ type: 'line', address, kind: l.kind, line });
      if (first && flipper && l.state === 'connected') { l.noApp = false; setState(address, 'connected', { kind: l.kind }); }
    }
    if (l.buf.length > 8192) l.buf = '';
  });
  props.removeAllListeners('PropertiesChanged');
  props.on('PropertiesChanged', (iface, changed) => {
    if (iface === 'org.bluez.Device1' && changed.Connected && val(changed.Connected) === false && l.state === 'connected') setState(address, 'lost');
  });
  l.devProps = props;
  l.heard = false;
  await l.evt.StartNotify();
  if (flipper) {
    // Shown as connecting until the Sigil app answers; let go if it does not (see NOAPP).
    l.state = 'connected';
    if (!runelink.active()) send({ type: 'state', address, state: 'connecting', kind: l.kind, ...(l.noApp ? { hint: NOAPP } : {}) });
    const check = () => setTimeout(() => {
      if (links.get(address) !== l || l.state !== 'connected' || l.heard) return;
      if (passkeyWait && passkeyWait.address === address) return check();
      l.noApp = true;
      console.warn(`[ble] ${address} Flipper without its Sigil app: trying again in ${NOAPP_MS / 1000} s`);
      dev.Disconnect().catch(() => {});
    }, NOAPP_WAIT);
    check();
  } else setState(address, 'connected', { kind: l.kind });
  if (ghost) {
    // The board sends WD:CAPS once subscribed (and its access points about 3 s later): until then, its advertised name.
    send({ type: 'line', address, kind: 'biscuit', line: JSON.stringify({ t: 'binfo', model: name || 'GhostLink board', mfr: gl.maker(name), link: 'ghostlink' }) });
    return;
  }
  if (!biscuit) {
    // A Flipper only bridges while its Sigil app is open; say so if nothing comes back.
    for (const c of ['info', 'gps', 'batt', 'sd', 'cluster']) write(address, c);
    return;
  }

  // Biscuit: model and firmware from Device Information, then the Status JSON every 15 s
  // (what Biscuit's own app does; the wiki says not to send keepalive pings).
  const readStr = async (uuid) => {
    const cpth = charPath(uuid);
    if (!cpth) return undefined;
    const c = (await bus.getProxyObject('org.bluez', cpth)).getInterface('org.bluez.GattCharacteristic1');
    return Buffer.from(await c.ReadValue({})).toString('utf8').replace(/\0+$/, '');
  };
  const info = { t: 'binfo', model: await readStr(DIS_MODEL).catch(() => undefined), fw: await readStr(DIS_FW).catch(() => undefined), sw: await readStr(DIS_SW).catch(() => undefined), mfr: await readStr(DIS_MFR).catch(() => undefined), link: 'biscuit' };
  send({ type: 'line', address, kind: 'biscuit', line: JSON.stringify(info) });
  const status = async () => {
    try { const j = await readStr(B_STATUS); if (j) send({ type: 'line', address, kind: 'biscuit', line: JSON.stringify({ t: 'bstatus', ...JSON.parse(j) }) }); } catch { /* next time */ }
  };
  status();
  clearInterval(l.poll); l.poll = setInterval(status, 15000);
}

function dropListeners(l) {
  for (const k of ['evtProps', 'devProps']) {
    if (l[k]) { try { l[k].removeAllListeners('PropertiesChanged'); } catch { /* gone */ } l[k] = null; }
  }
}

function write(address, line) {
  const l = links.get(address);
  if (l && l.ghost) { line = gl.fromBiscuit(line); if (line == null) return Promise.resolve(); }
  nodeLog('>', address, line);
  if (!l || !l.cmd) return Promise.reject(new Error('Board not connected.'));
  const data = Buffer.from(String(line).slice(0, l.ghost ? 190 : 500) + '\n', 'utf8');
  l.queue = l.queue.then(() => l.cmd.WriteValue(data, { type: new Variant('s', 'request') })).catch((e) => send({ type: 'state', address, state: l.state, error: 'Command failed: ' + (e.text || e.message) }));
  return l.queue;
}

async function disconnect(address, forget) {
  const l = links.get(address);
  if (l) l.want = false;
  remember(address, false);
  try {
    const obj = await bus.getProxyObject('org.bluez', devPath(address));
    await obj.getInterface('org.bluez.Device1').Disconnect();
  } catch { /* already gone */ }
  if (forget) { try { const { a } = await adapter(); await a.RemoveDevice(devPath(address)); } catch { /* not known */ } }
  if (!l) setState(address, 'off');
  send({ type: 'boards', boards: await listBoards().catch(() => []) });
}

// ---------- remembered boards (reconnect when Rune starts) ----------
function readPrefs() { try { return JSON.parse(fs.readFileSync(prefsFile, 'utf8')); } catch { return { boards: [] }; } }
// Boards Rune keeps but parks (a BFFB on a Flipper Rune keeps): remembered, never auto-connected.
// Saved so a restart does not link the board for a moment before the page parks it again.
const parkedNow = () => readPrefs().parked || [];
const wanted = () => { const p = readPrefs(); const park = new Set(p.parked || []); return (p.boards || []).filter((a) => !park.has(a)); };
function setParked(address, on) {
  if (!prefsFile) return;
  const p = readPrefs();
  p.parked = (p.parked || []).filter((a) => a !== address);
  if (on) p.parked.push(address);
  try { fs.mkdirSync(path.dirname(prefsFile), { recursive: true }); fs.writeFileSync(prefsFile, JSON.stringify(p)); } catch { /* best effort */ }
}
function remember(address, on) {
  if (!prefsFile) return;
  const p = readPrefs();
  p.boards = p.boards.filter((a) => a !== address);
  if (on) p.boards.push(address);
  try { fs.mkdirSync(path.dirname(prefsFile), { recursive: true }); fs.writeFileSync(prefsFile, JSON.stringify(p)); } catch { /* best effort */ }
}

const ADDR = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i;

// ---------- Rune Link handover ----------
// Plugged in: the dongle takes the board links (this computer's Bluetooth lets go of them, the
// remembered list stays as it is). Unplugged: this computer's Bluetooth takes them back.
async function handToLink() {
  if (scanning) { wantScanUntil = 0; clearInterval(scanTimer); scanTimer = null; await discovery(false).catch(() => {}); }
  for (const [address, l] of links) {
    l.want = false;
    try { await (await bus.getProxyObject('org.bluez', devPath(address))).getInterface('org.bluez.Device1').Disconnect(); } catch { /* gone */ }
  }
  runelink.auto();
}
async function takeBackFromLink() {
  // Windows: nothing to take them back to. They wait for a Rune Link.
  if (WIN) { for (const a of wanted()) send({ type: 'state', address: a, state: 'waiting', error: 'Rune Link unplugged: plug it in again to reconnect this board.' }); return; }
  await init().catch(() => {});
  for (const a of wanted()) connect(a);
}

/** Wire up the IPC handlers. `allowed(e)` checks the call comes from Rune's own page. */
// For ota.js: send a command line, or write one firmware chunk, by whichever path holds the board.
let api = null;
function bleApi() { return api; }

function setup({ ipcMain, allowed, sendToPage, userData, serial, documents }) {
  send = sendToPage;
  prefsFile = path.join(userData, 'bluetooth.json');
  hvnt3r.setup({ sendToPage, documents });
  runelink.setup({ sendToPage, userData, remembered: wanted, onAttach: () => { handToLink().catch(() => {}); }, onDetach: () => { takeBackFromLink().catch(() => {}); } });
  const viaLink = () => runelink.active();
  api = {
    sendLine: (a, line) => (hvnt3r.isHvnt3r(a) ? hvnt3r.write(a, line) : isUsb(a) ? serial.write(a, line) : viaLink() ? runelink.write(addr(a), line) : write(addr(a), line)),
    otaWrite: (a, buf) => {
      if (isUsb(a)) return Promise.reject(new Error('Over USB, flash it with the Flasher instead.'));
      if (viaLink()) return runelink.writeOta(addr(a), buf);
      const l = links.get(addr(a));
      if (!l || !l.ota) return Promise.reject(new Error('This board has no update service (it needs one USB flash first).'));
      return l.ota.WriteValue(buf, { type: new Variant('s', 'request') });
    },
  };
  const guard = (fn) => async (e, ...a) => { if (!allowed(e)) throw new Error('not allowed'); return fn(...a); };
  const addr = (a) => { if (!ADDR.test(String(a))) throw new Error('bad address'); return String(a).toUpperCase(); };
  // Boards on USB (desktop/serial.js) share these calls; their addresses are "usb:<by-id name>".
  const USB = /^usb:usb-[A-Za-z0-9_:.-]{1,120}$/;
  const isUsb = (a) => !!serial && USB.test(String(a));
  ipcMain.handle('ble-scan', guard((on) => (viaLink() ? runelink.scan(!!on) : scan(!!on))));
  ipcMain.handle('ble-list', guard(async () => { if (viaLink()) return runelink.listBoards(); if (WIN) return []; await init(); return listBoards(); }));
  ipcMain.handle('ble-connect', guard((a) => {
    if (hvnt3r.isHvnt3r(a)) return hvnt3r.connect();
    if (isUsb(a)) return serial.connect(a);
    if (viaLink()) { remember(addr(a), true); return runelink.connect(addr(a)); }
    return connect(addr(a));
  }));
  ipcMain.handle('ble-disconnect', guard((a, forget) => {
    if (hvnt3r.isHvnt3r(a)) return hvnt3r.disconnect();
    if (isUsb(a)) return serial.disconnect(a);
    if (forget) setParked(addr(a), false);
    if (viaLink()) { remember(addr(a), false); return runelink.disconnect(addr(a), !!forget); }
    return disconnect(addr(a), !!forget);
  }));
  // A board Rune keeps but does not need a link to right now (a BFFB on a connected Flipper):
  // drop its link without forgetting it, and connect it again when asked.
  ipcMain.handle('ble-park', guard((a, on) => {
    const x = addr(a);
    setParked(x, on);
    if (viaLink()) return on ? runelink.disconnect(x, false) : runelink.connect(x);
    if (!on) return connect(x);
    const l = links.get(x);
    if (l) l.want = false;
    return bus.getProxyObject('org.bluez', devPath(x)).then((o) => o.getInterface('org.bluez.Device1').Disconnect()).catch(() => {});
  }));
  ipcMain.handle('ble-send', guard((a, line) => {
    const l = String(line).replace(/[\r\n]/g, ' ');
    if (hvnt3r.isHvnt3r(a)) return hvnt3r.write(String(a), l);
    if (isUsb(a)) return serial.write(a, l);
    return viaLink() ? runelink.write(addr(a), l) : write(addr(a), l);
  }));
  ipcMain.handle('runelink-info', guard(() => runelink.info()));
  // T-Dongle bundle: turn a Rune Link into a sigil-sense node; its USB port is probed again after.
  ipcMain.handle('runelink-assign', guard((address, mac) => runelink.assign(addr(address), mac ? String(mac) : null)));
  ipcMain.handle('runelink-balance', guard(() => runelink.balance()));
  ipcMain.handle('runelink-mode', guard((port, to) => { runelink.setMode(String(port), String(to)); if (serial) serial.reprobe(String(port)); }));
  ipcMain.handle('ble-passkey', guard((code) => {
    if (runelink.passkey(code)) return;
    if (!passkeyWait) return;
    const w = passkeyWait; passkeyWait = null;
    if (w.confirm) { if (code === 'confirm') w.resolve(); else w.reject(new DBusError('org.bluez.Error.Rejected', 'not confirmed')); return; }
    if (code == null || code === '') w.reject(new DBusError('org.bluez.Error.Canceled', 'canceled'));
    else if (!/^\d{6}$/.test(String(code))) w.reject(new DBusError('org.bluez.Error.Rejected', 'bad code'));
    else w.resolve(Number(code));
  }));
  ipcMain.handle('ble-auto', guard(async () => {
    if (serial) serial.start();   // the page is up: start watching USB ports (and re-announce open ones)
    hvnt3r.start();               // and look for a Sigil-Hvnt3r on the network (desktop/hvnt3r.js)
    if (viaLink()) { send({ type: 'runelink', link: runelink.info() }); return runelink.auto(); }
    if (WIN) return wanted();   // they connect when a Rune Link is plugged in (handToLink)
    await init();
    const w = wanted();
    for (const a of w) connect(a);
    return w;
  }));
  ipcMain.handle('ble-parked', guard(() => parkedNow()));
  ipcMain.handle('ble-links', guard(() => [...links.entries()].map(([address, l]) => ({ address, state: l.state, kind: l.kind })).concat(runelink.linksList())));
}

/** Adapters and the roles chosen for them (boards / wardrive scan), for bluescan.js and the page. */
async function adapters() {
  await init().catch(() => {});
  const objs = bus ? await managed() : {};
  const p = readPrefs();
  const list = adapterList(objs);
  const boardNow = list.find((x) => x.path === adapterPath);
  return { adapters: list, boardAdapter: p.boardAdapter || (boardNow && boardNow.address) || null, boardAdapterInUse: boardNow ? boardNow.address : null, scanAdapter: p.scanAdapter,
    // Default on: the USB card resets every 8-10 s when its Bluetooth scans while its Wi-Fi captures.
    avoidReset: p.scanAvoidReset === undefined ? true : !!p.scanAvoidReset };
}
function setRoles({ board, scan, avoidReset }) {
  const p = readPrefs();
  if (board !== undefined) p.boardAdapter = board;
  if (scan !== undefined) p.scanAdapter = scan;
  if (avoidReset !== undefined) p.scanAvoidReset = !!avoidReset;
  try { fs.mkdirSync(path.dirname(prefsFile), { recursive: true }); fs.writeFileSync(prefsFile, JSON.stringify(p)); } catch { /* best effort */ }
}
const boardAddresses = () => [...links.keys()];

module.exports = { bleApi, setup, adapters, setRoles, boardAddresses };
