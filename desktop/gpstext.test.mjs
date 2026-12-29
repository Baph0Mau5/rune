// What a board's GPS line says (app/src/boards/gpstext.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { gpsState, searchingBoard } from '../app/src/boards/gpstext.ts';

const NOW = 1_000_000;
const fix = { fix: 3, sats: 7, lat: 51.5, lon: -0.12, alt: 20, spd: 0 };

test('a fresh fix', () => assert.deepEqual(gpsState({ gps: fix, gpsAt: NOW - 4000 }, NOW), { state: 'fix', sats: 7 }));
test('a fix nobody has repeated for 15 s is not a position any more', () =>
  assert.equal(gpsState({ gps: fix, gpsAt: NOW - 15001 }, NOW).state, 'none'));
test('searching, with the satellites it sees', () =>
  assert.deepEqual(gpsState({ gps: { ...fix, fix: 0 }, gpsAt: NOW, gpsstat: { ev: 'status', data: true, view: 9 } }, NOW), { state: 'searching', view: 9 }));
test('a receiver that answered beats an info line from before it woke up', () =>
  assert.equal(gpsState({ info: { gps: false }, gpsstat: { ev: 'status', data: true, view: 0 } }, NOW).state, 'searching'));
test('no receiver on the board', () =>
  assert.equal(gpsState({ info: { gps: false }, gpsstat: { ev: 'status', data: false, view: 0 } }, NOW).state, 'absent'));
test('a receiver that went quiet', () =>
  assert.equal(gpsState({ info: { gps: true }, gpsstat: { ev: 'status', data: false, view: 0 } }, NOW).state, 'silent'));
test('nothing said yet', () => assert.equal(gpsState({}, NOW).state, 'none'));

// The Drive page and the header had only "no fix" for a board that is searching: it read as no GPS at all.
const board = (name, view, extra = {}) => ({ name, status: 'connected', gpsstat: { data: true, view }, ...extra });
test('the searching board that sees the most satellites', () =>
  assert.deepEqual(searchingBoard([board('A', 2), board('B', 9), board('C', 4)], NOW), { name: 'B', view: 9 }));
test('no board is searching', () => {
  assert.equal(searchingBoard([], NOW), null);
  assert.equal(searchingBoard([board('A', 9, { status: 'lost' })], NOW), null);
  assert.equal(searchingBoard([{ name: 'A', status: 'connected', info: { gps: false } }], NOW), null);
});
