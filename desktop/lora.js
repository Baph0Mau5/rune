// This computer's LoRa receiver (main process): the rune-lora@<user> service, which runs
// LoRa Tunnel's engine on the uConsole AIO v2 SX1262 (see uconsole/install-lora.sh).
// Rune reads the status file the service writes and starts/stops the unit through systemd
// (a polkit rule from the installer lets the active local user do that without a password).
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const POLL_MS = 2000;
const unit = () => `rune-lora@${os.userInfo().username}.service`;
let send = () => {}, timer = null, last = null, installed = null, active = null;

// LoRa Tunnel's data dir: config.json "data_dir", else ~/LoRaTunnel.
function statusPath() {
  let dir = path.join(os.homedir(), 'LoRaTunnel');
  try {
    const cfgFile = process.env.LORA_TUNNEL_CONFIG || path.join(os.homedir(), '.config', 'lora-tunnel', 'config.json');
    const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    if (typeof cfg.data_dir === 'string' && cfg.data_dir.startsWith('/')) dir = cfg.data_dir;
  } catch { /* defaults */ }
  return path.join(dir, 'rune-status.json');
}

function systemctl(args) {
  return new Promise((resolve) => {
    execFile('systemctl', ['--no-ask-password', ...args], { timeout: 20000 }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: String(stdout || '').trim(), err: String(stderr || (err && err.message) || '').trim() }));
  });
}

async function refreshUnit() {
  const r = await systemctl(['show', unit(), '-p', 'LoadState', '-p', 'ActiveState', '--value']);
  const [load, act] = r.out.split('\n');
  installed = load === 'loaded';
  active = act || null;
}

function snapshot() {
  let status = null;
  try {
    const st = fs.statSync(statusPath());
    status = JSON.parse(fs.readFileSync(statusPath(), 'utf8'));
    status.fileAge = (Date.now() - st.mtimeMs) / 1000;
  } catch { /* not written yet */ }
  return { installed, unit: unit(), active, status };
}

async function poll() {
  await refreshUnit();
  const s = snapshot();
  const key = JSON.stringify([s.installed, s.active, s.status && s.status.updated]);
  if (key !== last) { last = key; send(s); }
}

function setup({ ipcMain, allowed, sendToPage }) {
  send = sendToPage;
  ipcMain.handle('lora-get', async (e) => { if (!allowed(e)) return null; await refreshUnit(); return snapshot(); });
  ipcMain.handle('lora-run', async (e, on) => {
    if (!allowed(e)) throw new Error('not allowed');
    const r = await systemctl([on ? 'start' : 'stop', unit()]);
    await poll();
    if (!r.ok) throw new Error(r.err || `systemctl ${on ? 'start' : 'stop'} failed`);
    return true;
  });
  poll();
  timer = setInterval(poll, POLL_MS);
}

module.exports = { setup, statusPath };
