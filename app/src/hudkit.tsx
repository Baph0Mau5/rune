// Shared HUD building blocks (panels, rows, buttons) used by the HUD and its work views.
import React, { createContext, isValidElement, useContext } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, ViewStyle } from 'react-native';
import { MONO, MONO_MED, PIXEL, useTheme } from './ui';
import { inkOn, rgba, ritesOf } from './theme/palette';
import { getTheme } from './theme/store';
import { Glyph, RuneText, Ward } from './rites/kit';
import { glyphFor } from './rites/sections';
import { IS_STEAM_DECK, IS_UCONSOLE } from './platform';

// ---------- one-screen pages ----------
// On a desktop window every page fits the screen: no page scrolling. A page lays its panels out with
// Screen (a row) and Col (a column); inside them each Panel is a window that fills its share, with
// its Heading as a fixed title bar and the rest scrolling inside it. On a phone (narrow window) the
// same pages stack and scroll as a whole.
export const SCREEN_MIN_WIDTH = 700;
// Dense: the uConsole (1024x576), the Steam Deck (1280x800) and any other short window. Panels, text and buttons shrink so a
// page needs as little scrolling as possible; what still does not fit scrolls inside its window, and
// on the uConsole the D-pad scrolls the window under the pointer (keypad.ts).
export const DENSE_MAX_HEIGHT = 640;
export function useDense() { const { height } = useWindowDimensions(); return IS_UCONSOLE || IS_STEAM_DECK || height < DENSE_MAX_HEIGHT; }
const WinMode = createContext(false); // true: a Panel here is a window
const InTitle = createContext(false); // true: a Heading here sits in a window's title bar
/** A panel's accent: its title bar becomes a solid band in that colour (redesign 2026-12-09). */
export type Tone = 'violet' | 'alert' | 'red';
// The tones' colours come from the theme (Palette.tones in theme/palette.ts).
const ToneCtx = createContext<Tone | null>(null);

/** A share of a Screen or Col: wrap a component in it to give it a weight (default 1). */
export function Cell({ children }: { flex?: number; children: React.ReactNode }) { return <>{children}</>; }

function Split({ children, dir }: { children: React.ReactNode; dir: 'row' | 'column' }) {
  const { width } = useWindowDimensions();
  const nested = useContext(WinMode);
  const dense = useDense();
  if (width < SCREEN_MIN_WIDTH && !nested) return <View style={{ gap: 16 }}>{children}</View>;
  if (width < SCREEN_MIN_WIDTH) return <>{children}</>;
  return (
    <WinMode.Provider value>
      <View style={{ flex: 1, minHeight: 0, minWidth: 0, flexDirection: dir, gap: dense ? 5 : 8 }}>
        {React.Children.toArray(children).map((c, i) => (
          <View key={i} style={{ flex: (isValidElement(c) && typeof (c.props as any).flex === 'number' ? (c.props as any).flex : 1), minHeight: 0, minWidth: 0 }}>{c}</View>
        ))}
      </View>
    </WinMode.Provider>
  );
}
/** A page's panels side by side, filling the screen. */
export function Screen({ children }: { children: React.ReactNode }) { return <Split dir="row">{children}</Split>; }
/** Panels stacked in one column of a Screen. */
export function Col({ children }: { flex?: number; children: React.ReactNode }) { return <Split dir="column">{children}</Split>; }
/** True inside a Screen on a desktop window (a Panel there is a window with its own scrolling). */
export const useWindowed = () => useContext(WinMode);

export function Panel({ children, style, tone }: { children: React.ReactNode; style?: ViewStyle | ViewStyle[]; flex?: number; tone?: Tone }) {
  const t = useTheme();
  const win = useContext(WinMode);
  const dense = useDense();
  const tn = tone ? t.tones[tone] : null;
  if (!win) return <View style={[k.panel, dense && kd.panel, { backgroundColor: tn ? tn.body : t.glass }, tn && { borderWidth: 1, borderColor: tn.border }, style as ViewStyle]}>{children}</View>;
  const all = React.Children.toArray(children);
  const head = all[0] && isValidElement(all[0]) && all[0].type === Heading ? all[0] : null;
  const rest = head ? all.slice(1) : all;
  const grim = getTheme().frame === 'grimoire';
  if (grim) {
    // The Grimoire frame (UMBRAVOX): no solid title band; a rune and spaced caps over a rule in the tone, corner
    // marks and an inner border, and the window arrives by a ward when its page opens.
    const ruleCol = tn ? tn.band : rgba(t.violet, 0.45);
    const title = head && typeof (head.props as any).children === 'string' ? (head.props as any).children as string : '';
    return (
      <Ward lite style={{ flex: 1, minHeight: 0 }} tone={ruleCol}>
        <View style={[k.win, { backgroundColor: tn ? tn.body : t.glass, borderColor: tn ? tn.border : t.line2 }]}>
          {head ? <View style={[k.winHead, dense && kd.winHead, k.grimHead, { borderBottomWidth: 1, borderColor: ruleCol }]}>
            <Glyph i={glyphFor(title)} size={dense ? 8 : 10} color={tn ? tn.band : t.violet2} />
            <View style={{ flex: 1, minWidth: 0 }}><InTitle.Provider value>{head}</InTitle.Provider></View></View> : null}
          <WinMode.Provider value={false}>
            <ScrollView style={{ flex: 1 }} contentContainerStyle={[k.winBody, dense && kd.winBody, style as ViewStyle, { padding: dense ? 8 : 14 }]}>{rest}</ScrollView>
          </WinMode.Provider>
          <View pointerEvents="none" style={[k.grimInner, { borderColor: rgba(t.violet, 0.22) }]} />
          {(['tl', 'tr', 'bl', 'br'] as const).map((c) => <View key={c} pointerEvents="none" style={[k.grimDot, { backgroundColor: t.violet2, [c[0] === 't' ? 'top' : 'bottom']: 2, [c[1] === 'l' ? 'left' : 'right']: 2 }]} />)}
        </View>
      </Ward>
    );
  }
  return (
    <View style={[k.win, { backgroundColor: tn ? tn.body : t.glass, borderColor: tn ? tn.border : t.line2 }]}>
      {head ? <View style={[k.winHead, dense && kd.winHead, tn ? { backgroundColor: tn.band } : { borderBottomWidth: 1, borderColor: t.line }]}>
        <ToneCtx.Provider value={tone ?? null}><InTitle.Provider value>{head}</InTitle.Provider></ToneCtx.Provider></View> : null}
      <WinMode.Provider value={false}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={[k.winBody, dense && kd.winBody, style as ViewStyle, { padding: dense ? 8 : 14 }]}>{rest}</ScrollView>
      </WinMode.Provider>
    </View>
  );
}

export function Heading({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  const title = useContext(InTitle);
  const tone = useContext(ToneCtx);
  const dense = useDense();
  const st = [k.heading, dense && kd.heading, { color: title ? (tone ? t.tones[tone].ink : t.fg) : t.acc2 }, title && k.winTitle, title && dense && kd.winTitle, title && getTheme().frame === 'grimoire' && k.grimTitle];
  // The runeText rite: a window's title surfaces out of runes when its page opens.
  if (title && typeof children === 'string' && ritesOf(getTheme()).runeText) return <RuneText text={children} style={st as any} numberOfLines={1} runeColor={t.violet2} />;
  return <Text style={st} accessibilityRole="header" numberOfLines={title ? 1 : undefined}>{children}</Text>;
}

export function Body({ children, mute, bad, good, small, style }: { children: React.ReactNode; mute?: boolean; bad?: boolean; good?: boolean; small?: boolean; style?: object }) {
  const t = useTheme();
  const dense = useDense();
  return <Text style={[k.body, dense && kd.body, small && k.small, small && dense && kd.small, { color: bad ? t.bad : good ? t.acc : mute ? t.mute : t.fg }, style]}>{children}</Text>;
}

export function Rule() {
  const t = useTheme();
  const dense = useDense();
  return <View style={[k.rule, dense && kd.rule, { backgroundColor: t.line }]} />;
}

export function Leader({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  const dense = useDense();
  return (
    <View style={k.leader}>
      <Text style={[k.body, dense && kd.body, { color: t.fg }]}>{label}</Text>
      <View style={[k.dots, dense && kd.dots, { borderColor: t.mute }]} />
      <Text style={[k.body, dense && kd.body, { color: t.fg, flexShrink: 1, textAlign: 'right' }]} numberOfLines={1}>{value}</Text>
    </View>
  );
}

export function Tag({ children, kind = 'plain' }: { children: React.ReactNode; kind?: 'plain' | 'lime' | 'pink' | 'violet' | 'alert' | 'red' }) {
  const t = useTheme();
  const bg = kind === 'lime' ? t.acc : kind === 'pink' ? t.bad : kind === 'alert' ? t.alert : kind === 'red' ? t.tones.red.band : 'transparent';
  const fg = kind === 'plain' ? t.mute : kind === 'violet' ? t.violet2 : inkOn(bg);
  const border = kind === 'plain' ? t.line : kind === 'violet' ? t.idBorder : bg;
  return <Text style={[k.tag, { backgroundColor: bg, color: fg, borderColor: border }]}>{children}</Text>;
}

/** HUD button: primary = lime block; plain = navy block; danger = pink outline. */
export function HudButton({ label, onPress, primary, danger, disabled, trailing, grow }: {
  label: string; onPress: () => void; primary?: boolean; danger?: boolean; disabled?: boolean; trailing?: string; grow?: boolean;
}) {
  const t = useTheme();
  const dense = useDense();
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} style={grow ? { flexGrow: 1 } : undefined}>
      {({ hovered, focused, pressed }: any) => {
        const lit = !disabled && (hovered || focused);
        const bg = disabled ? 'transparent' : primary ? (lit ? t.accHover : t.acc) : danger ? 'transparent' : lit ? t.hi : t.chip;
        const fg = disabled ? t.mute : primary ? t.ink : !danger && lit ? '#000' : danger ? t.bad : t.fg;
        return (
          // Press: the fill drops out and only the outline stays (motion rule 6).
          <View style={[k.btn, dense && kd.btn, { backgroundColor: pressed && !disabled ? 'transparent' : bg, borderColor: disabled ? t.chip : danger ? t.bad : primary ? t.acc : lit ? t.hi : bg }]}>
            <Text style={[k.btnText, dense && kd.btnText, { color: pressed && !disabled ? (primary ? t.acc : t.fg) : fg }]}>{label.toUpperCase()}</Text>
            {trailing ? <Text style={[k.btnText, dense && kd.btnText, { color: pressed && !disabled ? (primary ? t.acc : t.fg) : fg }]}>{trailing}</Text> : null}
          </View>
        );
      }}
    </Pressable>
  );
}

/** A page's big pixel title, with a short label beside it. */
export function Title({ children, label, color }: { children: React.ReactNode; label?: string; color?: string }) {
  const t = useTheme();
  const dense = useDense();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
      <Text style={{ fontFamily: PIXEL, fontSize: dense ? 22 : 28, letterSpacing: 1, color: color ?? t.fg }} accessibilityRole="header">{children}</Text>
      {label ? <Text style={{ fontFamily: MONO, fontSize: dense ? 10 : 11, letterSpacing: 1, color: t.mute }}>{label}</Text> : null}
    </View>
  );
}

/** A square check box with a label, for confirmations. */
export function Check({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  const t = useTheme();
  const dense = useDense();
  return (
    <Pressable onPress={() => onChange(!checked)} disabled={disabled} accessibilityRole="checkbox" accessibilityState={{ checked, disabled: !!disabled }}>
      {({ hovered, focused }: any) => (
        <View style={k.check}>
          <View style={[k.box, { borderColor: hovered || focused ? t.acc : t.fg, backgroundColor: checked ? t.acc : 'transparent' }]}>
            {checked ? <Text style={[k.tick, { color: t.ink }]}>✓</Text> : null}
          </View>
          <Text style={[k.body, dense && kd.body, { color: disabled ? t.mute : t.fg, flex: 1 }]}>{label}</Text>
        </View>
      )}
    </Pressable>
  );
}

export function Bar({ pct }: { pct: number }) {
  const t = useTheme();
  return (
    <View style={[k.bar, { borderColor: t.line }]}>
      <View style={{ width: `${pct}%`, height: '100%', backgroundColor: t.acc }} />
    </View>
  );
}

export const k = StyleSheet.create({
  panel: { padding: 22, gap: 8 },
  win: { flex: 1, minHeight: 0, borderWidth: 1, overflow: 'hidden' },
  winHead: { paddingHorizontal: 12, paddingVertical: 6 },
  winTitle: { fontSize: 13, marginBottom: 0, letterSpacing: 2 },
  winBody: { gap: 8 },
  heading: { fontFamily: MONO_MED, fontSize: 18, letterSpacing: 0.8, marginBottom: 2 },
  body: { fontFamily: MONO, fontSize: 15, lineHeight: 22 },
  small: { fontSize: 12, lineHeight: 17 },
  rule: { height: 1, marginVertical: 12 },
  leader: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  dots: { flex: 1, borderBottomWidth: 1.5, borderStyle: 'dotted', marginBottom: 6, minWidth: 16 },
  tag: { fontFamily: MONO_MED, fontSize: 11, letterSpacing: 0.8, paddingHorizontal: 6, paddingVertical: 1, borderWidth: 1, overflow: 'hidden' },
  btn: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 16, paddingHorizontal: 18, paddingVertical: 10, borderWidth: 2 },
  btnText: { fontFamily: MONO_MED, fontSize: 15, letterSpacing: 0.8 },
  check: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  box: { width: 20, height: 20, borderWidth: 2, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  tick: { fontFamily: MONO_MED, fontSize: 13, lineHeight: 15 },
  bar: { height: 14, borderWidth: 2 },
  // The Grimoire frame
  grimHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  grimTitle: { letterSpacing: 3 },
  grimInner: { position: 'absolute', left: 3, top: 3, right: 3, bottom: 3, borderWidth: 1 },
  grimDot: { position: 'absolute', width: 2, height: 2 },
});
/** The dense overrides (useDense): the uConsole and other short windows. */
export const kd = StyleSheet.create({
  panel: { padding: 10, gap: 5 },
  winHead: { paddingHorizontal: 8, paddingVertical: 3 },
  winTitle: { fontSize: 11 },
  winBody: { gap: 5 },
  heading: { fontSize: 14 },
  body: { fontSize: 13, lineHeight: 18 },
  small: { fontSize: 11, lineHeight: 15 },
  rule: { marginVertical: 6 },
  dots: { marginBottom: 4 },
  btn: { gap: 10, paddingHorizontal: 10, paddingVertical: 5 },
  btnText: { fontSize: 13 },
});
