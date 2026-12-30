// The import's store and timers (pull.ts) with a stand-in link: `node --test app/src/umbravox/pull.test.mjs`.
import test, { beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

globalThis.sent = [];
globalThis.sendFails = null;
const LINK = 'data:text/javascript,' + encodeURIComponent(
  'export const sendTo = async (a, line) => { globalThis.sent.push(line); if (globalThis.sendFails) throw new Error(globalThis.sendFails); };');
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '../boards/link') return { url: LINK, shortCircuit: true };
    return next(spec === './pullcore' ? './pullcore.ts' : spec, ctx);
  },
});
const { listCoreFiles, onUmbravoxFileLine, dropCoreFiles, noteFilesUnsupported, getCoreFiles } = await import('./pull.ts');

let n = 0, A;
const st = () => getCoreFiles()[A];
const file = (i) => onUmbravoxFileLine(A, { t: 'vfile', n: `sessions/WD-000${i}.csv`, b: 10 });
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

mock.timers.enable({ apis: ['setTimeout'] });
beforeEach(() => {
  A = `board-${n++}`; sent.length = 0; globalThis.sendFails = null;
  globalThis.window = { runeDesktop: { umbravoxPulled: async () => ({}), umbravoxSave: async () => '/x/180E/sessions/f', umbravoxPlace: async () => ({}) } };
});

test('a list that never comes frees the button and says so', () => {
  listCoreFiles(A, '180E', true);
  mock.timers.tick(9000);
  assert.equal(st().listing, true);
  mock.timers.tick(2000);
  assert.equal(st().listing, false);
  assert.match(st().error, /file list/);
});

test('a list that stops partway frees the button; one that keeps coming is not cut off', () => {
  listCoreFiles(A, '180E', true);
  for (let i = 1; i <= 4; i++) { mock.timers.tick(8000); file(i); }
  assert.equal(st().listing, true);
  assert.equal(st().error, undefined);
  mock.timers.tick(11000);
  assert.equal(st().listing, false);
  assert.match(st().error, /file list/);
});

test('a disconnect while listing frees the button, and nothing is asked for later', () => {
  listCoreFiles(A, '180E', true);
  file(1);
  dropCoreFiles(A);
  assert.equal(st().listing, false);
  assert.match(st().error, /disconnected/);
  const e = st().error;
  mock.timers.tick(60000);
  assert.equal(st().error, e);
  assert.deepEqual(sent, ['files']);
});

test('a disconnect with nothing going on says nothing', () => {
  dropCoreFiles(A);
  assert.equal(st(), undefined);
});

test('a whole list still starts the import, and no late list error follows', async () => {
  listCoreFiles(A, '180E', true);
  file(1);
  onUmbravoxFileLine(A, { t: 'vfiles', count: 1 });
  await settle();
  assert.deepEqual(sent, ['files', 'file get sessions/WD-0001.csv']);
  onUmbravoxFileLine(A, { t: 'vchunk', n: 'sessions/WD-0001.csv', o: 0, e: 2, d: 'aGk=' });
  onUmbravoxFileLine(A, { t: 'vdone', n: 'sessions/WD-0001.csv', b: 2 });
  await settle();
  mock.timers.tick(60000);
  assert.equal(st().saved, 1);
  assert.equal(st().error, undefined);
});

test('a list that arrives after the wait shows, clears the message and imports nothing by itself', async () => {
  listCoreFiles(A, '180E', true);
  mock.timers.tick(11000);
  file(1);
  onUmbravoxFileLine(A, { t: 'vfiles', count: 1 });
  await settle();
  assert.equal(st().files.length, 1);
  assert.equal(st().error, undefined);
  assert.deepEqual(sent, ['files']);
});

test('after a list that never came, pressing again works', async () => {
  listCoreFiles(A, '180E', true);
  mock.timers.tick(11000);
  listCoreFiles(A, '180E', true);
  assert.equal(st().listing, true);
  assert.equal(st().error, undefined);
  file(1);
  onUmbravoxFileLine(A, { t: 'vfiles', count: 1 });
  await settle();
  assert.deepEqual(sent, ['files', 'files', 'file get sessions/WD-0001.csv']);
});

test('a failed send or old firmware keeps its own message', async () => {
  globalThis.sendFails = 'not connected';
  listCoreFiles(A, '180E', true);
  await settle();
  assert.equal(st().listing, false);
  mock.timers.tick(60000);
  assert.equal(st().error, 'not connected');
  globalThis.sendFails = null;
  A = `board-${n++}`;
  listCoreFiles(A, '180E', true);
  noteFilesUnsupported(A);
  mock.timers.tick(60000);
  assert.equal(st().unsupported, true);
  assert.equal(st().error, undefined);
});
