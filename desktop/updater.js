// Settings > Updates (main process): check the Rune repo's latest release and install it.
//
// The repo is public, so the check and the download need no login. A GitHub token saved under
// Settings > API Keys (keyring slot "github") is used when there is one: it only lifts GitHub's
// hourly limit for unauthenticated requests. How Rune updates depends on how it was installed:
//   AppImage            download the new AppImage beside the old one, swap it in, start it again
//   .deb / .rpm / pacman download the package for this distro and install it with the system's
//                        package manager through pkexec (the usual password prompt), then restart
//   from source          git pull, npm ci where a lock file changed, rebuild the page, restart
//   Windows installer    download the new setup exe and run it silently over this install, which
//                        restarts Rune (the same flags electron-builder's own updater uses)
//   Windows portable     download the new portable exe and swap it in once Rune has closed
// Every download is checked against the release's SHA256SUMS.txt before it is installed.
//
// Release asset names (made by .github/workflows/release.yml; no version in them, so the README's
// releases/latest/download links never change):
//   Rune-ubuntu-amd64.deb  Rune-kali-amd64.deb  Rune-parrot-amd64.deb  Rune-fedora-x86_64.rpm
//   Rune-arch-x86_64.pkg.tar.zst  Rune-linux-x86_64.AppImage
//   Rune-uconsole-arm64.deb  Rune-uconsole-arm64.pkg.tar.zst  Rune-uconsole-arm64.AppImage
//   Rune-windows-x64-setup.exe  Rune-windows-x64-portable.exe
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { spawnClean } = require('./cleanspawn');
const keys = require('./keys');

const REPO = 'Baph0Mau5/rune';
const API = `https://api.github.com/repos/${REPO}`;
let app = null, send = () => {}, settingsFile = '', cacheDir = '';
let state = { current: '', kind: '', distro: '', arch: process.arch, latest: null, notes: '', url: '', asset: null, available: false,
  checking: false, checkedAt: 0, busy: null, progress: null, error: null, auto: true, behind: 0 };
const set = (p) => { state = { ...state, ...p }; send(state); };

const run = (cmd, args, opts = {}) => new Promise((res, rej) => execFile(cmd, args, { timeout: 15 * 60000, maxBuffer: 1 << 24, ...opts },
  (e, out, err) => (e ? rej(new Error(String(err || e.message).trim().split('\n').slice(-3).join(' '))) : res(String(out)))));
const ok = (cmd, args) => run(cmd, args, { timeout: 10000 }).then(() => true, () => false);

function osRelease() {
  try {
    const t = fs.readFileSync('/etc/os-release', 'utf8'), g = (k) => (t.match(new RegExp(`^${k}=["']?([^"'\\n]*)`, 'm')) || [])[1] || '';
    return { id: g('ID').toLowerCase(), like: g('ID_LIKE').toLowerCase(), name: g('PRETTY_NAME') };
  } catch { return { id: '', like: '', name: '' }; }
}
const repoRoot = () => path.resolve(__dirname, '..');

/** How this copy of Rune was installed. */
async function detectKind() {
  if (process.env.APPIMAGE) return 'appimage';
  if (!app.isPackaged) return fs.existsSync(path.join(repoRoot(), '.git')) ? 'source' : 'unknown';
  // electron-builder's portable exe sets this to the exe the user started; otherwise it's the installer's copy.
  if (process.platform === 'win32') return process.env.PORTABLE_EXECUTABLE_FILE ? 'portable' : 'nsis';
  const exe = process.execPath;
  if (await ok('dpkg', ['-S', exe])) return 'deb';
  if (await ok('rpm', ['-qf', exe])) return 'rpm';
  if (await ok('pacman', ['-Qo', exe])) return 'pacman';
  return 'unknown';
}

/** The release asset this install takes, by its kind, distro and processor. */
function assetFor(assets) {
  const arm = process.arch === 'arm64', r = osRelease();
  const debDistro = ['kali', 'parrot'].includes(r.id) ? r.id : 'ubuntu';
  const want = {
    appimage: arm ? 'Rune-uconsole-arm64.AppImage' : 'Rune-linux-x86_64.AppImage',
    deb: arm ? 'Rune-uconsole-arm64.deb' : `Rune-${debDistro}-amd64.deb`,
    rpm: arm ? null : 'Rune-fedora-x86_64.rpm',
    pacman: arm ? 'Rune-uconsole-arm64.pkg.tar.zst' : 'Rune-arch-x86_64.pkg.tar.zst',
    nsis: arm ? null : 'Rune-windows-x64-setup.exe',
    portable: arm ? null : 'Rune-windows-x64-portable.exe',
  }[state.kind];
  return want ? assets.find((a) => a.name === want) || null : null;
}

const newer = (a, b) => { // is version a newer than b
  const x = String(a).replace(/^v/, '').split(/[.-]/).map((n) => parseInt(n, 10) || 0), y = String(b).replace(/^v/, '').split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};

// The saved GitHub token, or null: none is needed, the repo is public.
async function token() {
  return (await keys.get('github', 'token')) || null;
}
async function gh(url, tok, accept = 'application/vnd.github+json') {
  const headers = { Accept: accept, 'User-Agent': 'Rune', 'X-GitHub-Api-Version': '2022-11-28' };
  if (tok) headers.Authorization = `Bearer ${tok}`;
  const r = await fetch(url, { headers });
  if (r.status === 401) throw new Error('GitHub refused the saved token: replace or remove it under Settings > API Keys (GitHub, Rune updates).');
  if ((r.status === 403 || r.status === 429) && r.headers.get('x-ratelimit-remaining') === '0') {
    throw new Error('GitHub\'s hourly limit for checks without a token is used up: try again in an hour, or add a GitHub token under Settings > API Keys.');
  }
  if (r.status === 404) throw new Error('GitHub cannot find the Rune repo (Baph0Mau5/rune).');
  if (!r.ok) throw new Error(`GitHub answered ${r.status}.`);
  return r;
}

async function check() {
  if (state.checking) return state;
  set({ checking: true, error: null });
  try {
    if (state.kind === 'source') {
      const root = repoRoot();
      await run('git', ['-C', root, 'fetch', '--quiet'], { timeout: 60000 });
      const behind = parseInt(await run('git', ['-C', root, 'rev-list', '--count', 'HEAD..@{u}']), 10) || 0;
      const log = behind ? await run('git', ['-C', root, 'log', '--format=%s', '-n', '15', 'HEAD..@{u}']) : '';
      set({ behind, available: behind > 0, latest: behind ? `${behind} new commit${behind === 1 ? '' : 's'}` : state.current, notes: log.trim(), checkedAt: Date.now() });
    } else {
      const tok = await token();
      const rel = await (await gh(`${API}/releases/latest`, tok)).json();
      const v = String(rel.tag_name || '').replace(/^v/, '');
      const asset = assetFor(rel.assets || []);
      const available = newer(v, state.current);
      set({ latest: v, notes: String(rel.body || '').slice(0, 20000), url: rel.html_url || '', available, checkedAt: Date.now(),
        asset: asset ? { id: asset.id, name: asset.name, size: asset.size } : null,
        sumsId: (rel.assets || []).find((a) => a.name === 'SHA256SUMS.txt')?.id ?? null,
        error: available && !asset ? `This release has no download for this install (${state.kind}, ${process.arch}).` : null });
    }
  } catch (e) { set({ error: String(e.message || e), checkedAt: Date.now() }); }
  finally { set({ checking: false }); saveSettings(); }
  return state;
}

async function download(tok, id, name, size) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const file = path.join(cacheDir, name), part = `${file}.part`;
  const r = await gh(`${API}/releases/assets/${id}`, tok, 'application/octet-stream');
  const out = fs.createWriteStream(part), hash = crypto.createHash('sha256');
  let got = 0, last = 0;
  for await (const chunk of r.body) {
    out.write(chunk); hash.update(chunk); got += chunk.length;
    if (Date.now() - last > 300) { last = Date.now(); set({ progress: { got, size } }); }
  }
  await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
  fs.renameSync(part, file);
  set({ progress: { got, size } });
  return { file, sha: hash.digest('hex') };
}

async function install() {
  if (state.busy) return state;
  set({ error: null });
  try {
    if (state.kind === 'source') return await updateSource();
    if (!state.available || !state.asset) throw new Error('Nothing to install: check first.');
    // Never installed unchecked: a release without its SHA256SUMS.txt is refused.
    if (!state.sumsId) throw new Error('This release has no SHA256SUMS.txt, so the download cannot be checked: not installed.');
    const tok = await token();
    set({ busy: 'Downloading' });
    const { file, sha } = await download(tok, state.asset.id, state.asset.name, state.asset.size);
    const sums = await (await gh(`${API}/releases/assets/${state.sumsId}`, tok, 'application/octet-stream')).text();
    // "<sha256>  <file name>": the name must match exactly, not just end the same way.
    const line = sums.split('\n').map((l) => l.trim().split(/\s+\*?/)).find((f) => f.length === 2 && f[1] === state.asset.name);
    if (!line || line[0].toLowerCase() !== sha) { try { fs.unlinkSync(file); } catch { /* gone */ } throw new Error('The download does not match the release checksum: not installed.'); }
    set({ busy: 'Installing' });
    if (state.kind === 'appimage') {
      const cur = process.env.APPIMAGE, next = `${cur}.new`;
      fs.copyFileSync(file, next); fs.chmodSync(next, 0o755); fs.renameSync(next, cur);
      fs.unlinkSync(file);
      set({ busy: 'Restarting' });
      spawnClean(cur, [], { detached: true, stdio: 'ignore' }).unref();
      setTimeout(() => app.exit(0), 300);
      return state;
    }
    if (state.kind === 'nsis') {
      // Silent install over this one, into the folder it was installed to; it starts Rune again when done.
      set({ busy: 'Restarting' });
      spawnClean(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
      setTimeout(() => app.exit(0), 300);
      return state;
    }
    if (state.kind === 'portable') {
      // The running exe is locked until Rune closes: a hidden PowerShell waits for that, swaps the new
      // one in and starts it. The download is moved beside the old exe first, so the swap is a rename.
      const cur = process.env.PORTABLE_EXECUTABLE_FILE, next = `${cur}.new`;
      fs.copyFileSync(file, next); fs.unlinkSync(file);
      const q = (x) => `'${String(x).replace(/'/g, "''")}'`;
      const ps = `$n=${q(next)};$c=${q(cur)};for($i=0;$i -lt 120;$i++){try{Move-Item -LiteralPath $n -Destination $c -Force -ErrorAction Stop;break}catch{Start-Sleep -Milliseconds 500}};Start-Process -FilePath $c`;
      set({ busy: 'Restarting' });
      spawnClean('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      setTimeout(() => app.exit(0), 300);
      return state;
    }
    // Packages: the system's own installer, as root through polkit (a password prompt).
    const cmd = { deb: ['apt-get', 'install', '-y', '--allow-downgrades', file], rpm: ['dnf', 'install', '-y', file], pacman: ['pacman', '-U', '--noconfirm', file] }[state.kind];
    if (!cmd) throw new Error('Rune cannot tell how it was installed, so it cannot update itself: download the new version from the Releases page.');
    try { await run('pkexec', cmd); }
    catch (e) { throw new Error(/dismissed|Not authorized|126|127/.test(e.message) ? 'The password prompt was closed: nothing was installed.' : `Install failed: ${e.message}`); }
    try { fs.unlinkSync(file); } catch { /* kept */ }
    set({ busy: 'Restarting' });
    app.relaunch(); setTimeout(() => app.exit(0), 300);
  } catch (e) { set({ error: String(e.message || e), busy: null }); }
  return state;
}

async function updateSource() {
  const root = repoRoot();
  const lockOf = async (d) => { try { return await run('git', ['-C', root, 'rev-parse', `HEAD:${d}/package-lock.json`]); } catch { return ''; } };
  try {
    set({ busy: 'Pulling' });
    const before = { app: await lockOf('app'), desktop: await lockOf('desktop') };
    // --no-rebase: a git config of pull.rebase=true would otherwise turn this into a rebase, which
    // refuses to run with any local edit ("cannot pull with rebase: You have unstaged changes").
    // A fast-forward keeps local edits to files the update does not touch.
    await run('git', ['-C', root, 'pull', '--no-rebase', '--ff-only', '--quiet'], { timeout: 120000 });
    for (const d of ['app', 'desktop']) {
      if ((await lockOf(d)) !== before[d]) { set({ busy: `Installing ${d} packages` }); await run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: path.join(root, d) }); }
    }
    set({ busy: 'Building the page' });
    await run('npm', ['run', 'web'], { cwd: path.join(root, 'desktop') });
    set({ busy: 'Restarting' });
    app.relaunch(); setTimeout(() => app.exit(0), 300);
  } catch (e) { set({ error: `Update failed: ${e.message}`, busy: null }); }
  return state;
}

function loadSettings() { try { const j = JSON.parse(fs.readFileSync(settingsFile, 'utf8')); state.auto = j.auto !== false; state.checkedAt = j.checkedAt || 0; } catch { /* defaults */ } }
function saveSettings() { try { fs.writeFileSync(settingsFile, JSON.stringify({ auto: state.auto, checkedAt: state.checkedAt })); } catch { /* read-only */ } }

function setup({ ipcMain, allowed, app: a, userData, sendToPage }) {
  app = a; send = sendToPage;
  settingsFile = path.join(userData, 'updates.json');
  cacheDir = path.join(userData, 'updates');
  loadSettings();
  state.current = app.getVersion();
  state.distro = osRelease().name || (process.platform === 'win32' ? `Windows ${os.release()}` : os.type());
  const h = (name, fn) => ipcMain.handle(name, async (e, ...x) => { if (!allowed(e)) throw new Error('not allowed'); return fn(...x); });
  h('update-status', () => state);
  h('update-check', () => check());
  h('update-install', () => install());
  h('update-auto', (on) => { state.auto = !!on; saveSettings(); send(state); return state; });
  detectKind().then((k) => {
    set({ kind: k });
    // Once a day on its own (a minute after start), if allowed.
    if (state.auto && Date.now() - state.checkedAt > 20 * 3600 * 1000) setTimeout(() => check(), 60000);
  });
}

module.exports = { setup };
