// The receipts of logs pulled off an UMBRAVOX handheld: a session can be imported and sent while the handheld is
// still writing it, then imported again. The services and the keyring are stand-ins; nothing leaves this computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const docs = fs.mkdtempSync(path.join(os.tmpdir(), 'rune-uploads-'));
test.after(() => fs.rmSync(docs, { recursive: true, force: true }));
delete process.env.RUNE_MASTER_LOG;
os.homedir = () => docs;

const keys = require('./keys.js');
keys.get = async (slot) => (slot === 'wdgwars' ? 'k' : null);
keys.readEndpoints = () => ({ custom: [] });
const posts = [];
let status = 200;
https.request = (url, _o, cb) => {
  const r = new EventEmitter();
  r.end = (body) => { posts.push(String(body)); const res = new EventEmitter(); res.statusCode = status; cb(res); res.emit('data', '{}'); res.emit('end'); };
  return r;
};
const uploads = require('./uploads.js');
uploads.setup({ ipcMain: { handle() {} }, allowed: () => true, documents: docs, userData: docs, sendToPage() {} });

const HEAD = 'WigleWifi-1.6,appRelease=umbravox\nMAC,SSID\n';
const write = (dir, name, rows) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), HEAD + rows.map((r) => r + '\n').join('')); };
const core = path.join(docs, 'Rune', 'umbravox', '180E', 'sessions');
const sendAll = async () => { posts.length = 0; await uploads.run('wdg', false); return posts.map((p) => p.split('\r\n\r\n')[1].split('\r\n--')[0]); };
const status1 = async (name) => (await uploads.state()).files.find((f) => f.name === name).per.wdg.status;

test('an imported session that grew after it was sent: only its new rows go', async () => {
  write(core, 'WD-0001.csv', ['a,1', 'b,2']);
  assert.deepEqual(await sendAll(), [HEAD + 'a,1\nb,2\n']);
  assert.equal(await status1('WD-0001.csv'), 'done');
  assert.deepEqual(await sendAll(), []);
  write(core, 'WD-0001.csv', ['a,1', 'b,2', 'c,3']);
  assert.equal(await status1('WD-0001.csv'), 'waiting');
  assert.deepEqual(await sendAll(), [HEAD + 'c,3\n']);
  write(core, 'WD-0001.csv', ['a,1', 'b,2', 'c,3', 'd,4']);
  assert.deepEqual(await sendAll(), [HEAD + 'd,4\n']);
  assert.deepEqual(await sendAll(), []);
});

test('a placed file rebuilt with rows in between, or with fewer rows', async () => {
  write(core, 'WD-0002-placed.csv', ['a,1', 'c,3', 'c,3']);
  await sendAll();
  write(core, 'WD-0002-placed.csv', ['a,1', 'b,2', 'c,3', 'c,3', 'c,3']);
  assert.deepEqual(await sendAll(), [HEAD + 'b,2\nc,3\n']);
  write(core, 'WD-0002-placed.csv', ['a,1']);
  assert.equal(await status1('WD-0002-placed.csv'), 'done');
  assert.deepEqual(await sendAll(), []);
});

test('a send that failed leaves the new rows waiting', async () => {
  write(core, 'WD-0003.csv', ['a,1']);
  await sendAll();
  write(core, 'WD-0003.csv', ['a,1', 'b,2']);
  status = 500; await sendAll(); status = 200;
  assert.equal(await status1('WD-0003.csv'), 'failed');
  assert.deepEqual(await sendAll(), [HEAD + 'b,2\n']);
});

test('receipts without a kept copy, and Rune\'s own drives, count as before', async () => {
  write(core, 'WD-0004.csv', ['a,1', 'b,2']);
  const db = JSON.parse(fs.readFileSync(path.join(core, 'uploads.json'), 'utf8'));
  db.files['wd-0004.csv'] = { wdg: { uploaded: '2026-12-20T00:00:00Z' } };
  fs.writeFileSync(path.join(core, 'uploads.json'), JSON.stringify(db));
  assert.equal(await status1('WD-0004.csv'), 'done');
  const drives = path.join(docs, 'Rune', 'drives');
  const old = () => fs.utimesSync(path.join(drives, 'drive.csv'), new Date(0), new Date(0));
  write(drives, 'drive.csv', ['a,1']); old();
  assert.equal((await sendAll()).length, 1);
  write(drives, 'drive.csv', ['a,1', 'b,2']); old();
  assert.deepEqual(await sendAll(), []);
});
