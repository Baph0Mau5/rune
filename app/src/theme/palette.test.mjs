// Tests for the theme's pure colour logic. Run: node --test app/src/theme/
// (Node 22.18+ strips the TypeScript types itself; palette.ts imports nothing.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contrast, derive, parseTheme, PRESETS, STOCK, hex, mix, lum, checkTheme, serializeTheme, fixTheme, ritesOf, motionOf, NO_RITES, bootArt, STOCK_BOOT_X } from './palette.ts';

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

// ---------- rites, frame, motion, font (UMBRAVOX rites) ----------

test('a theme from before rites loads with none of the new fields', () => {
  const r = parseTheme(serializeTheme(STOCK));
  assert.ok(r.ok);
  for (const k of ['rites', 'motion', 'frame', 'font']) assert.equal(k in r.theme, false, k);
  assert.deepEqual(ritesOf(r.theme), NO_RITES);
  assert.deepEqual(NO_RITES, { circle: false, runeText: false, wards: false });
});

test('hostile rite fields are cleaned to defaults', () => {
  const j = JSON.parse(serializeTheme(STOCK));
  Object.assign(j, { frame: 'evil', motion: 3, rites: { circle: 'yes', wards: true, extra: true }, font: { kind: 'file', data: 'data:image/svg+xml;base64,AA' } });
  const r = parseTheme(JSON.stringify(j));
  assert.ok(r.ok);
  assert.equal('frame' in r.theme, false);
  assert.equal('motion' in r.theme, false);
  assert.deepEqual(r.theme.rites, { circle: false, runeText: false, wards: true });
  assert.equal('font' in r.theme, false);
});

test('a font file is kept when it is a font and small enough', () => {
  const j = JSON.parse(serializeTheme(STOCK));
  j.font = { kind: 'file', data: 'data:font/woff2;base64,' + 'A'.repeat(100), name: 'x'.repeat(60) };
  const r = parseTheme(JSON.stringify(j));
  assert.ok(r.ok);
  assert.equal(r.theme.font.kind, 'file');
  assert.equal(r.theme.font.name.length, 40);
  j.font.data = 'data:font/ttf;base64,' + 'A'.repeat(1_500_000);
  const big = parseTheme(JSON.stringify(j));
  assert.ok(big.ok);
  assert.equal('font' in big.theme, false);
  j.font = { kind: 'pixel' };
  assert.deepEqual(parseTheme(JSON.stringify(j)).theme.font, { kind: 'pixel' });
  j.font = { kind: 'file' }; // a file pick with no file is nothing
  assert.equal('font' in parseTheme(JSON.stringify(j)).theme, false);
});

test('frame and motion survive a round trip', () => {
  const t = { ...STOCK, frame: 'grimoire', motion: 'calm', rites: { circle: true, runeText: false, wards: true } };
  const r = parseTheme(serializeTheme(t));
  assert.equal(r.theme.frame, 'grimoire');
  assert.equal(r.theme.motion, 'calm');
  assert.deepEqual(r.theme.rites, t.rites);
});

test('motionOf: full by default, calm when the system asks for less motion', () => {
  assert.equal(motionOf(STOCK, false), 'full');
  assert.equal(motionOf(STOCK, true), 'calm');
  assert.equal(motionOf({ ...STOCK, motion: 'off' }, true), 'off');
  assert.equal(motionOf({ ...STOCK, motion: 'calm' }, false), 'calm');
});

test('the UMBRAVOX preset wears every rite', () => {
  const u = PRESETS.find((p) => p.name === 'UMBRAVOX');
  assert.ok(u);
  assert.deepEqual(u.rites, { circle: true, runeText: true, wards: true });
  assert.equal(u.frame, 'grimoire');
  assert.deepEqual(u.font, { kind: 'pixel' });
  assert.equal(u.colors.identity, '#9D7BFF');
  assert.equal(checkTheme(u).filter((c) => c.level === 'bad').length, 0);
});

test('the GRIMOIRE preset is the T-Display palette, wearing every rite', () => {
  const g = PRESETS.find((p) => p.name === 'GRIMOIRE');
  assert.ok(g);
  assert.equal(g.colors.bg, '#030203');
  assert.equal(g.colors.text, '#C9B897');
  assert.equal(g.colors.accent, '#E0412A');
  assert.deepEqual(g.rites, { circle: true, runeText: true, wards: true });
  assert.equal(g.frame, 'grimoire');
  assert.deepEqual(g.font, { kind: 'pixel' });
  assert.equal(checkTheme(g).filter((c) => c.level === 'bad').length, 0);
});

// The boot screen's art: Rune's own unless the theme picks the background or a picture.
const PIC = 'data:image/jpeg;base64,AAAA';
const PIC2 = 'data:image/png;base64,BBBB';

test('bootArt: stock art when the theme says nothing', () => {
  assert.deepEqual(bootArt(STOCK), { art: 'graded', x: STOCK_BOOT_X, own: false });
});

test('bootArt: my picture, framed where the theme says', () => {
  assert.deepEqual(bootArt({ ...STOCK, boot: { kind: 'image', image: PIC, x: 0.3 } }), { art: 'image', uri: PIC, x: 0.3, own: true });
  // no picture kept: back to Rune's art
  assert.deepEqual(bootArt({ ...STOCK, boot: { kind: 'image', x: 0.3 } }), { art: 'graded', x: STOCK_BOOT_X, own: false });
});

test('bootArt: same as the background follows every background kind', () => {
  const b = (bg) => bootArt({ ...STOCK, background: { ...STOCK.background, ...bg }, boot: { kind: 'background', x: 0.2 } });
  assert.deepEqual(b({ kind: 'stock' }), { art: 'graded', x: STOCK_BOOT_X, own: false });
  assert.deepEqual(b({ kind: 'art' }), { art: 'raw', x: STOCK_BOOT_X, own: false });
  assert.deepEqual(b({ kind: 'image', image: PIC2 }), { art: 'image', uri: PIC2, x: 0.2, own: true });
  assert.deepEqual(b({ kind: 'solid' }), { art: 'fill', x: 0.2, own: true });
  assert.deepEqual(b({ kind: 'gradient' }), { art: 'fill', x: 0.2, own: true });
});

test('parseTheme keeps a boot picture and its framing, drops junk', () => {
  const j = (boot) => parseTheme(JSON.stringify({ 'rune-theme': 1, boot })).theme.boot;
  assert.deepEqual(j({ kind: 'image', image: PIC, x: 0.25 }), { kind: 'image', image: PIC, x: 0.25 });
  assert.deepEqual(j({ kind: 'background', x: 7 }), { kind: 'background', x: 1 });
  assert.deepEqual(j({ kind: 'background' }), { kind: 'background', x: 0.5 });
  assert.equal(j({ kind: 'image', image: 'http://evil/x.png' }), undefined);
  assert.equal(j({ kind: 'stock' }), undefined);
  assert.equal(j({ kind: 'nonsense' }), undefined);
  assert.equal(j(undefined), undefined);
});

test('a boot picture survives a save and reopen', () => {
  const t = { ...STOCK, name: 'Mine', boot: { kind: 'image', image: PIC, x: 0.4 } };
  assert.deepEqual(parseTheme(serializeTheme(t)).theme.boot, t.boot);
});

test('both UMBRAVOX presets boot on their own seal (same as background)', () => {
  for (const name of ['UMBRAVOX', 'GRIMOIRE']) {
    const p = PRESETS.find((x) => x.name === name);
    assert.deepEqual(p.boot, { kind: 'background', x: 0.5 }, name);
    assert.equal(bootArt(p).art, 'fill', name);
  }
  assert.equal(STOCK.boot, undefined);
});
