import React from 'react';
import { Platform, Pressable, StyleSheet, Text, TextStyle, View, ViewStyle } from 'react-native';
import { Loader } from './motion';

// Rune palette (redesign approved 2026-12-09, after the Marathon-inspired mock-ups): hairline dark
// panels on ink, acid lime for actions, violet for identity and level, flame orange for alerts.
// Always dark.
const terminal = {
  bg: '#0A0A0C',      // ink
  card: '#111115',    // panel
  fg: '#E9E7EF',      // text
  sub: '#B8B6C2',     // secondary text
  mute: '#8C8A96',    // muted text, labels
  line: '#23232A',    // hairlines between rows and around panels
  line2: '#2A2A31',   // chip outlines
  acc: '#C8FF2E',     // acid lime: primary action, active state
  acc2: '#C8FF2E',    // was neon green: logo blocks, headings, "good" state; now the same lime
  violet: '#A45CFF',  // identity: level, profile, node manager
  violet2: '#C9A6FF', // violet text on dark
  alert: '#FF8A1F',   // flame orange: alerts, suspicious devices
  bad: '#ff246e',     // hot pink: errors, warnings
  chip: '#1A1A20',    // inactive tab / inset tag
  hi: '#E9E7EF',      // highlighted row (focus/hover): light fill, black text
  glass: 'rgba(10, 10, 12, 0.86)', // panel over the background image
};
export type Theme = typeof terminal;
export const useTheme = (): Theme => terminal;

// The sigil. A stain of corruption on the HUD.
export const GLYPH = '⛧'; // ⛧
export const MONO = 'PlexMono';        // everything (IBM Plex Mono, loaded in App.tsx)
export const MONO_MED = 'PlexMonoMedium';
export const MONO_BOLD = 'PlexMonoSemiBold';
export const SERIF = 'PlexSerifBold';     // the big panel title (older pages)
export const PIXEL = 'Silkscreen';       // pixel display face: the RUNE mark, big titles
export const SANS = 'SpaceGrotesk';      // menus and buttons
export const SANS_MED = 'SpaceGroteskMedium';
export const SANS_BOLD = 'SpaceGroteskBold';
export const HEAD = MONO_MED;            // kept for older imports
export const BODY = MONO;

export const fmtBytes = (b?: number | null) =>
  b == null ? '–' : b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} kB`;
export const fmtDur = (s?: number) => (s == null ? '–' : s < 3600 ? `${Math.round(s / 60)}m` : `${(s / 3600).toFixed(1)}h`);
export const ago = (t: number) => {
  const s = Date.now() / 1000 - t;
  return s < 60 ? `${Math.max(0, Math.round(s))}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`;
};

export function Card({ title, children, style }: { title?: string; children: React.ReactNode; style?: ViewStyle }) {
  const t = useTheme();
  return (
    <View style={[s.card, { backgroundColor: t.card, borderColor: t.line }, style]}>
      {title ? <Text style={[s.cardTitle, { color: t.acc }]}>{GLYPH} {title.toUpperCase()}</Text> : null}
      {children}
    </View>
  );
}

export function Row({ children, first }: { children: React.ReactNode; first?: boolean }) {
  const t = useTheme();
  return <View style={[s.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>{children}</View>;
}

export function Txt({ children, mute, bad, mono, bold, size, style, lines }: {
  children: React.ReactNode; mute?: boolean; bad?: boolean; mono?: boolean; bold?: boolean; size?: number; style?: TextStyle; lines?: number;
}) {
  const t = useTheme();
  return (
    <Text numberOfLines={lines} style={[{ color: bad ? t.bad : mute ? t.mute : t.fg, fontSize: size ?? 15, fontFamily: MONO },
      mono && { fontSize: (size ?? 15) - 2 }, bold && { fontWeight: '600' }, style]}>
      {children}
    </Text>
  );
}

export function Chip({ children, color }: { children: React.ReactNode; color?: string }) {
  const t = useTheme();
  return <Text style={[s.chip, { backgroundColor: t.chip, color: color ?? t.fg, fontFamily: MONO }]}>{children}</Text>;
}

export function Btn({ title, onPress, primary, danger, busy, disabled }: {
  title: string; onPress: () => unknown; primary?: boolean; danger?: boolean; busy?: boolean; disabled?: boolean;
}) {
  const t = useTheme();
  const bg = primary ? t.acc : danger ? t.bad : t.chip;
  return (
    <Pressable disabled={disabled || busy} onPress={onPress} accessibilityRole="button"
      style={({ pressed }) => [s.btn, { backgroundColor: pressed && !disabled ? 'transparent' : bg, borderColor: pressed ? bg : t.line, opacity: disabled ? 0.6 : 1 }]}>
      {busy ? <Loader label={`${title}: working`} /> :
        <Text style={{ color: primary ? '#07090c' : danger ? '#fff' : t.fg, fontWeight: '700', fontFamily: MONO, letterSpacing: 0.5 }}>{title}</Text>}
    </Pressable>
  );
}

export const s = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, padding: 14, marginBottom: 12 },
  cardTitle: { fontSize: 12, letterSpacing: 0.5, marginBottom: 8, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9 },
  chip: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, fontSize: 12, overflow: 'hidden' },
  btn: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 8, paddingHorizontal: 14, paddingVertical: 10, minHeight: 42, justifyContent: 'center', alignItems: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  grow: { flex: 1, minWidth: 0 },
});
