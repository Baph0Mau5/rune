import test from 'node:test';
import assert from 'node:assert/strict';
import { inline, parseNotes } from './notes.ts';

test('inline: bold, italic, code and web links', () => {
  assert.deepEqual(inline('a **b** *c* `d` [e](https://x.io/y) f'), [
    { k: 'text', s: 'a ' }, { k: 'b', s: 'b' }, { k: 'text', s: ' ' }, { k: 'i', s: 'c' }, { k: 'text', s: ' ' },
    { k: 'code', s: 'd' }, { k: 'text', s: ' ' }, { k: 'link', s: 'e', href: 'https://x.io/y' }, { k: 'text', s: ' f' },
  ]);
});

test('inline: only http(s) links become links', () => {
  assert.deepEqual(inline('[x](javascript:alert(1))'), [{ k: 'text', s: 'x)' }]);
  assert.deepEqual(inline('[x](file:///etc/passwd)'), [{ k: 'text', s: 'x' }]);
});

test('inline: a lone asterisk stays text', () => {
  assert.deepEqual(inline('5 * 3 = 15'), [{ k: 'text', s: '5 * 3 = 15' }]);
});

test('blocks: headings, paragraphs, rules, quotes', () => {
  const b = parseNotes('# Title\n\nOne\ntwo\n\n---\n\n> quoted **bold**\n> more\n');
  assert.equal(b[0].k, 'h'); assert.equal(b[0].level, 1);
  assert.deepEqual(b[1], { k: 'p', spans: [{ k: 'text', s: 'One two' }] });
  assert.equal(b[2].k, 'hr');
  assert.equal(b[3].k, 'quote');
  assert.deepEqual(b[3].blocks[0].spans, [{ k: 'text', s: 'quoted ' }, { k: 'b', s: 'bold' }, { k: 'text', s: ' more' }]);
});

test('lists: bullets, numbers, nesting and wrapped lines', () => {
  const b = parseNotes('- one\n  carries on\n- two\n  - inner\n1. first\n');
  assert.deepEqual(b.map((x) => [x.k, x.depth, x.n, x.spans.map((s) => s.s).join('')]), [
    ['li', 0, undefined, 'one carries on'], ['li', 0, undefined, 'two'], ['li', 1, undefined, 'inner'], ['li', 0, 1, 'first'],
  ]);
});

test('tables: head and rows, separator skipped', () => {
  const [t] = parseNotes('| A | B |\n|---|---|\n| `x` | y |\n| z | w |\n');
  assert.equal(t.k, 'table');
  assert.deepEqual(t.head.map((c) => c[0].s), ['A', 'B']);
  assert.deepEqual(t.rows.map((r) => r.map((c) => c[0].s)), [['x', 'y'], ['z', 'w']]);
  assert.equal(t.rows[0][0][0].k, 'code');
});

test('the old tag-style notes still read as a list', () => {
  const b = parseNotes('- Map: the window no longer freezes. The\n  estimate now counts them.\n\nThanks to Em3ritus (#5).');
  assert.equal(b.length, 2);
  assert.equal(b[0].spans[0].s, 'Map: the window no longer freezes. The estimate now counts them.');
  assert.equal(b[1].k, 'p');
});

test('code inside bold is parsed again', () => {
  const [b] = inline('**`x.exe` installs**');
  assert.deepEqual(inline(b.s), [{ k: 'code', s: 'x.exe' }, { k: 'text', s: ' installs' }]);
});

test('empty and missing notes give no blocks', () => {
  assert.deepEqual(parseNotes(''), []);
  assert.deepEqual(parseNotes(undefined), []);
});
