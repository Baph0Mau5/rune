import test from 'node:test';
import assert from 'node:assert/strict';
import { addFile, toImport, takeChunk, joinBytes, toBase64, parseCluster, mergeClusterMore, clusterStep, parseTimeReply, runsUmbravox, doneAction } from './pullcore.ts';

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

test('addFile keeps one entry per name, newest name first', () => {
  let l = addFile([], { n: 'sessions/WD-0001.csv', b: 10 });
  l = addFile(l, { n: 'sessions/WD-0003.csv', b: 30 });
  l = addFile(l, { n: 'sessions/WD-0001.csv', b: 12 });
  assert.deepEqual(l.map((f) => [f.name, f.size]), [['sessions/WD-0003.csv', 30], ['sessions/WD-0001.csv', 12]]);
});

test('addFile ignores entries without a name or outside sessions/ and captures/', () => {
  assert.deepEqual(addFile([], { b: 3 }), []);
  assert.deepEqual(addFile([], { n: 'themes/x/theme.json', b: 3 }), []);
  assert.deepEqual(addFile([], { n: 'sessions/../x', b: 3 }), []);
});

test('toImport picks files that are new or have grown since the last import', () => {
  const files = [{ name: 'sessions/a.csv', size: 10 }, { name: 'sessions/b.csv', size: 20 }, { name: 'captures/c.pcap', size: 5 }];
  assert.deepEqual(toImport(files, { 'sessions/a.csv': 10, 'sessions/b.csv': 15 }), ['sessions/b.csv', 'captures/c.pcap']);
});

test('takeChunk takes the chunk at the expected offset', () => {
  const r = takeChunk({ got: 0 }, { o: 0, e: 5, d: b64('hello') });
  assert.equal(r.action, 'take');
  assert.equal(r.got, 5);
  assert.equal(Buffer.from(r.bytes).toString('utf8'), 'hello');
});

test('takeChunk asks to resume from the gap when a chunk went missing, and ignores repeats', () => {
  assert.equal(takeChunk({ got: 5 }, { o: 10, e: 15, d: b64('world') }).action, 'resume');
  assert.equal(takeChunk({ got: 10 }, { o: 5, e: 10, d: b64('world') }).action, 'ignore');
});

test('takeChunk treats a chunk whose length does not match its offsets as a gap', () => {
  assert.equal(takeChunk({ got: 0 }, { o: 0, e: 6, d: b64('hello') }).action, 'resume');
});

test('joinBytes and toBase64 round-trip binary data', () => {
  const a = new Uint8Array([0, 255, 1]), b = new Uint8Array([2, 3]);
  const all = joinBytes([a, b]);
  assert.deepEqual([...all], [0, 255, 1, 2, 3]);
  assert.equal(toBase64(all), Buffer.from([0, 255, 1, 2, 3]).toString('base64'));
});

test('parseCluster keeps the coordinator each node reports through, and the coordinators', () => {
  const now = 100000;
  const c = parseCluster({ t: 'cluster', role: 'core', list: [{ id: 'A1B2', rx: 3, age: 2 }, { id: 'C3D4', rx: 4, age: 1, via: '9F00' }],
    coords: [{ id: '9F00', nodes: 1, rx: 4, age: 5 }] }, now);
  assert.equal(c.nodes.A1B2.via, undefined);
  assert.equal(c.nodes.C3D4.via, '9F00');
  assert.equal(c.nodes.C3D4.lastAt, now - 1000);
  assert.deepEqual(c.coords['9F00'], { id: '9F00', nodes: 1, rx: 4, lastAt: now - 5000 });
});

test('parseCluster from firmware without coordinators gives an empty coordinator map', () => {
  const c = parseCluster({ t: 'cluster', role: 'core', list: [{ id: 'A1B2', rx: 3, age: 2 }] }, 0);
  assert.deepEqual(c.coords, {});
  assert.equal(Object.keys(c.nodes).length, 1);
});

test('addFile accepts nofix/ files and refuses a way out of it', () => {
  assert.deepEqual(addFile([], { n: 'nofix/WD-1.csv', b: 4 }).map((f) => f.name), ['nofix/WD-1.csv']);
  assert.deepEqual(addFile([], { n: 'nofix/../x', b: 4 }), []);
});

test('parseTimeReply takes numbers only', () => {
  assert.deepEqual(parseTimeReply({ t: 'time', boot: 3, ms: 1200 }, 1700000000), { boot: 3, ms: 1200, utc: 1700000000 });
  assert.equal(parseTimeReply({ t: 'time', ms: 1200 }, 1), null);
  assert.equal(parseTimeReply({ t: 'time', boot: 3, ms: '1200' }, 1), null);
  assert.equal(parseTimeReply({ t: 'time', boot: -1, ms: 5 }, 1), null);
});

test('mergeClusterMore adds the nodes a cluster reply had no room for', () => {
  const now = 100000;
  const first = parseCluster({ t: 'cluster', role: 'core', list: [{ id: 'A1B2', rx: 3, age: 2, via: '9F00' }] }, now).nodes;
  const all = mergeClusterMore(first, { t: 'cluster', ev: 'more', list: [{ id: 'C3D4', rx: 0, age: 1, via: '9F00' }, { id: 'bad' }, null] }, now);
  assert.deepEqual(Object.keys(all).sort(), ['A1B2', 'C3D4', 'bad']);
  assert.equal(all.C3D4.via, '9F00');
  assert.equal(all.C3D4.lastAt, now - 1000);
  assert.equal(Object.keys(first).length, 1);          // the earlier list is not changed in place
  assert.deepEqual(mergeClusterMore(undefined, { ev: 'more', list: [{ id: 'X' }] }, now), { X: { id: 'X', rx: 0, lastAt: now } });
  assert.deepEqual(mergeClusterMore(first, { ev: 'more' }, now), first);
});

test('clusterStep keeps the shown list until a paged reply is whole', () => {
  const now = 100000;
  const shown = { A: { id: 'A', rx: 0, lastAt: now }, B: { id: 'B', rx: 0, lastAt: now }, C: { id: 'C', rx: 0, lastAt: now } };
  // A reply with more to follow: staged, the shown list stays.
  let st = clusterStep({ shown, stage: undefined }, { t: 'cluster', role: 'core', list: [{ id: 'A' }], more: true }, now);
  assert.equal(st.shown, shown);
  st = clusterStep(st, { t: 'cluster', ev: 'more', list: [{ id: 'B' }], more: true }, now);
  assert.equal(st.shown, shown);
  // The last part: swapped in whole (C has left), nothing staged.
  st = clusterStep(st, { t: 'cluster', ev: 'more', list: [{ id: 'D' }] }, now);
  assert.deepEqual(Object.keys(st.shown).sort(), ['A', 'B', 'D']);
  assert.equal(st.stage, undefined);
  // A reply that fits (or older firmware with no marker) is shown at once.
  st = clusterStep(st, { t: 'cluster', role: 'core', list: [{ id: 'E' }] }, now);
  assert.deepEqual(Object.keys(st.shown), ['E']);
  // A "more" with nothing staged (its reply was lost) is ignored; a new reply restarts staging.
  st = clusterStep(st, { t: 'cluster', ev: 'more', list: [{ id: 'Z' }] }, now);
  assert.deepEqual(Object.keys(st.shown), ['E']);
  st = clusterStep(st, { t: 'cluster', role: 'core', list: [{ id: 'F' }], more: true }, now);
  st = clusterStep(st, { t: 'cluster', role: 'core', list: [{ id: 'G' }] }, now);
  assert.deepEqual(Object.keys(st.shown), ['G']);
});

test('runsUmbravox: an UMBRAVOX core by its firmware name, not a Sigil board or one that has not said yet', () => {
  assert.equal(runsUmbravox({ info: { fw: 'umbravox/2.0.1' } }), true);
  assert.equal(runsUmbravox({ info: { fw: 'sigil-sense/1.2' } }), false);
  assert.equal(runsUmbravox({ info: {} }), false);
  assert.equal(runsUmbravox(undefined), false);
});

test('takeChunk asks once per gap: the chunks already on their way are not asked for again', () => {
  const late = { o: 15, e: 20, d: b64('later') };
  assert.equal(takeChunk({ got: 5 }, late).action, 'resume');
  assert.equal(takeChunk({ got: 5, asked: 5 }, late).action, 'ignore');
  assert.equal(takeChunk({ got: 0, asked: 0 }, late).action, 'ignore');
  assert.equal(takeChunk({ got: 10, asked: 5 }, late).action, 'resume');       // a new gap further on
  assert.equal(takeChunk({ got: 5, asked: 5 }, { o: 5, e: 10, d: b64('world') }).action, 'take');
});

test('takeChunk and doneAction leave a file that is being saved alone', () => {
  assert.equal(takeChunk({ got: 5, saving: true }, { o: 5, e: 10, d: b64('world') }).action, 'ignore');
  assert.equal(doneAction({ got: 5, saving: true }, 5), 'ignore');              // a second vdone saved an empty file
});

test('doneAction saves a whole file, asks once for a missing end', () => {
  assert.equal(doneAction({ got: 5 }, 5), 'save');
  assert.equal(doneAction({ got: 5 }, undefined), 'save');
  assert.equal(doneAction({ got: 5 }, 9), 'resume');
  assert.equal(doneAction({ got: 5, asked: 5 }, 9), 'ignore');
});

test('addFile leaves out names Rune would not save', () => {
  for (const n of ['sessions/uploads.json', 'sessions/WD-1-placed.csv', 'nofix/WD-1.gpx', 'captures/a.csv']) assert.deepEqual(addFile([], { n, b: 3 }), [], n);
  for (const n of ['sessions/WD-1.csv', 'sessions/WD-1.gpx', 'nofix/WD-1.csv', 'captures/capture0001.pcap']) assert.equal(addFile([], { n, b: 3 }).length, 1, n);
});
