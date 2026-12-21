// What sits behind Rune's pages, from the theme: the stock art, the ungraded art, a solid colour, a
// gradient or the user's own picture, a tint over it, and the veil a section draws over it. Plus the
// "flare" overlays (scanlines, vignette, grain) that sit over everything.
import React, { useEffect, useRef, useState } from 'react';
import { Image, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { ritesOf, type Background, type Effects } from './palette';
import { Seal } from '../rites/seal';
import { sealNodesOf } from '../rites/devices';
import { heatTick } from '../rites/heat';
import { activityOf } from '../rites/geometry';
import { coreOf, sealOpacity } from '../rites/power';
import { getLink } from '../boards/link';
import { devHomeBoards } from '../rites/devdata';
import { getPalette, useThemeSpec } from './store';

// The Baph0Mau5 art: as regraded for the 2026-12-09 redesign, and as drawn.
export const ART_GRADED = require('../../assets/rune-menu-background-graded.jpg');
export const ART_RAW = require('../../assets/rune-menu-background.jpg');

/** expo-linear-gradient points for a CSS angle (180 = top to bottom). */
export function anglePoints(deg: number) {
  const r = (deg * Math.PI) / 180, x = Math.sin(r) / 2, y = -Math.cos(r) / 2;
  return { start: { x: 0.5 - x, y: 0.5 - y }, end: { x: 0.5 + x, y: 0.5 + y } };
}

/** The background alone (no veil), filling its parent. Used by the HUD and by the builder's preview. */
export function BackgroundFill({ bg }: { bg: Background }) {
  const fill = StyleSheet.absoluteFill;
  let base: React.ReactNode;
  if (bg.kind === 'solid') base = <View style={[fill, { backgroundColor: bg.from }]} />;
  else if (bg.kind === 'gradient') base = <LinearGradient colors={[bg.from, bg.to]} {...anglePoints(bg.angle)} style={fill} />;
  else {
    const source = bg.kind === 'image' && bg.image ? { uri: bg.image } : bg.kind === 'art' ? ART_RAW : ART_GRADED;
    base = <Image source={source} resizeMode="cover" style={[fill, { width: '100%', height: '100%' }]} accessibilityIgnoresInvertColors />;
  }
  return (
    <View style={fill} pointerEvents="none">
      {base}
      {bg.tintAmt > 0 ? <View style={[fill, { backgroundColor: bg.tint, opacity: bg.tintAmt }]} /> : null}
    </View>
  );
}

/** The HUD's background. Inside a section (veiled) it steps back behind the pages by the theme's dim. */
export function Backdrop({ veiled, strong = false }: { veiled: boolean; strong?: boolean }) {
  const t = useThemeSpec();
  return (
    <>
      <BackgroundFill bg={t.background} />
      {veiled ? <View style={[StyleSheet.absoluteFill, { backgroundColor: getPalette().scrim }]} pointerEvents="none" /> : null}
      {ritesOf(t).circle ? <BackCircle strong={strong} /> : null}
    </>
  );
}

/** The circle rite: UMBRAVOX's figure, large and faint, behind every page (above the background, under the panels). */
function BackCircle({ strong }: { strong: boolean }) {
  const { width, height } = useWindowDimensions();
  // Rune's devices as sigils around the seal, like the T-Display's nodes: read once a second (not on every link
  // event: a board's data lines change the link state many times a second).
  const [, setTick] = useState(0);
  useEffect(() => { const i = setInterval(() => setTick((x) => x + 1), 1000); return () => clearInterval(i); }, []);
  const slots = useRef<string[]>([]);
  const linked = Object.values(getLink().boards);
  const now = Date.now();
  // A connected core takes the seal over: its nodes (live within 75 s), read afresh every tick so an unplugged core
  // or a quiet node drops without a reload.
  const core = coreOf(linked, now);
  const boards = [...linked, ...devHomeBoards()];
  // Heat: a device's stated rate if it has one, else how often it is heard. A core's nodes: their report counts.
  const heat = useRef({ heats: {} as Record<string, number>, marks: {} as Record<string, number>, at: Date.now() });
  let nodes: { key: string; live: boolean; flareAt?: number }[];
  let readings: Parameters<typeof heatTick>[2];
  let full: number;
  let activity: number;
  if (core) {
    nodes = core.nodes;
    readings = core.nodes.map((n) => ({ key: n.key, count: n.rx }));
    full = 20;
    activity = activityOf(core.board.rate?.wifi ?? 0);
  } else {
    const sn = sealNodesOf(boards, slots.current);
    slots.current = sn.slots;
    nodes = sn.nodes;
    readings = boards.filter((b) => b.status !== 'off').map((b) => (b.status === 'connected' && b.rate ? { key: b.address, perMin: b.rate.wifi + b.rate.ble } : { key: b.address, mark: b.heardAt ?? 0 }));
    full = 250;
    const perMin = boards.reduce((n, b) => n + (b.status === 'connected' ? b.rate?.wifi ?? 0 : 0), 0);
    activity = Math.max(0.05, activityOf(perMin));
  }
  const h = heatTick(heat.current.heats, heat.current.marks, readings, now - heat.current.at, full);
  if (h.advanced) heat.current = { heats: h.heats, marks: h.marks, at: now };
  const hot = nodes.map((n) => ({ ...n, heat: h.heats[n.key] }));
  // The hotter the nodes run, the more the seal shows through (sealOpacity: stronger behind the drive pages).
  const fire = Math.max(0, ...hot.map((n) => (n.live ? n.heat ?? 0 : 0)));
  return (
    <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', opacity: sealOpacity(fire, strong), overflow: 'hidden' }]} pointerEvents="none">
      {/* The seal: its outer ring spans about 85% of the shorter side, the coordinator's twelve sigil slots sit either side. */}
      <Seal size={Math.round(Math.min(width, height) * 1.5)} activity={activity} core={!!core} nodes={hot} />
    </View>
  );
}

// ---------- flare overlays (desktop/web: CSS does them cheaply) ----------

const GRAIN = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";
const layer = (style: React.CSSProperties) =>
  React.createElement('div', { style: { position: 'absolute', inset: 0, pointerEvents: 'none', ...style } });

/** Scanlines, vignette and grain over a region (the whole app, or the builder's preview). */
export function FlareLayer({ fx }: { fx: Effects }) {
  if (Platform.OS !== 'web' || (!fx.scanlines && !fx.vignette && !fx.grain)) return null;
  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 500 }]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {fx.vignette ? layer({ background: 'radial-gradient(ellipse at center, rgba(0,0,0,0) 55%, rgba(0,0,0,0.55) 100%)' }) : null}
      {fx.scanlines ? layer({ background: 'repeating-linear-gradient(to bottom, rgba(0,0,0,0.13) 0px, rgba(0,0,0,0.13) 1px, transparent 1px, transparent 3px)' }) : null}
      {fx.grain ? layer({ backgroundImage: GRAIN, opacity: 0.09, mixBlendMode: 'overlay' }) : null}
    </View>
  );
}

/** The flare over the whole app, from the current theme. */
export function Flare() { return <FlareLayer fx={useThemeSpec().effects} />; }
