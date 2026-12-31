// API keys for upload services (main process): Settings > API Keys. Secrets live in the system
// keyring (Secret Service: GNOME Keyring / KWallet, through secret-tool), never in a plain file and never
// sent to the page (on Windows, which has no Secret Service: one file encrypted with Windows' own
// per-user encryption, DPAPI, through Electron's safeStorage): the page only learns whether a key is set and its last 4 characters. Uploaders
// in this process read them with get().
//
// Built-in services: WiGLE (API name + API token), WDGWars, WarDrift, DroneMapper (by Ekomsaviour;
// its endpoint URL is entered with the key). OpenCelliD is not an upload: celldb.js looks up tower positions with it. Custom endpoints (the "+" on the page): name, HTTPS URL,
// how the key is sent and what Rune sends there; those settings (not the key) are in
// <userData>/endpoints.json.
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const https = require('https');

const SERVICES = {
  wigle: { name: 'WiGLE', fields: ['name', 'token'], site: 'https://wigle.net/account', sends: 'Wi-Fi and Bluetooth (WiGLE CSV)' },
  wdgwars: { name: 'WDGWars', fields: ['key'], site: 'https://wdgwars.pl', sends: 'Wi-Fi, Bluetooth and ADS-B' },
  wardrift: { name: 'WarDrift', fields: ['key'], site: 'https://wardrift.net', sends: 'Wi-Fi, Bluetooth and ADS-B' },
  dronemapper: { name: 'DroneMapper (by Ekomsaviour)', fields: ['key'], site: '', sends: 'set its endpoint below', url: true },
  opencellid: { name: 'OpenCelliD (tower positions)', fields: ['key'], site: 'https://opencellid.org/register', sends: 'the cell IDs you hear, to look up where their towers are: off without a key (celldb.js)' },
  github: { name: 'GitHub (Rune updates)', fields: ['token'], site: 'https://github.com/settings/personal-access-tokens/new', sends: 'nothing: optional, Settings > Updates uses it to lift GitHub\'s hourly limit' },
};
let userData = '';
const endpointsFile = () => path.join(userData, 'endpoints.json');

function readEndpoints() {
  try { const j = JSON.parse(fs.readFileSync(endpointsFile(), 'utf8')); return { custom: Array.isArray(j.custom) ? j.custom : [], urls: j.urls || {} }; }
  catch { return { custom: [], urls: {} }; }
}
function writeEndpoints(e) {
  fs.mkdirSync(path.dirname(endpointsFile()), { recursive: true });
  fs.writeFileSync(endpointsFile() + '.tmp', JSON.stringify(e, null, 1));
  fs.renameSync(endpointsFile() + '.tmp', endpointsFile());
}

// ---------- Windows: DPAPI-encrypted file ----------
const WIN = process.platform === 'win32';
const vaultFile = () => path.join(userData, 'keys.bin');
function vaultRead() {
  const { safeStorage } = require('electron');
  try { return JSON.parse(safeStorage.decryptString(fs.readFileSync(vaultFile()))); } catch { return {}; }
}
function vaultWrite(v) {
  const { safeStorage } = require('electron');
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows encryption is not available for this account.');
  fs.mkdirSync(path.dirname(vaultFile()), { recursive: true });
  fs.writeFileSync(vaultFile() + '.tmp', safeStorage.encryptString(JSON.stringify(v)));
  fs.renameSync(vaultFile() + '.tmp', vaultFile());
}

// ---------- keyring ----------
const attrs = (slot, field) => ['app', 'rune', 'slot', slot, 'field', field];
function lookup(slot, field) {
  if (WIN) return Promise.resolve(vaultRead()[`${slot}/${field}`] || null);
  return new Promise((resolve) => execFile('secret-tool', ['lookup', ...attrs(slot, field)], { timeout: 8000 }, (err, out) => resolve(err ? null : String(out).replace(/\n$/, '') || null)));
}
function store(slot, field, value, label) {
  if (WIN) return new Promise((resolve) => { const v = vaultRead(); v[`${slot}/${field}`] = value; vaultWrite(v); resolve(); });
  return new Promise((resolve, reject) => {
    const p = spawn('secret-tool', ['store', `--label=Rune: ${label}`, ...attrs(slot, field)], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (b) => { err += b; });
    p.on('error', (e) => reject(e.code === 'ENOENT' ? new Error('secret-tool is not installed (libsecret)') : e));
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || `secret-tool exited ${code}`))));
    p.stdin.end(value); // on stdin: never on a command line other users could read
  });
}
function clear(slot, field) {
  if (WIN) { const v = vaultRead(); if (`${slot}/${field}` in v) { delete v[`${slot}/${field}`]; vaultWrite(v); } return Promise.resolve(); }
  return new Promise((resolve) => execFile('secret-tool', ['clear', ...attrs(slot, field)], { timeout: 8000 }, () => resolve()));
}
/** A secret for an uploader: get('wdgwars', 'key'). */
const get = (slot, field = 'key') => lookup(slot, field);
const hint = (v) => (v ? `…${v.slice(-4)}` : null);

async function list() {
  const ep = readEndpoints();
  const out = [];
  for (const [id, s] of Object.entries(SERVICES)) {
    const f = {};
    for (const k of s.fields) f[k] = hint(await lookup(id, k));
    out.push({ id, name: s.name, site: s.site, sends: s.sends, fields: f, url: s.url ? ep.urls[id] || '' : undefined, builtin: true });
  }
  for (const c of ep.custom) out.push({ id: c.id, name: c.name, url: c.url, header: c.header, sends: c.sends, fields: { key: hint(await lookup(c.id, 'key')) }, builtin: false });
  return out;
}

const okUrl = (u) => { try { const x = new URL(u); return x.protocol === 'https:'; } catch { return false; } };
const builtin = (id) => (Object.hasOwn(SERVICES, id) ? SERVICES[id] : null);
const okSlot = (id) => !!builtin(id) || readEndpoints().custom.some((c) => c.id === id);

async function setKey(slot, field, value) {
  if (!okSlot(slot)) throw new Error('no such service');
  const s = builtin(slot);
  if (s && !s.fields.includes(field)) throw new Error('no such field');
  if (!s && field !== 'key') throw new Error('no such field');
  const v = String(value || '').trim();
  if (!v) { await clear(slot, field); return list(); }
  if (v.length > 512 || /[\r\n]/.test(v)) throw new Error('that does not look like an API key');
  const name = s ? s.name : readEndpoints().custom.find((c) => c.id === slot).name;
  await store(slot, field, v, `${name} ${field === 'key' ? 'API key' : field === 'token' ? 'API token' : 'API name'}`);
  return list();
}

async function remove(slot) {
  if (!okSlot(slot)) throw new Error('no such service');
  const s = builtin(slot);
  for (const f of s ? s.fields : ['key']) await clear(slot, f);
  if (!s) { const ep = readEndpoints(); ep.custom = ep.custom.filter((c) => c.id !== slot); writeEndpoints(ep); }
  return list();
}

// The "+": a custom endpoint (no key yet; that is set like any other).
async function saveEndpoint(e) {
  const ep = readEndpoints();
  const name = String(e.name || '').trim().slice(0, 40);
  if (!name) throw new Error('give the endpoint a name');
  if (!okUrl(e.url)) throw new Error('the URL must start with https://');
  const header = ['x-api-key', 'bearer'].includes(e.header) ? e.header : 'x-api-key';
  const sends = ['wigle-csv', 'adsb-json'].includes(e.sends) ? e.sends : 'wigle-csv';
  if (e.id && SERVICES[e.id]) {
    if (!SERVICES[e.id].url) throw new Error('that service has a fixed endpoint');
    ep.urls[e.id] = e.url; writeEndpoints(ep); return list();
  }
  const id = e.id && ep.custom.some((c) => c.id === e.id) ? e.id : `custom-${Date.now().toString(36)}`;
  ep.custom = [...ep.custom.filter((c) => c.id !== id), { id, name, url: e.url, header, sends }];
  writeEndpoints(ep);
  return list();
}

// ---------- checking a key without sending any data ----------
function request(url, headers) {
  return new Promise((resolve) => {
    const r = https.request(url, { method: 'GET', headers: { 'User-Agent': 'Rune/0.1', Accept: 'application/json', ...headers }, timeout: 15000 }, (res) => {
      let body = ''; res.on('data', (b) => { body += b; if (body.length > 20000) res.destroy(); });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    r.on('timeout', () => r.destroy(new Error('timed out')));
    r.on('error', (e) => resolve({ status: 0, body: e.message }));
    r.end();
  });
}
async function test(slot) {
  if (slot === 'wigle') {
    const n = await lookup('wigle', 'name'), t = await lookup('wigle', 'token');
    if (!n || !t) return { ok: false, text: 'Set both the API name and the API token first.' };
    const r = await request('https://api.wigle.net/api/v2/profile/user', { Authorization: `Basic ${Buffer.from(`${n}:${t}`).toString('base64')}` });
    let user = ''; try { user = JSON.parse(r.body).userid || ''; } catch { /* not json */ }
    return r.status === 200 ? { ok: true, text: `Key works${user ? ` (signed in as ${user})` : ''}.` } : { ok: false, text: r.status === 401 ? 'WiGLE refused the name and token.' : `WiGLE answered ${r.status || r.body}.` };
  }
  if (slot === 'wdgwars') {
    const k = await lookup('wdgwars', 'key');
    if (!k) return { ok: false, text: 'Set the key first.' };
    const r = await request('https://wdgwars.pl/api/me', { 'X-API-Key': k });
    return r.status === 200 ? { ok: true, text: 'Key works.' } : { ok: false, text: r.status === 401 || r.status === 403 ? 'WDGWars refused the key.' : `WDGWars answered ${r.status || r.body}.` };
  }
  if (slot === 'github') {
    const t = await lookup('github', 'token');
    if (!t) return { ok: false, text: 'Set the token first.' };
    const r = await request('https://api.github.com/repos/Baph0Mau5/rune', { Authorization: `Bearer ${t}`, 'User-Agent': 'Rune', Accept: 'application/vnd.github+json' });
    return r.status === 200 ? { ok: true, text: 'Token works: it can read the Rune repo.' } : { ok: false, text: r.status === 401 ? 'GitHub refused the token.' : r.status === 404 ? 'The token works but cannot see the Rune repo: give it read access to Baph0Mau5/rune (Contents: read).' : `GitHub answered ${r.status || r.body}.` };
  }
  if (slot === 'opencellid') {
    const k = await lookup('opencellid', 'key');
    if (!k) return { ok: false, text: 'Set the key first.' };
    return require('./celldb').testKey(k);
  }
  // WarDrift, DroneMapper and custom endpoints have no request that checks a key without uploading.
  const k = await lookup(slot, 'key');
  return { ok: !!k, text: k ? 'Saved. This service has no key check: the first upload shows whether it works.' : 'Set the key first.' };
}

// ---------- WarDrift sign-in (character, armor and guild on SIGINT > Uploads) ----------
// WarDrift's API keys only cover uploads; the character, inventory and guild need a signed-in
// session. Rune signs in once with WarDrift's own request (the site's: POST /v1/auth/sign-in/username,
// remember_me) and keeps only the session token it gets back, in the keyring. The password is used
// for that one request and never saved. uploads.js sends the token as "Authorization: Bearer".
function postJson(url, body) {
  return new Promise((resolve) => {
    const data = Buffer.from(JSON.stringify(body));
    const r = https.request(url, { method: 'POST', headers: { 'User-Agent': 'Rune/0.1', Accept: 'application/json', 'Content-Type': 'application/json', 'Content-Length': data.length }, timeout: 20000 }, (res) => {
      let t = ''; res.on('data', (b) => { if (t.length < 100000) t += b; });
      res.on('end', () => { let json = null; try { json = JSON.parse(t); } catch { /* not json */ } resolve({ status: res.statusCode, json }); });
    });
    r.on('timeout', () => r.destroy(new Error('timed out')));
    r.on('error', (e) => resolve({ status: 0, json: { message: e.message } }));
    r.end(data);
  });
}
async function wardriftSession() {
  const token = await lookup('wardrift', 'session');
  if (!token) return { signedIn: false };
  const user = await lookup('wardrift', 'session_user'), expires = await lookup('wardrift', 'session_expires');
  return { signedIn: true, user: user || '', expires: expires || '' };
}
async function wardriftSignIn(username, password) {
  const u = String(username || '').trim(), p = String(password || '');
  if (!u || !p) throw new Error('enter your WarDrift username and password');
  const r = await postJson('https://wardrift.net/v1/auth/sign-in/username', { username: u, password: p, remember_me: true });
  const token = r.json?.session?.token;
  if (r.status !== 200 || !token) {
    const why = r.json?.message || r.json?.error;
    throw new Error(r.status === 401 || r.status === 400 ? `WarDrift refused the sign-in${why ? `: ${why}` : ''}.` : `WarDrift answered ${r.status || ''}${why ? `: ${why}` : ''}.`);
  }
  await store('wardrift', 'session', token, 'WarDrift session');
  await store('wardrift', 'session_user', String(r.json.user?.display_username || r.json.user?.username || u), 'WarDrift session user');
  if (r.json.session.expires_at) await store('wardrift', 'session_expires', String(r.json.session.expires_at), 'WarDrift session expiry');
  return wardriftSession();
}
async function wardriftSignOut() {
  const token = await lookup('wardrift', 'session');
  if (token) {   // end it on WarDrift too; a failure there still forgets it here
    await new Promise((resolve) => {
      const r = https.request('https://wardrift.net/v1/auth/sign-out', { method: 'POST', headers: { 'User-Agent': 'Rune/0.1', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': 2 }, timeout: 10000 }, (res) => { res.resume(); res.on('end', resolve); });
      r.on('timeout', () => r.destroy()); r.on('error', resolve); r.end('{}');
    });
  }
  for (const f of ['session', 'session_user', 'session_expires']) await clear('wardrift', f);
  return wardriftSession();
}

// ---------- the phone page (Settings > API Keys > Add API keys, phoneportal.js) ----------
// What the phone may see: each slot's name and fields and whether each field is set. Never a key,
// not even its last 4 characters. Short names: this goes to a Rune Link dongle in one 2 KB line.
async function portalSlots() {
  const ep = readEndpoints();
  const out = [];
  for (const [id, s] of Object.entries(SERVICES)) {
    const set = [];
    for (const k of s.fields) set.push((await lookup(id, k)) ? 1 : 0);
    out.push({ i: id, n: s.name, f: s.fields, s: set });
  }
  for (const c of ep.custom) out.push({ i: c.id, n: c.name, f: ['key'], s: [(await lookup(c.id, 'key')) ? 1 : 0] });
  return out;
}
/** Keys typed on the phone: { slot: { field: value } }. Empty values are skipped (never a clear). */
async function saveMany(keys) {
  if (!keys || typeof keys !== 'object') throw new Error('nothing to save');
  const saved = [];
  for (const [slot, fields] of Object.entries(keys)) {
    if (!fields || typeof fields !== 'object' || !okSlot(slot)) continue;
    for (const [field, value] of Object.entries(fields)) {
      if (typeof value !== 'string' || !value.trim()) continue;
      await setKey(slot, field, value);
      saved.push(builtin(slot)?.name ?? readEndpoints().custom.find((c) => c.id === slot)?.name ?? slot);
    }
  }
  return [...new Set(saved)];
}

function setup({ ipcMain, allowed, userData: ud }) {
  userData = ud;
  const guard = (fn) => async (e, ...a) => { if (!allowed(e)) throw new Error('not allowed'); return fn(...a); };
  ipcMain.handle('keys-list', guard(() => list()));
  ipcMain.handle('keys-set', guard((slot, field, value) => setKey(String(slot), String(field), value)));
  ipcMain.handle('keys-remove', guard((slot) => remove(String(slot))));
  ipcMain.handle('keys-endpoint', guard((e) => saveEndpoint(e || {})));
  ipcMain.handle('keys-test', guard((slot) => test(String(slot))));
  ipcMain.handle('keys-wardrift-session', guard(() => wardriftSession()));
  ipcMain.handle('keys-wardrift-signin', guard((u, p) => wardriftSignIn(u, p)));
  ipcMain.handle('keys-wardrift-signout', guard(() => wardriftSignOut()));
}

module.exports = { setup, get, readEndpoints, portalSlots, saveMany, SERVICES };
