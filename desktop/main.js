// Rune desktop shell: serves the Expo web build on loopback and shows it in a window.
const { app, BrowserWindow, clipboard, dialog, ipcMain, screen, shell } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const ble = require('./ble');
const serial = require('./serial');
const gpsd = require('./gpsd');
const lora = require('./lora');
const radios = require('./radios');
const capture = require('./capture');
const merge = require('./merge');
const missedRows = require('./missedrows');
const ota = require('./ota');
const osint = require('./osint');
const streets = require('./streets');
const phoneportal = require('./phoneportal');
const updater = require('./updater');
const adsb = require('./adsb');
const terminal = require('./terminal');
const sdrRole = require('./sdrrole');
const spectrum = require('./spectrum');
const storage = require('./storage');
const sound = require('./sound');
// Where logs go (Settings > Log storage): the folder holding the "Rune" folder, fixed at start.
let DOCS = null;
const docs = () => DOCS || app.getPath('documents');
const mesh = require('./mesh');
const keys = require('./keys');
const celldb = require('./celldb');
const profile = require('./profile');
const uploads = require('./uploads');

// Fixed port so the saved connection (localStorage is per-origin) survives restarts.
const PREFERRED_PORT = 47870;
const WEB_DIR = app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(__dirname, 'web');
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.hbc': 'application/octet-stream',
};

// Content-Security-Policy for Rune's page: only Rune's own script files run, so text that slips into
// the page as HTML (a network name, say) can't run code (no inline scripts or onerror= handlers).
// The page talks to boards at whatever address they have (http, WebSocket) and shows map tiles, so
// connections and images stay open.
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https: http:", "font-src 'self' data:", "media-src 'self' data: blob:",
  "connect-src 'self' http: https: ws: wss:", "worker-src 'self' blob:",
  "object-src 'none'", "base-uri 'none'", "frame-src 'none'", "form-action 'none'",
].join('; ');

// Write a file so a power cut leaves either the old or the new one: write a .tmp, flush it to disk,
// then rename it over. Without the flush a cut after the rename can leave the new file full of
// zero bytes (the 12-10 run file lost 22 of its 31 MB that way).
async function writeDurable(file, text) {
  const tmp = file + '.tmp';
  const fh = await fs.promises.open(tmp, 'w');
  try { await fh.writeFile(text, 'utf8'); await fh.sync(); } finally { await fh.close(); }
  await fs.promises.rename(tmp, file);
  try { const dir = await fs.promises.open(path.dirname(file), 'r'); try { await dir.sync(); } finally { await dir.close(); } } catch { /* not every OS can sync a folder */ }
}
function serve() {
  const root = path.resolve(WEB_DIR);
  const server = http.createServer((req, res) => {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = path.resolve(root, '.' + rel);
    if (!file.startsWith(root + path.sep) && file !== root) { res.writeHead(403).end(); return; }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(root, 'index.html'); // SPA fallback
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => {
    server.once('error', () => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
    server.listen(PREFERRED_PORT, '127.0.0.1', () => resolve(server.address().port));
  });
}

// Steam Deck: SteamOS, Gaming Mode (gamescope), or a Valve-made board (a Deck running another Linux).
function isSteamDeck() {
  if (process.env.SteamDeck === '1' || process.env.XDG_CURRENT_DESKTOP === 'gamescope' || process.env.SteamGamepadUI) return true;
  const read = (f) => { try { return require('fs').readFileSync(f, 'utf8'); } catch { return ''; } };
  return /^ID=steamos$/m.test(read('/etc/os-release')) || /^Valve/.test(read('/sys/devices/virtual/dmi/id/board_vendor'));
}

// A ClockworkPi uConsole: its device tree names it on the uConsole images, and its keyboard is
// always there on USB (ClockworkPI 1eaf:0024). RUNE_UCONSOLE=1 forces it (for testing elsewhere).
function isUConsole() {
  if (process.env.RUNE_UCONSOLE === '1') return true;
  const fs = require('fs');
  const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
  if (/uconsole|clockwork/i.test(read('/proc/device-tree/model') + read('/proc/device-tree/compatible'))) return true;
  try {
    return fs.readdirSync('/sys/bus/usb/devices').some((d) => read(`/sys/bus/usb/devices/${d}/idVendor`).trim() === '1eaf' && read(`/sys/bus/usb/devices/${d}/idProduct`).trim() === '0024');
  } catch { return false; }
}

async function createWindow() {
  DOCS = storage.load(app);
  // Dev mode (npm run dev): load the Expo dev server so edits show up live instead of the static build.
  const origin = process.env.RUNE_DEV_URL ? process.env.RUNE_DEV_URL.replace(/\/$/, '') : `http://127.0.0.1:${await serve()}`;
  // Small screens (the uConsole is 1024x576 at 1.25 scale): open filling the screen, not as a
  // 1100x800 window that gets clamped and drops Rune into its phone layout.
  const work = screen.getPrimaryDisplay().workAreaSize;
  const small = work.width < 1100 || work.height < 800;
  // Steam Deck Gaming Mode (gamescope) or --fullscreen: always fill the screen.
  const full = small || process.argv.includes('--fullscreen') || process.env.XDG_CURRENT_DESKTOP === 'gamescope' || !!process.env.SteamGamepadUI;
  const win = new BrowserWindow({
    width: small ? work.width : 1100, height: small ? work.height : 800, minWidth: 380, minHeight: Math.min(560, work.height),
    title: 'Rune', backgroundColor: '#000000', autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    // Sound cues play without a click first: a run can end (and its breakdown play) with nobody touching Rune.
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, autoplayPolicy: 'no-user-gesture-required', preload: path.join(__dirname, 'preload.js') },
  });
  // Only the bundled UI runs in the window; any other link opens in the system browser.
  // Links open in the browser, and only web links: never a file, or another app's link type.
  win.webContents.setWindowOpenHandler(({ url }) => {
    let u = null; try { u = new URL(url); } catch { /* not a URL */ }
    if (u && (u.protocol === 'https:' || u.protocol === 'http:')) shell.openExternal(u.href);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!ours(url)) e.preventDefault(); });
  // Log downloads: no setSavePath, so Electron shows the native "Save as" dialog.
  win.webContents.session.on('will-download', () => {});
  // Web Serial (USB GPS dongles): grant it to our own UI only, and hand the port list
  // to the renderer so it can show a picker instead of Chromium's (absent) chooser.
  const ses = win.webContents.session;
  // Exactly Rune's own page (scheme, host and port), not just a URL that starts the same way.
  const ours = (o) => { if (typeof o !== 'string') return false; try { return new URL(o).origin === new URL(origin).origin; } catch { return false; } };
  ses.setPermissionCheckHandler((_wc, perm, reqOrigin) => perm === 'serial' && ours(reqOrigin));
  ses.setDevicePermissionHandler((d) => d.deviceType === 'serial' && ours(d.origin));
  let pending = null;
  ses.on('select-serial-port', (event, portList, wc, callback) => {
    event.preventDefault();
    if (pending) pending('');
    pending = callback;
    wc.send('serial-ports', portList.map((p) => ({
      portId: p.portId, portName: p.portName, displayName: p.displayName, vendorId: p.vendorId, productId: p.productId,
    })));
  });
  // The flasher is using a USB port: serial.js lets go of the boards it auto-opens until it is done.
  ipcMain.handle('serial-hold', (e, on) => { if (!ownFrame(e)) return false; serial.hold(!!on); return true; });
  ipcMain.on('serial-choose', (e, id) => { if (!ownFrame(e)) return; if (pending) { pending(String(id ?? '')); pending = null; } });

  // Flasher backups: written to ~/Documents/Rune/backups (names cleaned, no paths from the page).
  const backupDir = () => path.join(docs(), 'Rune', 'backups');
  const ownFrame = (e) => ours(e.senderFrame && e.senderFrame.url);
  // Steam Deck (SteamOS, Gaming Mode, or Valve hardware running another Linux): the page shows
  // controller buttons instead of keyboard keys. Asked once by preload.js, synchronously.
  ipcMain.on('steam-deck', (e) => { e.returnValue = ownFrame(e) && isSteamDeck(); });
  ipcMain.on('uconsole', (e) => { e.returnValue = ownFrame(e) && isUConsole(); });
  // Rune's version (desktop/package.json) for the HUD footer and boot screen.
  ipcMain.on('app-version', (e) => { e.returnValue = ownFrame(e) ? app.getVersion() : ''; });
  // Settings > Exit Rune: quit the same way as closing the window (before-quit stops the helpers first).
  ipcMain.handle('app-quit', (e) => { if (!ownFrame(e)) throw new Error('not allowed'); setImmediate(() => app.quit()); return true; });
  ipcMain.handle('backup-dir', (e) => (ownFrame(e) ? backupDir() : null));
  ipcMain.handle('backup-save', async (e, name, bytes) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const clean = path.basename(String(name)).replace(/[^A-Za-z0-9._-]/g, '_');
    if (!clean.endsWith('.bin')) throw new Error('backups are .bin files');
    await fs.promises.mkdir(backupDir(), { recursive: true });
    let file = path.join(backupDir(), clean);
    for (let i = 2; fs.existsSync(file); i++) file = path.join(backupDir(), clean.replace(/\.bin$/, `-${i}.bin`));
    await fs.promises.writeFile(file, Buffer.from(bytes));
    return file;
  });
  ipcMain.handle('backup-list', async (e) => {
    if (!ownFrame(e)) return [];
    try {
      const names = (await fs.promises.readdir(backupDir())).filter((n) => n.endsWith('.bin'));
      const out = await Promise.all(names.map(async (n) => { const st = await fs.promises.stat(path.join(backupDir(), n)); return { name: n, size: st.size, mtime: st.mtimeMs }; }));
      return out.sort((a, b) => b.mtime - a.mtime);
    } catch { return []; }
  });
  ipcMain.handle('backup-read', async (e, name) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const clean = path.basename(String(name));
    if (clean !== String(name) || !clean.endsWith('.bin')) throw new Error('not a backup name');
    const file = path.join(backupDir(), clean);
    const st = await fs.promises.stat(file);
    if (st.size > 32 * 1024 * 1024) throw new Error('backup is larger than any supported flash chip');
    return new Uint8Array(await fs.promises.readFile(file));
  });
  // Rune's own drive logs (WiGLE CSV): ~/Documents/Rune/drives, append-only, names cleaned.
  const driveDir = () => path.join(docs(), 'Rune', 'drives');
  ipcMain.handle('drive-dir', (e) => (ownFrame(e) ? driveDir() : null));
  ipcMain.handle('drive-append', async (e, name, text) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const clean = path.basename(String(name)).replace(/[^A-Za-z0-9._-]/g, '_');
    if (!clean.endsWith('.csv')) throw new Error('drive logs are .csv files');
    await fs.promises.mkdir(driveDir(), { recursive: true });
    const file = path.join(driveDir(), clean);
    await fs.promises.appendFile(file, String(text), 'utf8');
    return file;
  });
  // Drive tracks (the live map's path): ~/Documents/Rune/tracks, append-only CSV.
  const trackDir = () => path.join(docs(), 'Rune', 'tracks');
  ipcMain.handle('track-append', async (e, name, text) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const clean = path.basename(String(name)).replace(/[^A-Za-z0-9._-]/g, '_');
    if (!clean.endsWith('.csv')) throw new Error('tracks are .csv files');
    await fs.promises.mkdir(trackDir(), { recursive: true });
    const file = path.join(trackDir(), clean);
    await fs.promises.appendFile(file, String(text), 'utf8');
    return file;
  });
  ipcMain.handle('track-open', async (e) => {
    if (!ownFrame(e)) return;
    await fs.promises.mkdir(trackDir(), { recursive: true });
    await shell.openPath(trackDir());
  });
  // Sub-GHz finds from Flippers running the Sigil app: ~/Documents/Rune/subghz, append-only CSV.
  const subghzDir = () => path.join(docs(), 'Rune', 'subghz');
  ipcMain.handle('subghz-append', async (e, name, text) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const clean = path.basename(String(name)).replace(/[^A-Za-z0-9._-]/g, '_');
    if (!clean.endsWith('.csv')) throw new Error('Sub-GHz logs are .csv files');
    await fs.promises.mkdir(subghzDir(), { recursive: true });
    const file = path.join(subghzDir(), clean);
    await fs.promises.appendFile(file, String(text), 'utf8');
    return file;
  });
  // Logs pulled off a Flipper's SD card: ~/Documents/Rune/subghz/flipper/<flipper>/<file>.csv,
  // replaced whole on every pull (the Flipper's copy is the original).
  // The Flipper's name as one plain folder name: no dots at the start, so never "." or "..".
  const pulledDir = (who) => path.join(subghzDir(), 'flipper', path.basename(String(who)).replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '') || 'flipper');
  ipcMain.handle('subghz-save', async (e, who, name, text) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const clean = path.basename(String(name)).replace(/[^A-Za-z0-9._-]/g, '_');
    if (!/^subghz_.*\.csv$/.test(clean)) throw new Error('not a Flipper Sub-GHz log');
    const dir = pulledDir(who);
    await fs.promises.mkdir(dir, { recursive: true });
    const file = path.join(dir, clean);
    await writeDurable(file, String(text));
    return file;
  });
  // A Sigil board's SD log, copied over Bluetooth at the end of a run (app/src/boards/sdpull.ts):
  // ~/Documents/Rune/board-logs/<board>/sigil_NNNN.csv. Its uploads.json holds the services the board
  // itself already sent the file to, in the shape sdmerge reads. The rows no service got from us go to
  // upload files in <board>/pending-upload/ (desktop/missedrows.js).
  const boardLogsDir = () => path.join(docs(), 'Rune', 'board-logs');
  const SVCS = ['wigle', 'wdg', 'wardrift'];
  const boardWho = (board) => String(board).replace(/[^A-Za-z0-9_-]/g, '_').replace(/^_+/, '');
  const boardFile = (no) => { const n = Number(no); if (!Number.isInteger(n) || n < 1 || n > 99999) throw new Error('bad board log'); return `sigil_${String(n).padStart(4, '0')}.csv`; };
  const addReceipts = async (dir, name, sent, why) => {
    const f = path.join(dir, 'uploads.json');
    let db = {}; try { db = JSON.parse(await fs.promises.readFile(f, 'utf8')) || {}; } catch { /* new */ }
    db.version = db.version || 1; db.files = db.files || {};
    const e = db.files[name.toLowerCase()] = db.files[name.toLowerCase()] || {};
    for (const s of sent) if (SVCS.includes(s) && !e[s]?.uploaded) e[s] = { uploaded: why };
    await writeDurable(f, JSON.stringify(db, null, 1));
  };
  ipcMain.handle('boardlog-save', async (e, board, no, text) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const who = boardWho(board), name = boardFile(no);
    if (!who) throw new Error('bad board log');
    const body = String(text);
    if (!body.startsWith('WigleWifi-')) throw new Error('not a WiGLE log');
    const dir = path.join(boardLogsDir(), who);
    await fs.promises.mkdir(dir, { recursive: true });
    const file = path.join(dir, name);
    // A file only grows on the card: keep the longer copy if this one is somehow shorter.
    try { if ((await fs.promises.stat(file)).size > Buffer.byteLength(body)) return { file, kept: true }; } catch { /* new */ }
    await writeDurable(file, body);
    return { file, rows: body.split(/\r?\n/).slice(2).filter((l) => l.trim()).length };
  });
  // The services the board says it already uploaded this file to.
  ipcMain.handle('boardlog-receipts', async (e, board, no, sent) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    await addReceipts(path.join(boardLogsDir(), boardWho(board)), boardFile(no), Array.isArray(sent) ? sent.map(String) : [], 'by the board');
    return true;
  });
  // ---- Missed rows from a board's SD card in a card reader (user, 2026-12-24) ----
  // A card holds sigil/sigil_NNNN.csv and the board's receipts, sigil/uploads.json (older firmware:
  // marker files sigil_NNNN.csv.wigle / .wdg / .wardrift, ".err" added for a failed try).
  const LOG_RE = /^sigil_(\d+)\.csv$/i;
  const cardModel = async (dir, names) => {
    for (const n of names) {
      try {
        const fh = await fs.promises.open(path.join(dir, n), 'r');
        const buf = Buffer.alloc(600); const { bytesRead } = await fh.read(buf, 0, 600, 0); await fh.close();
        const m = buf.slice(0, bytesRead).toString('utf8').split(/\r?\n/)[0].match(/(?:^|,)board=([^,]*)/);
        if (m && m[1]) return m[1];
      } catch { /* next file */ }
    }
    return '';
  };
  const cardAt = async (dir, label) => {
    let names;
    try { names = (await fs.promises.readdir(dir)).filter((n) => LOG_RE.test(n)); } catch { return null; }
    if (!names.length) return null;
    names.sort((a, b) => Number(a.match(LOG_RE)[1]) - Number(b.match(LOG_RE)[1]));
    let bytes = 0; for (const n of names) { try { bytes += (await fs.promises.stat(path.join(dir, n))).size; } catch { /* gone */ } }
    return { dir, label, files: names.length, bytes, model: await cardModel(dir, names) };
  };
  // Mounted cards with a sigil folder, wherever the desktop mounts removable media.
  ipcMain.handle('sdcard-find', async (e) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const user = os.userInfo().username, roots = [`/run/media/${user}`, `/media/${user}`, '/media', '/mnt'];
    const out = [], seen = new Set();
    for (const r of roots) {
      let vols = [];
      try { vols = await fs.promises.readdir(r, { withFileTypes: true }); } catch { continue; }
      for (const v of vols) {
        if (!v.isDirectory() || v.name === user) continue;
        for (const sub of ['sigil', 'SIGIL', '.']) {
          const dir = path.resolve(r, v.name, sub);
          if (seen.has(dir)) continue; seen.add(dir);
          const c = await cardAt(dir, v.name);
          if (c) { out.push(c); break; }
        }
      }
    }
    return out;
  });
  // A folder picked by hand (the card's sigil folder, or the card itself).
  ipcMain.handle('sdcard-pick', async (e) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: "The board's SD card (its sigil folder)", properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    const d = r.filePaths[0];
    return (await cardAt(d, path.basename(d))) || (await cardAt(path.join(d, 'sigil'), path.basename(d)));
  });
  // The board folders Rune already keeps, with the model their logs name: { "Sigil-09A0": "awok-dual-c5-touch" }.
  ipcMain.handle('boardlog-boards', async (e) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const out = {};
    let dirs = [];
    try { dirs = await fs.promises.readdir(boardLogsDir(), { withFileTypes: true }); } catch { return out; }
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const dir = path.join(boardLogsDir(), d.name);
      try { out[d.name] = await cardModel(dir, (await fs.promises.readdir(dir)).filter((n) => LOG_RE.test(n))); } catch { out[d.name] = ''; }
    }
    return out;
  });
  // Copy a card's logs into board-logs/<board>/ (a longer copy already here is kept) and add the
  // card's receipts. Returns the file numbers copied or already here, for the missed-rows step.
  ipcMain.handle('sdcard-import', async (e, dir, board) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const who = boardWho(board);
    if (!who) throw new Error('bad board');
    const src = String(dir);
    const all = await fs.promises.readdir(src);
    const names = all.filter((n) => LOG_RE.test(n));
    if (!names.length) throw new Error('no Sigil logs in that folder');
    const dest = path.join(boardLogsDir(), who);
    await fs.promises.mkdir(dest, { recursive: true });
    // What each service already has, by the board's own account.
    const sent = {};
    try {
      const db = JSON.parse(await fs.promises.readFile(path.join(src, 'uploads.json'), 'utf8'));
      for (const [n, per] of Object.entries((db && db.files) || {})) for (const sv of SVCS) if (per && per[sv] && per[sv].uploaded) (sent[n.toLowerCase()] ??= new Set()).add(sv);
    } catch { /* older firmware, or no uploads yet */ }
    for (const n of all) {
      const m = n.match(/^(sigil_\d+\.csv)\.(wigle|wdg|wardrift)$/i);
      if (m) (sent[m[1].toLowerCase()] ??= new Set()).add(m[2].toLowerCase());
    }
    const files = [];
    let copied = 0, kept = 0;
    for (const n of names) {
      const no = Number(n.match(LOG_RE)[1]);
      const name = boardFile(no), to = path.join(dest, name), from = path.join(src, n);
      const size = (await fs.promises.stat(from)).size;
      let have = -1; try { have = (await fs.promises.stat(to)).size; } catch { /* new */ }
      if (have >= size) kept++;
      else {
        const head = Buffer.alloc(10); const fh = await fs.promises.open(from, 'r'); await fh.read(head, 0, 10, 0); await fh.close();
        if (!head.toString('utf8').startsWith('WigleWifi-')) continue;   // not a finished WiGLE log
        await fs.promises.copyFile(from, `${to}.tmp`);
        const fh2 = await fs.promises.open(`${to}.tmp`, 'r+'); await fh2.sync(); await fh2.close();
        await fs.promises.rename(`${to}.tmp`, to);
        copied++;
      }
      await addReceipts(dest, name, [...(sent[name] || sent[n.toLowerCase()] || [])], 'by the board (from its SD card)');
      files.push(no);
    }
    return { board: who, files, copied, kept };
  });
  // { "sigil_0012.csv": size } already copied from this board.
  ipcMain.handle('boardlog-have', async (e, board) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const who = boardWho(board);
    const out = {};
    try { for (const n of await fs.promises.readdir(path.join(boardLogsDir(), who))) if (/^sigil_\d+\.csv$/.test(n)) out[n] = (await fs.promises.stat(path.join(boardLogsDir(), who, n))).size; }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
    return out;
  });
  // { name: size } of the logs already pulled from this Flipper.
  ipcMain.handle('subghz-pulled', async (e, who) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const out = {};
    try {
      for (const n of await fs.promises.readdir(pulledDir(who))) {
        if (n.endsWith('.csv')) out[n] = (await fs.promises.stat(path.join(pulledDir(who), n))).size;
      }
    } catch (err) { if (err.code !== 'ENOENT') throw err; }
    return out;
  });
  // Logs pulled off an UMBRAVOX handheld (app/src/umbravox/pull.ts): ~/Documents/Rune/umbravox/<core>/.
  const vfiles = require('./vfiles');
  const umbravoxDir = () => path.join(docs(), 'Rune', 'umbravox');
  ipcMain.handle('umbravox-save', async (e, core, name, b64) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    return vfiles.save(umbravoxDir(), String(core), String(name), String(b64));
  });
  ipcMain.handle('umbravox-pulled', async (e, core) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    return vfiles.pulled(umbravoxDir(), String(core));
  });
  // Handheld scans heard without GPS, placed on Rune's tracks (desktop/nofix.js): placed CSV in sessions/, the rest in unplaced/.
  ipcMain.handle('umbravox-place', async (e, core, hint) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const h = hint && typeof hint === 'object' ? { boot: Number(hint.boot), ms: Number(hint.ms), utc: Number(hint.utc) } : undefined;
    return require('./nofix').placeAll(umbravoxDir(), String(core), trackDir(), h);
  });
  // LoRa nodes heard by boards (app/src/lora/boards.ts): ~/Documents/Rune/lora/lora_<date>.csv.
  const loraDir = () => path.join(docs(), 'Rune', 'lora');
  ipcMain.handle('lora-append', async (e, name, text) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const clean = path.basename(String(name)).replace(/[^A-Za-z0-9._-]/g, '_');
    if (!clean.endsWith('.csv')) throw new Error('LoRa logs are .csv files');
    await fs.promises.mkdir(loraDir(), { recursive: true });
    const file = path.join(loraDir(), clean);
    await fs.promises.appendFile(file, String(text), 'utf8');
    return file;
  });
  ipcMain.handle('lora-open', async (e) => {
    if (!ownFrame(e)) return;
    await fs.promises.mkdir(loraDir(), { recursive: true });
    await shell.openPath(loraDir());
  });
  // LTE cells from sigil-scope boards: ~/Documents/Rune/cells, append-only CSV.
  const cellsDir = () => path.join(docs(), 'Rune', 'cells');
  ipcMain.handle('cells-append', async (e, name, text) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const clean = path.basename(String(name)).replace(/[^A-Za-z0-9._-]/g, '_');
    if (!clean.endsWith('.csv')) throw new Error('cell logs are .csv files');
    await fs.promises.mkdir(cellsDir(), { recursive: true });
    const file = path.join(cellsDir(), clean);
    await fs.promises.appendFile(file, String(text), 'utf8');
    return file;
  });
  // The same cells written as WiGLE CSV for WiGLE and WDGWars (only sightings with a position and a full
  // cell identity): ~/Documents/Rune/cells/upload, picked up by SIGINT > Uploads (uploads.js).
  ipcMain.handle('cells-upload-append', async (e, name, text) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const clean = path.basename(String(name)).replace(/[^A-Za-z0-9._-]/g, '_');
    if (!clean.endsWith('.csv')) throw new Error('cell logs are .csv files');
    const dir = path.join(cellsDir(), 'upload');
    await fs.promises.mkdir(dir, { recursive: true });
    const file = path.join(dir, clean);
    await fs.promises.appendFile(file, String(text), 'utf8');
    return file;
  });
  ipcMain.handle('cells-open', async (e) => {
    if (!ownFrame(e)) return;
    await fs.promises.mkdir(cellsDir(), { recursive: true });
    await shell.openPath(cellsDir());
  });
  ipcMain.handle('subghz-open', async (e) => {
    if (!ownFrame(e)) return;
    await fs.promises.mkdir(subghzDir(), { recursive: true });
    await shell.openPath(subghzDir());
  });
  // Stingray captures (app/src/hvnt3r): ~/Documents/Rune/stingrays/<recording>/. Each holds the EFF
  // capture ZIP (desktop/hvnt3r.js saved it) and, once the user submits, the submission note.
  const stingrayDir = () => path.join(docs(), 'Rune', 'stingrays');
  // The EFF's only intake for Rayhunter captures: a Signal message to ElectronicFrontierFoundation.90.
  const EFF_SIGNAL = 'https://signal.me/#eu/HZbPPED5LyMkbTxJsG2PtWc2TXxPUR1OxBMcJGLOPeeCDGPuaTpOi5cfGRY6RrGf';
  ipcMain.handle('stingray-open', async (e) => {
    if (!ownFrame(e)) return;
    await fs.promises.mkdir(stingrayDir(), { recursive: true });
    await shell.openPath(stingrayDir());
  });
  // Prep a capture for the EFF: write the note beside the ZIP, open the folder, and open Signal. The
  // dir must be one of our own capture folders (never an arbitrary path from the page).
  ipcMain.handle('stingray-submit', async (e, dir, note) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const base = path.resolve(stingrayDir());
    const target = path.resolve(String(dir || ''));
    if (target !== base && !target.startsWith(base + path.sep)) throw new Error('not a capture folder');
    await fs.promises.mkdir(target, { recursive: true });
    const text = String(note || '');
    if (text) { await fs.promises.writeFile(path.join(target, 'submission.txt'), text, 'utf8'); clipboard.writeText(text); }
    await shell.openPath(target);
    await shell.openExternal(EFF_SIGNAL);
    return { ok: true };
  });
  // Device notes (antenna, firmware, comments): ~/Documents/Rune/devices/notes.json.
  const devDir = () => path.join(docs(), 'Rune', 'devices');
  ipcMain.handle('notes-load', async (e) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    try { return await fs.promises.readFile(path.join(devDir(), 'notes.json'), 'utf8'); } catch (err) { if (err.code === 'ENOENT') return null; throw err; }
  });
  ipcMain.handle('notes-save', async (e, text) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const s = String(text);
    JSON.parse(s); // only well-formed notes replace the file
    await fs.promises.mkdir(devDir(), { recursive: true });
    const file = path.join(devDir(), 'notes.json');
    await writeDurable(file, s);
  });
  // Runs (per-device stats, no locations): ~/Documents/Rune/runs/run_<start>.json, and .txt reports.
  const runDir = () => path.join(docs(), 'Rune', 'runs');
  const runName = (name, ext) => {
    const clean = path.basename(String(name)).replace(/[^A-Za-z0-9._-]/g, '_');
    if (!clean.endsWith(ext)) throw new Error(`expected a ${ext} file`);
    return clean;
  };
  ipcMain.handle('run-save', async (e, name, text) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const clean = runName(name, '.json');
    await fs.promises.mkdir(runDir(), { recursive: true });
    const file = path.join(runDir(), clean);
    await writeDurable(file, String(text));
    return file;
  });
  ipcMain.handle('run-list', async (e) => {
    if (!ownFrame(e)) return [];
    try {
      const names = (await fs.promises.readdir(runDir())).filter((n) => /^run_.*\.json$/.test(n) && !n.endsWith('.data.json')).sort().reverse().slice(0, 200);
      // One at a time: a run saved before 2026-12-17 holds its route and captures inline (up to
      // 30 MB). It is split once into the summary and run_<start>.data.json, so the app only ever
      // loads summaries.
      const out = [];
      for (const n of names) out.push(await runSummary(path.join(runDir(), n)).catch(() => ''));
      return out;
    } catch { return []; }
  });
  async function runSummary(file) {
    const text = await fs.promises.readFile(file, 'utf8');
    if (!/"(route|captures)"\s*:/.test(text)) return text;
    const { route, captures, ...summary } = JSON.parse(text);
    const dataFile = file.replace(/\.json$/, '.data.json');
    if (!fs.existsSync(dataFile)) {
      await writeDurable(dataFile, JSON.stringify({ route: route ?? [], captures: captures ?? {} }));
    }
    const out = JSON.stringify(summary, null, 1);
    await writeDurable(file, out);
    return out;
  }
  // A run's route and captures (run_<start>.data.json); '' when it has none.
  ipcMain.handle('run-data', async (e, name) => {
    if (!ownFrame(e)) return '';
    const clean = runName(name, '.data.json');
    return fs.promises.readFile(path.join(runDir(), clean), 'utf8').catch(() => '');
  });
  // A run's route from the saved tracks (runs saved before runs kept their own route): every track
  // point between from and to (ms), as flat lat, lon, t.
  ipcMain.handle('run-track', async (e, from, to) => {
    if (!ownFrame(e)) return [];
    const out = [];
    let names = [];
    try { names = (await fs.promises.readdir(trackDir())).filter((n) => n.endsWith('.csv')).sort(); } catch { return out; }
    for (const n of names) {
      const m = /^track_(\d{4})-(\d\d)-(\d\d)_(\d\d)-(\d\d)-(\d\d)\.csv$/.exec(n);
      if (m && new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() > to) continue; // starts after the run
      const text = await fs.promises.readFile(path.join(trackDir(), n), 'utf8').catch(() => '');
      for (const l of text.split('\n').slice(1)) {
        const f = l.split(',');
        const t = Date.parse(`${f[0]?.replace(' ', 'T')}Z`);
        if (!(t >= from && t <= to)) continue;
        const lat = Number(f[1]), lon = Number(f[2]);
        if (Number.isFinite(lat) && Number.isFinite(lon)) out.push(lat, lon, t);
      }
    }
    return out;
  });
  ipcMain.handle('run-delete', async (e, name) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const clean = runName(name, '.json');
    await fs.promises.rm(path.join(runDir(), clean), { force: true });
    await fs.promises.rm(path.join(runDir(), clean.replace(/\.json$/, '.data.json')), { force: true });
  });
  ipcMain.handle('run-export', async (e, name, text) => {
    if (!ownFrame(e)) throw new Error('not allowed');
    const clean = runName(name, '.txt');
    await fs.promises.mkdir(runDir(), { recursive: true });
    const r = await dialog.showSaveDialog(win, { title: 'Export run report', defaultPath: path.join(runDir(), clean), filters: [{ name: 'Text', extensions: ['txt'] }] });
    if (r.canceled || !r.filePath) return null;
    const out = r.filePath.endsWith('.txt') ? r.filePath : r.filePath + '.txt';
    await fs.promises.writeFile(out, String(text), 'utf8');
    return out;
  });
  ipcMain.handle('run-open', async (e) => {
    if (!ownFrame(e)) return;
    await fs.promises.mkdir(runDir(), { recursive: true });
    await shell.openPath(runDir());
  });
  ipcMain.handle('drive-open', async (e) => {
    if (!ownFrame(e)) return;
    await fs.promises.mkdir(driveDir(), { recursive: true });
    await shell.openPath(driveDir());
  });
  ipcMain.handle('backup-open', async (e) => {
    if (!ownFrame(e)) return;
    await fs.promises.mkdir(backupDir(), { recursive: true });
    await shell.openPath(backupDir());
  });

  // Bluetooth to Sigil boards (BlueZ over D-Bus).
  // Bluetooth to Sigil boards (BlueZ over D-Bus), and USB serial for boards plugged in (serial.js);
  // both report on the same 'ble-event' channel.
  // Over-the-air updates (ota.js) watch the boards' answers on the way to the page.
  const toPage = (m) => { ota.observe(m); if (!win.isDestroyed()) win.webContents.send('ble-event', m); };
  serial.setup({ sendToPage: toPage });
  ble.setup({ ipcMain, allowed: ownFrame, userData: app.getPath('userData'), sendToPage: toPage, serial, documents: docs() });
  ota.setup({ ipcMain, allowed: ownFrame, sendToPage: toPage, documents: docs(), bleApi: ble.bleApi() });
  osint.setup({ ipcMain, allowed: ownFrame, documents: docs() });
  streets.setup({ ipcMain, allowed: ownFrame, documents: docs(), shell, sendToPage: (m) => { if (!win.isDestroyed()) win.webContents.send('streets-event', m); } });
  keys.setup({ ipcMain, allowed: ownFrame, userData: app.getPath('userData') });
  celldb.setup({ ipcMain, allowed: ownFrame, userData: app.getPath('userData'), keys });
  uploads.setup({ ipcMain, allowed: ownFrame, documents: docs(), userData: app.getPath('userData'), sendToPage: (m) => { if (!win.isDestroyed()) win.webContents.send('uploads-event', m); } });
  profile.setup({ ipcMain, allowed: ownFrame, documents: docs(), userData: app.getPath('userData') });
  // Avicide: photos from a phone through a hotspot (Rune Link dongle, else this computer's Wi-Fi).
  phoneportal.setup({ ipcMain, allowed: ownFrame, documents: docs(), sendToPage: (m) => { if (!win.isDestroyed()) win.webContents.send('portal-event', m); } });
  updater.setup({ ipcMain, allowed: ownFrame, app, userData: app.getPath('userData'), sendToPage: (m) => { if (!win.isDestroyed()) win.webContents.send('update-event', m); } });
  // What the RTL-SDR does (Sub-GHz or ADS-B): one job at a time, saved across restarts.
  sdrRole.load(app.getPath('userData'));
  ipcMain.handle('sdr-role-get', (e) => (ownFrame(e) ? sdrRole.get() : null));
  ipcMain.handle('sdr-role-set', (e, r) => { if (!ownFrame(e)) throw new Error('not allowed'); return sdrRole.set(String(r)); });
  // Setup commands (install-adsb.sh, install-wifi.sh) opened in a terminal for the person to run.
  terminal.setup({ ipcMain, allowed: ownFrame, clipboard });
  adsb.setup({ ipcMain, allowed: ownFrame, documents: docs(), sendToPage: (m) => { if (!win.isDestroyed()) win.webContents.send('adsb-event', m); } });
  // This computer's GPS through gpsd (the uConsole's AIO v2 receiver).
  gpsd.setup({ ipcMain, allowed: ownFrame, sendToPage: (m) => { if (!win.isDestroyed()) win.webContents.send('gpsd-event', m); } });
  // This computer's LoRa receiver (rune-lora@ service on the uConsole AIO v2).
  lora.setup({ ipcMain, allowed: ownFrame, sendToPage: (m) => { if (!win.isDestroyed()) win.webContents.send('lora-event', m); } });
  sound.setup({ ipcMain, allowed: ownFrame });
  storage.setup({ ipcMain, allowed: ownFrame, app, dialog, shell, getWindow: () => win, sendToPage: (m) => { if (!win.isDestroyed()) win.webContents.send('storage-event', m); } });
  mesh.setup({ ipcMain, allowed: ownFrame, documents: docs(), sendToPage: (m) => { if (!win.isDestroyed()) win.webContents.send('mesh-event', m); } });
  // This computer's Wi-Fi adapters and SDRs (what is plugged in; Kismet does the capture).
  radios.setup({ ipcMain, allowed: ownFrame, sendToPage: (m) => { if (!win.isDestroyed()) win.webContents.send('radios-event', m); } });
  // Rune's own capture (Wi-Fi helper or NetworkManager scans, rtl_433): no Kismet needed.
  // Merge board SD logs into the master log (sdmerge), with a report before the swap.
  merge.setup({ ipcMain, allowed: ownFrame, documents: docs, prefsDir: () => app.getPath('userData') });
  // Missed rows of a copied board SD log: the rows no upload service got, as upload files (missedrows.js).
  missedRows.setup({ ipcMain, allowed: ownFrame, documents: docs, masterDir: () => [process.env.RUNE_MASTER_LOG, path.join(os.homedir(), 'Work', 'sigil', 'master-log'), path.join(docs(), 'Rune', 'master-log'),
    `/run/media/${os.userInfo().username}/SIGIL/Sigil/master-log`].filter(Boolean).find((d) => { try { return fs.statSync(path.join(d, 'master.csv')).isFile(); } catch { return false; } }) || null });
  capture.setup({ ipcMain, allowed: ownFrame, sendToPage: (m) => { if (!win.isDestroyed()) win.webContents.send('capture-event', m); } });
  spectrum.setup({ ipcMain, allowed: ownFrame, userData: app.getPath('userData'), sendToPage: (m) => { if (!win.isDestroyed()) win.webContents.send('spectrum-event', m); } });

  // Small screens start fullscreen: window managers may ignore maximize (an Omarchy floating
  // workspace floats every window at its own size). F11 switches fullscreen off and on.
  if (full) win.once('ready-to-show', () => win.setFullScreen(true));
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
  });
  watchPage(win, origin);
  win.loadURL(origin);
}

// A Rune window that went black mid-drive left nothing in the log. Now the page's errors, a dead
// or hung renderer and a crashed GPU process are logged (stdout: ~/.cache/rune.log from the
// launcher), and a dead or hung page is loaded again instead of staying black. The capture
// helpers run here in the main process and keep going through a reload.
function watchPage(win, origin) {
  const wc = win.webContents;
  const at = () => new Date().toISOString();
  wc.on('console-message', (e) => {
    if (e.level === 'error') console.log(`[page ${at()}] ${e.message}${e.sourceId ? ` (${e.sourceId.replace(origin, '')}:${e.lineNumber})` : ''}`);
  });
  const reloads = [];
  const reload = (why) => {
    if (win.isDestroyed()) return;
    const now = Date.now();
    while (reloads.length && now - reloads[0] > 5 * 60000) reloads.shift();
    if (reloads.length >= 5) { console.log(`[page ${at()}] not reloading again (${why}): 5 reloads in 5 minutes`); return; }
    reloads.push(now);
    console.log(`[page ${at()}] reloading: ${why}`);
    setTimeout(() => { if (!win.isDestroyed()) wc.loadURL(origin); }, 1000);
  };
  wc.on('render-process-gone', (_e, d) => {
    console.log(`[page ${at()}] renderer gone: ${d.reason} (exit ${d.exitCode})`);
    if (d.reason !== 'clean-exit') reload(`renderer ${d.reason}`);
  });
  // Hung: give it 20 s to come back, then restart the renderer.
  let hung = null;
  win.on('unresponsive', () => {
    console.log(`[page ${at()}] page not responding`);
    if (!hung) hung = setTimeout(() => { hung = null; if (!win.isDestroyed()) { console.log(`[page ${at()}] hung for 20 s, restarting it`); wc.forcefullyCrashRenderer(); } }, 20000); // render-process-gone reloads it
  });
  win.on('responsive', () => { if (hung) { clearTimeout(hung); hung = null; console.log(`[page ${at()}] page responding again`); } });
  app.on('child-process-gone', (_e, d) => {
    if (d.reason !== 'clean-exit') console.log(`[page ${at()}] ${d.type} process gone: ${d.reason} (exit ${d.exitCode})${d.name ? ` ${d.name}` : ''}`);
  });
}

// One Rune at a time: a second launch (the launcher again, a double click) brings the open window
// forward and quits, instead of running everything twice (radios, scans, the GPU).
if (!app.requestSingleInstanceLock()) {
  console.log(`[page ${new Date().toISOString()}] Rune is already running: showing that window instead`);
  app.quit();
} else {
  app.on('second-instance', () => {
    const w = BrowserWindow.getAllWindows()[0];
    if (!w) return;
    if (w.isMinimized()) w.restore();
    w.show(); w.focus();
  });
  app.whenReady().then(createWindow);
}
// Stop rtl_433, dump1090-fa and the Wi-Fi helper before quitting (they would outlive Rune otherwise).
let stopped = false;
app.on('before-quit', (e) => {
  if (stopped) return;
  phoneportal.shutdown();
  e.preventDefault();
  stopped = true;
  adsb.shutdown();
  spectrum.shutdown();
  Promise.race([capture.shutdown(), new Promise((r) => setTimeout(r, 5000))]).finally(() => app.quit());
});
app.on('window-all-closed', () => app.quit());
