// Logs pulled off an UMBRAVOX handheld over its Sigil link (app/src/umbravox/pull.ts), kept in
// Documents/Rune/umbravox/<core id>/sessions|captures/. Names come from the device, so only those two
// folders and plain file names are accepted. Protocol: docs/superpowers/specs/2026-12-19-umbravox-handheld-import-design.md.
const fs = require('fs');
const path = require('path');

const FOLDERS = ['sessions', 'captures', 'nofix'];
// What the handheld sends in each. sessions/ also holds files Rune writes (uploads.json, WD-*-placed.csv), which a
// device must not be able to replace. pullcore.ts (okName) has the same rule for the list.
const KINDS = { sessions: /\.(csv|gpx)$/i, captures: /\.pcap(ng)?$/i, nofix: /\.csv$/i };
const clean = (s) => String(s).replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '');
// The core's folder: its id, letters and digits only (no dots, so it can never be "..").
const coreDir = (core) => String(core).replace(/[^A-Za-z0-9_-]/g, '_').replace(/^_+$/, '') || 'umbravox';

/** Where `name` ("sessions/WD-0012.csv") from core `core` is kept under `base`, or null if it is not allowed. */
function target(base, core, name) {
  const m = /^([a-z]+)\/([^/]+)$/.exec(String(name));
  if (!m || !FOLDERS.includes(m[1])) return null;
  const file = clean(m[2]);
  if (!file || file !== m[2]) return null;   // anything that needed cleaning is not a name the firmware sends
  if (!KINDS[m[1]].test(file) || /-placed\.csv$/i.test(file)) return null;
  return path.join(base, coreDir(core), m[1], file);
}

/** Write one pulled file (base64) atomically. */
async function save(base, core, name, b64) {
  const file = target(base, core, name);
  if (!file) throw new Error('not an UMBRAVOX log');
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(file + '.tmp', Buffer.from(String(b64), 'base64'));
  await fs.promises.rename(file + '.tmp', file);
  return file;
}

/** { "sessions/WD-0012.csv": size } of what is already on disk for this core. */
async function pulled(base, core) {
  const out = {};
  for (const f of FOLDERS) {
    const dir = path.join(base, coreDir(core), f);
    let names = [];
    try { names = await fs.promises.readdir(dir); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    for (const n of names) if (!n.endsWith('.tmp')) out[`${f}/${n}`] = (await fs.promises.stat(path.join(dir, n))).size;
  }
  return out;
}

module.exports = { target, save, pulled, coreDir };
