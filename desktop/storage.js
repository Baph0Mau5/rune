// Settings > Log storage: where Rune keeps its logs. Everything goes in a "Rune" folder (drives,
// tracks, runs, lora, mesh, adsb, ...) inside the folder chosen here: Documents by default, or any
// folder, a USB drive or an SD card. The choice takes effect when Rune restarts, since every part
// of Rune opens its folders at start. Logs already written stay where they are unless copied.
const fs = require('fs');
const os = require('os');
const path = require('path');

let file = null, saved = null, active = null, fallback = null, warn = null;
let send = () => {};

const writable = (dir) => {
  try {
    fs.mkdirSync(path.join(dir, 'Rune'), { recursive: true });
    const probe = path.join(dir, 'Rune', `.write-test-${process.pid}`);
    fs.writeFileSync(probe, ''); fs.unlinkSync(probe);
    return true;
  } catch { return false; }
};

/** The folder that holds Rune's "Rune" folder for this session. Call once at start. */
function load(app) {
  file = path.join(app.getPath('userData'), 'storage.json');
  fallback = app.getPath('documents');
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (typeof j.parent === 'string' && path.isAbsolute(j.parent)) saved = j.parent; } catch { /* default */ }
  active = fallback;
  if (saved && saved !== fallback) {
    if (fs.existsSync(saved) && writable(saved)) active = saved;
    else warn = `${saved} is not there or can't be written (drive unplugged?): using ${path.join(fallback, 'Rune')} for now.`;
  }
  return active;
}

function save(parent) {
  saved = parent;
  try { fs.writeFileSync(file, JSON.stringify(parent ? { parent } : {})); } catch (e) { throw new Error(`Can't save the setting: ${e.message}`); }
}

// Size of each folder in the Rune folder, walked without following links; capped for huge trees.
async function sizes(root) {
  const out = [];
  let ents = [];
  try { ents = await fs.promises.readdir(root, { withFileTypes: true }); } catch { return out; }
  for (const d of ents) {
    if (!d.isDirectory()) continue;
    let bytes = 0, files = 0, seen = 0;
    const stack = [path.join(root, d.name)];
    while (stack.length && seen < 100000) {
      const dir = stack.pop();
      let list = [];
      try { list = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { continue; }
      for (const e of list) {
        seen++;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) stack.push(p);
        else if (e.isFile()) { try { bytes += (await fs.promises.stat(p)).size; files++; } catch { /* gone */ } }
      }
    }
    out.push({ name: d.name, bytes, files });
  }
  return out.sort((a, b) => b.bytes - a.bytes);
}

async function free(dir) {
  try { const s = await fs.promises.statfs(dir); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; }
}

// USB drives and SD cards the desktop has mounted.
function removable() {
  const user = os.userInfo().username;
  const out = [];
  for (const base of [`/run/media/${user}`, `/media/${user}`, '/media']) {
    let names = [];
    try { names = fs.readdirSync(base); } catch { continue; }
    for (const n of names) {
      const p = path.join(base, n);
      try { if (fs.statSync(p).isDirectory() && !out.some((x) => x.path === p)) out.push({ name: n, path: p }); } catch { /* gone */ }
    }
  }
  return out;
}

async function state() {
  const root = path.join(active, 'Rune');
  const next = saved || fallback;
  const home = os.homedir();
  return {
    active: root, shown: root.startsWith(home + path.sep) ? `~${root.slice(home.length)}` : root, isDefault: active === fallback, defaultDir: path.join(fallback, 'Rune'),
    pending: next !== active ? path.join(next, 'Rune') : null, warn,
    space: await free(active), folders: await sizes(root), removable: removable(),
  };
}

let copying = false;
async function copyTo() {
  const next = saved || fallback;
  if (next === active) throw new Error('Choose a different folder first');
  if (copying) throw new Error('Already copying');
  copying = true;
  try {
    const src = path.join(active, 'Rune'), dst = path.join(next, 'Rune');
    send({ t: 'copy', running: true });
    // Never overwrites: a file already at the new place is kept as it is.
    await fs.promises.cp(src, dst, { recursive: true, force: false, errorOnExist: false, preserveTimestamps: true });
    return true;
  } finally { copying = false; send({ t: 'copy', running: false }); }
}

function setup({ ipcMain, allowed, app, dialog, shell, getWindow, sendToPage }) {
  send = sendToPage || send;
  const guard = (fn) => async (e, ...a) => { if (!allowed(e)) throw new Error('not allowed'); return fn(...a); };
  ipcMain.handle('storage-state', guard(() => state()));
  ipcMain.handle('storage-choose', guard(async () => {
    const r = await dialog.showOpenDialog(getWindow(), { title: 'Where should Rune keep its logs?', defaultPath: saved || fallback, properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return state();
    return use(r.filePaths[0]);
  }));
  const use = async (dir) => {
    let d = path.resolve(String(dir));
    // A "Rune" folder picked itself (one already on a drive, say): Rune keeps its folder in there.
    if (path.basename(d) === 'Rune' && d !== path.join(active, 'Rune')) d = path.dirname(d);
    const root = path.join(active, 'Rune');
    if (d === root || d.startsWith(root + path.sep)) throw new Error(`Pick a folder outside ${root}: that is where the logs are now`);
    if (!fs.existsSync(d)) throw new Error('That folder is not there');
    if (!writable(d)) throw new Error("Rune can't write there");
    save(d === fallback ? null : d);
    return state();
  };
  ipcMain.handle('storage-use', guard((dir) => use(dir)));
  ipcMain.handle('storage-reset', guard(() => { save(null); return state(); }));
  ipcMain.handle('storage-copy', guard(async () => { await copyTo(); return state(); }));
  ipcMain.handle('storage-open', guard(async (which) => {
    const dir = which === 'pending' ? path.join(saved || fallback, 'Rune') : path.join(active, 'Rune');
    fs.mkdirSync(dir, { recursive: true });
    const err = await shell.openPath(dir);
    if (err) throw new Error(err);
    return true;
  }));
  ipcMain.handle('storage-restart', guard(() => { app.relaunch(); app.quit(); return true; }));
}

module.exports = { load, setup };
