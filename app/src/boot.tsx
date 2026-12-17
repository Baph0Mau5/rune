// Rune's boot screen (approved 2026-12-09; motion rule 10, the one slow eased move): a lime panel
// rises out of black over 0.83 s, the Baph0Mau5 art arrives through a widening beam with its colours
// split, then everything holds while PRESS ENTER pulses every 2 s. Enter, A or a click continues to
// the home screen; Esc quits (desktop app).
import React from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { MONO, MONO_MED, PIXEL, SANS_BOLD, useTheme } from './ui';

const WEB = Platform.OS === 'web' && typeof window !== 'undefined';
const BG = require('../assets/rune-menu-background-graded.jpg');
const div = (style: React.CSSProperties, children?: React.ReactNode) => React.createElement('div', { style }, children);

let styled = false;
function addStyle() {
  if (styled || !WEB) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `@keyframes rune-b-ramp{from{background:#000}to{background:var(--rune-acc)}}
@keyframes rune-b-beam{from{clip-path:inset(0 50% 0 50%)}to{clip-path:inset(0 0 0 0)}}
@keyframes rune-b-chroma{from{opacity:.85}to{opacity:0}}
@keyframes rune-b-show{from{opacity:1}to{opacity:1}}
@keyframes rune-b-pulse{0%,100%{opacity:1}50%{opacity:.25}}`;
  document.head.appendChild(s);
}

export const canQuit = () => WEB && !!(window as any).runeDesktop?.quit;
export const quitRune = () => { (window as any).runeDesktop?.quit?.().catch(() => {}); };

export function Boot({ boards, version, onContinue }: { boards: number; version: string; onContinue: () => void }) {
  const t = useTheme();
  addStyle();
  // The art at the home screen's scale (it covers the window), slid so the face, about 62 % across
  // the picture, sits in the middle of the pane beside the lime panel.
  const { width: W, height: H } = useWindowDimensions();
  const panelW = Math.max(300, W * 0.4), paneW = W - panelW;
  const artW = Math.max(W, H * 16 / 9), artH = artW * 9 / 16;
  const artLeft = paneW / 2 - artW * 0.625, artTop = (H - artH) / 2;
  const still = !WEB || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const anim = (a: string): React.CSSProperties => (still ? {} : { animation: a });
  const art = (extra: React.CSSProperties) => div({ position: 'absolute', inset: 0, ...extra },
    <Image source={BG} resizeMode="cover" style={{ position: 'absolute', left: artLeft, top: artTop, width: artW, height: artH }} accessibilityIgnoresInvertColors />);
  return (
    <Pressable onPress={onContinue} accessibilityRole="button" accessibilityLabel="Rune. Press Enter to continue"
      style={[StyleSheet.absoluteFill, { backgroundColor: '#000', flexDirection: 'row', zIndex: 200 }]}>
      {/* the lime panel */}
      <View style={{ width: panelW, height: '100%', zIndex: 2 }}>
        {div({ position: 'absolute', inset: 0, background: t.acc, ['--rune-acc' as any]: t.acc, ...anim('rune-b-ramp 830ms cubic-bezier(.2,.7,.2,1) 150ms both') })}
        <Text style={[s.rune, { color: t.ink }]}>RUNE</Text>
        <Text style={[s.tagline, { color: t.ink }]}>WARDRIVING // SIGIL</Text>
        <View style={s.cross} accessibilityElementsHidden>
          <View style={{ position: 'absolute', left: 8, top: 8, width: 9, height: 9, borderWidth: 1, borderColor: t.ink }} />
          <View style={{ position: 'absolute', left: 12, top: 0, width: 1, height: 25, backgroundColor: t.ink }} />
          <View style={{ position: 'absolute', left: 0, top: 12, width: 25, height: 1, backgroundColor: t.ink }} />
        </View>
        <View style={s.foot}>
          {div({ opacity: still ? 1 : 0, ...anim('rune-b-show 1ms 1600ms forwards, rune-b-pulse 2s steps(8,end) 1600ms infinite') },
            <Text style={[s.press, { color: t.ink }]}>PRESS ENTER TO CONTINUE</Text>)}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flexDirection: 'row', gap: 1 }}>{[2, 1, 3, 1, 2, 1, 3].map((w, i) => <View key={i} style={{ width: w, height: 10, backgroundColor: t.ink }} />)}</View>
            <Text style={[s.small, { color: t.ink }]}>{`v${version} · ${boards} BOARD${boards === 1 ? '' : 'S'} CONNECTED`}</Text>
          </View>
          {canQuit() ? <Text style={[s.small, { marginTop: 10, color: t.ink }]}>■  ESC  QUIT TO DESKTOP</Text> : null}
        </View>
        <View style={[s.notch, { borderColor: t.acc }]}><View style={{ width: 8, height: 8, backgroundColor: t.acc }} /></View>
      </View>
      {/* the art, through a widening beam with its colours split */}
      <View style={{ flex: 1, height: '100%', overflow: 'hidden' }}>
        {art(anim('rune-b-beam 1000ms steps(30,end) 600ms both'))}
        {still ? null : art({ filter: 'hue-rotate(110deg)', transform: 'translateX(9px)', mixBlendMode: 'screen', ...anim('rune-b-beam 1000ms steps(30,end) 600ms both, rune-b-chroma 1000ms linear 600ms both') })}
        {still ? null : art({ filter: 'hue-rotate(-110deg)', transform: 'translateX(-9px)', mixBlendMode: 'screen', ...anim('rune-b-beam 1000ms steps(30,end) 600ms both, rune-b-chroma 1000ms linear 600ms both') })}
        <Text style={[s.credit, { color: t.sub }]}>CVLT OF BAPH0MAU5</Text>
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  rune: { position: 'absolute', left: 32, top: 28, fontFamily: PIXEL, fontSize: 64, lineHeight: 70, letterSpacing: 2, color: '#000' },
  tagline: { position: 'absolute', left: 34, top: 102, fontFamily: MONO_MED, fontSize: 11, letterSpacing: 2, color: '#000' },
  cross: { position: 'absolute', left: 24, top: '46%', width: 25, height: 25 },
  foot: { position: 'absolute', left: 32, bottom: 24, gap: 8 },
  press: { fontFamily: SANS_BOLD, fontSize: 15, letterSpacing: 2, color: '#000' },
  small: { fontFamily: MONO, fontSize: 10, letterSpacing: 1, color: '#000' },
  notch: { position: 'absolute', right: -14, top: '45%', width: 28, height: 44, backgroundColor: '#000', borderWidth: 2, alignItems: 'center', justifyContent: 'center', zIndex: 2 },
  credit: { position: 'absolute', right: 16, bottom: 14, fontFamily: MONO, fontSize: 9, letterSpacing: 1 },
});
