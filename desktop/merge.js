// Merge (main process): board SD logs into the master log, from inside Rune (user, 2026-12-24).
// The same steps as the master log's README, done by sigil-sense's tools/sdmerge.py:
//   1. sources: the master log itself, plus each chosen board-logs/<board>/ folder (logs Rune copied
//      at the end of runs, with their receipts and upload copies) and/or a card's sigil/ folder;
//   2. sdmerge --unified into a fresh staging folder (nothing outside it is written);
//   3. the user reads the report, then Swap moves the old master log aside as a dated backup and
//      the staging result into its place. Discard deletes the staging folder.
// After a swap, the upload copies of the merged board folders are moved into that backup: their
// rows now sit in the master log (or its pending-upload/), so Uploads must not offer them twice.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SDMERGE = path.join(__dirname, '..', 'firmware', 'sigil-sense', 'tools', 'sdmerge.py');

function setup({ ipcMain, allowed, documents, prefsDir }) {
  const rune = (...p) => path.join(documents(), 'Rune', ...p);
  const stagingRoot = () => rune('merge-staging');
  const masterDir = () => [process.env.RUNE_MASTER_LOG, path.join(os.homedir(), 'Work', 'sigil', 'master-log'), rune('master-log'),
    `/run/media/${os.userInfo().username}/SIGIL/Sigil/master-log`].filter(Boolean)
    .find((d) => { try { return fs.statSync(path.join(d, 'master.csv')).isFile(); } catch { return false; } }) || null;
  const logsIn = (dir) => { try { return fs.readdirSync(dir).filter((n) => /^sigil_\d+\.csv$/i.test(n)); } catch { return []; } };
  const dataRows = (f) => { try { return fs.readFileSync(f, 'utf8').split(/\r?\n/).slice(2).filter((l) => l.trim()).length; } catch { return 0; } };
  const rowsIn = (dir) => logsIn(dir).reduce((a, n) => a + dataRows(path.join(dir, n)), 0);
  const guard = (fn) => async (e, ...a) => { if (!allowed(e)) throw new Error('not allowed'); return fn(...a); };

  // Every board Rune knows: its Bluetooth address, and the Wi-Fi (BT - 2) and soft-AP (BT - 1) MACs
  // the firmware also counts as its own. Passed as --own so boards never log each other.
  function ownMacs() {
    const out = new Set();
    const add = (a) => {
      if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(a)) return;
      const n = BigInt('0x' + a.replace(/:/g, ''));
      for (const d of [0n, 1n, 2n]) { const v = (n - d).toString(16).padStart(12, '0').toUpperCase(); out.add(v.match(/../g).join(':')); }
    };
    try { for (const a of JSON.parse(fs.readFileSync(path.join(prefsDir(), 'bluetooth.json'), 'utf8')).boards || []) add(String(a)); } catch { /* none */ }
    try { for (const a of Object.keys(JSON.parse(fs.readFileSync(path.join(prefsDir(), 'runelink.json'), 'utf8')).home || {})) add(a); } catch { /* none */ }
    return [...out];
  }

  // What can be merged: Rune's copied board logs, and any mounted card with a sigil/ folder.
  ipcMain.handle('merge-sources', guard(() => {
    const out = [];
    const root = rune('board-logs');
    let boards = []; try { boards = fs.readdirSync(root).sort(); } catch { /* none yet */ }
    for (const b of boards) {
      const dir = path.join(root, b);
      const files = logsIn(dir);
      if (!files.length) continue;
      let merged = {}; try { merged = JSON.parse(fs.readFileSync(path.join(dir, 'merged.json'), 'utf8')).files || {}; } catch { /* never */ }
      const fresh = files.filter((n) => { try { return merged[n] !== fs.statSync(path.join(dir, n)).size; } catch { return true; } });
      out.push({ dir, kind: 'board', label: b, files: files.length, fresh: fresh.length });
    }
    const media = `/run/media/${os.userInfo().username}`;
    let mounts = []; try { mounts = fs.readdirSync(media); } catch { /* none */ }
    for (const m of mounts) {
      if (m === 'SIGIL') continue;                     // the old master-log drive, not a board card
      const dir = path.join(media, m, 'sigil');
      const files = logsIn(dir);
      if (files.length) out.push({ dir, kind: 'card', label: `SD card ${m}`, files: files.length, fresh: files.length });
    }
    const md = masterDir();
    return { master: md, sources: out, own: ownMacs().length / 3 };
  }));

  // Run sdmerge into a new staging folder and report. Sources must be ones merge-sources listed.
  let running = null;
  ipcMain.handle('merge-run', guard(async (dirs) => {
    if (running) throw new Error('a merge is already running');
    const md = masterDir();
    if (!md) throw new Error('no master log found (Documents/Rune/master-log/master.csv)');
    const listed = new Set((await listDirs()).map((s) => s.dir));
    const picked = (Array.isArray(dirs) ? dirs : []).map(String).filter((d) => listed.has(d));
    if (!picked.length) throw new Error('choose at least one source');
    if (!fs.existsSync(SDMERGE)) throw new Error(`sdmerge.py not found at ${SDMERGE}`);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const staging = path.join(stagingRoot(), stamp);
    const out = path.join(staging, 'master');
    fs.mkdirSync(staging, { recursive: true });
    const args = ['-I', SDMERGE, '--src', md, ...picked.flatMap((d) => ['--src', d]), '--unified', '--out', out,
      '--pending', path.join(out, 'pending-upload'), '--start', '1', '--header-from', path.join(md, 'master.csv'),
      ...ownMacs().flatMap((m) => ['--own', m])];
    running = staging;
    try {
      const { code, text } = await new Promise((resolve) => {
        const p = spawn('python3', args, { cwd: path.dirname(SDMERGE) });
        let text = '';
        p.stdout.on('data', (d) => { text += d; }); p.stderr.on('data', (d) => { text += d; });
        p.on('error', (err) => resolve({ code: -1, text: text + String(err.message) }));
        p.on('close', (c) => resolve({ code: c, text }));
      });
      fs.writeFileSync(path.join(staging, 'sdmerge.log'), text);
      fs.writeFileSync(path.join(staging, 'sources.json'), JSON.stringify({ master: md, sources: picked }, null, 1));
      const ok = code === 0 && /CHECKS PASSED/.test(text) && fs.existsSync(path.join(out, 'master.csv'));
      const before = { master: dataRows(path.join(md, 'master.csv')), held: rowsIn(path.join(md, 'pending-upload')) };
      const after = ok ? { master: dataRows(path.join(out, 'master.csv')), held: rowsIn(path.join(out, 'pending-upload')) } : null;
      return { staging, ok, code, before, after, log: text.split('\n').slice(-60).join('\n') };
    } finally { running = null; }
  }));
  const listDirs = async () => sourcesNow();
  function sourcesNow() {
    const out = [];
    const root = rune('board-logs');
    try { for (const b of fs.readdirSync(root)) if (logsIn(path.join(root, b)).length) out.push({ dir: path.join(root, b) }); } catch { /* none */ }
    const media = `/run/media/${os.userInfo().username}`;
    try { for (const m of fs.readdirSync(media)) if (m !== 'SIGIL' && logsIn(path.join(media, m, 'sigil')).length) out.push({ dir: path.join(media, m, 'sigil') }); } catch { /* none */ }
    return out;
  }

  const inStaging = (s) => { const p = path.resolve(String(s)); return path.dirname(p) === path.resolve(stagingRoot()) ? p : null; };

  // Swap: old master log -> master-log.before-<stamp>, staging result -> master log.
  ipcMain.handle('merge-apply', guard(async (staging) => {
    const st = inStaging(staging);
    if (!st || !fs.existsSync(path.join(st, 'master', 'master.csv'))) throw new Error('no merge result to swap in');
    const meta = JSON.parse(fs.readFileSync(path.join(st, 'sources.json'), 'utf8'));
    const md = meta.master;
    if (!md || masterDir() !== md) throw new Error('the master log moved since this merge ran: merge again');
    // sdmerge writes only master.csv, pending-upload/ and report.json: everything else in the master log
    // (adsb.csv and its receipts, README.txt, archive/, ...) comes along as it is now.
    const made = new Set(['master.csv', 'pending-upload', 'report.json', 'merge.log']);
    for (const n of fs.readdirSync(md)) if (!made.has(n)) fs.cpSync(path.join(md, n), path.join(st, 'master', n), { recursive: true, preserveTimestamps: true });
    const backup = `${md}.before-${path.basename(st)}`;
    fs.renameSync(md, backup);
    try { fs.renameSync(path.join(st, 'master'), md); }
    catch (err) { fs.renameSync(backup, md); throw err; }
    fs.copyFileSync(path.join(st, 'sdmerge.log'), path.join(md, 'merge.log'));
    // The merged board folders: their upload copies are now in the master log; remember what was merged.
    for (const d of meta.sources) {
      if (!d.startsWith(rune('board-logs') + path.sep)) continue;
      const pend = path.join(d, 'pending-upload');
      if (fs.existsSync(pend)) {
        const to = path.join(backup, 'merged-board-uploads', path.basename(d));
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.renameSync(pend, to);
      }
      const files = {};
      for (const n of logsIn(d)) { try { files[n] = fs.statSync(path.join(d, n)).size; } catch { /* gone */ } }
      fs.writeFileSync(path.join(d, 'merged.json'), JSON.stringify({ at: new Date().toISOString(), files }, null, 1));
    }
    fs.rmSync(st, { recursive: true, force: true });
    return { master: md, backup };
  }));

  ipcMain.handle('merge-discard', guard(async (staging) => {
    const st = inStaging(staging);
    if (st) fs.rmSync(st, { recursive: true, force: true });
    return true;
  }));
}

module.exports = { setup };
