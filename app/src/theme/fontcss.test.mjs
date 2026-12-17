// node --test app/src/theme/fontcss.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fontCss, ALL_FAMILIES, PIXEL_FAMILIES } from './fontcss.ts';

const SRC = 'url("/assets/UmbravoxPixel.ttf")';
const families = (css) => [...css.matchAll(/font-family:\s*'([^']+)'/g)].map((m) => m[1]);

test('stock and no pick change nothing', () => {
  assert.equal(fontCss(undefined, SRC), '');
  assert.equal(fontCss({ kind: 'stock' }, SRC), '');
});

test('pixel re-points the display, label and bold faces only; body text stays Plex', () => {
  const css = fontCss({ kind: 'pixel' }, SRC);
  assert.deepEqual(families(css), PIXEL_FAMILIES);
  assert.ok(PIXEL_FAMILIES.includes('Silkscreen'));
  assert.ok(!PIXEL_FAMILIES.includes('PlexMono'));
  assert.ok(PIXEL_FAMILIES.includes('SpaceGroteskBold')); // the menu, like UMBRAVOX's Grimoire tiles
  assert.ok(css.includes(SRC));
});

test('pixel without a loaded source does nothing', () => {
  assert.equal(fontCss({ kind: 'pixel' }, null), '');
});

test('a file re-points every family to the data URL', () => {
  const data = 'data:font/woff2;base64,AAAA';
  const css = fontCss({ kind: 'file', data, name: 'Mine' }, SRC);
  assert.deepEqual(families(css), ALL_FAMILIES);
  assert.equal(ALL_FAMILIES.length, 8);
  assert.ok(css.includes(`url("${data}")`));
});

test('a file pick with junk data is ignored (no CSS injection)', () => {
  assert.equal(fontCss({ kind: 'file', data: 'data:font/ttf;base64,AA");} body{display:none' }, SRC), '');
  assert.equal(fontCss({ kind: 'file' }, SRC), '');
});
