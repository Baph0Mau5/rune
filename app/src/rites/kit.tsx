// The rites: UMBRAVOX's motifs redone for Rune. The circle (a faint {7/3} heptagram, runes walking the band,
// the sweep), the ward (a card that materialises: strike, border trace, seal), text that surfaces out of
// runes, and the candle (an inner border that wanders). Colours come from the theme; motion from useMotion.
// Moving parts are DOM elements with CSS classes from motion.ts (web); elsewhere they draw still.
import React, { useLayoutEffect, useRef, useState } from 'react';
import { StyleProp, Text, TextStyle, View, ViewStyle } from 'react-native';
import Svg, { Circle as SvgCircle, G, Path, Rect } from 'react-native-svg';
import { useTheme } from '../ui';
import { rgba } from '../theme/palette';
import { PIXEL_FONT } from '../theme/fonts';
import { heptagram, runeCells } from './geometry';
import { sync, useMotion, WEB } from './motion';

const abs = { position: 'absolute' as const, left: 0, top: 0, right: 0, bottom: 0 };

/** One rune, i (wraps), as a size x size square. */
export function Glyph({ i, size, color }: { i: number; size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 5 5">
      {runeCells(i).map(([x, y]) => <Rect key={`${x}.${y}`} x={x} y={y} width={1} height={1} fill={color} />)}
    </Svg>
  );
}

function glyphAt(i: number, cx: number, cy: number, s: number, color: string, key: string | number) {
  return (
    <G key={key} transform={`translate(${cx - s / 2} ${cy - s / 2}) scale(${s / 5})`}>
      {runeCells(i).map(([x, y]) => <Rect key={`${x}.${y}`} x={x} y={y} width={1} height={1} fill={color} />)}
    </G>
  );
}

export type Contact = { key: string; a: number; r: number; color: string; age: number };

/**
 * The circle. Three bounds: the field (contacts live inside it, radius r = 0..1 of the field), the band the
 * runes walk, the outer bound. The heptagram is drawn faint: it is inscribed, not lit; contacts are the data.
 * sweep: the beam, and each contact flares as the beam crosses it. marks: the nodes, on the outer bound.
 */
export function Circle({ size, sweep, contacts = [], marks = [], faint }: {
  size: number; sweep?: boolean; contacts?: Contact[]; marks?: { key: string; lit: boolean }[]; faint?: boolean;
}) {
  const t = useTheme();
  const live = useMotion() === 'full';
  const c = size / 2, rf = c * 0.7, rr = c * 0.84, ro = c * 0.95;
  const gs = Math.max(6, Math.round(c * 0.085));
  const id = t.violet;
  const runes = (
    <Svg width={size} height={size} style={abs}>
      {Array.from({ length: 16 }, (_, k) => {
        const a = (k * 22.5 * Math.PI) / 180;
        return glyphAt(k, c + rr * Math.sin(a), c - rr * Math.cos(a), gs, t.violet2, k);
      })}
    </Svg>
  );
  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      <Svg width={size} height={size} style={abs}>
        <SvgCircle cx={c} cy={c} r={rf} stroke={rgba(id, faint ? 0.3 : 0.5)} strokeWidth={1} fill="none" />
        <SvgCircle cx={c} cy={c} r={c * 0.76} stroke={rgba(id, faint ? 0.2 : 0.32)} strokeWidth={1} fill="none" />
        <SvgCircle cx={c} cy={c} r={ro} stroke={rgba(id, faint ? 0.25 : 0.42)} strokeWidth={1} fill="none" />
        <Path d={heptagram(rf * 0.985, c, c)} stroke={rgba(id, 0.28)} strokeWidth={1} fill="none" />
      </Svg>
      {WEB
        ? <div className={live ? 'rite-spin-r' : undefined} style={{ ...abs, ['--rite-d' as any]: '120s' }}>
            <div className={live ? 'rite-flicker' : undefined} style={{ ...abs, opacity: live ? undefined : 0.55 }}>{runes}</div>
          </div>
        : <View style={[abs, { opacity: 0.55 }]}>{runes}</View>}
      {WEB && sweep && live ? <Beam c={c} rf={rf} color={t.acc} /> : null}
      {contacts.map((p) => {
        const a = (p.a * Math.PI) / 180, r = Math.max(0, Math.min(1, p.r)) * rf;
        const x = c + r * Math.sin(a), y = c - r * Math.cos(a);
        const fade = 1 - Math.min(1, Math.max(0, p.age) / 60) * 0.75;
        const box = { position: 'absolute' as const, left: Math.round(x) - 2, top: Math.round(y) - 2, width: 4, height: 4, backgroundColor: p.color, opacity: fade };
        return WEB
          ? <div key={p.key} style={{ ...box, opacity: fade }}><ContactFlare a={p.a} color={p.color} on={!!sweep && live} /></div>
          : <View key={p.key} style={box} />;
      })}
      {marks.map((m, i) => {
        const a = ((i * 360) / Math.max(1, marks.length) * Math.PI) / 180;
        const s = gs + 4;
        return (
          <View key={m.key} style={{ position: 'absolute', left: c + ro * Math.sin(a) - s / 2 - 2, top: c - ro * Math.cos(a) - s / 2 - 2, padding: 2, backgroundColor: t.bg }}>
            <Glyph i={6} size={s} color={m.lit ? t.acc : t.mute} />
          </View>
        );
      })}
    </View>
  );
}

/** The sweep. Its delay is fixed when it mounts: changing a running animation's delay moves it (it would jump). */
function Beam({ c, rf, color }: { c: number; rf: number; color: string }) {
  const [delay] = useState(() => sync(4000));
  return <div className="rite-spin" style={{
    position: 'absolute', left: c - rf, top: c - rf, width: rf * 2, height: rf * 2, borderRadius: '50%',
    background: `conic-gradient(from 0deg, transparent 0deg 290deg, ${rgba(color, 0.05)} 300deg, ${rgba(color, 0.32)} 360deg)`,
    ['--rite-d' as any]: '4s', animationDelay: delay,
  }} />;
}

/** A contact's flare, timed (once, when it mounts) to light as the beam crosses its angle. */
function ContactFlare({ a, color, on }: { a: number; color: string; on: boolean }) {
  const [delay] = useState(() => sync(4000, a / 360));
  return <div className={on ? 'rite-contact' : undefined} style={{ ...abs, backgroundColor: color, animationDelay: on ? delay : undefined }} />;
}

/**
 * Text that surfaces out of runes, left to right, ~55 ms a character: on mount, when `run` changes, and (for
 * changing values) only at the characters that changed. calm still surfaces (it is a one-shot); off is plain.
 */
export function RuneText({ text, style, run, numberOfLines, runeColor }: {
  text: string; style?: StyleProp<TextStyle>; run?: unknown; numberOfLines?: number; runeColor?: string;
}) {
  const motion = useMotion();
  const still = motion === 'off';
  const all = () => [...text].map((ch, i) => (ch === ' ' ? -1 : i)).filter((i) => i >= 0);
  const [hide, setHide] = useState<number[]>(() => (still ? [] : all()));
  const prev = useRef<{ text: string; run: unknown } | null>(null);
  useLayoutEffect(() => {
    const p = prev.current;
    prev.current = { text, run };
    if (still) { setHide([]); return; }
    let idx: number[];
    if (!p || p.run !== run) idx = all();
    else if (p.text !== text) idx = [...text].map((ch, i) => (ch !== ' ' && ch !== p.text[i] ? i : -1)).filter((i) => i >= 0);
    else return;
    setHide(idx);
    if (!idx.length) return;
    let n = 0;
    const iv = setInterval(() => { n++; setHide(idx.slice(n)); if (n >= idx.length) clearInterval(iv); }, 55);
    return () => clearInterval(iv);
  }, [text, run, still]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!hide.length) return <Text style={style} numberOfLines={numberOfLines}>{text}</Text>;
  const hidden = new Set(hide);
  const parts: React.ReactNode[] = [];
  let run0 = '', runes = '';
  const flush = () => {
    if (run0) { parts.push(run0); run0 = ''; }
    if (runes) { parts.push(<Text key={parts.length} style={{ fontFamily: PIXEL_FONT, color: runeColor, opacity: 0.85 }}>{runes}</Text>); runes = ''; }
  };
  [...text].forEach((ch, i) => {
    if (hidden.has(i)) { if (run0) flush(); runes += String.fromCharCode(0xe000 + ((ch.charCodeAt(0) * 7 + i) % 16)); }
    else { if (runes) flush(); run0 += ch; }
  });
  flush();
  return <Text style={style} numberOfLines={numberOfLines}>{parts}</Text>;
}

/**
 * A card or panel that materialises, as UMBRAVOX's alerts do: the heptagram strikes oversized and contracts
 * through a wash of the tone (~90 ms), the border traces itself from top-centre both ways (~300 ms), and a seal
 * flares where the ends meet. lite: the trace alone (page changes). Plays on mount and whenever `run` changes.
 */
export function Ward({ run, tone, lite, style, children }: {
  run?: unknown; tone?: string; lite?: boolean; style?: StyleProp<ViewStyle>; children: React.ReactNode;
}) {
  const t = useTheme();
  const motion = useMotion();
  const [play, setPlay] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!WEB || motion === 'off') return;
    const n = Date.now();
    setPlay(n);
    const id = setTimeout(() => setPlay((p) => (p === n ? null : p)), motion === 'calm' ? 200 : 950);
    return () => clearTimeout(id);
  }, [run]); // eslint-disable-line react-hooks/exhaustive-deps
  const col = tone ?? t.violet;
  const calm = motion === 'calm';
  const z = { position: 'absolute' as const, left: 0, top: 0, width: '100%', height: '100%' };
  return (
    <View style={[{ position: 'relative' }, style]}>
      {children}
      {WEB && play != null
        ? <div key={play} className={calm ? undefined : 'rite-ward'} style={{ ...z, pointerEvents: 'none', zIndex: 40 }}>
            <div className="rite-unveil" style={{ ...z, background: rgba(t.bg, 0.92), animationDuration: calm ? '150ms' : lite ? '220ms' : '250ms', animationDelay: calm || lite ? '0ms' : '90ms' }} />
            {calm ? null : <>
              {lite ? null : <div className="rite-wash" style={{ ...z, background: rgba(col, 0.28) }} />}
              {lite ? null : <svg className="rite-strike" viewBox="-50 -50 100 100" preserveAspectRatio="xMidYMid meet" style={{ ...z, overflow: 'visible' }}>
                <path d={heptagram(46, 0, 0)} fill="none" stroke={col} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
              </svg>}
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ ...z, overflow: 'visible' }}>
                {['M50 0 H0 V100 H50', 'M50 0 H100 V100 H50'].map((d) => (
                  <path key={d} className="rite-trace" pathLength={1} d={d} fill="none" stroke={col} strokeWidth={2} vectorEffect="non-scaling-stroke" style={{ animationDelay: lite ? '0ms' : '90ms' }} />
                ))}
              </svg>
              {lite ? null : <div className="rite-seal" style={{ position: 'absolute', left: '50%', bottom: 0, padding: 2, background: t.bg }}><Glyph i={15} size={14} color={col} /></div>}
            </>}
          </div>
        : null}
    </View>
  );
}

/** An inner border that wanders like candlelight (not a sine pulse). Put it inside a relatively positioned box. */
export function Candle({ color, inset = 3 }: { color?: string; inset?: number }) {
  const t = useTheme();
  const live = useMotion() === 'full';
  const st = { position: 'absolute' as const, left: inset, top: inset, right: inset, bottom: inset, borderWidth: 1, borderStyle: 'solid' as const, borderColor: color ?? t.violet };
  return WEB
    ? <div className={live ? 'rite-candle' : undefined} style={{ ...st, opacity: live ? undefined : 0.7, pointerEvents: 'none' }} />
    : <View pointerEvents="none" style={[st, { opacity: 0.7 }]} />;
}
