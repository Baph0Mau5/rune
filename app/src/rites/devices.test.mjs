import test from 'node:test';
import assert from 'node:assert/strict';
import { assignSlots, sealNodesOf } from './devices.ts';

test('assignSlots: a device keeps its slot; a newcomer takes the end; a leaver frees its slot', () => {
  assert.deepEqual(assignSlots([], ['b', 'a']), ['a', 'b']);
  assert.deepEqual(assignSlots(['a', 'b'], ['c', 'b', 'a']), ['a', 'b', 'c']);
  assert.deepEqual(assignSlots(['a', 'b', 'c'], ['c', 'a']), ['a', 'c']);
});

test('assignSlots: at most twelve', () => {
  assert.equal(assignSlots([], Array.from({ length: 14 }, (_, i) => String(i + 1))).length, 12);
});

test('sealNodesOf: connected devices are live and burn from when they were last heard; dropped ones are ash; off ones are gone', () => {
  const boards = [
    { address: 'a', status: 'connected', heardAt: 5000 },
    { address: 'b', status: 'lost', heardAt: 1000 },
    { address: 'c', status: 'off' },
    { address: 'd', status: 'reconnecting' },
  ];
  const { nodes, slots } = sealNodesOf(boards, []);
  assert.deepEqual(slots, ['a', 'b', 'd']);
  assert.deepEqual(nodes, [
    { key: 'a', live: true, flareAt: 5000 },
    { key: 'b', live: false, flareAt: 1000 },
    { key: 'd', live: false, flareAt: undefined },
  ]);
});

test('sealNodesOf: the slot order carries over between calls', () => {
  const first = sealNodesOf([{ address: 'z', status: 'connected' }], []);
  const second = sealNodesOf([{ address: 'a', status: 'connected' }, { address: 'z', status: 'connected' }], first.slots);
  assert.deepEqual(second.nodes.map((n) => n.key), ['z', 'a']);
});
