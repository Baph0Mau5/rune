// Settings > Theme: make Rune yours without losing what makes it Rune.
//
// Every change shows at once across the whole app (Rune itself is the preview) and is kept. What can
// change: six colours (every other shade is worked out from them), the background (Rune's art, the
// art as drawn, a colour, a gradient or your own picture, with a tint and a veil), how solid the
// panels are, and some flare (scanlines, vignette, grain). What stays: the layout, the type, the
// sigil and the logo, and that Rune is dark. Themes can be saved, shared as a file and opened again.
import React, { useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Check, Col, Heading, HudButton, Panel, Rule, Screen, Tag } from '../hudkit';
import { MONO, MONO_MED, PIXEL, SANS_BOLD, useTheme } from '../ui';
import { copyText } from '../setupcmd';
import { Background, BgKind, BootPick, checkTheme, derive, fixTheme, hex, inkOn, nudge, parseTheme, PRESETS, ritesOf, Seeds, serializeTheme, STOCK, Theme } from '../theme/palette';
import { getTheme, removeFromLibrary, resetTheme, saveToLibrary, setTheme, themeSaveFailed, useLibrary, useThemeSpec } from '../theme/store';
import { BackgroundFill } from '../theme/backdrop';
import { CAN_FILES, chooseFontFile, choosePicture, chooseThemeFile, saveThemeFile } from '../theme/files';

const SEEDS: { key: keyof Seeds; label: string; hint: string }[] = [
  { key: 'accent', label: 'Accent', hint: 'Buttons, the active tab, the logo block, good news.' },
  { key: 'identity', label: 'Identity', hint: 'Your level, profile and the node manager.' },
  { key: 'alert', label: 'Alert', hint: 'Alerts and suspicious devices.' },
  { key: 'error', label: 'Error', hint: 'Errors and warnings.' },
  { key: 'text', label: 'Text', hint: 'Body text. Muted text and hairlines follow it.' },
  { key: 'bg', label: 'Ink', hint: 'Behind everything. Rune keeps it dark.' },
];
// Quick picks: loud ones for the accents, darks for ink.
const LOUD = ['#C8FF2E', '#7CFF3D', '#3DFFB0', '#3DF2FF', '#3D8BFF', '#6C5CFF', '#A45CFF', '#FF3DF2', '#ff246e', '#FF2D3D', '#FF5A1F', '#FF8A1F', '#FFB020', '#FFE03D', '#EDE8DC', '#FFFFFF'];
const DARK = ['#0A0A0C', '#000000', '#06090D', '#07050C', '#0C0806', '#060A06', '#0A0607', '#0B0B0A', '#0D0D14', '#101418'];
const BG_KINDS: { kind: BgKind; label: string }[] = [
  { kind: 'stock', label: 'Rune art' }, { kind: 'art', label: 'Art as drawn' }, { kind: 'solid', label: 'Solid' },
  { kind: 'gradient', label: 'Gradient' }, { kind: 'image', label: 'My picture' },
];

// A seed edit invalidates the stock theme's pinned shades: the new ones are worked out from the seeds.
const withSeed = (t: Theme, k: keyof Seeds, v: string): Theme => {
  const { pins: _p, ...rest } = t;
  return { ...rest, colors: { ...t.colors, [k]: v } };
};
const withBg = (t: Theme, b: Partial<Background>): Theme => ({ ...t, background: { ...t.background, ...b } });
const withBoot = (t: Theme, b: Partial<BootPick>): Theme => ({ ...t, boot: { kind: 'background', x: 0.5, ...t.boot, ...b } });
/** Ask the HUD to show the boot screen again (hud.tsx listens). */
const showBoot = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event('rune:boot')); };
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function ThemeView() {
  const spec = useThemeSpec();
  const t = useTheme();
  const [undo, setUndo] = useState<Theme[]>([]);
  const lastEdit = useRef(0);
  const [open, setOpen] = useState<string | null>('accent');
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [paste, setPaste] = useState('');
  const [name, setName] = useState(spec.name === STOCK.name ? 'My Rune' : spec.name);
  const [author, setAuthor] = useState(spec.author === STOCK.author || spec.author === 'Rune' ? '' : spec.author);
  const lib = useLibrary();
  const checks = checkTheme(spec);
  const bad = checks.filter((c) => c.level === 'bad');

  const apply = (next: Theme) => {
    // One undo step per burst of changes (a drag on the colour picker is dozens of them).
    const now = Date.now();
    if (now - lastEdit.current > 800) setUndo((u) => [getTheme(), ...u].slice(0, 40));
    lastEdit.current = now;
    setTheme(next);
  };
  const back = () => { const [prev, ...rest] = undo; if (prev) { setTheme(prev); setUndo(rest); lastEdit.current = 0; } };
  const use = (x: Theme) => { apply(x); setName(x.name === STOCK.name ? 'My Rune' : x.name); setAuthor(x.author === 'Rune' || x.author === STOCK.author ? '' : x.author); };
  const tell = (text: string, isBad = false) => setNote({ text, bad: isBad });

  const importText = (text: string) => {
    const r = parseTheme(text.trim());
    if (!r.ok) { tell(r.error, true); return; }
    const fixed = fixTheme(r.theme);
    use(fixed);
    tell(fixed === r.theme ? `Opened "${r.theme.name}".` : `Opened "${r.theme.name}". Some colours were hard to read, so they were lightened.`);
  };

  return (
    <Screen>
      <Col flex={1}>
        <Panel style={{ gap: 6 }}>
          <Heading>START FROM</Heading>
          <Body mute small>Pick a starting point, then make it yours. Rune itself is the preview: every change shows at once and is kept.</Body>
          {PRESETS.map((p) => <ThemeRow key={p.name} theme={p} current={sameLook(p, spec)} onUse={() => use(p)} />)}
        </Panel>
        <Panel style={{ gap: 6 }}>
          <Heading>MY THEMES</Heading>
          {lib.length ? lib.map((x) => (
            <ThemeRow key={x.name} theme={x} current={sameLook(x, spec)} onUse={() => use(x)}
              onDelete={() => { removeFromLibrary(x.name); tell(`Deleted "${x.name}".`); }} />
          )) : <Body mute small>Nothing saved yet. Name your theme on the right and save it.</Body>}
          <Rule />
          <Body small>Share a theme as a file, or as text to paste into someone else's Rune.</Body>
          <View style={st.wrap}>
            {CAN_FILES ? <HudButton label="Open file…" onPress={() => chooseThemeFile().then((s) => s && importText(s)).catch((e) => tell(String(e?.message ?? e), true))} /> : null}
            {CAN_FILES ? <HudButton label="Save file…" onPress={() => saveThemeFile({ ...spec, name, author })} /> : null}
            <HudButton label="Copy as text" onPress={() => {
              const { image: _i, ...bgNoPic } = spec.background;
              const pic = spec.background.kind === 'image', ownFont = spec.font?.kind === 'file';
              let share: Theme = pic ? { ...spec, name, author, background: { ...bgNoPic, kind: 'stock' as const } } : { ...spec, name, author };
              if (ownFont) { const { font: _f, ...noFont } = share; share = noFont; }
              const bootPic = spec.boot?.kind === 'image';
              if (bootPic) share = without(share, 'boot');
              const left = [pic || bootPic ? 'your picture' + (pic && bootPic ? 's' : '') : '', ownFont ? 'your font' : ''].filter(Boolean).join(' and ');
              copyText(serializeTheme(share)).then(() => tell(left ? `Copied (without ${left}: too big for text; save a file to share it).` : 'Copied. Paste it anywhere.'))
                .catch(() => tell('Could not copy.', true));
            }} />
          </View>
          <TextInput value={paste} onChangeText={setPaste} placeholder="Paste a theme here" placeholderTextColor={t.mute}
            style={[st.input, { color: t.fg, borderColor: t.line }]} onSubmitEditing={() => { importText(paste); setPaste(''); }} />
          {paste ? <HudButton label="Use pasted theme" primary onPress={() => { importText(paste); setPaste(''); }} /> : null}
        </Panel>
      </Col>

      <Col flex={1.25}>
        <Panel style={{ gap: 4 }}>
          <Heading>COLOURS</Heading>
          {SEEDS.map((s) => (
            <ColorRow key={s.key} label={s.label} hint={s.hint} value={spec.colors[s.key]} picks={s.key === 'bg' ? DARK : LOUD}
              open={open === s.key} onToggle={() => setOpen(open === s.key ? null : s.key)}
              flag={checks.find((c) => c.key === s.key)?.level}
              onChange={(v) => apply(withSeed(spec, s.key, v))} />
          ))}
        </Panel>
        <Panel style={{ gap: 8 }}>
          <Heading>BACKGROUND</Heading>
          <View style={st.wrap}>
            {BG_KINDS.map((b) => (
              <HudButton key={b.kind} label={b.label} primary={spec.background.kind === b.kind} onPress={() => {
                if (b.kind !== 'image') { apply(withBg(spec, { kind: b.kind })); return; }
                if (spec.background.image) { apply(withBg(spec, { kind: 'image' })); return; }
                pickPicture();
              }} />
            ))}
          </View>
          {spec.background.kind === 'image' && CAN_FILES ? <HudButton label="Choose another picture…" onPress={() => pickPicture()} /> : null}
          {spec.background.kind === 'solid' || spec.background.kind === 'gradient' ? (
            <ColorRow label={spec.background.kind === 'solid' ? 'Colour' : 'From'} value={spec.background.from} picks={DARK.concat(LOUD.slice(0, 6))}
              open={open === 'bg.from'} onToggle={() => setOpen(open === 'bg.from' ? null : 'bg.from')} onChange={(v) => apply(withBg(spec, { from: v }))} />
          ) : null}
          {spec.background.kind === 'gradient' ? <>
            <ColorRow label="To" value={spec.background.to} picks={DARK.concat(LOUD.slice(0, 6))}
              open={open === 'bg.to'} onToggle={() => setOpen(open === 'bg.to' ? null : 'bg.to')} onChange={(v) => apply(withBg(spec, { to: v }))} />
            <Stepper label="Direction" value={`${spec.background.angle}°`} onLess={() => apply(withBg(spec, { angle: (spec.background.angle + 345) % 360 }))}
              onMore={() => apply(withBg(spec, { angle: (spec.background.angle + 15) % 360 }))} />
          </> : null}
          <ColorRow label="Tint" value={spec.background.tint} picks={LOUD} hint="A colour washed over the background."
            open={open === 'bg.tint'} onToggle={() => setOpen(open === 'bg.tint' ? null : 'bg.tint')} onChange={(v) => apply(withBg(spec, { tint: v, tintAmt: spec.background.tintAmt || 0.2 }))} />
          <Stepper label="Tint strength" value={pct(spec.background.tintAmt)} onLess={() => apply(withBg(spec, { tintAmt: step(spec.background.tintAmt, -0.05, 0, 0.8) }))}
            onMore={() => apply(withBg(spec, { tintAmt: step(spec.background.tintAmt, 0.05, 0, 0.8) }))} />
          <Stepper label="Veil behind pages" value={pct(spec.background.dim)} onLess={() => apply(withBg(spec, { dim: step(spec.background.dim, -0.05, 0, 0.95) }))}
            onMore={() => apply(withBg(spec, { dim: step(spec.background.dim, 0.05, 0, 0.95) }))} />
          <Rule />
          <Heading>FLARE</Heading>
          <Stepper label="Panel glass" value={pct(spec.glass)} onLess={() => apply({ ...spec, glass: step(spec.glass, -0.04, 0.5, 0.98) })}
            onMore={() => apply({ ...spec, glass: step(spec.glass, 0.04, 0.5, 0.98) })} />
          <Check label="Scanlines" checked={spec.effects.scanlines} onChange={(v) => apply({ ...spec, effects: { ...spec.effects, scanlines: v } })} />
          <Check label="Vignette" checked={spec.effects.vignette} onChange={(v) => apply({ ...spec, effects: { ...spec.effects, vignette: v } })} />
          <Check label="Film grain" checked={spec.effects.grain} onChange={(v) => apply({ ...spec, effects: { ...spec.effects, grain: v } })} />
        </Panel>
        <Panel style={{ gap: 8 }}>
          <Heading>BOOT SCREEN</Heading>
          <View style={st.wrap}>
            <HudButton label="Rune art" primary={!spec.boot} onPress={() => apply(without(spec, 'boot'))} />
            <HudButton label="Same as background" primary={spec.boot?.kind === 'background'} onPress={() => apply(withBoot(spec, { kind: 'background' }))} />
            <HudButton label="My picture" primary={spec.boot?.kind === 'image'} onPress={() => {
              if (spec.boot?.image) { apply(withBoot(spec, { kind: 'image' })); return; }
              pickBootPicture();
            }} />
          </View>
          {spec.boot?.kind === 'image' && CAN_FILES ? <HudButton label="Choose another picture…" onPress={() => pickBootPicture()} /> : null}
          {spec.boot ? <Stepper label="Framing" value={framing(spec.boot.x)} onLess={() => apply(withBoot(spec, { x: step(spec.boot!.x, -0.05, 0, 1) }))}
            onMore={() => apply(withBoot(spec, { x: step(spec.boot!.x, 0.05, 0, 1) }))} /> : null}
          <Body mute small>The picture beside the lime panel when Rune starts. Framing slides a picture left or right in that space.</Body>
          <HudButton label="Show the boot screen" onPress={showBoot} />
        </Panel>
      </Col>

      <Col flex={1.15}>
        <Panel style={{ gap: 8 }}>
          <Heading>PREVIEW</Heading>
          <Preview theme={spec} />
          {checks.length ? checks.map((c, i) => (
            <View key={i} style={st.check}>
              <Tag kind={c.level === 'bad' ? 'pink' : 'alert'}>{c.level === 'bad' ? 'HARD TO READ' : 'NOTE'}</Tag>
              <Body small style={{ flex: 1 }}>{c.msg}</Body>
            </View>
          )) : <View style={st.check}><Tag kind="lime">READABLE</Tag><Body small mute style={{ flex: 1 }}>Every colour reads on its background.</Body></View>}
          {bad.length ? <HudButton label="Fix it for me" primary onPress={() => apply(fixTheme(spec))} /> : null}
          {themeSaveFailed() ? <Body small bad>Storage is full: this theme shows now but will not be kept. Use a smaller picture, or delete a saved theme.</Body> : null}
          {note ? <Body small bad={note.bad} good={!note.bad}>{note.text}</Body> : null}
        </Panel>
        <Panel style={{ gap: 8 }}>
          <Heading>FONT · RITES · FRAME</Heading>
          <Text style={[st.sub, { color: t.mute }]}>FONT</Text>
          <View style={st.wrap}>
            <HudButton label="Rune" primary={!spec.font || spec.font.kind === 'stock'} onPress={() => apply(without(spec, 'font'))} />
            <HudButton label="UMBRAVOX pixel" primary={spec.font?.kind === 'pixel'} onPress={() => apply({ ...spec, font: { kind: 'pixel' } })} />
            {CAN_FILES ? <HudButton label={spec.font?.kind === 'file' ? `Mine: ${short(spec.font.name ?? 'font', 16)}` : 'My own font…'} primary={spec.font?.kind === 'file'} onPress={pickFont} /> : null}
          </View>
          <Body mute small>UMBRAVOX pixel sets titles, labels, numbers and the menu in UMBRAVOX's own lettering; body text stays readable. Your own font (TTF, OTF, WOFF, up to 1 MB) sets everything. Desktop app only.</Body>
          <Rule />
          <Text style={[st.sub, { color: t.mute }]}>RITES</Text>
          <Body mute small>UMBRAVOX's rites, anywhere in Rune. War Rig &gt; UMBRAVOX always has them.</Body>
          <Check label="The circle behind every page" checked={ritesOf(spec).circle} onChange={(v) => apply({ ...spec, rites: { ...ritesOf(spec), circle: v } })} />
          <Check label="Titles surface out of runes" checked={ritesOf(spec).runeText} onChange={(v) => apply({ ...spec, rites: { ...ritesOf(spec), runeText: v } })} />
          <Check label="Alerts and node news arrive as wards" checked={ritesOf(spec).wards} onChange={(v) => apply({ ...spec, rites: { ...ritesOf(spec), wards: v } })} />
          <Rule />
          <Text style={[st.sub, { color: t.mute }]}>FRAME</Text>
          <View style={st.wrap}>
            <HudButton label="Rune" primary={spec.frame !== 'grimoire'} onPress={() => apply(without(spec, 'frame'))} />
            <HudButton label="Grimoire" primary={spec.frame === 'grimoire'} onPress={() => apply({ ...spec, frame: 'grimoire' })} />
          </View>
          <Body mute small>Grimoire: UMBRAVOX-style windows (a rune on every title, corner marks, an inner border) that arrive by a ward, and a rune beside every menu entry.</Body>
          <Rule />
          <Text style={[st.sub, { color: t.mute }]}>MOTION</Text>
          <View style={st.wrap}>
            {(['full', 'calm', 'off'] as const).map((m) => (
              <HudButton key={m} label={m === 'full' ? 'Full' : m === 'calm' ? 'Calm' : 'Still'} primary={(spec.motion ?? 'full') === m} onPress={() => apply(m === 'full' ? without(spec, 'motion') : { ...spec, motion: m })} />
            ))}
          </View>
          <Body mute small>Calm: reveals play once and nothing loops. Still: no motion. Rites pause when Rune is hidden or idle for 5 minutes.</Body>
        </Panel>
        <Panel style={{ gap: 8 }}>
          <Heading>NAME IT</Heading>
          <TextInput value={name} onChangeText={setName} maxLength={40} placeholder="Theme name" placeholderTextColor={t.mute} style={[st.input, { color: t.fg, borderColor: t.line }]} />
          <TextInput value={author} onChangeText={setAuthor} maxLength={40} placeholder="Made by (optional)" placeholderTextColor={t.mute} style={[st.input, { color: t.fg, borderColor: t.line }]} />
          <View style={st.wrap}>
            <HudButton label="Save to My themes" primary disabled={!name.trim()} onPress={() => {
              const x = { ...spec, name: name.trim(), author: author.trim() };
              if (saveToLibrary(x)) { apply(x); tell(`Saved "${x.name}".`); } else tell('Storage is full: delete a saved theme or use a smaller picture.', true);
            }} />
            <HudButton label="Undo" disabled={!undo.length} onPress={back} />
            <HudButton label="Back to stock Rune" onPress={() => { setUndo((u) => [getTheme(), ...u]); resetTheme(); setName('My Rune'); setAuthor(''); tell('Back to Rune as it ships. Undo brings yours back.'); }} />
          </View>
          <Body mute small>Always Rune: the layout, the sigil and the logo stay, and Rune stays dark. Colours that would be hard to read are flagged, and lightened when a theme is opened.</Body>
        </Panel>
      </Col>
    </Screen>
  );

  function pickFont() {
    chooseFontFile().then((f) => { if (f) { apply({ ...spec, font: { kind: 'file', data: f.data, name: f.name } }); tell(`Font "${f.name}" in place.`); } })
      .catch((e) => tell(String(e?.message ?? e), true));
  }

  function pickBootPicture() {
    if (!CAN_FILES) { tell('Pictures can be chosen in the desktop app.', true); return; }
    choosePicture().then((img) => { if (img) apply(withBoot(spec, { kind: 'image', image: img })); })
      .catch((e) => tell(String(e?.message ?? e), true));
  }

  function pickPicture() {
    if (!CAN_FILES) { tell('Pictures can be chosen in the desktop app.', true); return; }
    choosePicture().then((img) => { if (img) apply(withBg(spec, { kind: 'image', image: img, dim: Math.max(spec.background.dim, 0.6) })); })
      .catch((e) => tell(String(e?.message ?? e), true));
  }
}

const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** The theme without one of its optional parts (so stock stays exactly stock). */
function without<K extends 'font' | 'frame' | 'motion' | 'rites' | 'boot'>(t: Theme, k: K): Theme { const { [k]: _x, ...rest } = t; return rest as Theme; }

/** Where a boot picture sits: LEFT / CENTRE / RIGHT, with a percentage in between. */
const framing = (x: number) => (x <= 0 ? 'LEFT' : x >= 1 ? 'RIGHT' : Math.abs(x - 0.5) < 0.001 ? 'CENTRE' : `${Math.round(x * 100)}%`);
const step = (v: number, d: number, lo: number, hi: number) => Math.round(Math.max(lo, Math.min(hi, v + d)) * 100) / 100;
// Same colours and background: the preset is what is showing (names may differ).
const sameLook = (a: Theme, b: Theme) => JSON.stringify([a.colors, a.background, a.glass, a.effects, ritesOf(a), a.frame ?? 'rune', a.font?.kind ?? 'stock', a.boot ?? null]) === JSON.stringify([b.colors, b.background, b.glass, b.effects, ritesOf(b), b.frame ?? 'rune', b.font?.kind ?? 'stock', b.boot ?? null]);

// ---------- pieces ----------

function Swatches({ theme, size = 14 }: { theme: Theme; size?: number }) {
  const c = theme.colors;
  return (
    <View style={{ flexDirection: 'row' }}>
      {[c.bg, c.accent, c.identity, c.alert, c.error, c.text].map((x, i) => <View key={i} style={{ width: size, height: size, backgroundColor: x, borderWidth: i === 0 ? 1 : 0, borderColor: '#333' }} />)}
    </View>
  );
}

function ThemeRow({ theme, current, onUse, onDelete }: { theme: Theme; current: boolean; onUse: () => void; onDelete?: () => void }) {
  const t = useTheme();
  return (
    <View style={[st.row, { borderColor: current ? t.acc : t.line }]}>
      <Swatches theme={theme} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[st.name, { color: t.fg }]} numberOfLines={1}>{theme.name}</Text>
        {theme.author ? <Text style={[st.small, { color: t.mute }]} numberOfLines={1}>by {theme.author}</Text> : null}
      </View>
      {current ? <Tag kind="lime">ON</Tag> : <HudButton label="Use" onPress={onUse} />}
      {onDelete ? <HudButton label="Delete" danger onPress={onDelete} /> : null}
    </View>
  );
}

function Stepper({ label, value, onLess, onMore }: { label: string; value: string; onLess: () => void; onMore: () => void }) {
  const t = useTheme();
  return (
    <View style={st.stepper}>
      <Text style={[st.label, { color: t.sub, flex: 1 }]}>{label}</Text>
      <HudButton label="−" onPress={onLess} />
      <Text style={[st.value, { color: t.fg }]}>{value}</Text>
      <HudButton label="+" onPress={onMore} />
    </View>
  );
}

/** One colour: a swatch line that opens into hex, the system picker, quick picks and nudges. */
function ColorRow({ label, hint, value, picks, open, onToggle, onChange, flag }: {
  label: string; hint?: string; value: string; picks: string[]; open: boolean; onToggle: () => void; onChange: (v: string) => void; flag?: 'ok' | 'warn' | 'bad';
}) {
  const t = useTheme();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (s: string) => { const v = s.trim().startsWith('#') ? s.trim() : '#' + s.trim(); if (hex(v)) { onChange(v); setDraft(null); } };
  return (
    <View style={[st.colorBox, { borderColor: open ? t.line2 : 'transparent' }]}>
      <Pressable onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${label} colour, ${value}`}>
        {({ hovered, focused }: any) => (
          <View style={[st.colorHead, (hovered || focused) && { backgroundColor: t.hover }]}>
            <View style={[st.swatch, { backgroundColor: value, borderColor: t.line2 }]} />
            <Text style={[st.label, { color: t.fg, width: 92 }]}>{label.toUpperCase()}</Text>
            <Text style={[st.small, { color: t.mute, flex: 1 }]} numberOfLines={1}>{hint ?? ''}</Text>
            {flag === 'bad' ? <Tag kind="pink">!</Tag> : flag === 'warn' ? <Tag kind="alert">!</Tag> : null}
            <Text style={[st.value, { color: t.sub }]}>{value.toUpperCase()}</Text>
            <Text style={[st.value, { color: t.mute }]}>{open ? '▾' : '▸'}</Text>
          </View>
        )}
      </Pressable>
      {open ? (
        <View style={{ gap: 6, paddingTop: 6 }}>
          <View style={st.wrap}>
            {picks.map((p) => (
              <Pressable key={p} onPress={() => onChange(p)} accessibilityRole="button" accessibilityLabel={`Use ${p}`}>
                {({ hovered, focused }: any) => <View style={[st.pick, { backgroundColor: p, borderColor: hovered || focused ? t.fg : p.toLowerCase() === value.toLowerCase() ? t.acc : t.line2 }]} />}
              </Pressable>
            ))}
          </View>
          <View style={[st.wrap, { alignItems: 'center' }]}>
            {Platform.OS === 'web' ? React.createElement('input', {
              type: 'color', value: hex(value) ? expand(value) : '#000000', 'aria-label': `${label}: pick any colour`,
              onChange: (e: any) => onChange(e.target.value),
              style: { width: 40, height: 30, padding: 0, border: `1px solid ${t.line2}`, background: 'transparent', cursor: 'pointer' },
            }) : null}
            <TextInput value={draft ?? value} onChangeText={setDraft} onSubmitEditing={() => draft != null && commit(draft)} onBlur={() => draft != null && commit(draft)}
              autoCapitalize="none" autoCorrect={false} maxLength={7} style={[st.input, st.hexInput, { color: t.fg, borderColor: draft != null && !hex(draft.startsWith('#') ? draft : '#' + draft) ? t.bad : t.line }]} />
            <HudButton label="Darker" onPress={() => onChange(nudge(value, { l: -0.06 }))} />
            <HudButton label="Lighter" onPress={() => onChange(nudge(value, { l: 0.06 }))} />
            <HudButton label="◂ Hue" onPress={() => onChange(nudge(value, { h: -15 }))} />
            <HudButton label="Hue ▸" onPress={() => onChange(nudge(value, { h: 15 }))} />
          </View>
        </View>
      ) : null}
    </View>
  );
}
const expand = (v: string) => (v.length === 4 ? '#' + v.slice(1).split('').map((c) => c + c).join('') : v).toLowerCase();

/** A small Rune screen in the theme's colours: top bar, a plain panel and a violet one, over its background. */
export function Preview({ theme }: { theme: Theme }) {
  const p = derive(theme);
  return (
    <View style={[st.preview, { borderColor: p.line2, backgroundColor: p.bg }]} accessibilityLabel="Preview of the theme">
      <BackgroundFill bg={theme.background} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: p.scrim }]} />
      <View style={[st.pvTop, { backgroundColor: p.bg, borderColor: p.line }]}>
        <View style={[st.pvLogo, { backgroundColor: p.fg }]}><Text style={[st.pvLogoText, { color: '#000' }]}>RUNE</Text></View>
        <View style={[st.pvPill, { borderColor: p.idBorder, backgroundColor: p.idFill }]}><Text style={[st.pvTiny, { color: p.violet2 }]}>LV 07</Text></View>
        <View style={{ flex: 1 }} />
        <View style={[st.pvTab, { backgroundColor: p.fg }]}><Text style={[st.pvTiny, { color: '#000' }]}>DRIVE</Text></View>
        <View style={st.pvTab}><Text style={[st.pvTiny, { color: p.sub }]}>MAP</Text></View>
        <View style={st.pvTab}><Text style={[st.pvTiny, { color: p.sub }]}>SIGINT</Text></View>
      </View>
      <View style={st.pvBody}>
        <View style={[st.pvSide, { backgroundColor: p.acc }]}>
          <Text style={[st.pvLogoText, { color: p.ink, fontSize: 11 }]}>RUNE /{'\n'}DRIVE</Text>
        </View>
        <View style={[st.pvWin, { backgroundColor: p.glass, borderColor: p.line2 }]}>
          <View style={[st.pvHead, { borderColor: p.line }]}><Text style={[st.pvTiny, { color: p.fg }]}>LIVE</Text></View>
          <View style={{ padding: 6, gap: 3 }}>
            <Text style={[st.pvText, { color: p.fg }]}>Wi-Fi seen <Text style={{ color: p.acc }}>4,812</Text></Text>
            <Text style={[st.pvText, { color: p.sub }]}>Bluetooth seen 903</Text>
            <Text style={[st.pvText, { color: p.mute }]}>GPS fix from Sigil</Text>
            <View style={{ flexDirection: 'row', gap: 4, marginTop: 2 }}>
              <View style={[st.pvBtn, { backgroundColor: p.acc }]}><Text style={[st.pvTiny, { color: p.ink }]}>START</Text></View>
              <View style={[st.pvBtn, { backgroundColor: p.chip }]}><Text style={[st.pvTiny, { color: p.fg }]}>STOP</Text></View>
            </View>
            <View style={{ flexDirection: 'row', gap: 4 }}>
              <View style={[st.pvTag, { backgroundColor: p.alert }]}><Text style={[st.pvTiny, { color: p.tones.alert.ink }]}>ALERT</Text></View>
              <View style={[st.pvTag, { backgroundColor: p.bad }]}><Text style={[st.pvTiny, { color: inkOn(p.bad) }]}>ERROR</Text></View>
            </View>
          </View>
        </View>
        <View style={[st.pvWin, { backgroundColor: p.tones.violet.body, borderColor: p.tones.violet.border }]}>
          <View style={[st.pvHead, { backgroundColor: p.tones.violet.band, borderBottomWidth: 0 }]}><Text style={[st.pvTiny, { color: p.tones.violet.ink }]}>NODE MANAGER</Text></View>
          <View style={{ padding: 6, gap: 3 }}>
            <Text style={[st.pvText, { color: p.violet2 }]}>3 nodes</Text>
            <Text style={[st.pvText, { color: p.mute }]}>ch 1 · 6 · 11</Text>
          </View>
        </View>
      </View>
      {/* No flare here: the app-wide layer already lies over the preview. */}
    </View>
  );
}

const st = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, padding: 6 },
  name: { fontFamily: SANS_BOLD, fontSize: 14 },
  small: { fontFamily: MONO, fontSize: 11 },
  label: { fontFamily: MONO_MED, fontSize: 12, letterSpacing: 1 },
  value: { fontFamily: MONO, fontSize: 12, minWidth: 44, textAlign: 'center' },
  input: { borderWidth: 1, paddingHorizontal: 8, paddingVertical: 6, fontFamily: MONO, fontSize: 13 },
  hexInput: { width: 96 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  check: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sub: { fontFamily: MONO_MED, fontSize: 10, letterSpacing: 2, marginTop: 4 },
  colorBox: { borderWidth: 1, padding: 2 },
  colorHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 5, paddingHorizontal: 4 },
  swatch: { width: 22, height: 22, borderWidth: 1 },
  pick: { width: 24, height: 24, borderWidth: 2 },
  preview: { height: 210, borderWidth: 1, overflow: 'hidden' },
  pvTop: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 6, paddingVertical: 4, borderBottomWidth: 1 },
  pvLogo: { paddingHorizontal: 5, paddingVertical: 1 },
  pvLogoText: { fontFamily: PIXEL, fontSize: 12, color: '#000' },
  pvPill: { borderWidth: 1, paddingHorizontal: 4, paddingVertical: 1 },
  pvTab: { paddingHorizontal: 5, paddingVertical: 2 },
  pvTiny: { fontFamily: MONO_MED, fontSize: 9, letterSpacing: 1 },
  pvBody: { flex: 1, flexDirection: 'row', gap: 6, padding: 6 },
  pvSide: { width: 64, padding: 6 },
  pvWin: { flex: 1, borderWidth: 1 },
  pvHead: { paddingHorizontal: 6, paddingVertical: 3, borderBottomWidth: 1 },
  pvText: { fontFamily: MONO, fontSize: 10 },
  pvBtn: { paddingHorizontal: 6, paddingVertical: 3 },
  pvTag: { paddingHorizontal: 4, paddingVertical: 1 },
});
