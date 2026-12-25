// Missed rows (main process, user 2026-12-24): of a Sigil board's SD log copied to this PC, the rows an
// upload service never got from us by any path, written as upload files so they still earn credit.
//
// "Got": the service has, or is about to get, a row for that MAC on that UTC day from any log we keep:
// master.csv (every service), anything Uploads will send (Rune's drive logs and every pending-upload/
// copy, which go up in the same send), and the raw board copies as far as the board itself uploaded them. A different device logs the same network with a different
// time, so whole-row matching would call almost everything missed; MAC + day is what earns credit.
//
// Output, beside the copy: <board>/pending-upload/sigil_NNNN.csv (and _2, _3 ...): rows that need the
// same services share a file, whose uploads.json marks the other services done. The layout sdmerge
// reads, so a later merge of that board folder knows what is still owed.
const fs = require('fs');
const path = require('path');

const SVCS = ['wigle', 'wdg', 'wardrift'];
const csvs = (dir, re = /\.csv$/i) => { try { return fs.readdirSync(dir).filter((n) => re.test(n)).map((n) => path.join(dir, n)); } catch { return []; } };
const readDb = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'uploads.json'), 'utf8')).files || {}; } catch { return {}; } };
const receiptsOf = (file) => {
  if (path.basename(file).toLowerCase() === 'master.csv') return SVCS;
  const e = readDb(path.dirname(file))[path.basename(file).toLowerCase()] || {};
  return SVCS.filter((s) => e[s] && e[s].uploaded);
};
// MAC (col 0) + UTC day of FirstSeen, the unit a service credits. FirstSeen is found by its shape
// ("YYYY-MM-DD hh:mm:ss" between commas) rather than by counting commas, since an SSID may hold them.
const WHEN = /,(\d{4}-\d{2}-\d{2}) \d{2}:\d{2}:\d{2},/;
function keyOf(line) {
  const a = line.indexOf(',');
  if (a < 11) return null;
  const m = WHEN.exec(line.slice(a));
  return m ? `${line.slice(0, a).toUpperCase()}|${m[1]}` : null;
}
const dataLines = (file) => { try { return fs.readFileSync(file, 'utf8').split(/\r?\n/).slice(2).filter((l) => l.trim()); } catch { return []; } };

// One index per service: keys it has. Rebuilt when any source file changes (size + mtime).
let cache = { sig: '', idx: null };
function index(sources, skip) {
  const files = sources.filter((f) => f !== skip);
  const sig = files.map((f) => { try { const s = fs.statSync(f); return `${f}:${s.size}:${s.mtimeMs}:${receiptsOf(f).join('')}`; } catch { return f; } }).join('|');
  if (cache.sig === sig && cache.idx) return cache.idx;
  const idx = Object.fromEntries(SVCS.map((s) => [s, new Set()]));
  for (const f of files) {
    // A file Uploads will send (Rune's drive logs, any pending-upload/ copy) covers every service: what it
    // still lacks goes up in the same send, the rest it already has. A raw board copy covers only what the
    // board itself uploaded; master.csv covers all.
    const queued = path.basename(path.dirname(f)) === 'pending-upload' || path.basename(path.dirname(f)) === 'drives';
    const have = queued ? SVCS : receiptsOf(f);
    if (!have.length) continue;
    for (const l of dataLines(f)) { const k = keyOf(l); if (k) for (const s of have) idx[s].add(k); }
  }
  cache = { sig, idx };
  return idx;
}

function setup({ ipcMain, allowed, documents, masterDir }) {
  const rune = (...p) => path.join(documents(), 'Rune', ...p);
  const who = (b) => String(b).replace(/[^A-Za-z0-9_-]/g, '_').replace(/^_+/, '');
  function sources() {
    const out = [];
    const md = masterDir();
    if (md) out.push(path.join(md, 'master.csv'), ...csvs(path.join(md, 'pending-upload')));
    out.push(...csvs(rune('drives')));
    for (const b of (() => { try { return fs.readdirSync(rune('board-logs')); } catch { return []; } })()) {
      out.push(...csvs(rune('board-logs', b), /^sigil_\d+\.csv$/i), ...csvs(rune('board-logs', b, 'pending-upload')));
    }
    return out;
  }

  // Count (dry) or write (make) the missed rows of one copied board file.
  async function missed(board, no, make) {
    const n = Number(no);
    if (!Number.isInteger(n) || n < 1) throw new Error('bad board log');
    const stem = `sigil_${String(n).padStart(4, '0')}`;
    const dir = rune('board-logs', who(board));
    const file = path.join(dir, `${stem}.csv`);
    const text = fs.readFileSync(file, 'utf8');
    const lines = text.split(/\r?\n/);
    const head = lines.slice(0, 2);
    // This file's own earlier upload copies are left out of the index: they are what gets rewritten.
    const pend = path.join(dir, 'pending-upload');
    const own = new Set([file, ...csvs(pend).filter((f) => new RegExp(`^${stem}(_\\d+)?\\.csv$`, 'i').test(path.basename(f)))]);
    const idx = index(sources().filter((f) => !own.has(f)));
    // The board's own receipts for this file count too: rows of a file it uploaded itself are not missed there.
    const boardSent = receiptsOf(file);
    const groups = new Map();     // "wdg,wardrift" -> rows
    const by = Object.fromEntries(SVCS.map((s) => [s, 0]));
    let rows = 0, miss = 0;
    const seen = new Set();
    for (const l of lines.slice(2)) {
      if (!l.trim()) continue;
      rows++;
      const k = keyOf(l);
      if (!k) continue;
      const need = SVCS.filter((s) => !boardSent.includes(s) && !idx[s].has(k));
      if (!need.length) continue;
      // Within the file, a MAC's second row of the day for the same services adds nothing: keep the first.
      const dk = `${k}|${need.join(',')}`;
      if (seen.has(dk)) continue;
      seen.add(dk);
      miss++;
      for (const s of need) by[s]++;
      const g = need.join(',');
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(l);
    }
    const res = { rows, missed: miss, by, files: [] };
    if (!make) return res;
    // Rewrite this file's upload copies from scratch (a re-check must not stack copies).
    for (const f of own) if (f !== file) fs.rmSync(f, { force: true });
    if (!miss) return res;
    fs.mkdirSync(pend, { recursive: true });
    const dbPath = path.join(pend, 'uploads.json');
    let db = {}; try { db = JSON.parse(fs.readFileSync(dbPath, 'utf8')) || {}; } catch { /* new */ }
    db.version = db.version || 1; db.files = db.files || {};
    for (const k of Object.keys(db.files)) if (new RegExp(`^${stem}(_\\d+)?\\.csv$`).test(k)) delete db.files[k];
    let i = 0;
    for (const [g, ls] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
      const name = `${stem}${i ? `_${i + 1}` : ''}.csv`; i++;
      fs.writeFileSync(path.join(pend, name), [...head, ...ls, ''].join('\n'));
      const need = g.split(',');
      // duplicate: true, as Uploads marks a service that already had a file, so Profile does not count it as sent.
      db.files[name] = Object.fromEntries(SVCS.filter((s) => !need.includes(s)).map((s) => [s, { uploaded: 'not needed: had these rows already', duplicate: true }]));
      res.files.push({ name, rows: ls.length, services: need });
    }
    fs.writeFileSync(dbPath + '.tmp', JSON.stringify(db, null, 1));
    fs.renameSync(dbPath + '.tmp', dbPath);
    return res;
  }

  ipcMain.handle('boardlog-missed', async (e, board, no, make) => {
    if (!allowed(e)) throw new Error('not allowed');
    return missed(board, no, !!make);
  });
  // Make the upload files: only the missed rows, split by the services that lack them.
  ipcMain.handle('boardlog-make-upload', async (e, board, no) => {
    if (!allowed(e)) throw new Error('not allowed');
    return missed(board, no, true);
  });
}

module.exports = { setup, keyOf };
