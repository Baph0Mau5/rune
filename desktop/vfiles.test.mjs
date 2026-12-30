import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vf from './vfiles.js';

const base = '/x/Rune/umbravox';

test('a session log goes under the core folder, in sessions/', () => {
  assert.equal(vf.target(base, '180E', 'sessions/WD-0012.csv'), path.join(base, '180E', 'sessions', 'WD-0012.csv'));
  assert.equal(vf.target(base, '180E', 'captures/capture0003.pcap'), path.join(base, '180E', 'captures', 'capture0003.pcap'));
});

test('names that leave the two folders are refused', () => {
  assert.equal(vf.target(base, '180E', '../../etc/passwd'), null);
  assert.equal(vf.target(base, '180E', 'sessions/../../x.csv'), null);
  assert.equal(vf.target(base, '180E', 'themes/a.json'), null);
  assert.equal(vf.target(base, '180E', 'sessions/'), null);
  assert.equal(vf.target(base, '180E', 'sessions/a/b.csv'), null);
});

test('the core folder name is cleaned and cannot climb out', () => {
  assert.equal(vf.target(base, '../..', 'sessions/a.csv'), path.join(base, 'umbravox', 'sessions', 'a.csv'));
  assert.equal(vf.target(base, 'UMBRAVOX 180E', 'sessions/a.csv'), path.join(base, 'UMBRAVOX_180E', 'sessions', 'a.csv'));
});

test('save writes the bytes atomically and pulled lists them by name with their size', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vfiles-'));
  try {
    await vf.save(dir, '180E', 'sessions/WD-0001.csv', Buffer.from('MAC,SSID\n').toString('base64'));
    await vf.save(dir, '180E', 'captures/capture0001.pcap', Buffer.from([0xd4, 0xc3, 0xb2, 0xa1]).toString('base64'));
    assert.deepEqual(await vf.pulled(dir, '180E'), { 'sessions/WD-0001.csv': 9, 'captures/capture0001.pcap': 4 });
    assert.equal(fs.readdirSync(path.join(dir, '180E', 'sessions')).some((n) => n.endsWith('.tmp')), false);
    await assert.rejects(vf.save(dir, '180E', '../evil.csv', 'AA=='));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('pulled of a core never imported from is empty', async () => {
  assert.deepEqual(await vf.pulled(path.join(os.tmpdir(), 'vfiles-none-' + process.pid), '180E'), {});
});

test('nofix logs go under the core folder, in nofix/, and are listed as pulled', async () => {
  assert.equal(vf.target(base, '180E', 'nofix/WD-1.csv'), path.join(base, '180E', 'nofix', 'WD-1.csv'));
  assert.equal(vf.target(base, '180E', 'nofix/../x'), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vfiles-'));
  try {
    await vf.save(dir, '180E', 'nofix/WD-1.csv', Buffer.from('abc').toString('base64'));
    assert.deepEqual(await vf.pulled(dir, '180E'), { 'nofix/WD-1.csv': 3 });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a device cannot name a file Rune writes itself, or a kind of file the handheld does not send", () => {
  for (const n of ['sessions/uploads.json', 'sessions/WD-1-placed.csv', 'sessions/WD-1-PLACED.CSV', 'sessions/WD-1.csv.wigle', 'sessions/WD-1.csv.tmp',
    'nofix/WD-1.gpx', 'captures/a.csv', 'captures/uploads.json', 'sessions/WD-1']) assert.equal(vf.target(base, '180E', n), null, n);
  for (const n of ['sessions/WD-0012.csv', 'sessions/WD-20261229-065731.gpx', 'nofix/WD-20261229-065731.csv', 'captures/capture0003.pcap']) assert.ok(vf.target(base, '180E', n), n);
});
