// Tests for the theme's pure colour logic. Run: node --test app/src/theme/
// (Node 22.18+ strips the TypeScript types itself; palette.ts imports nothing.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contrast, derive, parseTheme, PRESETS, STOCK, hex, mix, lum, checkTheme, serializeTheme, fixTheme } from './palette.ts';

test('hex parses short and long forms and rejects junk', () => {
  assert.deepEqual(hex('#fff'), [255, 255, 255]);
  assert.deepEqual(hex('#0A0A0C'), [10, 10, 12]);
  assert.equal(hex('red'), null);
  assert.equal(hex('#12345'), null);
});

test('mix goes from a to b', () => {
  assert.equal(mix('#000000', '#ffffff', 0), '#000000');
  assert.equal(mix('#000000', '#ffffff', 1), '#ffffff');
  assert.equal(mix('#000000', '#ffffff', 0.5), '#808080');
});

test('contrast is 21 for black on white and 1 for a colour on itself', () => {
  assert.equal(Math.round(contrast('#000', '#fff')), 21);
  assert.equal(contrast('#C8FF2E', '#C8FF2E'), 1);
});

test('the stock theme derives exactly the palette Rune shipped with', () => {
  const p = derive(STOCK);
  assert.equal(p.bg, '#0A0A0C');
  assert.equal(p.card, '#111115');
  assert.equal(p.fg, '#E9E7EF');
  assert.equal(p.sub, '#B8B6C2');
  assert.equal(p.mute, '#8C8A96');
  assert.equal(p.line, '#23232A');
  assert.equal(p.line2, '#2A2A31');
  assert.equal(p.acc, '#C8FF2E');
  assert.equal(p.acc2, '#C8FF2E');
  assert.equal(p.violet, '#A45CFF');
  assert.equal(p.violet2, '#C9A6FF');
  assert.equal(p.alert, '#FF8A1F');
  assert.equal(p.bad, '#ff246e');
  assert.equal(p.chip, '#1A1A20');
  assert.equal(p.hi, '#E9E7EF');
  assert.equal(p.glass, 'rgba(10, 10, 12, 0.86)');
  assert.equal(p.ink, '#000');
  assert.equal(p.hover, '#1C1C22');
  assert.equal(p.accHover, '#E4FF8A');
});

test('a light background is pulled back to dark: Rune is always dark', () => {
  const p = derive({ ...STOCK, colors: { ...STOCK.colors, bg: '#F0F0F0' } });
  assert.ok(lum(p.bg) <= 0.03, `bg ${p.bg} too light`);
});

test('text on a dark accent switches to white ink', () => {
  const p = derive({ ...STOCK, colors: { ...STOCK.colors, accent: '#3A0CA3' } });
  assert.equal(p.ink, '#fff');
  assert.ok(contrast(p.ink, p.acc) >= 4.5);
});

test('derived muted text stays readable on the background', () => {
  for (const t of PRESETS) {
    const p = derive(t);
    assert.ok(contrast(p.mute, p.bg) >= 4.5, `${t.name}: mute ${p.mute} on ${p.bg}`);
    assert.ok(contrast(p.fg, p.card) >= 7, `${t.name}: fg on card`);
  }
});

test('every preset passes its own checks', () => {
  for (const t of PRESETS) assert.deepEqual(checkTheme(t).filter((c) => c.level === 'bad'), [], t.name);
});

test('checkTheme flags an accent that vanishes into the background', () => {
  const t = { ...STOCK, colors: { ...STOCK.colors, accent: '#101012' } };
  assert.ok(checkTheme(t).some((c) => c.key === 'accent' && c.level === 'bad'));
});

test('fixTheme makes a bad theme pass without touching a good one', () => {
  const bad = { ...STOCK, colors: { ...STOCK.colors, accent: '#101012', text: '#303030' } };
  const fixed = fixTheme(bad);
  assert.deepEqual(checkTheme(fixed).filter((c) => c.level === 'bad'), []);
  assert.deepEqual(fixTheme(STOCK), STOCK);
});

test('a theme survives a round trip through its share text', () => {
  const t = { ...PRESETS[1], name: 'Mine', author: 'me' };
  const back = parseTheme(serializeTheme(t));
  assert.ok(back.ok);
  assert.deepEqual(back.theme, t);
});

test('parseTheme rejects junk and cleans what it keeps', () => {
  assert.equal(parseTheme('not json').ok, false);
  assert.equal(parseTheme('{"rune-theme":2}').ok, false);
  const r = parseTheme(JSON.stringify({ 'rune-theme': 1, name: 'x'.repeat(200), colors: { bg: '#000', accent: 'javascript:alert(1)' },
    background: { kind: 'image', image: 'https://evil.example/x.png' }, glass: 9 }));
  assert.ok(r.ok);
  assert.equal(r.theme.name.length, 40);
  assert.equal(r.theme.colors.accent, STOCK.colors.accent); // bad colour -> stock
  assert.equal(r.theme.colors.bg, '#000000');
  assert.equal(r.theme.background.kind, 'stock');           // only data: images are kept
  assert.ok(r.theme.glass <= 0.98);
});

test('nudge turns the hue and changes lightness', async () => {
  const { nudge } = await import('./palette.ts');
  assert.equal(nudge('#ff0000', { h: 120 }), '#00ff00');
  assert.equal(nudge('#ff0000', { h: -120 }), '#0000ff');
  assert.ok(lum(nudge('#808080', { l: 0.1 })) > lum('#808080'));
  assert.equal(nudge('#ffffff', { l: 0.2 }), '#ffffff'); // clamps
});

test('fixTheme keeps a fixed colour vivid (same hue, not greyed)', () => {
  const fixed = fixTheme({ ...STOCK, colors: { ...STOCK.colors, accent: '#273500' } });
  const [r, g, b] = hex(fixed.colors.accent);
  assert.ok(g > r && g - b > 80, `accent ${fixed.colors.accent} lost its green`);
});
